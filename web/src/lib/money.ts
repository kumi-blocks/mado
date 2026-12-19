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

function isDecimal(value: string): value is Intl.StringNumericLiteral {
  return /^-?\d+(\.\d+)?$/.test(value);
}

const isoCurrency = /^[A-Z]{3}$/;

function buildCurrencyFormat(asset: string, options: Intl.NumberFormatOptions): Intl.NumberFormat | undefined {
  if (!isoCurrency.test(asset)) return undefined;
  try {
    return new Intl.NumberFormat("en", {
      style: "currency",
      currency: asset,
      currencyDisplay: "narrowSymbol",
      ...options,
    });
  } catch {
    return undefined;
  }
}

// formatAmount answers money for reading, such as "R$1,325.81" for "132581" BRL at scale 2. Intl formats the decimal
// string itself, so no amount goes through a float. Codes that are not ISO currencies read as "1,000 PTS".
export function formatAmount(minor: string, scale: number, asset: string, options: {signed?: boolean} = {}): string {
  const plain = formatMinorUnits(minor, scale);
  const value = isDecimal(plain) ? plain : 0;
  const numberOptions: Intl.NumberFormatOptions = {
    signDisplay: options.signed ? "exceptZero" : "auto",
    minimumFractionDigits: scale,
    maximumFractionDigits: scale,
  };
  const currency = buildCurrencyFormat(asset, numberOptions);
  if (currency) return currency.format(value);
  return `${new Intl.NumberFormat("en", numberOptions).format(value)} ${asset}`;
}
