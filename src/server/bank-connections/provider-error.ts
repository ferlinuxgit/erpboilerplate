/**
 * Error de un agregador PSD2 (GoCardless o Enable Banking) con la clasificación que necesita el
 * servicio: permiso caducado o retirado (hay que renovar), límite de consultas del banco o fallo.
 */
export abstract class BankProviderError extends Error {
  readonly status: number;
  readonly detail: string;

  protected constructor(name: string, status: number, detail: string) {
    super(`${name} ${status}: ${detail}`);
    this.status = status;
    this.detail = detail;
  }

  /** El consentimiento del banco ha caducado o se ha revocado: hay que renovarlo. */
  abstract get consentExpired(): boolean;

  abstract get rateLimited(): boolean;
}
