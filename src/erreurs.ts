/** Erreur à montrer telle quelle dans la page, avec son code HTTP. */
export class ErreurSaisie extends Error {
  readonly code: number;

  constructor(message: string, code = 400) {
    super(message);
    this.code = code;
  }
}
