import {z} from "zod";
import {isApiError} from "@/api/problem";
import {readTimeZone} from "@/lib/dates";
import {formatMinorUnits, toNonNegativeMinorUnits} from "@/lib/money";
import {findAssetScale} from "./amounts";
import type {Limit, PolicyContent, Rule} from "./queries";

const ruleDraftSchema = z.object({
  id: z.string(),
  code: z.string(),
  description: z.string(),
  asset: z.string(),
  expression: z.string(),
  effect: z.enum(["allow", "review", "deny"]),
});

const limitDraftSchema = z.object({
  id: z.string(),
  code: z.string(),
  description: z.string(),
  measure: z.enum(["amount", "count"]),
  asset: z.string(),
  period: z.enum(["transaction", "day", "week", "month"]),
  ceiling: z.string(),
  per: z.enum(["account", "group", "context"]),
  timezone: z.string(),
  windowed: z.boolean(),
  from: z.string(),
  to: z.string(),
  on_exceed: z.enum(["review", "deny"]),
});

export const deadlineUnits = ["days", "hours", "minutes", "seconds"] as const;

const deadlineDraftSchema = z.object({amount: z.string(), unit: z.enum(deadlineUnits)});

export const contentDraftSchema = z.object({
  rules: z.array(ruleDraftSchema),
  limits: z.array(limitDraftSchema),
  deadline: deadlineDraftSchema,
});

export type RuleDraft = z.infer<typeof ruleDraftSchema>;
export type LimitDraft = z.infer<typeof limitDraftSchema>;
export type DeadlineDraft = z.infer<typeof deadlineDraftSchema>;
export type ContentDraft = z.infer<typeof contentDraftSchema>;

// policyRow is the row of the fields of the policy itself.
export const policyRow = "policy";

// FieldMessages holds a message per field of a row, by "<row id>.<field of the contract>".
export type FieldMessages<Message> = Map<string, Message>;

export type DraftError =
  | "code"
  | "codeTaken"
  | "expression"
  | "asset"
  | "assetRequired"
  | "ceilingAmount"
  | "ceilingCount"
  | "ceilingTooHigh"
  | "timezone"
  | "window"
  | "windowSame"
  | "deadline";

const codePattern = /^[a-z][a-z0-9_.-]{0,63}$/;
const assetPattern = /^[A-Z][A-Z0-9]{1,15}$/;
const maxCeiling = 2n ** 63n - 1n;
const unitSeconds = {days: 86_400, hours: 3_600, minutes: 60, seconds: 1};
const minDeadline = 300;
const maxDeadline = 2_678_400;

export function buildRuleDraft(): RuleDraft {
  return {id: crypto.randomUUID(), code: "", description: "", asset: "", expression: "", effect: "review"};
}

export function buildLimitDraft(): LimitDraft {
  return {
    id: crypto.randomUUID(),
    code: "",
    description: "",
    measure: "amount",
    asset: "",
    period: "day",
    ceiling: "",
    per: "account",
    timezone: readTimeZone(),
    windowed: false,
    from: "",
    to: "",
    on_exceed: "review",
  };
}

function readRuleDraft(rule: Rule): RuleDraft {
  return {...buildRuleDraft(), ...rule};
}

function readLimitDraft({window, ...limit}: Limit): LimitDraft {
  const scale = limit.measure === "amount" ? (findAssetScale(limit.asset ?? "") ?? 0) : 0;
  return {
    ...buildLimitDraft(),
    ...limit,
    ceiling: formatMinorUnits(limit.ceiling, scale),
    ...(window && {windowed: true, from: window.from, to: window.to}),
  };
}

// readDeadline reads the seconds in the largest unit that keeps them whole.
export function readDeadline(seconds: number): {amount: number; unit: DeadlineDraft["unit"]} {
  const unit = deadlineUnits.find((name) => seconds % unitSeconds[name] === 0) ?? "seconds";
  return {amount: seconds / unitSeconds[unit], unit};
}

export function readContentDraft({rules, limits, review_expires_in}: PolicyContent): ContentDraft {
  const {amount, unit} = readDeadline(review_expires_in);
  return {
    rules: rules.map(readRuleDraft),
    limits: limits.map(readLimitDraft),
    deadline: {amount: String(amount), unit},
  };
}

// readMeasure answers what the limit adds up: one transaction has only an amount.
export function readMeasure(limit: LimitDraft): Limit["measure"] {
  return limit.period === "transaction" ? "amount" : limit.measure;
}

// usesClock says whether the limit depends on the hour or the date of a place.
export function usesClock(limit: LimitDraft): boolean {
  return limit.period !== "transaction" || limit.windowed;
}

function readCeiling(limit: LimitDraft): string {
  const scale = readMeasure(limit) === "amount" ? (findAssetScale(limit.asset.trim()) ?? 0) : 0;
  return toNonNegativeMinorUnits(limit.ceiling, scale);
}

function buildDeadline({amount, unit}: DeadlineDraft): number {
  return /^\d+$/.test(amount.trim()) ? Number(amount) * unitSeconds[unit] : 0;
}

function buildRule(rule: RuleDraft): Rule {
  return {
    code: rule.code.trim(),
    description: rule.description.trim() || undefined,
    asset: rule.asset.trim() || undefined,
    expression: rule.expression.trim(),
    effect: rule.effect,
  };
}

function buildLimit(limit: LimitDraft): Limit {
  const measure = readMeasure(limit);
  return {
    code: limit.code.trim(),
    description: limit.description.trim() || undefined,
    measure,
    asset: limit.asset.trim() || undefined,
    period: limit.period,
    ceiling: readCeiling(limit),
    on_exceed: limit.on_exceed,
    per: limit.period === "transaction" ? undefined : limit.per,
    timezone: usesClock(limit) ? limit.timezone : undefined,
    window: limit.windowed ? {from: limit.from, to: limit.to} : undefined,
  };
}

function checkLimit(limit: LimitDraft, report: (field: string, error: DraftError) => void) {
  const measure = readMeasure(limit);
  if (measure === "amount" && !limit.asset.trim()) report("asset", "assetRequired");
  const ceiling = readCeiling(limit);
  if (!ceiling) report("ceiling", measure === "amount" ? "ceilingAmount" : "ceilingCount");
  else if (BigInt(ceiling) > maxCeiling) report("ceiling", "ceilingTooHigh");
  if (usesClock(limit) && !limit.timezone) report("timezone", "timezone");
  if (!limit.windowed) return;
  if (!limit.from) report("from", "window");
  if (!limit.to) report("to", "window");
  else if (limit.from === limit.to) report("to", "windowSame");
}

// checkContent turns the drafts into the body Mamori takes and names the fields left empty or out of format. What an
// expression means is checked by Mamori alone.
export function checkContent(draft: ContentDraft): {body: PolicyContent; errors: FieldMessages<DraftError>} {
  const errors: FieldMessages<DraftError> = new Map();
  const codes = new Set<string>();
  for (const row of [...draft.rules, ...draft.limits]) {
    const code = row.code.trim();
    if (!codePattern.test(code)) errors.set(`${row.id}.code`, "code");
    else if (codes.has(code)) errors.set(`${row.id}.code`, "codeTaken");
    codes.add(code);
    if (row.asset.trim() && !assetPattern.test(row.asset.trim())) errors.set(`${row.id}.asset`, "asset");
  }
  for (const rule of draft.rules) {
    if (!rule.expression.trim()) errors.set(`${rule.id}.expression`, "expression");
  }
  for (const limit of draft.limits) {
    checkLimit(limit, (field, error) => errors.set(`${limit.id}.${field}`, error));
  }
  const review_expires_in = buildDeadline(draft.deadline);
  if (review_expires_in < minDeadline || review_expires_in > maxDeadline) {
    errors.set(`${policyRow}.review_expires_in`, "deadline");
  }
  return {
    body: {rules: draft.rules.map(buildRule), limits: draft.limits.map(buildLimit), review_expires_in},
    errors,
  };
}

const problemPath = /^body\.(rules|limits)\[(\d+)\](?:\.(.+))?$/;
const shownFields = {
  rules: ["code", "description", "asset", "expression", "effect"],
  limits: [
    "code",
    "description",
    "measure",
    "asset",
    "period",
    "ceiling",
    "per",
    "timezone",
    "from",
    "to",
    "on_exceed",
  ],
};

export interface Refusal {
  fields: FieldMessages<string>;
  // rest are the problems of no field on the screen.
  rest: string[];
}

// readRefusal places each problem Mamori found, such as body.rules[0].expression, on the row that was sent there. A
// problem of a whole row goes under "<row id>.row".
export function readRefusal(error: unknown, sent: ContentDraft): Refusal {
  const fields: FieldMessages<string> = new Map();
  const rest: string[] = [];
  const problems = isApiError(error) ? (error.problem.errors ?? []) : [];
  for (const {field, message = "", code} of problems) {
    const [, kind, index, path = ""] = problemPath.exec(field) ?? [];
    const row = kind === "rules" || kind === "limits" ? sent[kind][Number(index)] : undefined;
    if (!row || (kind !== "rules" && kind !== "limits")) {
      rest.push(`${field}: ${message || code}`);
      continue;
    }
    const name = path.replace(/^window\.?/, "") || (path ? "from" : "row");
    const key = `${row.id}.${shownFields[kind].includes(name) ? name : "row"}`;
    fields.set(key, [fields.get(key), message || code].filter(Boolean).join(". "));
  }
  return {fields, rest};
}
