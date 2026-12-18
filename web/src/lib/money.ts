// Kura keeps every amount as an integer string in the asset's minor unit; scale says how many of its digits are
// decimals. The console converts on the way in and out and never goes through a float.

const decimal = /^(\d+)(?:[.,](\d+))?$/;

// toMinorUnits reads what a person typed, such as 10.5 for scale 2, and answers "1050"; "" when it is not a positive
// amount that the scale can hold.
export function toMinorUnits(typed: string, scale: number): string {
  const match = decimal.exec(typed.trim());
  if (!match) {
    return "";
  }
  const [, whole, fraction = ""] = match;
  if (fraction.length > scale) {
    return "";
  }
  const minor = BigInt(whole + fraction.padEnd(scale, "0"));
  return minor > 0n ? minor.toString() : "";
}

// toNonNegativeMinorUnits is toMinorUnits that also takes zero, for limits and fee tiers that may start at nothing.
export function toNonNegativeMinorUnits(typed: string, scale: number): string {
  if (/^0+(?:[.,]0*)?$/.test(typed.trim())) return "0";
  return toMinorUnits(typed, scale);
}

// formatMinorUnits answers "-10.50" for "-1050" at scale 2.
export function formatMinorUnits(minor: string, scale: number): string {
  const negative = minor.startsWith("-");
  const digits = (negative ? minor.slice(1) : minor).padStart(scale + 1, "0");
  const whole = digits.slice(0, digits.length - scale);
  const fraction = scale > 0 ? `.${digits.slice(digits.length - scale)}` : "";
  return `${negative ? "-" : ""}${whole}${fraction}`;
}
