import {describe, expect, it} from "vitest";
import {formatMinorUnits, toMinorUnits} from "./money";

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
