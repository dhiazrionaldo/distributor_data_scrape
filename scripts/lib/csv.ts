/**
 * Quote one CSV field, RFC 4180 style.
 *
 * `JSON.stringify` looks like it does this job and does not: it escapes an
 * embedded double quote as `\"`, while CSV doubles it to `""`. A shop name
 * like `TOKO "SINAR" KACA` therefore produced a field no spreadsheet parses,
 * in the report an operator is told to read before `--apply`.
 *
 * Every field is quoted, not only the ones that need it. A uniform column is
 * easier to eyeball than one that changes shape with its contents.
 */
export function csvField(value: string): string {
  return `"${value.replace(/"/g, '""')}"`
}
