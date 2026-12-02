/** The attributes of one XML element, as saxes gives them. */
export type XmlAttributes = Readonly<Record<string, string | undefined>>;

/** Parse a decimal number. Empty or non-numeric text gives null (not 0). */
export function parseNumber(text: string | undefined): number | null {
  if (text === undefined || text.trim() === "") return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/** The value if it is inside [min, max], otherwise null. */
export function withinRange(value: number | null, min: number, max: number): number | null {
  return value !== null && value >= min && value <= max ? value : null;
}
