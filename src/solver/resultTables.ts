import { caseMotions, combinationMotions } from "../domain/prescribedMotions";
import type { AnalysisCase, Project, ResultCombination } from "../domain/model";
import type { AnalysisResult, StructuralResult, Displacement } from "./oofem";
import { hasElasticSupport, supportBasis } from "../domain/supports";
import {
  localReaction,
  localDisplacement,
  reactionColumns,
  displacementColumns,
} from "./nodalResults";
import {
  DEFAULT_UNITS,
  fromSI,
  unitLabel,
  type UnitPreferences,
} from "../units";
import {
  encodeCsv,
  forceColumns,
  forceQuantity,
  getForceLabel,
  reportsSectionSides,
  sectionSide,
  sectionPositions,
} from "../components/resultFormatting";
export type ResultView =
  | { kind: "case"; definition: AnalysisCase; result: AnalysisResult | null }
  | {
      kind: "combination";
      definition: ResultCombination;
      result: StructuralResult | null;
      problem: string;
    };

export const allMembersLabel = "Todas as barras";

function hasAmbiguousMemberNames(members: Project["members"]) {
  const labels = new Set([allMembersLabel]);
  for (const { name } of members) {
    const label = name.trim().replace(/\s+/g, " ").normalize("NFC");
    if (labels.has(label)) return true;
    labels.add(label);
  }
  return false;
}

export function buildResultTable(
  project: Project,
  tab: string,
  result: StructuralResult | null,
  forceMemberId = "",
  units: UnitPreferences = DEFAULT_UNITS,
  view?: ResultView,
) {
  const spatial = project.mode === "spatial";
  const modelMembers = new Map(project.members.map((m) => [m.id, m]));
  const nodes = new Map(project.nodes.map((node) => [node.id, node]));
  const includeMemberIds =
    tab === "forces" && hasAmbiguousMemberNames(project.members);
  const memberNames = new Map(
    project.members.map(({ id, name }) => [
      id,
      includeMemberIds ? `[${id}] ${name}` : name,
    ]),
  );
  let rows: (string | number)[][] = [],
    headers: string[] = [];
  if (tab === "reactions") {
    const keys = reactionColumns[project.mode];
    const hasLocal = (result?.reactions ?? []).some(
      ({ nodeId }) => nodes.get(nodeId)?.supportFrame,
    );
    const quantity = (key: (typeof keys)[number]) =>
      key.startsWith("f") ? "force" : "moment";
    const componentHeaders = (frame: "global" | "local") =>
      keys.map((key) => {
        const [kind, axis] = key.toUpperCase();
        return `${kind === "F" ? "R" : "M"}${axis} ${frame} (${unitLabel(quantity(key), units)})`;
      });
    headers = ["Nó", ...componentHeaders("global")];
    if (hasLocal)
      headers.push(...componentHeaders("local"), "Referencial do apoio");
    rows = (result?.reactions ?? []).map((r) => {
      const row: (string | number)[] = [
        nodes.get(r.nodeId)?.name ?? r.nodeId,
        ...keys.map((key) => fromSI(r[key], quantity(key), units)),
      ];
      if (hasLocal) {
        const node = nodes.get(r.nodeId)!;
        const local = localReaction(r, node);
        row.push(
          ...keys.map((key) => fromSI(local[key], quantity(key), units)),
          node.supportFrame ? "Local" : "Global",
        );
      }
      return row;
    });
  } else if (tab === "displacements") {
    const showImposed =
      !!view && project.loadPatterns.some((p) => p.prescribed?.length);
    const imposed =
      showImposed && result
        ? view.kind === "case"
          ? caseMotions(project, view.definition)
          : combinationMotions(project, view.definition)
        : undefined;
    const keys = displacementColumns[project.mode];
    const hasLocal = project.nodes.some(
      (node) => node.supportFrame && (showImposed || hasElasticSupport(node)),
    );
    const values = (d: Displacement) => [
      ...[d.ux, ...(spatial ? [d.uy] : []), d.uz].map((value) =>
        fromSI(value, "displacement", units),
      ),
      ...(spatial ? [d.rx, d.ry, d.rz] : [d.ry]).map((value) => value * 1000),
    ];
    const displacement = unitLabel("displacement", units);
    const components = (suffix = "") => [
      ...["UX", ...(spatial ? ["UY"] : []), "UZ"].map(
        (label) => `${label}${suffix} (${displacement})`,
      ),
      ...(spatial ? ["RX", "RY", "RZ"] : ["RY"]).map(
        (label) => `${label}${suffix} (mrad)`,
      ),
    ];
    const localColumns = hasLocal
      ? [
          ...components(showImposed ? " calculado local" : " local"),
          "Referencial do apoio",
        ]
      : [];
    headers = [
      "Nó / estação",
      ...components(
        showImposed
          ? " calculado global"
          : hasLocal || project.nodes.some((n) => n.foundation)
            ? " global"
            : "",
      ),
      ...localColumns,
      ...(showImposed ? components(" imposto no apoio") : []),
    ];
    rows = [
      ...Object.entries(result?.displacements ?? {}).map(([id, d]) => {
        const node = nodes.get(id);
        const row: (string | number)[] = [node?.name ?? id, ...values(d)];
        if (hasLocal) {
          const frame = node?.supportFrame;
          row.push(
            ...values(localDisplacement(d, supportBasis(frame))),
            frame ? "Local" : "Global",
          );
        }
        if (showImposed)
          for (const key of keys) {
            const value = imposed?.get(id)?.[key] ?? 0;
            row.push(
              node?.restraints[key]
                ? key[0] === "u"
                  ? fromSI(value, "displacement", units)
                  : value * 1000
                : "",
            );
          }
        return row;
      }),
      ...Object.entries(result?.members ?? {}).flatMap(([id, stations]) =>
        stations
          .filter(
            (s) =>
              s.side !== "right" &&
              ((s.t > 0 && s.t < 1) || modelMembers.get(id)?.offsets),
          )
          .map((s) => [
            `${memberNames.get(id) ?? id} · ${s.t === 0 ? "face i" : s.t === 1 ? "face j" : `x/L ${s.t}`}`,
            ...values(s),
            ...localColumns.map(() => ""),
            ...(showImposed ? keys.map(() => "") : []),
          ]),
      ),
    ];
  } else if (tab === "forces") {
    const components = forceColumns[project.mode];
    const visible = project.members.filter(
      (m) => !forceMemberId || m.id === forceMemberId,
    );
    const includeSide = reportsSectionSides(project);
    const positions = sectionPositions(project, visible, units);
    headers = [
      "Barra",
      "x/L",
      ...components.map((key) => {
        const { symbol, unit } = getForceLabel(key, units);
        return `${symbol} (${unit})`;
      }),
      ...(includeSide ? ["Lado da seção", "ID da barra"] : []),
      ...positions.headers,
    ];
    rows = Object.entries(result?.members ?? {})
      .filter(([id]) => !forceMemberId || id === forceMemberId)
      .flatMap(([id, stations]) =>
        stations.map((s) => [
          memberNames.get(id) ?? id,
          s.t,
          ...components.map((key) => fromSI(s[key], forceQuantity(key), units)),
          ...(includeSide ? [sectionSide(s.side), id] : []),
          ...positions.values(id, s.t),
        ]),
      );
  }
  return { headers, rows, memberNames };
}

export function buildResultCsv(
  project: Project,
  view: ResultView,
  tab: string,
  forceMemberId = "",
  units: UnitPreferences = DEFAULT_UNITS,
) {
  const { headers, rows } = buildResultTable(
    project,
    tab,
    view.result,
    forceMemberId,
    units,
    view,
  );
  const { definition } = view;
  const combination = view.kind === "combination" ? view.definition : null;
  const sourceHeaders = combination
    ? ["Combinação", "ID da combinação", "Parcelas (ID do caso e fator)"]
    : ["Caso", "ID do caso"];
  const source = [definition.name, definition.id];
  if (combination) source.push(JSON.stringify(combination.factors));
  return encodeCsv([
    [...headers, ...sourceHeaders],
    ...rows.map((row) => [...row, ...source]),
  ]);
}
