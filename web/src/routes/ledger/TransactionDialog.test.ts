import {describe, expect, it} from "vitest";
import {checkLegs} from "./TransactionDialog";
import type {Asset} from "./queries";

const assets: Asset[] = [
  {id: "a1", code: "BRL", name: "Real", scale: 2, created_at: "", version: 1},
  {id: "a2", code: "PTS", name: "Points", scale: 0, created_at: "", version: 1},
];

function draft(id: number, accountId: string, asset: string, direction: "debit" | "credit", amount: string) {
  return {id, accountId, asset, direction, amount};
}

describe("the legs of a transaction", () => {
  it("turns typed amounts into minor units", () => {
    const result = checkLegs([draft(1, "x", "BRL", "debit", "10.5"), draft(2, "y", "BRL", "credit", "10.50")], assets);
    expect(result.invalid).toEqual([]);
    expect(result.unbalanced).toEqual([]);
    expect(result.legs).toEqual([
      {account_id: "x", asset: "BRL", direction: "debit", amount: "1050"},
      {account_id: "y", asset: "BRL", direction: "credit", amount: "1050"},
    ]);
  });

  it("finds an asset whose debits and credits differ", () => {
    const result = checkLegs(
      [
        draft(1, "x", "BRL", "debit", "10"),
        draft(2, "y", "BRL", "credit", "9.99"),
        draft(3, "x", "PTS", "debit", "5"),
        draft(4, "y", "PTS", "credit", "5"),
      ],
      assets,
    );
    expect(result.unbalanced).toEqual(["BRL"]);
  });

  it("marks a leg without account or with an amount the asset cannot hold", () => {
    const result = checkLegs([draft(1, "", "BRL", "debit", "1"), draft(2, "y", "PTS", "credit", "1.5")], assets);
    expect(result.invalid).toEqual([1, 2]);
  });
});
