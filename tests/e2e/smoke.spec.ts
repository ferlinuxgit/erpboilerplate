import { test, expect } from "@playwright/test";

test("home carga", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: /Factura, contabiliza y presenta impuestos/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Pagas por lo que usas. Nada más." })).toBeVisible();
});

test("design system público", async ({ page }) => {
  await page.goto("/design-system");
  await expect(page.getByRole("heading", { level: 1, name: /Retro, claro y hecho para cifras/ })).toBeVisible();
});

test("la demo del titular cambia de área", async ({ page }) => {
  await page.goto("/");
  const tour = page.getByTestId("product-tour");
  await tour.getByRole("tab", { name: "Impuestos" }).click();
  await expect(tour.getByRole("tabpanel")).toContainText("A ingresar");
});

test("precios: planes, calculadora por tipo de negocio y comparativa", async ({ page }) => {
  await page.goto("/precios");
  await expect(page.getByRole("heading", { level: 1, name: "Un precio que cabe en cualquier negocio" })).toBeVisible();
  await page.getByRole("button", { name: "Bares y restaurantes" }).click();
  await expect(page.getByRole("checkbox", { name: /^Hostelería/ })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: /^TPV/ })).toBeChecked();
  await expect(page.getByTestId("calculator-total")).toContainText(/\+25\s€/);
  await expect(page.getByRole("table", { name: /plan base o en un módulo/ })).toBeVisible();
});
