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
    review_expires_in: 86_400,
  };
  const {body, errors} = checkContent(readContentDraft(content));
  expect([...errors]).toEqual([]);
  expect(body).toEqual(content);
});

it.each([300, 301, 5_400, 86_400, 90_061, 129_600, 2_678_400])(
  "saves a time to answer of %i seconds as it was read",
  (review_expires_in) => {
    const {body, errors} = checkContent(readContentDraft({rules: [], limits: [], review_expires_in}));
    expect([...errors]).toEqual([]);
    expect(body.review_expires_in).toBe(review_expires_in);
  },
);

it.each([
  ["", "days"],
  ["1.5", "days"],
  ["4", "minutes"],
  ["32", "days"],
] as const)("refuses a time to answer of '%s' %s", (amount, unit) => {
  const {errors} = checkContent({rules: [], limits: [], deadline: {amount, unit}});
  expect([...errors]).toEqual([["policy.review_expires_in", "deadline"]]);
});
