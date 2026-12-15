import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";
import MailComposer from "nodemailer/lib/mail-composer";

import { INBOUND_HEADERS, INBOUND_PATHS, inboundRequestPath, signInboundRequest } from "../../src/lib/inbound-mail";
import { postJson } from "./helpers/api-client";
import { completeOnboarding, registerAndSignIn } from "./helpers/authenticated-session";

const SECRET = process.env.INBOUND_MAIL_SECRET ?? "playwright-inbound-mail-secret-32-characters";
const norma43 = readFileSync(join(__dirname, "../../src/lib/bank-import/__fixtures__/extracto-norma43.txt"));

/** Lo que hace el servicio SMTP al recibir un correo: entregarlo a la app firmado con HMAC. */
async function deliver(page: Page, recipient: string, raw: Buffer, secret = SECRET) {
  const path = inboundRequestPath(INBOUND_PATHS.message, { recipient, sender: "extractos@banco.test" });
  const timestamp = Math.floor(Date.now() / 1000);
  return page.request.post(path, {
    data: raw,
    headers: {
      "content-type": "message/rfc822",
      [INBOUND_HEADERS.timestamp]: String(timestamp),
      [INBOUND_HEADERS.signature]: signInboundRequest(secret, timestamp, path, raw),
    },
  });
}

function buildMail(to: string) {
  return new MailComposer({
    from: "Banco <extractos@banco.test>",
    to,
    subject: "Extracto diario",
    text: "Adjuntamos el extracto en formato Norma 43.",
    attachments: [{ filename: "extracto.n43", content: norma43, contentType: "application/octet-stream" }],
  }).compile().build();
}

test("dirección de correo propia para recibir extractos Norma 43 sin configurar buzón", async ({ page }) => {
  test.setTimeout(90_000);
  await registerAndSignIn(page, "Inbound Mail E2E");
  await completeOnboarding(page, "Empresa correo entrante E2E S.L.");
  const account = await postJson<{ id: string }>(page, "/api/bank-accounts", { bankName: "Banco correo", iban: "ES91 2100 0418 4502 0005 1332" });

  await page.goto("/treasury/bank-connections#extractos-correo");
  const card = page.getByTestId("inbound-address-statements");
  await card.getByTestId("inbound-address-create").click();
  const address = (await card.getByTestId("inbound-address").textContent())?.trim() ?? "";
  expect(address).toMatch(/^extractos-[a-z2-9]{12}@in\.norpie\.test$/);

  // Firma incorrecta o dirección inexistente: rechazados.
  expect((await deliver(page, address, await buildMail(address), "x".repeat(40))).status()).toBe(401);
  const unknown = address.replace(/-[a-z2-9]{12}@/, "-abcdefghijkm@");
  expect((await deliver(page, unknown, await buildMail(unknown))).status()).toBe(404);

  // El correo del banco con el extracto: se importan sus movimientos en la cuenta del mismo IBAN.
  const response = await deliver(page, address, await buildMail(address));
  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({ status: "accepted", imported: 5 });

  await page.reload();
  await expect(card.getByTestId("inbound-address-stats")).toContainText("1 correo recibido");
  await expect(card.getByTestId("inbound-address-stats")).toContainText("5 movimientos importados");
  await page.goto(`/treasury/bank-transactions?account=${account.id}`);
  await expect(page.getByTestId("bank-transaction-row")).toHaveCount(5);

  // Cambiar la dirección deja inservible la anterior.
  await page.goto("/treasury/bank-connections#extractos-correo");
  await card.getByText("Opciones").click();
  await card.getByRole("button", { name: "Cambiar dirección…" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cambiar dirección" }).click();
  await expect(card.getByTestId("inbound-address")).not.toHaveText(address);
  expect((await deliver(page, address, await buildMail(address))).status()).toBe(404);
});
