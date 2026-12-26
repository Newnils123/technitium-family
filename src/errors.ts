export type Values = Record<string, string | number>;

/** Fills the {placeholders} of a message. */
export function fill(message: string, values: Values = {}): string {
  return message.replace(/\{(\w+)\}/g, (whole, name: string) => String(values[name] ?? whole));
}

/** An error to show as is on the page, with its HTTP status. The template is kept so that it can be translated. */
export class InputError extends Error {
  readonly template: string;
  readonly values: Values;
  readonly status: number;

  constructor(template: string, values: Values = {}, status = 400) {
    super(fill(template, values));
    this.template = template;
    this.values = values;
    this.status = status;
  }
}
