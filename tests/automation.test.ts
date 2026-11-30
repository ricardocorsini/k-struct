import { expect, it, describe } from "vitest";
import { readFile, writeFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { beamExample, serializeProject } from "../src/domain/model";
import {
  analyzeProject,
  validateProject,
  exportResults,
  projectRevision,
} from "../src/automation/api";
import { buildResultCsv } from "../src/solver/resultTables";
import { exportOofem, parseOofemOutput } from "../src/solver/oofem";
import { runDeck } from "./fixtures/solve-oofem";
const exec = promisify(execFile);
const solver = process.env.OOFEM_BIN,
  runner = process.env.KSTRUCT_AUTOMATION_RUNNER;
const options = {
  runner: runner!,
  resourceDir: resolve("src-tauri/resources"),
  executable: solver,
  timeoutMs: 30000,
};
describe("KS-75 · API local versionada", () => {
  it("migra/valida sem alterar a entrada e informa casos, revisão e erros", () => {
    const p = beamExample(),
      before = JSON.stringify(p);
    const response = validateProject(p);
    expect(response.valid).toBe(true);
    expect(response.revision).toBe(projectRevision(p));
    expect(response.cases?.[0].id).toBe("EL");
    expect(JSON.stringify(p)).toBe(before);
    expect(validateProject("{").valid).toBe(false);
    const invalid = structuredClone(p);
    invalid.nodes[0].restraints.uz = false;
    expect(validateProject(invalid).valid).toBe(false);
  });
  it.skipIf(!solver || !runner)(
    "compara API, CLI e caminho do desktop; dobra a altura e mantém o arquivo original",
    async () => {
      const p = beamExample();
      p.id = "automation_reference";
      if (process.env.GENERATE_AUTOMATION_EXAMPLE) {
        await mkdir("examples/automation", { recursive: true });
        await writeFile(
          "examples/automation/viga-reference.kstruct.json",
          serializeProject(p),
        );
      }
      const before = serializeProject(p);
      const dir = await mkdtemp(join(tmpdir(), "kstruct-api-e2e-"));
      try {
        const path = join(dir, "viga.kstruct.json");
        await writeFile(path, before);
        const directInput = exportOofem(p, "EL"),
          desktop = parseOofemOutput(
            runDeck(directInput.deck, solver!),
            directInput,
          );
        const api = await analyzeProject(p, "EL", options);
        expect(api.result.reactions.map((r) => r.fz)).toEqual([30000, 30000]);
        expect(api.result.members.V1.find((s) => s.t === 0.5)?.m).toBeCloseTo(
          45000,
          0,
        );
        expect(api.result.displacements).toEqual(desktop.displacements);
        if (process.env.KSTRUCT_DESKTOP_OUTPUT) {
          const native = parseOofemOutput(
            await readFile(process.env.KSTRUCT_DESKTOP_OUTPUT, "utf8"),
            directInput,
          );
          expect(api.result.displacements).toEqual(native.displacements);
          expect(api.result.reactions).toEqual(native.reactions);
          expect(api.result.members).toEqual(native.members);
        }
        expect(api.engine.version).toBe("3.0");
        expect(api.revision).toBe(projectRevision(p));
        expect(api.tables.reactions.headers.join()).toContain("kN");
        expect(exportResults(api, "reactions")).toBe(
          buildResultCsv(
            p,
            { kind: "case", definition: p.analysisCases[0], result: desktop },
            "reactions",
          ),
        );
        const cli = await exec(
          process.execPath,
          [
            "dist-automation/kstruct.mjs",
            "analyze",
            "--input",
            path,
            "--case",
            "EL",
            "--solver",
            solver!,
            "--runner",
            runner!,
          ],
          { maxBuffer: 16 * 1024 * 1024 },
        );
        const fromCli = JSON.parse(cli.stdout);
        expect(cli.stderr).toBe("");
        expect(fromCli.result.displacements).toEqual(api.result.displacements);
        expect(fromCli.revision).toBe(api.revision);
        const outputPath = join(dir, "resultado.json");
        await writeFile(outputPath, JSON.stringify(api));
        const exported = await exec(
          process.execPath,
          [
            "dist-automation/kstruct.mjs",
            "export",
            "--input",
            outputPath,
            "--table",
            "reactions",
          ],
          { maxBuffer: 1024 * 1024 },
        );
        expect(exported.stdout.trim()).toBe(
          exportResults(api, "reactions").trim(),
        );
        expect(exported.stderr).toBe("");
        try {
          await exec(process.execPath, [
            "dist-automation/kstruct.mjs",
            "analyze",
            "--input",
            path,
            "--case",
            "missing",
          ]);
          throw Error("Expected CLI failure");
        } catch (e) {
          expect(e).toMatchObject({ code: 2 });
          expect(JSON.parse((e as { stderr: string }).stderr).error.code).toBe(
            "CASE_NOT_FOUND",
          );
        }
        const deeper = structuredClone(p);
        const section = deeper.sections[0];
        if (section.shape !== "rectangle") throw Error("Expected rectangle");
        section.height *= 2;
        const other = await analyzeProject(deeper, "EL", options);
        const mid = (r: typeof api) =>
          r.result.members.V1.find((s) => s.t === 0.5)!.uz;
        expect(mid(other) / mid(api)).toBeCloseTo(1 / 8, 6);
        expect(serializeProject(p)).toBe(before);
        expect(await readFile(path, "utf8")).toBe(before);
        const stale = structuredClone(api);
        stale.project.name += " changed";
        expect(() => exportResults(stale)).toThrow("revisão analisada");
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    60000,
  );
  it.skipIf(!solver || !runner)(
    "isola duas execuções simultâneas e mantém revisões/resultados distintos",
    async () => {
      const first = beamExample(),
        second = beamExample();
      second.loadPatterns[0].uniform[0].qz = -20000;
      const [a, b] = await Promise.all([
        analyzeProject(first, "EL", options),
        analyzeProject(second, "EL", options),
      ]);
      expect(a.runId).not.toBe(b.runId);
      expect(a.revision).not.toBe(b.revision);
      expect(a.result.reactions[0].fz).toBe(30000);
      expect(b.result.reactions[0].fz).toBe(60000);
    },
    60000,
  );
  it.skipIf(!solver || !runner)(
    "retorna códigos para caso/motor ausente, cancelamento e prazo esgotado",
    async () => {
      const p = beamExample();
      await expect(analyzeProject(p, "unknown", options)).rejects.toMatchObject(
        { code: "CASE_NOT_FOUND" },
      );
      await expect(
        analyzeProject(p, "EL", {
          ...options,
          executable: resolve("missing-oofem.exe"),
        }),
      ).rejects.toMatchObject({ code: "ENGINE_UNAVAILABLE" });
      await expect(
        analyzeProject(p, "EL", { ...options, timeoutMs: 0 }),
      ).rejects.toMatchObject({ code: "INVALID_OPTIONS" });
      const cancelled = new AbortController();
      cancelled.abort();
      await expect(
        analyzeProject(p, "EL", { ...options, signal: cancelled.signal }),
      ).rejects.toMatchObject({ code: "CANCELLED" });
      await expect(
        analyzeProject(p, "EL", { ...options, timeoutMs: 1 }),
      ).rejects.toMatchObject({ code: "TIMEOUT" });
      const large = beamExample();
      large.mesh.segmentsPerMember = 32;
      for (let i = 1; i < 50; i++) {
        large.nodes.push(
          {
            ...structuredClone(large.nodes[0]),
            id: "A" + i,
            name: "A" + i,
            z: 2 * i,
          },
          {
            ...structuredClone(large.nodes[1]),
            id: "B" + i,
            name: "B" + i,
            z: 2 * i,
          },
        );
        large.members.push({
          ...large.members[0],
          id: "copyV" + i,
          name: "V" + i,
          start: "A" + i,
          end: "B" + i,
        });
        large.loadPatterns[0].uniform.push({
          ...large.loadPatterns[0].uniform[0],
          memberId: "copyV" + i,
        });
      }
      expect(validateProject(large).valid).toBe(true);
      const controller = new AbortController();
      const request = analyzeProject(large, "EL", {
        ...options,
        signal: controller.signal,
      });
      setTimeout(() => controller.abort(), 20);
      await expect(request).rejects.toMatchObject({ code: "CANCELLED" });
    },
    60000,
  );
});
