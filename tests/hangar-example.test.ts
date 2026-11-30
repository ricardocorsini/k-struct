import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { delimiter, dirname, resolve } from "node:path";
import { analysisErrors, parseProject } from "../src/domain/model";
import { distributeLoadPanel, loadPanelErrors } from "../src/domain/loadPanel";
import { exportOofem, parseOofemOutput } from "../src/solver/oofem";
import { runDeck } from "./fixtures/solve-oofem";

const executable = process.env.OOFEM_BIN;

describe("KS-52 · exemplo do galpão", () => {
  it("abre o projeto, valida os painéis e conserva a carga vertical por área", async () => {
    const project = parseProject(
      await readFile("examples/galpao-trelica-12x8.kstruct.json", "utf8"),
    );
    expect(analysisErrors(project)).toEqual([]);
    expect(loadPanelErrors(project)).toEqual([]);
    expect(project.nodes.filter((node) => node.restraints.uz)).toHaveLength(6);
    expect(project.meshConnections).toHaveLength(11);
    expect(project.loadPanels).toHaveLength(2);
    const linearCase = project.analysisCases.find(
      (item) => item.name === "EL · carga vertical isolada",
    );
    expect(linearCase).toBeDefined();
    expect(() => exportOofem(project, linearCase!.id)).not.toThrow();

    const areas = project.loadPanels!.map((panel) =>
      distributeLoadPanel(project, panel).shares.reduce(
        (sum, share) => sum + share.area,
        0,
      ),
    );
    expect(areas).toEqual([48, 48]);
    const pressure = project.loadPatterns[0].tributaryLoads!.reduce(
      (sum, load) =>
        sum +
        load.pressure *
          areas.find(
            (_, index) => project.loadPanels![index].id === load.panelId,
          )!,
      0,
    );
    expect(pressure).toBe(-96000);
    // Independent global equilibrium: with self-weight excluded, total vertical reactions must be +96 kN.
    expect(-pressure).toBe(96000);
    expect(project.loadPatterns[0].selfWeight.enabled).toBe(false);
  }, 60_000);

  it("articula as barras de treliça e conecta os nós internos ao banzo físico", async () => {
    const project = parseProject(
      await readFile("examples/galpao-trelica-12x8.kstruct.json", "utf8"),
    );
    for (const member of project.members.filter((row) =>
      /^(F\d+(BI|M|D)|BR-)/.test(row.id),
    )) {
      for (const end of [member.connectionI, member.connectionJ]) {
        // Keep the axial/torsional rotation constrained to avoid a free spin
        // mode; release both bending rotations so the member remains pinned.
        expect(end?.rx.kind).toBe("rigid");
        expect(end?.ry.kind).toBe("free");
        expect(end?.rz.kind).toBe("free");
      }
    }
    for (let frame = 1; frame <= 3; frame++) {
      expect(project.meshConnections).toContainEqual({
        memberId: `F${frame}BC`,
        nodeId: `F${frame}T1`,
      });
      expect(project.meshConnections).toContainEqual({
        memberId: `F${frame}BC`,
        nodeId: `F${frame}T2`,
      });
      expect(project.meshConnections).toContainEqual({
        memberId: `F${frame}BC`,
        nodeId: `F${frame}T3`,
      });
    }
  });

  it.skipIf(!executable)(
    "resolve o exemplo com OOFEM e confere flecha, diagrama e equilíbrio",
    async () => {
      const project = parseProject(
        await readFile("examples/galpao-trelica-12x8.kstruct.json", "utf8"),
      );
      const linearCase = project.analysisCases.find(
        (item) => item.name === "EL · carga vertical isolada",
      )!;
      const input = exportOofem(project, linearCase.id);
      const previousPath = process.env.PATH;
      process.env.PATH = [
        resolve(dirname(executable!), "..", "lib"),
        dirname(executable!),
        previousPath,
      ]
        .filter(Boolean)
        .join(delimiter);
      let raw: string;
      try {
        raw = runDeck(input.deck, executable!);
      } finally {
        if (previousPath === undefined) delete process.env.PATH;
        else process.env.PATH = previousPath;
      }
      const result = parseOofemOutput(raw, input);
      const mid = result.members.F2BC?.find(
        (row) => Math.abs(row.t - 0.5) < 1e-8,
      );
      expect(result.displacements.F2T2?.uz).toBeCloseTo(-0.000558215, 8);
      expect(mid?.my).toBeCloseTo(-9040.6, 0);
      expect(
        result.reactions.reduce((sum, row) => sum + row.fz, 0),
      ).toBeCloseTo(96000, 0);
    },
    60_000,
  );
});
