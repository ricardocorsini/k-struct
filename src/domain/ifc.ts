import {
  createProject,
  projectSchema,
  referenceErrors,
  type Project,
  type Member,
  type SurfacePanel,
  type Material,
  type Section,
} from "./model";
import {
  add,
  subtract,
  scale,
  dot,
  cross,
  length,
  distance,
  beamAxes,
  type Point3,
} from "./geometry";
import { panelGeometry } from "./surfacePanel";
import { geometryErrors } from "./sections";
import {
  readStep,
  stepString,
  type StepValue as V,
  type StepEntity as E,
} from "./ifcStep";

export type IfcReport = {
  entity: number | string;
  type: string;
  globalId?: string;
  target?: string;
  state: "importado" | "atualizado" | "inalterado" | "ignorado" | "erro";
  reason: string;
};
export type IfcPreview = {
  project: Project;
  report: IfcReport[];
  errors: string[];
  changes: number;
};
const num = (v: V): number => {
  if (typeof v !== "number" || !Number.isFinite(v))
    throw Error("Esperado número finito.");
  return v;
};
const str = (v: V): string => {
  if (typeof v !== "string") throw Error("Esperado texto.");
  return v;
};
const array = (v: V): V[] => {
  if (!Array.isArray(v)) throw Error("Esperada lista.");
  return v;
};
const unit = (p: Point3) => {
  const n = length(p);
  if (n < 1e-12) throw Error("Direção nula.");
  return scale(p, 1 / n);
};
const identity = {
  o: { x: 0, y: 0, z: 0 },
  x: { x: 1, y: 0, z: 0 },
  y: { x: 0, y: 1, z: 0 },
  z: { x: 0, y: 0, z: 1 },
};
type Frame = typeof identity;
const transform = (p: Point3, f: Frame) =>
  add(f.o, add(scale(f.x, p.x), add(scale(f.y, p.y), scale(f.z, p.z))));
const rotate = (p: Point3, f: Frame) => subtract(transform(p, f), f.o);
const key = (prefix: string, guid: string) =>
  `ifc_${prefix}_${Array.from(guid, (c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("")}`;
const validGuid = (v: string) => /^[0-3][0-9A-Za-z_$]{21}$/.test(v);
function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object")
    return (
      "{" +
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => JSON.stringify(k) + ":" + canonical(v))
        .join(",") +
      "}"
    );
  return JSON.stringify(value);
}
const name = (v: V, fallback: string) =>
  typeof v === "string" && v.trim() ? v.slice(0, 120) : fallback;

/** No project mutation: callers apply the returned candidate in one history edit. */
export async function inspectIfc(
  source: string,
  original: Project = createProject("spatial"),
): Promise<IfcPreview> {
  const report: IfcReport[] = [];
  const errors: string[] = [];
  let changes = 0;
  const p = structuredClone(original);
  try {
    const entities = readStep(source);
    const all = [...entities.values()];
    for (const [type, limit] of [
      ["IFCSTRUCTURALPOINTCONNECTION", 1000],
      ["IFCSTRUCTURALCURVEMEMBER", 1000],
      ["IFCSTRUCTURALSURFACEMEMBER", 2],
      ["IFCMATERIAL", 100],
    ] as const)
      if (all.filter((e) => e.type === type).length > limit)
        throw Error(`${type}: limite de ${limit} objetos excedido.`);
    const get = (v: V, type?: string): E => {
      if (!v || typeof v !== "object" || Array.isArray(v) || !("ref" in v))
        throw Error("Esperada referência STEP.");
      const e = entities.get(v.ref)!;
      if (type && e.type !== type)
        throw Error(`Esperado ${type}, recebido ${e.type}.`);
      return e;
    };
    const roots = all.filter((e) => e.type === "IFCPROJECT");
    if (roots.length !== 1) throw Error("Exige exatamente um IfcProject.");
    const root = roots[0];
    const rootGuid = str(root.values[0]);
    if (!validGuid(rootGuid)) throw Error("GlobalId do projeto inválido.");
    const units = get(root.values[8], "IFCUNITASSIGNMENT");
    const lengths = array(units.values[0])
      .map((v) => get(v))
      .filter((e) => e.values[1] === ".LENGTHUNIT.");
    if (lengths.length !== 1)
      throw Error("Declare uma única unidade de comprimento.");
    const lu = lengths[0];
    if (lu.type !== "IFCSIUNIT" || lu.values[3] !== ".METRE.")
      throw Error("Comprimento: somente IfcSIUnit METRE e prefixos SI.");
    const prefixes: Record<string, number> = {
      ".MILLI.": 0.001,
      ".CENTI.": 0.01,
      ".DECI.": 0.1,
      ".KILO.": 1000,
    };
    const factor = lu.values[2] === null ? 1 : prefixes[str(lu.values[2])];
    if (!factor) throw Error("Prefixo de comprimento fora do subconjunto.");
    const vector = (v: V, type = "IFCCARTESIANPOINT") => {
      const a = array(get(v, type).values[0]).map(num);
      if (a.length < 2 || a.length > 3)
        throw Error("Ponto/direção exige 2 ou 3 coordenadas.");
      return { x: a[0], y: a[1], z: a[2] ?? 0 };
    };
    const axis = (v: V): Frame => {
      const e = get(v);
      if (e.type !== "IFCAXIS2PLACEMENT3D" && e.type !== "IFCAXIS2PLACEMENT2D")
        throw Error("Posicionamento fora do subconjunto.");
      const o = scale(vector(e.values[0]), factor);
      const z =
        e.type === "IFCAXIS2PLACEMENT3D" && e.values[1]
          ? unit(vector(e.values[1], "IFCDIRECTION"))
          : identity.z;
      const ref = e.values[e.type === "IFCAXIS2PLACEMENT3D" ? 2 : 1];
      const rawX = ref ? unit(vector(ref, "IFCDIRECTION")) : identity.x;
      const x = unit(subtract(rawX, scale(z, dot(rawX, z))));
      return { o, x, y: cross(z, x), z };
    };
    const place = (v: V, visited = new Set<number>()): Frame => {
      if (v === null) return identity;
      const e = get(v, "IFCLOCALPLACEMENT");
      if (visited.has(e.id) || visited.size >= 64)
        throw Error("Ciclo/profundidade excessiva nos posicionamentos.");
      const next = new Set(visited).add(e.id),
        a = axis(e.values[1]),
        parent = place(e.values[0], next);
      return {
        o: transform(a.o, parent),
        x: rotate(a.x, parent),
        y: rotate(a.y, parent),
        z: rotate(a.z, parent),
      };
    };
    const item = (e: E, expected: string) => {
      const reps = array(
        get(e.values[6], "IFCPRODUCTDEFINITIONSHAPE").values[2],
      ).map((v) => get(v, "IFCSHAPEREPRESENTATION"));
      const refs = reps.filter((r) => r.values[1] === "Reference");
      if (refs.length !== 1)
        throw Error("Exige uma representação analítica Reference.");
      const rep = refs[0],
        ctx = get(rep.values[0], "IFCGEOMETRICREPRESENTATIONCONTEXT");
      const world = axis(ctx.values[4]);
      const f = place(e.values[5]);
      const combined = {
        o: transform(f.o, world),
        x: rotate(f.x, world),
        y: rotate(f.y, world),
        z: rotate(f.z, world),
      };
      const items = array(rep.values[3]);
      if (items.length !== 1) throw Error("Exige um item de representação.");
      const shape = get(items[0]);
      if (shape.type !== expected)
        throw Error(`Geometria ${shape.type} fora do subconjunto ${expected}.`);
      return {
        shape,
        frame: combined,
        point: (v: V) => transform(scale(vector(v), factor), combined),
      };
    };
    const links = (p.ifcOrigins ??= []);
    if (!links.some((link) => link.kind === "project"))
      links.push({ kind: "project", id: p.id, globalId: rootGuid });
    const seen = new Set<string>([rootGuid]);
    const generated = new Map<
      string,
      { kind: "node" | "member" | "surfacePanel"; id: string }
    >();
    for (const [kind, rows] of [
      ["node", original.nodes],
      ["member", original.members],
      ["surfacePanel", original.surfacePanels ?? []],
    ] as const)
      for (const row of rows)
        generated.set(await ifcGuid(original.id + "/" + kind + "/" + row.id), {
          kind,
          id: row.id,
        });
    function identityFor(e: E, kind: "node" | "member" | "surfacePanel") {
      const guid = str(e.values[0]);
      if (!validGuid(guid) || seen.has(guid))
        throw Error("GlobalId inválido ou repetido.");
      seen.add(guid);
      const existing =
        links.find((l) => l.globalId === guid) ?? generated.get(guid);
      if (existing && existing.kind !== kind)
        throw Error("GlobalId já associado a outro tipo no projeto.");
      const id = existing?.id ?? key(kind, guid);
      if (!links.some((l) => l.globalId === guid))
        links.push({ kind, id, globalId: guid });
      return { id, guid };
    }
    function put<T extends { id: string }>(rows: T[], value: T) {
      const i = rows.findIndex((r) => r.id === value.id);
      if (i < 0) {
        rows.push(value);
        changes++;
        return "importado" as const;
      }
      if (canonical(rows[i]) === canonical(value)) return "inalterado" as const;
      rows[i] = value;
      changes++;
      return "atualizado" as const;
    }
    const material = (e: E): { mat: Material; profile?: E } => {
      const assoc = all.filter(
        (r) =>
          r.type === "IFCRELASSOCIATESMATERIAL" &&
          array(r.values[4]).some((v) => get(v).id === e.id),
      );
      if (assoc.length !== 1) throw Error("Exige uma associação de material.");
      let target = get(assoc[0].values[5]);
      let profile: E | undefined;
      if (target.type === "IFCMATERIALPROFILESETUSAGE") {
        if (target.values[2] !== null && num(target.values[2]) !== 0)
          throw Error("Offset de perfil fora do subconjunto.");
        target = get(target.values[0]);
      }
      if (target.type === "IFCMATERIALPROFILESET") {
        const list = array(target.values[2]);
        if (list.length !== 1) throw Error("Exige perfil homogêneo único.");
        const mp = get(list[0], "IFCMATERIALPROFILE");
        profile = get(mp.values[3]);
        target = get(mp.values[2]);
      }
      if (target.type !== "IFCMATERIAL")
        throw Error("Material composto fora do subconjunto.");
      const props = all
        .filter(
          (r) =>
            r.type === "IFCMATERIALPROPERTIES" &&
            get(r.values[3]).id === target.id,
        )
        .flatMap((r) =>
          array(r.values[2]).map((v) => get(v, "IFCPROPERTYSINGLEVALUE")),
        );
      const property = (label: string) => {
        const matching = props.filter((r) => r.values[0] === label);
        if (matching.length > 1)
          throw Error(`Material com propriedades ${label} duplicadas.`);
        const property = matching[0];
        if (!property)
          throw Error(`Material sem ${label}; não assumir valor mecânico.`);
        const v = property.values[2];
        if (!v || typeof v !== "object" || Array.isArray(v) || !("values" in v))
          throw Error("Propriedade material inválida.");
        return num(v.values[0]);
      };
      const mat: Material = {
        id: key("mat", rootGuid) + "_" + target.id,
        name: name(target.values[0], "Material IFC"),
        E: property("E_Pa"),
        nu: property("Nu"),
        density: property("Density_kg_m3"),
        alpha: property("Alpha_1_K"),
      };
      put(p.materials, mat);
      return { mat, profile };
    };
    const vertex = (v: V, point: (v: V) => Point3) =>
      point(get(v, "IFCVERTEXPOINT").values[0]);
    const connections = new Map<number, string>();
    for (const e of all.filter(
      (e) => e.type === "IFCSTRUCTURALPOINTCONNECTION",
    )) {
      try {
        const { id, guid } = identityFor(e, "node");
        const { shape, point } = item(e, "IFCVERTEXPOINT");
        if (e.values[7] !== null || e.values[8] !== null)
          throw Error(
            "Condições de apoio IFC fora deste intercâmbio geométrico.",
          );
        const xyz = point(shape.values[0]);
        const old = p.nodes.find((n) => n.id === id);
        const node = {
          ...(old ?? {
            restraints: {
              ux: false,
              uy: false,
              uz: false,
              rx: false,
              ry: false,
              rz: false,
            },
          }),
          id,
          name: name(e.values[2], id),
          ...xyz,
        };
        const state = put(p.nodes, node);
        connections.set(e.id, id);
        report.push({
          entity: e.id,
          type: e.type,
          globalId: guid,
          target: id,
          state,
          reason: "Ponto analítico e coordenadas globais em m.",
        });
      } catch (error) {
        report.push({
          entity: e.id,
          type: e.type,
          state: "erro",
          reason: String(error),
        });
      }
    }
    for (const e of all.filter((e) =>
      ["IFCSTRUCTURALCURVEMEMBER", "IFCSTRUCTURALSURFACEMEMBER"].includes(
        e.type,
      ),
    )) {
      try {
        const kind =
          e.type === "IFCSTRUCTURALCURVEMEMBER" ? "member" : "surfacePanel";
        const { id, guid } = identityFor(e, kind);
        const { mat, profile } = material(e);
        let state: IfcReport["state"];
        if (kind === "member") {
          if (str(e.values[7]) !== ".RIGID_JOINED_MEMBER.")
            throw Error("Tipo de barra fora do subconjunto.");
          const { shape, point, frame } = item(e, "IFCEDGECURVE");
          const endpoints = [
            vertex(shape.values[0], point),
            vertex(shape.values[1], point),
          ];
          const curve = get(shape.values[2], "IFCPOLYLINE");
          const curvePoints = array(curve.values[0]).map(point);
          if (
            shape.values[3] !== ".T." ||
            curvePoints.length !== 2 ||
            curvePoints.some((v, i) => distance(v, endpoints[i]) > 1e-6)
          )
            throw Error(
              "Curva deve ser um segmento reto, com sentido e extremos coincidentes com a aresta.",
            );
          const relations = all.filter(
            (r) =>
              r.type === "IFCRELCONNECTSSTRUCTURALMEMBER" &&
              get(r.values[4]).id === e.id,
          );
          if (relations.length !== 2)
            throw Error("A barra exige duas conexões pontuais explícitas.");
          if (relations.some((r) => r.values.slice(6).some((v) => v !== null)))
            throw Error(
              "Vínculos/condições de conexão IFC fora do subconjunto geométrico.",
            );
          const ends = endpoints.map((xyz) => {
            const matches = relations
              .map((r) => connections.get(get(r.values[5]).id))
              .filter((n): n is string => !!n)
              .filter(
                (n) => distance(p.nodes.find((v) => v.id === n)!, xyz) < 1e-6,
              );
            if (matches.length !== 1)
              throw Error("Conectividade da barra diverge da geometria.");
            return matches[0];
          });
          if (
            ends[0] === ends[1] ||
            distance(...(endpoints as [Point3, Point3])) < 1e-6
          )
            throw Error("Barra de comprimento nulo.");
          if (!profile) throw Error("Barra sem perfil analítico.");
          if (profile.values[0] !== ".AREA." || profile.values[2] !== null)
            throw Error(
              "Perfil deve ser AREA e centrado, sem posicionamento adicional.",
            );
          let geometry: Section;
          const base = {
            id: key("sec", guid),
            name: name(profile.values[1], "Seção IFC"),
            materialId: mat.id,
          };
          if (profile.type === "IFCRECTANGLEPROFILEDEF")
            geometry = {
              ...base,
              shape: "rectangle",
              width: num(profile.values[3]) * factor,
              height: num(profile.values[4]) * factor,
            };
          else if (profile.type === "IFCCIRCLEPROFILEDEF")
            geometry = {
              ...base,
              shape: "circle",
              diameter: 2 * num(profile.values[3]) * factor,
            };
          else if (profile.type === "IFCCIRCLEHOLLOWPROFILEDEF")
            geometry = {
              ...base,
              shape: "tube",
              outerDiameter: 2 * num(profile.values[3]) * factor,
              thickness: num(profile.values[4]) * factor,
            };
          else if (
            profile.type === "IFCISHAPEPROFILEDEF" &&
            profile.values.slice(7).every((v) => v === null || v === 0)
          )
            geometry = {
              ...base,
              shape: "i",
              width: num(profile.values[3]) * factor,
              height: num(profile.values[4]) * factor,
              webThickness: num(profile.values[5]) * factor,
              flangeThickness: num(profile.values[6]) * factor,
            };
          else throw Error("Perfil fora do subconjunto sem arredondamentos.");
          if (Object.keys(geometryErrors(geometry)).length)
            throw Error("Dimensões do perfil inválidas.");
          put(p.sections, geometry);
          const axes = beamAxes(endpoints[0], endpoints[1], 0);
          const z = unit(rotate(vector(e.values[8], "IFCDIRECTION"), frame));
          if (Math.abs(dot(z, axes[0])) > 1e-8)
            throw Error("Eixo local da seção não perpendicular à barra.");
          const roll =
            (Math.atan2(-dot(z, axes[1]), dot(z, axes[2])) * 180) / Math.PI;
          const old = p.members.find((m) => m.id === id);
          const m: Member = {
            ...old,
            id,
            name: name(e.values[2], id),
            start: ends[0],
            end: ends[1],
            sectionId: geometry.id,
            roll,
          };
          state = put(p.members, m);
        } else {
          const types: Record<string, SurfacePanel["kind"]> = {
            ".SHELL.": "shell",
            ".MEMBRANE_ELEMENT.": "membrane",
            ".BENDING_ELEMENT.": "plate",
          };
          const panelKind = types[str(e.values[7])];
          if (!panelKind)
            throw Error("Tipo de superfície fora do subconjunto.");
          const { shape, point } = item(e, "IFCFACESURFACE");
          const bounds = array(shape.values[0]);
          if (bounds.length !== 1 || shape.values[2] !== ".T.")
            throw Error(
              "Superfície com abertura/orientação invertida fora do subconjunto.",
            );
          const bound = get(bounds[0], "IFCFACEOUTERBOUND");
          if (bound.values[1] !== ".T.")
            throw Error("Contorno invertido fora do subconjunto.");
          const loop = get(bound.values[0], "IFCPOLYLOOP");
          const pts = array(loop.values[0]).map(point);
          if (pts.length !== 4)
            throw Error("Somente paralelogramos sem aberturas.");
          if (distance(add(pts[0], subtract(pts[2], pts[1])), pts[3]) > 1e-6)
            throw Error("Superfície não é um paralelogramo.");
          const plane = get(shape.values[1], "IFCPLANE");
          const local = axis(plane.values[0]);
          const normal = unit(
            cross(subtract(pts[1], pts[0]), subtract(pts[3], pts[0])),
          );
          const { frame } = item(e, "IFCFACESURFACE");
          if (
            dot(rotate(local.z, frame), normal) < 1 - 1e-8 ||
            pts.some(
              (v) =>
                Math.abs(dot(subtract(v, transform(local.o, frame)), normal)) >
                1e-6,
            )
          )
            throw Error("Plano/normal diverge do contorno.");
          const old = p.surfacePanels?.find((v) => v.id === id);
          const panel: SurfacePanel = {
            ...old,
            id,
            name: name(e.values[2], id),
            kind: panelKind,
            materialId: mat.id,
            a: pts[0],
            b: pts[1],
            d: pts[3],
            thickness: num(e.values[8]) * factor,
            nu: old?.nu ?? 4,
            nv: old?.nv ?? 4,
            fixed: old?.fixed ?? [],
          };
          panelGeometry(panel);
          state = put((p.surfacePanels ??= []), panel);
        }
        report.push({
          entity: e.id,
          type: e.type,
          globalId: guid,
          target: id,
          state,
          reason:
            "Geometria analítica, material, perfil/espessura e eixos. Cargas e vínculos mecânicos não são transferidos.",
        });
      } catch (error) {
        report.push({
          entity: e.id,
          type: e.type,
          state: "erro",
          reason: String(error),
        });
      }
    }
    const supported = new Set([
      "IFCSTRUCTURALPOINTCONNECTION",
      "IFCSTRUCTURALCURVEMEMBER",
      "IFCSTRUCTURALSURFACEMEMBER",
    ]);
    for (const e of all)
      if (
        !supported.has(e.type) &&
        (e.type.startsWith("IFCSTRUCTURAL") ||
          /^IFC(BEAM|COLUMN|SLAB|WALL|MEMBER|BUILDINGELEMENTPROXY)$/.test(
            e.type,
          ))
      )
        report.push({
          entity: e.id,
          type: e.type,
          state: "ignorado",
          reason:
            "Entidade fora do subconjunto. Elementos somente físicos não viram barras/painéis automaticamente.",
        });
    errors.push(
      ...report
        .filter((r) => r.state === "erro")
        .map((r) => `#${r.entity}: ${r.reason}`),
    );
    if (!report.some((r) => r.state !== "ignorado" && r.state !== "erro"))
      errors.push("Nenhum objeto analítico suportado foi encontrado.");
    p.mode = "spatial";
    const parsed = projectSchema.safeParse(p);
    if (!parsed.success)
      errors.push(
        "O resultado excede os limites ou contém propriedades inválidas do projeto.",
      );
    else errors.push(...referenceErrors(p));
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  }
  return {
    project: errors.length ? structuredClone(original) : p,
    report,
    errors,
    changes: errors.length ? 0 : changes,
  };
}

/** IFC compressed GUID, deterministic for a project/object pair. */
export async function ifcGuid(text: string) {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
  );
  let n = 0n;
  for (const byte of digest.slice(0, 16)) n = (n << 8n) | BigInt(byte);
  const alphabet =
    "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";
  let out = "";
  for (let i = 0; i < 22; i++) {
    out = alphabet[Number(n & 63n)] + out;
    n >>= 6n;
  }
  return out;
}

export async function exportIfc(
  p: Project,
): Promise<{ text: string; report: IfcReport[] }> {
  projectSchema.parse(p);
  const broken = referenceErrors(p);
  if (broken.length) throw Error(broken.join("\n"));
  const lines: string[] = [];
  const report: IfcReport[] = [];
  let sequence = 0;
  const addEntity = (type: string, args: string) => {
    const ref = "#" + ++sequence;
    lines.push(`${ref}=${type}(${args});`);
    return ref;
  };
  const real = (n: number) => {
    if (!Number.isFinite(n)) throw Error("Valor IFC não finito.");
    const s = String(n);
    return /[.eE]/.test(s) ? s : s + ".";
  };
  const point = (v: Point3) =>
    addEntity("IFCCARTESIANPOINT", `(${real(v.x)},${real(v.y)},${real(v.z)})`);
  const dir = (v: Point3) =>
    addEntity("IFCDIRECTION", `(${real(v.x)},${real(v.y)},${real(v.z)})`);
  const axis = (o: Point3, z: Point3 = identity.z, x: Point3 = identity.x) =>
    addEntity("IFCAXIS2PLACEMENT3D", `${point(o)},${dir(z)},${dir(x)}`);
  const origin = axis(identity.o),
    placement = addEntity("IFCLOCALPLACEMENT", `$,${origin}`);
  const context = addEntity(
    "IFCGEOMETRICREPRESENTATIONCONTEXT",
    `$,'Model',3,0.000001,${origin},$`,
  );
  const metre = addEntity("IFCSIUNIT", "*,.LENGTHUNIT.,$,.METRE.");
  const units = addEntity("IFCUNITASSIGNMENT", `(${metre})`);
  const usedGuids = new Set<string>();
  async function guid(kind: string, id: string) {
    const g =
      p.ifcOrigins?.find((x) => x.kind === kind && x.id === id)?.globalId ??
      (await ifcGuid(p.id + "/" + kind + "/" + id));
    if (usedGuids.has(g)) throw Error("GlobalId IFC duplicado no projeto.");
    usedGuids.add(g);
    return stepString(g);
  }
  const root = addEntity(
    "IFCPROJECT",
    `${await guid("project", p.id)},$,${stepString(p.name)},$,$,$,$,(${context}),${units}`,
  );
  const model = addEntity(
    "IFCSTRUCTURALANALYSISMODEL",
    `${await guid("model", p.id)},$,'KStruct',$,$,.LOADING_3D.,$,$,$,${placement}`,
  );
  addEntity(
    "IFCRELDECLARES",
    `${await guid("declares", p.id)},$,$,$,${root},(${model})`,
  );
  const shape = (type: string, item: string) => {
    const rep = addEntity(
      "IFCSHAPEREPRESENTATION",
      `${context},'Reference','${type}',(${item})`,
    );
    return addEntity("IFCPRODUCTDEFINITIONSHAPE", `$,$,(${rep})`);
  };
  const mats = new Map<string, string>();
  for (const mat of p.materials) {
    const ref = addEntity("IFCMATERIAL", `${stepString(mat.name)},$,$`);
    mats.set(mat.id, ref);
    const props = [
      ["E_Pa", mat.E],
      ["Nu", mat.nu],
      ["Density_kg_m3", mat.density],
      ["Alpha_1_K", mat.alpha],
    ].map(([label, value]) =>
      addEntity(
        "IFCPROPERTYSINGLEVALUE",
        `${stepString(String(label))},$,IFCREAL(${real(Number(value))}),$`,
      ),
    );
    addEntity(
      "IFCMATERIALPROPERTIES",
      `'KStruct_SI',$,(${props.join(",")}),${ref}`,
    );
  }
  const vertices = new Map<string, string>(),
    nodes = new Map<string, string>(),
    objects: string[] = [];
  for (const n of p.nodes) {
    const vertex = addEntity("IFCVERTEXPOINT", point(n));
    vertices.set(n.id, vertex);
    const obj = addEntity(
      "IFCSTRUCTURALPOINTCONNECTION",
      `${await guid("node", n.id)},$,${stepString(n.name)},$,$,${placement},${shape("Vertex", vertex)},$,$`,
    );
    nodes.set(n.id, obj);
    objects.push(obj);
    report.push({
      entity: obj,
      type: "IFCSTRUCTURALPOINTCONNECTION",
      target: n.id,
      state: "importado",
      reason: "Coordenadas globais em m. Apoios/cargas não exportados.",
    });
  }
  for (const m of p.members) {
    if (
      m.offsets &&
      Object.values(m.offsets).some(
        (v) => v.rigidLength || length(v.eccentricity) > 1e-12,
      )
    )
      throw Error(
        `${m.name}: excentricidades/trechos rígidos fora do subconjunto IFC; exportação cancelada.`,
      );
    const s = p.sections.find((s) => s.id === m.sectionId)!;
    let profile: string;
    const title = stepString(s.name);
    if (s.shape === "rectangle")
      profile = addEntity(
        "IFCRECTANGLEPROFILEDEF",
        `.AREA.,${title},$,${real(s.width)},${real(s.height)}`,
      );
    else if (s.shape === "circle")
      profile = addEntity(
        "IFCCIRCLEPROFILEDEF",
        `.AREA.,${title},$,${real(s.diameter / 2)}`,
      );
    else if (s.shape === "tube")
      profile = addEntity(
        "IFCCIRCLEHOLLOWPROFILEDEF",
        `.AREA.,${title},$,${real(s.outerDiameter / 2)},${real(s.thickness)}`,
      );
    else
      profile = addEntity(
        "IFCISHAPEPROFILEDEF",
        `.AREA.,${title},$,${real(s.width)},${real(s.height)},${real(s.webThickness)},${real(s.flangeThickness)},$,$,$`,
      );
    const a = p.nodes.find((n) => n.id === m.start)!,
      b = p.nodes.find((n) => n.id === m.end)!;
    const line = addEntity("IFCPOLYLINE", `(${point(a)},${point(b)})`);
    const edge = addEntity(
      "IFCEDGECURVE",
      `${vertices.get(m.start)},${vertices.get(m.end)},${line},.T.`,
    );
    const z = beamAxes(a, b, m.roll, p.mode)[2];
    const obj = addEntity(
      "IFCSTRUCTURALCURVEMEMBER",
      `${await guid("member", m.id)},$,${stepString(m.name)},$,$,${placement},${shape("Edge", edge)},.RIGID_JOINED_MEMBER.,${dir(z)}`,
    );
    objects.push(obj);
    for (const [i, node] of [m.start, m.end].entries())
      addEntity(
        "IFCRELCONNECTSSTRUCTURALMEMBER",
        `${await guid("connect", m.id + "/" + i)},$,$,$,${obj},${nodes.get(node)},$,$,$,$`,
      );
    const mp = addEntity(
      "IFCMATERIALPROFILE",
      `${title},$,${mats.get(s.materialId)},${profile},$,$`,
    );
    const set = addEntity("IFCMATERIALPROFILESET", `${title},$,(${mp}),$`);
    addEntity(
      "IFCRELASSOCIATESMATERIAL",
      `${await guid("material", m.id)},$,$,$,(${obj}),${set}`,
    );
    report.push({
      entity: obj,
      type: "IFCSTRUCTURALCURVEMEMBER",
      target: m.id,
      state: "importado",
      reason:
        "Eixo, i/j, perfil centrado, material e eixo local z. Liberações, molas, cargas e modificadores de rigidez não exportados.",
    });
  }
  for (const panel of p.surfacePanels ?? []) {
    const g = panelGeometry(panel);
    const loop = addEntity(
      "IFCPOLYLOOP",
      `(${[panel.a, panel.b, g.corners.C, panel.d].map(point).join(",")})`,
    );
    const bound = addEntity("IFCFACEOUTERBOUND", `${loop},.T.`);
    const plane = addEntity("IFCPLANE", axis(panel.a, g.axes[2], g.axes[0]));
    const face = addEntity("IFCFACESURFACE", `(${bound}),${plane},.T.`);
    const types = {
      shell: "SHELL",
      membrane: "MEMBRANE_ELEMENT",
      plate: "BENDING_ELEMENT",
    };
    const obj = addEntity(
      "IFCSTRUCTURALSURFACEMEMBER",
      `${await guid("surfacePanel", panel.id)},$,${stepString(panel.name)},$,$,${placement},${shape("Face", face)},.${types[panel.kind]}.,${real(panel.thickness)}`,
    );
    objects.push(obj);
    addEntity(
      "IFCRELASSOCIATESMATERIAL",
      `${await guid("materialPanel", panel.id)},$,$,$,(${obj}),${mats.get(panel.materialId)}`,
    );
    report.push({
      entity: obj,
      type: "IFCSTRUCTURALSURFACEMEMBER",
      target: panel.id,
      state: "importado",
      reason:
        "Geometria, normal, espessura e material. Malha, apoios, cargas, orientação/rigidez direcionais não exportados.",
    });
  }
  if (objects.length)
    addEntity(
      "IFCRELASSIGNSTOGROUP",
      `${await guid("group", p.id)},$,$,$,(${objects.join(",")}),$,${model}`,
    );
  for (const slab of p.slabs)
    report.push({
      entity: slab.id,
      type: "Laje KStruct",
      target: slab.id,
      state: "ignorado",
      reason:
        "Lajes com aberturas/ligações não pertencem ao subconjunto inicial de painéis espaciais.",
    });
  for (const area of p.loadPanels ?? [])
    report.push({
      entity: area.id,
      type: "Painel de carga",
      target: area.id,
      state: "ignorado",
      reason:
        "Área de transferência sem rigidez: não exportada como superfície resistente.",
    });
  const text = `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('KStruct analytical geometry subset'),'2;1');\nFILE_NAME('kstruct.ifc','${new Date().toISOString().slice(0, 19)}',('KStruct'),('OpenStruct'),'KStruct','KStruct','');\nFILE_SCHEMA(('IFC4X3_ADD2'));\nENDSEC;\nDATA;\n${lines.join("\n")}\nENDSEC;\nEND-ISO-10303-21;\n`;
  return { text, report };
}
