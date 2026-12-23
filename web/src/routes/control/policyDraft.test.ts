import {expect, it} from "vitest";
import {checkContent, readContentDraft} from "./policyDraft";
import type {PolicyContent} from "./queries";

it("saves every ceiling as it was read, whatever the decimals of the asset", () => {
  const base = {period: "day", per: "account", timezone: "UTC", on_exceed: "deny"} as const;
  const ceilings = ["0", "1", "10", "100", "15000", "9223372036854775807"];
  const amounts = ceilings.flatMap((ceiling, index) =>
    ["BRL", "JPY", "KWD", "USDC"].map((asset) => ({
      ...base,
      code: `${asset.toLowerCase()}-${index}`,
      asset,
      measure: "amount" as const,
      ceiling,
    })),
  );
  const content: PolicyContent = {
    rules: [],
    limits: [...amounts, {...base, code: "count", asset: "BRL", measure: "count", ceiling: "12345"}],
  };
  const {body, errors} = checkContent(readContentDraft(content));
  expect([...errors]).toEqual([]);
  expect(body).toEqual(content);
});
