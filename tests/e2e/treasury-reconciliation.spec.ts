import { expect, test } from "@playwright/test";

import { postJson } from "./helpers/api-client";
import { completeOnboarding, registerAndSignIn } from "./helpers/authenticated-session";

/**
 * Tesorería: importar un extracto con el asistente, conciliar asignando a cuenta con
 * "Recordar para la próxima vez", deshacer desde el aviso y consultar previsión y remesas.
 */
test("importar extracto, asignar una comisión a cuenta, deshacer y ver la previsión", async ({ page }) => {
  await registerAndSignIn(page, "Treasury E2E");
  await completeOnboarding(page, "Tesorería E2E S.L.");
  const bankAccount = await postJson<{ id: string }>(page, "/api/bank-accounts", {
    bankName: "Banco extracto",
    iban: "ES91 2100 0418 4502 0005 1332",
  });

  // Una factura emitida por el mismo importe que la transferencia del extracto (1.000 + 21 % IVA).
  const customer = await postJson<{ id: string }>(page, "/api/customers", { name: "Cliente conciliación", taxId: "B12345674", address: "Calle Mayor 1", postalCode: "28013", city: "Madrid", province: "Madrid", countryCode: "ES" });
  const issueDay = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
  const invoice = await postJson<{ id: string; number: string }>(page, "/api/invoices", { customerId: customer.id, issueDate: issueDay, lines: [{ description: "Servicio de consultoría", quantity: 1, unitPrice: 1000, taxRate: 21 }] });

  const today = new Date();
  const day = (offset: number) => {
    const date = new Date(today.getTime() - offset * 86_400_000);
    return `${String(date.getDate()).padStart(2, "0")}/${String(date.getMonth() + 1).padStart(2, "0")}/${date.getFullYear()}`;
  };
  const csv = [
    "Extracto de movimientos",
    "Fecha operación;Concepto;Importe;Saldo",
    `${day(3)};COMISION MANTENIMIENTO CUENTA;-12,50;1.987,50`,
    `${day(2)};TRANSFERENCIA RECIBIDA CLIENTE;1.210,00;3.197,50`,
    `${day(1)};RECIBO TGSS AUTONOMOS;-294,00;2.903,50`,
    "Total;;;",
  ].join("\n");

  await page.goto(`/treasury/import?account=${bankAccount.id}`);
  await expect(page.getByRole("heading", { name: "Importar extracto bancario" })).toBeVisible();
  await page.getByLabel("Extracto").setInputFiles({ name: "extracto.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
  await page.getByRole("button", { name: "Ver vista previa" }).click();
  await expect(page.getByText("Así quedarán los movimientos (3 válidos, 1 filas descartadas)")).toBeVisible();

  const importResponse = page.waitForResponse((response) => response.url().endsWith("/api/treasury/import") && response.request().method() === "POST");
  await page.getByTestId("bank-import-submit").click();
  expect((await importResponse).status()).toBe(201);
  const report = page.getByTestId("bank-import-report");
  await expect(report).toContainText("Importados");
  await expect(report).toContainText("3");

  await report.getByRole("link", { name: "Conciliar ahora" }).click();
  // La conciliación se hace en la propia tabla de movimientos, filtrada por los pendientes.
  await expect(page.getByRole("heading", { name: "Movimientos bancarios" })).toBeVisible();
  await expect(page).toHaveURL(/reconciliation=PENDING/);
  const movements = page.getByTestId("bank-transaction-row");
  await expect(movements).toHaveCount(3);

  // Sin factura detectada: «Elegir factura» abre el selector (aquí no hay facturas de proveedor pendientes).
  const tgss = movements.filter({ hasText: "RECIBO TGSS AUTONOMOS" });
  await expect(tgss).toContainText("Sin identificar");
  await tgss.getByRole("button", { name: "Elegir factura" }).click();
  const picker = page.getByRole("dialog", { name: "¿Qué factura has pagado?" });
  await expect(picker).toContainText("No hay facturas de proveedores pendientes");
  await expect(picker.getByTestId("invoice-picker-submit")).toBeDisabled();
  await picker.getByRole("button", { name: "Cancelar" }).click();

  // La factura encontrada se puede ver sin salir de la tabla.
  const transfer = movements.filter({ hasText: "TRANSFERENCIA RECIBIDA CLIENTE" });
  await expect(transfer.getByTestId("movement-suggestion")).toContainText(invoice.number);
  await transfer.getByTestId("view-invoice").first().click();
  const preview = page.getByTestId("invoice-preview");
  await expect(preview).toContainText("Cliente conciliación");
  await expect(preview).toContainText("Servicio de consultoría");
  await expect(preview).toContainText("Cuadra");
  await expect(preview.locator("canvas")).toBeVisible({ timeout: 20_000 });
  await preview.getByRole("button", { name: "Cerrar", exact: true }).click();
  await expect(preview).toBeHidden();

  const fee = movements.filter({ hasText: "COMISION MANTENIMIENTO CUENTA" });
  await fee.getByRole("button", { name: "No es una factura…" }).click();
  const dialog = page.getByRole("dialog", { name: "Asignar a cuenta o traspaso" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Comisión bancaria" }).click();
  await expect(dialog.getByLabel("El concepto contiene")).toHaveValue("comision mantenimiento cuenta");
  const applyResponse = page.waitForResponse((response) => response.url().includes("/api/treasury/reconciliation/apply"));
  await dialog.getByRole("button", { name: "Asignar", exact: true }).click();
  expect((await applyResponse).ok()).toBeTruthy();
  await expect(movements).toHaveCount(2);

  // Deshacer desde el aviso: el movimiento vuelve a pendiente.
  const undoResponse = page.waitForResponse((response) => response.url().includes("/api/treasury/reconciliation/undo"));
  await page.getByRole("button", { name: "Deshacer" }).first().click();
  expect((await undoResponse).ok()).toBeTruthy();
  await expect(movements).toHaveCount(3);

  // La regla recordada ya propone la cuenta para esa comisión.
  await expect(fee.getByTestId("movement-suggestion").first()).toContainText("626");
  await page.goto("/treasury/rules");
  await expect(page.getByTestId("reconciliation-rule-row")).toContainText("comision mantenimiento cuenta");

  // La antigua URL de conciliación lleva a la misma tabla; la tabla se ordena por importe.
  await page.goto("/treasury/reconciliation");
  await expect(page).toHaveURL(/\/treasury\/bank-transactions\?reconciliation=PENDING/);
  await expect(page.getByTestId("bank-transactions-list")).toContainText("Pendiente de conciliar");
  await page.goto("/treasury/bank-transactions?sort=amount&dir=asc");
  await expect(movements.first()).toContainText("RECIBO TGSS AUTONOMOS");

  await page.goto("/treasury/forecast?h=30");
  await expect(page.getByRole("heading", { name: "Previsión de tesorería" })).toBeVisible();
  await expect(page.getByTestId("treasury-forecast-summary")).toContainText(/2\.?903,50/);
  await expect(page.getByTestId("treasury-forecast-week")).toHaveCount(5);

  await page.goto("/treasury/remittances/new");
  await expect(page.getByRole("heading", { name: "Nueva remesa de pagos" })).toBeVisible();
});
