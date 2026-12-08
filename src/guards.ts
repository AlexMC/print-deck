/** A plain JSON object. Printer reports are loosely typed JSON, read field by field with `typeof` checks after this. */
export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
