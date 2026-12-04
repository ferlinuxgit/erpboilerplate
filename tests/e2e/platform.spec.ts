import { expect, test } from "@playwright/test";
import pg from "pg";

import { completeOnboarding, registerAndSignIn } from "./helpers/authenticated-session";

/** El panel de plataforma solo lo ven los administradores: se marca al usuario directamente en la base. */
async function makePlatformAdmin(email: string) {
  const client = new pg.Client({ connectionString: process.env.E2E_DATABASE_URL });
  await client.connect();
  try {
    await client.query(`update "user" set "platformAdmin" = true where email = $1`, [email]);
  } finally {
    await client.end();
  }
}

test("plataforma: resumen, usuarios, plan personalizado con cobro manual y su reflejo en Facturación", async ({ page }) => {
  test.skip(!process.env.E2E_DATABASE_URL, "Necesita la base de datos de los e2e (npm run test:e2e:fast).");
  test.setTimeout(150_000);
  const user = await registerAndSignIn(page, "Platform E2E");
  await completeOnboarding(page, "Cliente Plataforma S.L.");

  // Sin ser administrador, el panel no existe.
  const hidden = await page.goto("/plataforma");
  expect(hidden?.status()).toBe(404);

  await makePlatformAdmin(user.email);
  // Los administradores tienen el acceso al panel junto a su sesión.
  await page.goto("/dashboard");
  await page.getByTestId("platform-link").first().click();
  await expect(page).toHaveURL(/\/plataforma$/);
  await expect(page.getByRole("heading", { name: "Plataforma", level: 1 })).toBeVisible();
  await expect(page.getByText("Ingresos al mes", { exact: true })).toBeVisible();

  // Usuarios: aparece con su espacio y la etiqueta de administrador.
  await page.getByRole("link", { name: "Usuarios", exact: true }).click();
  await page.getByRole("textbox", { name: /Buscar usuario/ }).fill(user.email);
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  const users = page.getByTestId("platform-users");
  await expect(users).toContainText(user.email);
  await expect(users).toContainText("Admin plataforma");

  // Espacios: con un solo resultado se abre su detalle.
  await page.getByRole("link", { name: "Espacios", exact: true }).click();
  await page.getByRole("textbox", { name: /Buscar espacio/ }).fill(user.email);
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await page.getByRole("button", { name: "Crear plan personalizado" }).click();
  const form = page.getByTestId("custom-plan-form");
  await form.getByLabel("Nombre (lo ve el cliente)").fill("Plan Cadena E2E");
  await form.getByLabel("Importe sin IVA (€)").fill("49,90");
  await form.getByRole("radio", { name: "Manual (transferencia)" }).check();
  await form.getByRole("checkbox", { name: /Hostelería/ }).check();
  // Hostelería necesita el TPV: se marca solo.
  await expect(form.getByRole("checkbox", { name: /^TPV/ })).toBeChecked();
  await form.getByRole("button", { name: "Guardar plan" }).click();
  const plan = page.getByTestId("custom-plan");
  await expect(plan).toContainText("Plan Cadena E2E");
  await expect(plan).toContainText(/49,90\s€\/mes/);
  await expect(plan).toContainText("Sin pagos registrados");

  page.once("dialog", (dialog) => void dialog.accept("1"));
  await plan.getByRole("button", { name: "Registrar pago" }).click();
  await expect(plan).toContainText("Pagado hasta el");

  // El cliente lo ve en Plan y facturación, con los módulos incluidos y sin la tarifa normal.
  await page.goto("/billing");
  const custom = page.getByTestId("billing-custom-plan");
  await expect(custom).toContainText("Plan Cadena E2E");
  await expect(custom).toContainText("TPV");
  await expect(custom).toContainText("Se paga por transferencia");
  await expect(page.getByTestId("billing-modules")).toHaveCount(0);

  // Actividad: queda lo hecho por el administrador.
  await page.goto("/plataforma?tab=actividad");
  await expect(page.getByTestId("platform-activity")).toContainText("Guardó plan personalizado");
  await expect(page.getByTestId("platform-activity")).toContainText("Registró pago manual");
});
