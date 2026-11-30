import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import {
  analysisErrors,
  parseProject,
  serializeProject,
  type Project,
} from "../domain/model";
import {
  exportOofem,
  parseOofemOutput,
  type AnalysisResult,
} from "../solver/oofem";
import { buildResultCsv, buildResultTable } from "../solver/resultTables";
import type { EngineInfo } from "../solver/desktop";
import { DEFAULT_UNITS, type UnitPreferences } from "../units";
import pkg from "../../package.json";

export const API_VERSION = 1 as const;
export class AutomationError extends Error {
  constructor(
    public code: string,
    message: string,
    public details: unknown = null,
  ) {
    super(message);
    this.name = "AutomationError";
  }
  toJSON() {
    return {
      apiVersion: API_VERSION,
      error: { code: this.code, message: this.message, details: this.details },
    };
  }
}
export function projectRevision(project: Project) {
  return createHash("sha256").update(serializeProject(project)).digest("hex");
}
function load(source: string | Project): Project {
  try {
    return parseProject(
      typeof source === "string" ? source : JSON.stringify(source),
    );
  } catch (e) {
    throw new AutomationError(
      "INVALID_PROJECT",
      e instanceof Error ? e.message : String(e),
    );
  }
}
export function validateProject(source: string | Project) {
  try {
    const project = load(source),
      errors = analysisErrors(project);
    return {
      apiVersion: API_VERSION,
      valid: errors.length === 0,
      projectId: project.id,
      revision: projectRevision(project),
      schemaVersion: project.schemaVersion,
      cases: project.analysisCases.map((c) => ({
        id: c.id,
        name: c.name,
        type: c.type,
      })),
      errors,
    };
  } catch (e) {
    return {
      apiVersion: API_VERSION,
      valid: false,
      errors: [e instanceof Error ? e.message : String(e)],
    };
  }
}
export type AnalysisOptions = {
  runner: string;
  resourceDir: string;
  executable?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
};
type NativeResponse = {
  protocol: 1;
  status: "completed" | "cancelled" | "timedOut" | "failed";
  message: string;
  output: string | null;
  engine: EngineInfo | null;
  stdout: string;
  stderr: string;
};
export type AnalysisEnvelope = {
  apiVersion: 1;
  applicationVersion: string;
  runId: string;
  projectId: string;
  revision: string;
  caseId: string;
  schemaVersion: number;
  engine: EngineInfo;
  units: typeof SI_UNITS;
  displayUnits: UnitPreferences;
  project: Project;
  result: AnalysisResult;
  tables: Record<
    ResultTable,
    Pick<ReturnType<typeof buildResultTable>, "headers" | "rows">
  >;
};
const SI_UNITS = {
  length: "m",
  displacement: "m",
  rotation: "rad",
  force: "N",
  moment: "N·m",
  stress: "Pa",
  distributedForce: "N/m",
} as const;
export type ResultTable = "reactions" | "displacements" | "forces";

async function runNative(
  deck: string,
  options: AnalysisOptions,
): Promise<NativeResponse> {
  const timeout = options.timeoutMs ?? 60_000;
  if (
    !Number.isFinite(timeout) ||
    !Number.isInteger(timeout) ||
    timeout < 1 ||
    timeout > 300_000
  )
    throw new AutomationError(
      "INVALID_OPTIONS",
      "timeoutMs deve estar entre 1 e 300000.",
    );
  if (options.signal?.aborted)
    throw new AutomationError(
      "CANCELLED",
      "Análise cancelada antes de iniciar.",
    );
  const dir = await mkdtemp(join(tmpdir(), "kstruct-api-")),
    cancelFile = join(dir, "cancel");
  let cancelWrite: Promise<void> | null = null;
  const cancel = () => {
    cancelWrite = writeFile(cancelFile, "cancel").catch(() => {});
  };
  options.signal?.addEventListener("abort", cancel, { once: true });
  try {
    if (options.signal?.aborted) cancel();
    const request = {
      protocol: 1,
      deck,
      resourceDir: resolve(options.resourceDir),
      executable: options.executable ? resolve(options.executable) : null,
      timeoutMs: timeout,
      cancelFile,
    };
    const response = await new Promise<NativeResponse>((accept, reject) => {
      const child = spawn(resolve(options.runner), [], {
        shell: false,
        windowsHide: true,
        // Keep terminal signals on the CLI; cancellation goes through the
        // marker so the shared runner can stop OOFEM and clean its directory.
        detached: process.platform !== "win32",
        stdio: ["pipe", "pipe", "pipe"],
      });
      let output = "",
        diagnostic = "",
        settled = false,
        limited = false;
      const fail = (error: AutomationError) => {
        if (!settled) {
          settled = true;
          reject(error);
        }
      };
      child.on("error", (e) =>
        fail(
          new AutomationError(
            "RUNNER_UNAVAILABLE",
            "Não foi possível iniciar o runner Rust.",
            e.message,
          ),
        ),
      );
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (text: string) => {
        if (limited) return;
        output += text;
        if (output.length > 70_000_000) {
          limited = true;
          output = "";
          cancel();
        }
      });
      child.stderr.on("data", (text: string) => {
        diagnostic = (diagnostic + text).slice(-16384);
      });
      child.stdin.on("error", () => {});
      child.on("close", () => {
        if (settled) return;
        if (limited) {
          fail(
            new AutomationError(
              "OUTPUT_LIMIT",
              "Saída do runner excedeu 70 MB.",
            ),
          );
          return;
        }
        try {
          const value = JSON.parse(output) as NativeResponse;
          if (
            value.protocol !== 1 ||
            !["completed", "failed", "cancelled", "timedOut"].includes(
              value.status,
            ) ||
            typeof value.message !== "string"
          )
            throw Error("Protocolo inválido");
          settled = true;
          accept(value);
        } catch (e) {
          fail(
            new AutomationError(
              "RUNNER_PROTOCOL",
              "Resposta inválida do runner.",
              diagnostic || String(e),
            ),
          );
        }
      });
      child.stdin.end(JSON.stringify(request));
    });
    return response;
  } finally {
    options.signal?.removeEventListener("abort", cancel);
    if (cancelWrite) await cancelWrite;
    await rm(dir, { recursive: true, force: true });
  }
}

/** Local library API; no HTTP listener, shell execution, or preference writes. */
export async function analyzeProject(
  source: string | Project,
  caseId: string,
  options: AnalysisOptions,
): Promise<AnalysisEnvelope> {
  const project = load(source);
  if (!project.analysisCases.some((c) => c.id === caseId))
    throw new AutomationError("CASE_NOT_FOUND", `Caso inexistente: ${caseId}.`);
  let input: ReturnType<typeof exportOofem>;
  try {
    input = exportOofem(project, caseId);
  } catch (e) {
    throw new AutomationError(
      "INVALID_PROJECT",
      e instanceof Error ? e.message : String(e),
    );
  }
  const response = await runNative(input.deck, options);
  if (options.signal?.aborted)
    throw new AutomationError(
      "CANCELLED",
      "Análise cancelada; resultado descartado.",
    );
  if (response.status !== "completed" || !response.output) {
    const code =
      response.status === "cancelled"
        ? "CANCELLED"
        : response.status === "timedOut"
          ? "TIMEOUT"
          : response.engine
            ? "SOLVER_FAILED"
            : "ENGINE_UNAVAILABLE";
    throw new AutomationError(code, response.message, {
      stdout: response.stdout,
      stderr: response.stderr,
    });
  }
  if (response.engine?.version !== "3.0")
    throw new AutomationError(
      "UNSUPPORTED_ENGINE",
      "A API exige OOFEM 3.0 comprovado na saída real.",
    );
  let result: AnalysisResult;
  try {
    result = parseOofemOutput(response.output, input);
  } catch (e) {
    throw new AutomationError(
      "INVALID_RESULT",
      e instanceof Error ? e.message : String(e),
    );
  }
  const definition = project.analysisCases.find((c) => c.id === caseId)!;
  const tables = Object.fromEntries(
    (["reactions", "displacements", "forces"] as const).map((tab) => {
      const { headers, rows } = buildResultTable(
        project,
        tab,
        result,
        "",
        DEFAULT_UNITS,
        {
          kind: "case",
          definition,
          result,
        },
      );
      return [tab, { headers, rows }];
    }),
  ) as AnalysisEnvelope["tables"];
  return {
    apiVersion: 1,
    applicationVersion: pkg.version,
    runId: randomUUID(),
    projectId: project.id,
    revision: projectRevision(project),
    caseId,
    schemaVersion: project.schemaVersion,
    engine: response.engine,
    units: SI_UNITS,
    displayUnits: { ...DEFAULT_UNITS },
    project,
    result,
    tables,
  };
}

export function exportResults(
  envelope: AnalysisEnvelope,
  table: ResultTable = "forces",
  format: "csv" | "json" = "csv",
  units: UnitPreferences = DEFAULT_UNITS,
): string {
  if (envelope?.apiVersion !== 1)
    throw new AutomationError(
      "INVALID_RESULT",
      "Versão de resultado incompatível.",
    );
  const project = load(envelope.project);
  if (
    envelope.revision !== projectRevision(project) ||
    envelope.projectId !== project.id ||
    envelope.result?.caseId !== envelope.caseId
  )
    throw new AutomationError(
      "STALE_RESULT",
      "O modelo/caso não corresponde à revisão analisada.",
    );
  if (
    !["reactions", "displacements", "forces"].includes(table) ||
    !["csv", "json"].includes(format)
  )
    throw new AutomationError(
      "INVALID_OPTIONS",
      "Tabela ou formato inexistente.",
    );
  const definition = project.analysisCases.find(
    (c) => c.id === envelope.caseId,
  );
  if (!definition)
    throw new AutomationError(
      "CASE_NOT_FOUND",
      "Caso do resultado não existe no projeto.",
    );
  const view = { kind: "case" as const, definition, result: envelope.result };
  if (
    !Array.isArray(envelope.result.reactions) ||
    !envelope.result.displacements ||
    !envelope.result.members
  )
    throw new AutomationError(
      "INVALID_RESULT",
      "Tabelas de resultados ausentes.",
    );
  const { headers, rows } = buildResultTable(
    project,
    table,
    envelope.result,
    "",
    units,
    view,
  );
  if (
    rows.some((row) =>
      row.some((value) => typeof value === "number" && !Number.isFinite(value)),
    )
  )
    throw new AutomationError(
      "INVALID_RESULT",
      "Tabela contém resultado numérico não finito.",
    );
  if (format === "csv") return buildResultCsv(project, view, table, "", units);
  return JSON.stringify(
    {
      apiVersion: 1,
      revision: envelope.revision,
      caseId: envelope.caseId,
      table,
      displayUnits: units,
      headers,
      rows,
    },
    null,
    2,
  );
}
