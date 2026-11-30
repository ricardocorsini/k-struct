import {
  buildResultTable,
  buildResultCsv,
  allMembersLabel,
  type ResultView,
} from "../solver/resultTables";
export { buildResultTable, buildResultCsv } from "../solver/resultTables";
import { useState } from "react";
import { CheckCircle2, FileDown, History, Terminal } from "lucide-react";
import type { Project } from "../domain/model";
import type { AnalysisDiagnostic } from "../domain/diagnostics";
import { exportFile } from "../solver/desktop";
import { useUnits } from "./Units";
import {
  SectionConsultation,
  type SectionControls,
} from "./SectionConsultation";
import { formatResult, resultFractionDigits } from "./resultFormatting";

export default function Results({
  project,
  tab,
  onTab,
  controls,
  forceMemberId,
  onForceMemberChange,
  view,
  message,
  running,
  cancelling,
  openRunHistory,
  diagnostics = [],
  diagnosticsNavigable = false,
  onInspectDiagnostic,
}: {
  project: Project;
  tab: string;
  onTab: (tab: string) => void;
  controls: SectionControls | null;
  forceMemberId: string;
  onForceMemberChange: (id: string) => void;
  view: ResultView;
  message: string;
  running: boolean;
  cancelling: boolean;
  openRunHistory?: () => void;
  diagnostics?: AnalysisDiagnostic[];
  diagnosticsNavigable?: boolean;
  onInspectDiagnostic?: (diagnostic: AnalysisDiagnostic) => void;
}) {
  const { units } = useUnits();
  const [exportError, setExportError] = useState("");
  const { definition, result } = view;
  const caseOutput = view.kind === "case" ? view.result : null;
  const combination = view.kind === "combination" ? view.definition : null;
  const caseNames = new Map(
    project.analysisCases.map(({ id, name }) => [id, name]),
  );
  const formula = combination?.factors
    .map(({ caseId, factor }, i) => {
      const sign = factor < 0 ? "− " : i ? "+ " : "";
      return `${sign}${String(Math.abs(factor)).replace(".", ",")} × ${caseNames.get(caseId) ?? caseId}`;
    })
    .join(" ");
  const logMessage =
    view.kind === "combination"
      ? `${definition.name}\n${formula}\n${view.problem || "Combinação disponível para consulta."}`
      : message;
  const download = (name: string, content: string, type = "text/plain") => {
    setExportError("");
    void exportFile(name, content, type).catch((e) =>
      setExportError(String(e)),
    );
  };
  const { headers, rows, memberNames } = buildResultTable(
    project,
    tab,
    result,
    forceMemberId,
    units,
    view,
  );
  return (
    <section className="results">
      <div className="results-heading">
        <div className="result-tabs">
          {[
            ["log", "Mensagens"],
            ["reactions", "Reações"],
            ["displacements", "Deslocamentos"],
            ["forces", "Esforços"],
            ["section", "Consultar seção"],
          ].map(([key, label]) => (
            <button
              key={key}
              className={tab === key ? "active" : ""}
              onClick={() => onTab(key)}
            >
              {key === "log" && <Terminal size={13} />} {label}
            </button>
          ))}
        </div>
        <div className="result-actions">
          {tab === "forces" && (
            <label>
              Barra
              <select
                aria-label="Barra em Esforços"
                value={forceMemberId}
                onChange={(event) => onForceMemberChange(event.target.value)}
              >
                <option value="">{allMembersLabel}</option>
                {project.members.map(({ id }) => (
                  <option key={id} value={id}>
                    {memberNames.get(id)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {openRunHistory && tab === "log" && (
            <button onClick={openRunHistory}>
              <History size={13} />
              Registros do OOFEM
            </button>
          )}
          {result && (
            <>
              <span
                className="result-case-name"
                title={formula ?? definition.name}
              >
                {definition.name}
              </span>
              <span>
                <CheckCircle2 size={13} />{" "}
                {caseOutput?.solver ?? "Combinação linear"}
              </span>
              {caseOutput && (
                <button
                  title="Baixar saída original do OOFEM"
                  onClick={() =>
                    download(
                      `oofem-${caseOutput.caseId}.out`,
                      caseOutput.rawOutput,
                    )
                  }
                >
                  Saída OOFEM
                </button>
              )}
              {tab !== "log" && tab !== "section" && (
                <button
                  onClick={() => {
                    download(
                      `kstruct-${combination ? "combinacao-" : ""}${definition.id}-${tab}.csv`,
                      buildResultCsv(project, view, tab, forceMemberId, units),
                      "text/csv",
                    );
                  }}
                >
                  <FileDown size={13} />
                  CSV
                </button>
              )}
            </>
          )}
        </div>
      </div>
      {tab === "section" && controls ? (
        <SectionConsultation project={project} controls={controls} />
      ) : (
        <div className="results-body">
          {exportError && (
            <p className="help" role="alert">
              {exportError}
            </p>
          )}
          {tab === "log" ? (
            <>
              <div className="message-log">
                <span className={running ? "working" : "log-dot"} />
                <pre role="status">
                  {cancelling
                    ? "Cancelando execução do OOFEM…"
                    : running
                      ? "OOFEM em execução…"
                      : logMessage}
                </pre>
              </div>
              {diagnostics.length > 0 && (
                <div className="analysis-diagnostics" aria-label="Diagnósticos">
                  {diagnostics.map((diagnostic) => (
                    <article key={diagnostic.id}>
                      <strong>
                        {diagnostic.severity === "erro" ? "Erro" : "Aviso"} ·{" "}
                        {diagnostic.stage}
                      </strong>
                      <p>{diagnostic.message}</p>
                      <p>{diagnostic.action}</p>
                      {diagnostic.objects.length > 0 &&
                        diagnosticsNavigable && (
                          <button
                            type="button"
                            onClick={() => onInspectDiagnostic?.(diagnostic)}
                          >
                            Inspecionar {diagnostic.objects.length} objeto(s)
                          </button>
                        )}
                      {diagnostic.objects.length > 0 &&
                        !diagnosticsNavigable && (
                          <small>
                            Este diagnóstico pertence a uma revisão anterior do
                            modelo.
                          </small>
                        )}
                    </article>
                  ))}
                </div>
              )}
            </>
          ) : !result && view.kind === "combination" ? (
            <div className="no-results">{view.problem.replace("\n", " ")}</div>
          ) : !result ? (
            <div className="no-results">
              Execute uma análise para consultar{" "}
              {tab === "forces" || tab === "section"
                ? "os esforços"
                : tab === "reactions"
                  ? "as reações"
                  : "os deslocamentos"}{" "}
              do caso <b>{definition.name}</b>.
            </div>
          ) : (
            <table>
              {(project.members.some((m) => m.offsets) ||
                (tab !== "forces" &&
                  project.nodes.some((n) => n.foundation))) && (
                <caption>
                  {tab === "forces"
                    ? "Esforços nos eixos locais. As coordenadas globais identificam a seção. x/L vai da face i (0) à face j (1) do trecho deformável."
                    : tab === "reactions"
                      ? "Ações dos apoios sobre a estrutura, com forças e momentos referidos ao nó."
                      : headers.includes("Referencial do apoio")
                        ? "Deslocamentos nos nós de lançamento e nas estações do trecho deformável. As colunas identificam o referencial."
                        : "Deslocamentos globais nos nós de lançamento e nas estações do trecho deformável."}
                </caption>
              )}
              <thead>
                <tr>
                  {headers.map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    {r.map((v, j) => (
                      <td key={j}>
                        {typeof v === "number"
                          ? formatResult(
                              v,
                              tab === "displacements" &&
                                headers[j].startsWith("U")
                                ? resultFractionDigits("displacement", units)
                                : 5,
                            )
                          : v}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
}
