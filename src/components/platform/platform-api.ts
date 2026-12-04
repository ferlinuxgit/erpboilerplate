import { getCsrfHeader } from "@/lib/csrf-client";

/** PATCH a la API del panel de plataforma; lanza con el mensaje del servidor si falla. */
export async function platformPatch<T = { ok: true }>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json", ...getCsrfHeader() }, body: JSON.stringify(body) });
  const payload = (await response.json().catch(() => ({}))) as T & { message?: string };
  if (!response.ok) throw new Error(payload.message ?? "No se pudo completar la acción.");
  return payload;
}

/** Estados de cobro de un espacio, con su etiqueta y tono. */
export const TENANT_STATE: Record<string, { label: string; tone: "success" | "info" | "warning" | "danger" | "neutral" }> = {
  disabled: { label: "Sin cobro", tone: "neutral" },
  exempt: { label: "Cortesía", tone: "success" },
  trial: { label: "Prueba", tone: "info" },
  active: { label: "De pago", tone: "success" },
  custom: { label: "Plan personalizado", tone: "success" },
  grace: { label: "Impago (gracia)", tone: "warning" },
  past_due: { label: "Impagado", tone: "danger" },
  trial_expired: { label: "Prueba terminada", tone: "danger" },
  canceled: { label: "Cancelado", tone: "danger" },
  suspended: { label: "Suspendido", tone: "danger" },
  closing: { label: "Baja solicitada", tone: "warning" },
};

export const INTERVAL_LABEL: Record<string, string> = { month: "mes", year: "año" };

export const USER_FILTERS = [
  { value: "all", label: "Todos los usuarios" },
  { value: "admins", label: "Administradores de la plataforma" },
  { value: "blocked", label: "Bloqueados" },
  { value: "unverified", label: "Email sin verificar" },
  { value: "twoFactor", label: "Con verificación en dos pasos" },
  { value: "noSpace", label: "Sin ningún espacio" },
] as const;

/** Texto de cada acción auditada del panel y del cobro. */
export const ACTION_LABEL: Record<string, string> = {
  "platform.tenant.suspend": "Suspendió el espacio",
  "platform.tenant.unsuspend": "Reactivó el espacio",
  "platform.tenant.exempt": "Cambió la cortesía",
  "platform.tenant.extendTrial": "Amplió la prueba",
  "platform.tenant.grantCredits": "Ajustó créditos",
  "platform.tenant.customPlan.save": "Guardó plan personalizado",
  "platform.tenant.customPlan.remove": "Retiró plan personalizado",
  "platform.tenant.customPlan.payment": "Registró pago manual",
  "platform.user.disable": "Bloqueó usuario",
  "platform.user.enable": "Desbloqueó usuario",
  "platform.user.revokeSessions": "Cerró sesiones",
  "platform.user.makeAdmin": "Dio acceso de admin",
  "platform.user.removeAdmin": "Quitó acceso de admin",
  "platform.user.verifyEmail": "Verificó email",
  "platform.user.resetTwoFactor": "Quitó la verificación en dos pasos",
  "billing.checkout": "Abrió el pago del plan",
  "billing.modules": "Cambió módulos",
  "billing.credits_checkout": "Abrió compra de créditos",
  "billing.portal": "Abrió el portal de pago",
  "billing.customPlan.apply": "Pasó a plan personalizado",
  "billing.customPlan.checkout": "Abrió el pago del plan personalizado",
};

export const ROLE_LABEL: Record<string, string> = { OWNER: "propietario", ADMIN: "admin", MEMBER: "miembro", ACCOUNTANT: "asesor", VIEWER: "lectura" };
