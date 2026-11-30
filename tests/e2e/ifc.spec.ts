import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import {
  createProject,
  parseProject,
  serializeProject,
} from "../../src/domain/model";
import { readStep } from "../../src/domain/ifcStep";
async function saved(page: Page) {
  const wait = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Salvar projeto", exact: true })
    .click();
  return parseProject(await readFile((await (await wait).path())!, "utf8"));
}
test("IFC: prévia, cancelar, aplicar, desfazer/refazer, persistir e reimportar sem duplicatas", async ({
  page,
}) => {
  await page.goto("/");
  const p = createProject("spatial");
  await page.locator("input[type=file]").setInputFiles({
    name: "vazio.kstruct.json",
    mimeType: "application/json",
    buffer: Buffer.from(serializeProject(p)),
  });
  const dialog = page.getByRole("dialog", { name: "Intercâmbio IFC" });
  async function preview() {
    await page
      .getByRole("button", { name: "Intercâmbio IFC", exact: true })
      .click();
    await dialog
      .getByLabel("Arquivo IFC")
      .setInputFiles("examples/ifc/milimetros-rotacionado.ifc");
    await expect(dialog.getByRole("status")).toContainText(
      "alterações propostas",
    );
  }
  await preview();
  await dialog.screenshot({ path: "test-results/ifc-preview.png" });
  await expect(dialog.getByRole("table")).toContainText(
    "IFCSTRUCTURALCURVEMEMBER",
  );
  await dialog.getByRole("button", { name: "Cancelar", exact: true }).click();
  expect((await saved(page)).nodes).toHaveLength(0);
  await preview();
  await dialog.getByRole("button", { name: "Aplicar importação IFC" }).click();
  const imported = await saved(page);
  expect(imported.nodes).toHaveLength(2);
  expect(imported.members).toHaveLength(1);
  expect(imported.nodes[1]).toMatchObject({ x: 100, y: 204, z: 0 });
  expect(imported.surfacePanels).toHaveLength(1);
  await page.getByRole("button", { name: "Desfazer", exact: true }).click();
  expect((await saved(page)).members).toHaveLength(0);
  await page.getByRole("button", { name: "Refazer", exact: true }).click();
  expect((await saved(page)).members).toHaveLength(1);
  await page.locator("input[type=file]").setInputFiles({
    name: "reaberto.kstruct.json",
    mimeType: "application/json",
    buffer: Buffer.from(serializeProject(imported)),
  });
  await preview();
  await expect(dialog.getByRole("status")).toContainText(
    "0 alterações propostas",
  );
  await expect(
    dialog.getByRole("button", { name: "Aplicar importação IFC" }),
  ).toBeDisabled();
  const output = page.waitForEvent("download");
  await dialog
    .getByRole("button", { name: "Exportar IFC", exact: true })
    .click();
  const text = await readFile((await (await output).path())!, "utf8");
  expect(
    [...readStep(text).values()].filter(
      (e) => e.type === "IFCSTRUCTURALCURVEMEMBER",
    ),
  ).toHaveLength(1);
  await dialog.getByRole("button", { name: "Cancelar", exact: true }).click();
  expect((await saved(page)).members).toHaveLength(1);
});
test("IFC: referência inválida bloqueia aplicação e conserva o modelo", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("button", { name: "Intercâmbio IFC", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Intercâmbio IFC" });
  const source = (
    await readFile("examples/ifc/kstruct-analitico.ifc", "utf8")
  ).replace("IFCVERTEXPOINT(#", "IFCVERTEXPOINT(#999999");
  await dialog.getByLabel("Arquivo IFC").setInputFiles({
    name: "invalido.ifc",
    mimeType: "text/plain",
    buffer: Buffer.from(source),
  });
  await expect(dialog.getByRole("status")).toContainText("inexistente");
  await expect(
    dialog.getByRole("button", { name: "Aplicar importação IFC" }),
  ).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancelar", exact: true }).click();
});
