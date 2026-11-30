import { useEffect, useRef, useState } from "react";
import { type Project, serializeProject } from "../domain/model";
import {
  inspectIfc,
  exportIfc,
  type IfcPreview,
  type IfcReport,
} from "../domain/ifc";
import { desktop, exportFile, readImportFile } from "../solver/desktop";

export function IfcDialog({
  project,
  apply,
  close,
}: {
  project: Project;
  apply: (p: Project) => string | null;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    file = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<IfcPreview | null>(null),
    [report, setReport] = useState<IfcReport[]>([]),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const version = useRef(0),
    snapshot = serializeProject(project);
  useEffect(() => {
    dialog.current?.showModal();
    return () => {
      version.current++;
    };
  }, []);
  useEffect(() => {
    setPreview(null);
    setReport([]);
    setBusy(false);
    version.current++;
  }, [snapshot]);
  async function inspect(text: string) {
    const task = ++version.current;
    setBusy(true);
    setPreview(null);
    setMessage("Conferindo IFC…");
    try {
      const result = await inspectIfc(text, project);
      if (task !== version.current) return;
      setPreview(result);
      setReport(result.report);
      setMessage(
        result.errors.length
          ? result.errors.join("\n")
          : `${result.changes} alterações propostas. Confira os objetos e os diagnósticos antes de aplicar.`,
      );
    } catch (e) {
      if (task === version.current) setMessage(String(e));
    } finally {
      if (task === version.current) setBusy(false);
    }
  }
  async function choose() {
    if (!desktop()) {
      file.current?.click();
      return;
    }
    setMessage("");
    try {
      const text = await readImportFile("IFC 4.3 ADD2", ["ifc"]);
      if (text !== null) await inspect(text);
    } catch (e) {
      setMessage(String(e));
    }
  }
  async function output() {
    setBusy(true);
    try {
      const result = await exportIfc(project);
      setReport(result.report);
      setMessage(
        (await exportFile("estrutura.ifc", result.text))
          ? "IFC exportado. Confira no relatório as propriedades que não foram transferidas."
          : "Exportação cancelada.",
      );
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="slab-sizing-dialog ifc-dialog"
      aria-label="Intercâmbio IFC"
      onCancel={close}
    >
      <header>
        <h2>Intercâmbio IFC 4.3 ADD2</h2>
        <button onClick={close} aria-label="Fechar intercâmbio IFC">
          ×
        </button>
      </header>
      <p>
        Barras analíticas retas e painéis resistentes em paralelogramo. Unidades
        convertidas para metros. Apoios, cargas, liberações e hipóteses de
        análise não são transferidos pelo IFC deste subconjunto.
      </p>
      <p>
        A importação usa o modo XYZ. Confira a estabilidade e os vínculos antes
        de analisar o modelo resultante.
      </p>
      <p>
        Elementos somente físicos e painéis que apenas distribuem carga não se
        tornam superfícies resistentes.
      </p>
      <div className="dialog-toolbar">
        <button disabled={busy} onClick={choose}>
          Selecionar IFC
        </button>
        <button disabled={busy} onClick={output}>
          Exportar IFC
        </button>
        <button
          disabled={busy || !report.length}
          onClick={() =>
            exportFile(
              "relatorio-ifc.json",
              JSON.stringify(report, null, 2),
              "application/json",
            ).catch((e) => setMessage(String(e)))
          }
        >
          Salvar relatório IFC
        </button>
      </div>
      <input
        ref={file}
        type="file"
        accept=".ifc"
        aria-label="Arquivo IFC"
        hidden
        onChange={async (e) => {
          const selected = e.target.files?.[0];
          e.target.value = "";
          if (selected) {
            if (selected.size > 20_000_000) {
              setMessage("IFC excede o limite de 20 MB.");
              return;
            }
            await inspect(await selected.text());
          }
        }}
      />
      <p role="status" style={{ whiteSpace: "pre-wrap" }}>
        {message}
      </p>
      {!!report.length && (
        <div className="ifc-report">
          <table>
            <caption>Prévia e relatório por entidade</caption>
            <thead>
              <tr>
                <th>Entidade</th>
                <th>Classe / GlobalId</th>
                <th>Destino</th>
                <th>Estado</th>
                <th>Motivo</th>
              </tr>
            </thead>
            <tbody>
              {report.map((r, i) => (
                <tr key={i}>
                  <td>{r.entity}</td>
                  <td>
                    {r.type}
                    <br />
                    {r.globalId}
                  </td>
                  <td>{r.target ?? "—"}</td>
                  <td>{r.state}</td>
                  <td>{r.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <footer>
        <button onClick={close}>Cancelar</button>
        <button
          className="primary"
          disabled={
            busy || !preview || !!preview.errors.length || !preview.changes
          }
          onClick={() => {
            if (preview) {
              const error = apply(preview.project);
              if (error) setMessage(error);
              else close();
            }
          }}
        >
          Aplicar importação IFC
        </button>
      </footer>
    </dialog>
  );
}
