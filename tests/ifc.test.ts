import { describe, expect, it } from "vitest";
import { readFile, writeFile } from "node:fs/promises";
import {
  createProject,
  beamExample,
  parseProject,
  serializeProject,
  type Member,
} from "../src/domain/model";
import { addMember } from "../src/domain/editing";
import { exportIfc, inspectIfc, ifcGuid } from "../src/domain/ifc";
import { readStep } from "../src/domain/ifcStep";
import { panelGeometry } from "../src/domain/surfacePanel";

function example() {
  const p = createProject("spatial");
  p.id = "example_ifc";
  p.name = "Intercâmbio original · aço";
  const m: Member = addMember(p, { x: 0, y: 0, z: 0 }, { x: 4, y: 0, z: 0 });
  m.roll = 30;
  p.nodes[0].id = "N1";
  p.nodes[1].id = "N2";
  m.start = "N1";
  m.end = "N2";
  m.id = "B1";
  p.surfacePanels = [
    {
      id: "panel",
      name: "Casca",
      kind: "shell",
      materialId: p.materials[0].id,
      a: { x: 0, y: 0, z: 0 },
      b: { x: 4, y: 0, z: 0 },
      d: { x: 0, y: 2, z: 0 },
      thickness: 0.12,
      nu: 4,
      nv: 4,
      fixed: [],
    },
  ];
  return p;
}
describe("KS-74 · IFC 4.3 ADD2", () => {
  it("converte os quatro perfis suportados e conserva os GlobalIds de projeto/objetos", async () => {
    for (const geometry of [
      { shape: "rectangle", width: 0.2, height: 0.4 },
      { shape: "circle", diameter: 0.3 },
      { shape: "tube", outerDiameter: 0.3, thickness: 0.01 },
      {
        shape: "i",
        width: 0.2,
        height: 0.4,
        webThickness: 0.008,
        flangeThickness: 0.012,
      },
    ] as const) {
      const p = example();
      p.sections[0] = {
        id: "rect",
        name: "Perfil",
        materialId: "steel",
        ...geometry,
      };
      const source = (await exportIfc(p)).text;
      const imported = await inspectIfc(source);
      expect(imported.errors).toEqual([]);
      const section = imported.project.sections.find(
        (s) => s.id === imported.project.members[0].sectionId,
      )!;
      expect(section).toMatchObject(geometry);
      const again = (await exportIfc(imported.project)).text;
      const ids = (text: string) =>
        [...readStep(text).values()]
          .filter((e) =>
            [
              "IFCPROJECT",
              "IFCSTRUCTURALPOINTCONNECTION",
              "IFCSTRUCTURALCURVEMEMBER",
              "IFCSTRUCTURALSURFACEMEMBER",
            ].includes(e.type),
          )
          .map((e) => e.values[0]);
      expect(ids(again)).toEqual(ids(source));
    }
  });
  it("preserva geometria, conectividade, propriedades, normal e IDs na ida e volta", async () => {
    const p = example(),
      exported = await exportIfc(p),
      before = serializeProject(p);
    if (process.env.GENERATE_IFC)
      await writeFile("examples/ifc/kstruct-analitico.ifc", exported.text);
    const imported = await inspectIfc(exported.text);
    expect(imported.errors).toEqual([]);
    const q = imported.project;
    expect(q.members).toHaveLength(1);
    expect(q.nodes).toHaveLength(2);
    expect(q.members[0].roll).toBeCloseTo(30);
    expect(q.nodes.map((n) => [n.x, n.y, n.z])).toEqual([
      [0, 0, 0],
      [4, 0, 0],
    ]);
    const s = q.sections.find((s) => s.id === q.members[0].sectionId)!;
    expect(s).toMatchObject({ shape: "rectangle", width: 0.15, height: 0.2 });
    expect(q.materials.find((m) => m.id === s.materialId)?.E).toBe(200e9);
    expect(q.surfacePanels![0].thickness).toBe(0.12);
    expect(panelGeometry(q.surfacePanels![0]).axes[2]).toEqual({
      x: 0,
      y: 0,
      z: 1,
    });
    const reopened = parseProject(serializeProject(q));
    const repeated = await inspectIfc(exported.text, reopened);
    expect(repeated.errors).toEqual([]);
    expect(repeated.changes).toBe(0);
    expect(repeated.project).toEqual(reopened);
    const reexported = await exportIfc(q);
    expect(
      [...readStep(reexported.text).values()]
        .filter((e) => e.type === "IFCSTRUCTURALCURVEMEMBER")
        .map((e) => e.values[0]),
    ).toEqual(
      [...readStep(exported.text).values()]
        .filter((e) => e.type === "IFCSTRUCTURALCURVEMEMBER")
        .map((e) => e.values[0]),
    );
    expect(serializeProject(p)).toBe(before);
  });
  it("importa milímetros e posicionamento local encadeado rotacionado", async () => {
    const source = await readFile(
      "examples/ifc/milimetros-rotacionado.ifc",
      "utf8",
    );
    const result = await inspectIfc(source);
    expect(result.errors).toEqual([]);
    expect(result.project.nodes[0]).toMatchObject({ x: 100, y: 200, z: 0 });
    expect(result.project.nodes[1]).toMatchObject({ x: 100, y: 204, z: 0 });
    const s = result.project.sections.find(
      (s) => s.id === result.project.members[0].sectionId,
    )!;
    expect(s).toMatchObject({ width: 0.15, height: 0.2 });
    expect(result.project.surfacePanels?.[0].thickness).toBe(0.12);
  });
  it("mantém o projeto original quando há referência quebrada e relata entidade fora do subconjunto", async () => {
    const p = example(),
      text = (await exportIfc(p)).text;
    const physical = text.replace(
      "ENDSEC;\nEND-ISO",
      "#9999=IFCBUILDINGELEMENTPROXY('0AAAAAAAAAAAAAAAAAAAAA',$,'Físico',$,$,$,$,$,.NOTDEFINED.);\nENDSEC;\nEND-ISO",
    );
    const preview = await inspectIfc(physical);
    expect(preview.errors).toEqual([]);
    expect(preview.report.find((r) => r.entity === 9999)).toMatchObject({
      state: "ignorado",
    });
    const broken = await inspectIfc(
      text.replace("IFCVERTEXPOINT(#", "IFCVERTEXPOINT(#999999"),
      p,
    );
    expect(broken.errors.join()).toContain("inexistente");
    expect(broken.project).toEqual(p);
    expect(broken.changes).toBe(0);
    const unsupported = await inspectIfc(
      text.replace("IFCEDGECURVE(", "IFCEDGE("),
      p,
    );
    expect(unsupported.errors.length).toBeGreaterThan(0);
    expect(unsupported.project).toEqual(p);
  });
  it("exportar para o mesmo projeto não duplica nós/barras; uma atualização mantém os apoios existentes", async () => {
    const p = beamExample();
    const text = (await exportIfc(p)).text;
    const imported = await inspectIfc(text, p);
    expect(imported.errors).toEqual([]);
    expect(imported.project.nodes).toHaveLength(2);
    expect(imported.project.members).toHaveLength(1);
    expect(imported.project.nodes[0].restraints).toEqual(p.nodes[0].restraints);
  });
  it("rejeita versão, ciclos e excesso de dados; diferencia área de transferência de painel resistente", async () => {
    const p = example();
    addMember(p, { x: 4, y: 0, z: 0 }, { x: 4, y: 2, z: 0 });
    addMember(p, { x: 4, y: 2, z: 0 }, { x: 0, y: 2, z: 0 });
    addMember(p, { x: 0, y: 2, z: 0 }, { x: 0, y: 0, z: 0 });
    p.loadPanels = [
      {
        id: "loadArea",
        name: "Área",
        a: p.nodes[0].id,
        b: p.nodes[1].id,
        d: p.nodes.find((n) => n.x === 0 && n.y === 2)!.id,
        distribution: "twoWay",
      },
    ];
    for (const point of [
      p.surfacePanels![0].a,
      p.surfacePanels![0].b,
      p.surfacePanels![0].d,
    ])
      point.z = 3;
    const withArea = await exportIfc(p);
    expect(withArea.report.find((r) => r.target === "loadArea")).toMatchObject({
      state: "ignorado",
    });
    expect(
      [...readStep(withArea.text).values()].filter(
        (e) => e.type === "IFCSTRUCTURALSURFACEMEMBER",
      ),
    ).toHaveLength(1);
    const other = example();
    const exported = await exportIfc(other);
    expect(
      (
        await inspectIfc(exported.text.replace("IFC4X3_ADD2", "IFC4"))
      ).errors.join(),
    ).toContain("IFC4X3_ADD2");
    expect(() => readStep("a".repeat(20_000_001))).toThrow("20 MB");
    const cycle = exported.text.replace(
      /(#\d+)=IFCLOCALPLACEMENT\(\$,/,
      "$1=IFCLOCALPLACEMENT($1,",
    );
    expect((await inspectIfc(cycle)).errors.join()).toContain("Ciclo");
    expect(await ifcGuid("same")).toBe(await ifcGuid("same"));
    expect(await ifcGuid("same")).toMatch(/^[0-3][0-9A-Za-z_$]{21}$/);
  });
});
