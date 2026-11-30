#!/usr/bin/env node
import { readFile, writeFile, stat } from "node:fs/promises";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  analyzeProject,
  validateProject,
  exportResults,
  AutomationError,
  type AnalysisEnvelope,
  type ResultTable,
} from "./api";

const HELP = `KStruct automation API v1
  kstruct validate --input project.kstruct.json
  kstruct analyze --input project.kstruct.json --case EL [--solver /absolute/oofem] [--timeout-ms 60000] [--output result.json]
  kstruct export --input result.json --table reactions|displacements|forces [--format csv|json] [--output table.csv]
Options: --runner /absolute/kstruct-runner, --resources /absolute/resources.
Input '-' reads stdin. stdout contains data only; errors are JSON on stderr.
Exit codes: 0 success, 2 invalid input/options, 3 engine/process failure, 4 cancelled, 5 timeout.
`;
const controller = new AbortController();
process.on("SIGINT", () => controller.abort());
process.on("SIGTERM", () => controller.abort());
function args() {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === "--help" || command === "help") {
    process.stdout.write(HELP);
    return null;
  }
  const flags: Record<string, string> = {};
  for (let i = 0; i < rest.length; i += 2) {
    const k = rest[i],
      v = rest[i + 1];
    if (!k.startsWith("--") || v === undefined || k in flags)
      throw new AutomationError(
        "INVALID_OPTIONS",
        `Opção inválida/repetida: ${k}.`,
      );
    flags[k] = v;
  }
  const allowed: Record<string, string[]> = {
    validate: ["--input"],
    analyze: [
      "--input",
      "--case",
      "--solver",
      "--runner",
      "--resources",
      "--timeout-ms",
      "--output",
    ],
    export: ["--input", "--table", "--format", "--output"],
  };
  if (
    !allowed[command] ||
    Object.keys(flags).some((k) => !allowed[command].includes(k))
  )
    throw new AutomationError(
      "INVALID_OPTIONS",
      "Comando ou opção inexistente. Use --help.",
    );
  if (!flags["--input"])
    throw new AutomationError("INVALID_OPTIONS", "Informe --input.");
  return { command, flags };
}
async function input(path: string, max: number) {
  try {
    if (path !== "-") {
      if ((await stat(path)).size > max)
        throw new AutomationError(
          "INPUT_LIMIT",
          "Arquivo excede o limite de leitura.",
        );
      return await readFile(path, "utf8");
    }
    process.stdin.setEncoding("utf8");
    let source = "";
    for await (const chunk of process.stdin) {
      source += chunk;
      if (Buffer.byteLength(source) > max)
        throw new AutomationError(
          "INPUT_LIMIT",
          "Entrada excede o limite de leitura.",
        );
    }
    return source;
  } catch (e) {
    if (e instanceof AutomationError) throw e;
    throw new AutomationError(
      "INPUT_UNAVAILABLE",
      e instanceof Error ? e.message : String(e),
    );
  }
}
async function output(value: string, path?: string) {
  if (path)
    await writeFile(path, value.endsWith("\n") ? value : value + "\n", "utf8");
  else process.stdout.write(value.endsWith("\n") ? value : value + "\n");
}
async function main() {
  const options = args();
  if (!options) return;
  const { command, flags } = options;
  const source = await input(
    flags["--input"],
    command === "export" ? 70_000_000 : 5_000_000,
  );
  if (command === "validate") {
    const result = validateProject(source);
    await output(JSON.stringify(result, null, 2));
    if (!result.valid) process.exitCode = 2;
    return;
  }
  if (command === "export") {
    let result: AnalysisEnvelope;
    try {
      result = JSON.parse(source);
    } catch {
      throw new AutomationError(
        "INVALID_RESULT",
        "Resultado não é um JSON válido.",
      );
    }
    await output(
      exportResults(
        result,
        flags["--table"] as ResultTable,
        flags["--format"] as "csv" | "json",
      ),
      flags["--output"],
    );
    return;
  }
  if (!flags["--case"])
    throw new AutomationError("INVALID_OPTIONS", "Informe --case.");
  const location = dirname(fileURLToPath(import.meta.url));
  const result = await analyzeProject(source, flags["--case"], {
    runner:
      flags["--runner"] ??
      join(
        location,
        process.platform === "win32" ? "kstruct-runner.exe" : "kstruct-runner",
      ),
    resourceDir:
      flags["--resources"] ?? resolve(location, "../src-tauri/resources"),
    executable: flags["--solver"],
    timeoutMs: flags["--timeout-ms"]
      ? Number(flags["--timeout-ms"])
      : undefined,
    signal: controller.signal,
  });
  await output(JSON.stringify(result), flags["--output"]);
}
main().catch((e) => {
  const error =
    e instanceof AutomationError
      ? e
      : new AutomationError(
          "IO_ERROR",
          e instanceof Error ? e.message : String(e),
        );
  process.stderr.write(JSON.stringify(error.toJSON()) + "\n");
  process.exitCode =
    error.code === "CANCELLED"
      ? 4
      : error.code === "TIMEOUT"
        ? 5
        : [
              "RUNNER_UNAVAILABLE",
              "RUNNER_PROTOCOL",
              "ENGINE_UNAVAILABLE",
              "UNSUPPORTED_ENGINE",
              "SOLVER_FAILED",
            ].includes(error.code)
          ? 3
          : 2;
});
