import {describe, expect, it} from "vitest";
import {formatAmount, formatMinorUnits, toMinorUnits} from "./money";

describe("amounts in minor units", () => {
  it("reads what a person typed", () => {
    expect(toMinorUnits("10.5", 2)).toBe("1050");
    expect(toMinorUnits("10,50", 2)).toBe("1050");
    expect(toMinorUnits("7", 0)).toBe("7");
    expect(toMinorUnits("92233720368547758.07", 2)).toBe("9223372036854775807");
  });

  it("refuses what the scale cannot hold or is not positive", () => {
    expect(toMinorUnits("1.005", 2)).toBe("");
    expect(toMinorUnits("0", 2)).toBe("");
    expect(toMinorUnits("-1", 2)).toBe("");
    expect(toMinorUnits("1e3", 2)).toBe("");
  });

  it("formats a balance", () => {
    expect(formatMinorUnits("1050", 2)).toBe("10.50");
    expect(formatMinorUnits("-5", 2)).toBe("-0.05");
    expect(formatMinorUnits("0", 2)).toBe("0.00");
    expect(formatMinorUnits("42", 0)).toBe("42");
  });
});

describe("formatAmount", () => {
  it("formats ISO currencies with their symbol and other assets with their code", () => {
    expect(formatAmount("132581", 2, "BRL")).toBe("R$1,325.81");
    expect(formatAmount("-1050", 2, "USD", {signed: true})).toBe("-$10.50");
    expect(formatAmount("1050", 2, "BRL", {signed: true})).toBe("+R$10.50");
    expect(formatAmount("12000", 0, "PTS")).toBe("PTS\u00a012,000");
    expect(formatAmount("12000", 0, "POINTS")).toBe("12,000 POINTS");
  });

  it("keeps every digit of amounts beyond a float's precision", () => {
    expect(formatAmount("123456789012345678", 2, "BRL")).toBe("R$1,234,567,890,123,456.78");
  });
});
