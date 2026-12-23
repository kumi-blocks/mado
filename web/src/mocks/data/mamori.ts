import type {components} from "@/api/schema/mamori";
import {accounts, daysAgo, holders, makeId, minutesAgo, orlaApps, orlaPeople, TIME_ZONE, tenants} from "../seed";

type Schemas = components["schemas"];

export type Policy = Schemas["Policy"];
export type PolicyVersion = Schemas["PolicyVersion"];
export type Context = Schemas["Context"];
export type DecisionDetail = Schemas["DecisionDetail"];

export interface StoredPolicy {
  policy: Policy;
  versions: PolicyVersion[];
}

const nightWindow = {from: "20:00", to: "06:00"};

const pixRules: Policy["rules"] = [
  {
    code: "blocked-group",
    description: "Customers the fraud team blocked",
    expression: 'has(source.group) && source.group == "blocked"',
    effect: "deny",
  },
  {
    code: "high-risk",
    description: "The risk score of the payments API",
    expression: 'metadata.risk == "high"',
    effect: "review",
  },
];

const pixLimits: Policy["limits"] = [
  {
    code: "each-transfer",
    measure: "amount",
    asset: "BRL",
    period: "transaction",
    ceiling: "5000000",
    on_exceed: "review",
  },
  {
    code: "night-total",
    description: "What each account sends at night",
    measure: "amount",
    asset: "BRL",
    period: "day",
    per: "account",
    timezone: TIME_ZONE,
    window: nightWindow,
    ceiling: "100000",
    on_exceed: "deny",
  },
];

const oneDay = 86_400;

const pixId = makeId("policy:pix");
const cardsId = makeId("policy:cards");

function buildVersion(
  policyId: string,
  version: number,
  publishedAt: string,
  content: Pick<Policy, "rules" | "limits" | "review_expires_in">,
) {
  return {
    policy_id: policyId,
    version,
    ...content,
    published_by: orlaPeople.marina.id,
    published_at: publishedAt,
  } satisfies PolicyVersion;
}

const pixDraft: Policy = {
  id: pixId,
  name: "Pix out",
  revision: 4,
  published_version: 2,
  review_expires_in: 4 * 3_600,
  rules: pixRules,
  limits: [
    ...pixLimits,
    {
      code: "transfers-a-day",
      measure: "count",
      period: "day",
      per: "account",
      timezone: TIME_ZONE,
      ceiling: "50",
      on_exceed: "review",
    },
  ],
  created_at: daysAgo(40, 14),
  updated_at: daysAgo(1, 17),
};

export const policyStore = new Map<string, StoredPolicy>([
  [
    pixId,
    {
      policy: pixDraft,
      versions: [
        buildVersion(pixId, 1, daysAgo(38, 11), {
          rules: pixRules.slice(0, 1),
          limits: pixLimits.slice(0, 1),
          review_expires_in: oneDay,
        }),
        buildVersion(pixId, 2, daysAgo(12, 16), {rules: pixRules, limits: pixLimits, review_expires_in: oneDay}),
      ],
    },
  ],
  [
    cardsId,
    {
      policy: {
        id: cardsId,
        name: "Card payouts",
        revision: 1,
        rules: [],
        limits: [],
        review_expires_in: oneDay,
        created_at: daysAgo(2, 10),
        updated_at: daysAgo(2, 10),
      },
      versions: [],
    },
  ],
]);

export const contextStore = new Map<string, Context>([
  ["pix-out", {context: "pix-out", policy_id: pixId, mode: "enforce", revision: 3, updated_at: daysAgo(10, 15)}],
  [
    "pix-scheduled",
    {context: "pix-scheduled", policy_id: pixId, mode: "advisory", revision: 1, updated_at: daysAgo(5)},
  ],
]);

type DecisionSeed = Pick<DecisionDetail, "amount" | "status" | "verdict" | "findings"> &
  Partial<DecisionDetail> & {account: string; risk?: string};

function buildDecision(index: number, {account, risk = "low", ...seed}: DecisionSeed): DecisionDetail {
  const createdAt = minutesAgo(12 + index * 47);
  return {
    id: makeId(`decision:${index}`),
    context: "pix-out",
    operation: "pix",
    asset: "BRL",
    attempt: 1,
    outcome: seed.verdict,
    mode: "enforce",
    policy: {id: pixId, version: 2},
    client_id: `${tenants.orla.id}.${orlaApps.payments.name}`,
    idempotency_key: makeId(`order:${index}`),
    late: false,
    created_at: createdAt,
    decided_at: createdAt,
    request: {
      source: {account, group: "retail"},
      destination: {account: accounts.oficina.id, group: holders.oficina.id},
      metadata: {risk, channel: "mobile"},
    },
    ...seed,
  };
}

const night = {kind: "limit", code: "night-total", effect: "deny", reason: "exceeded"} as const;
const risky = {kind: "rule", code: "high-risk", effect: "review", reason: "matched"} as const;
const large = {kind: "limit", code: "each-transfer", effect: "review", reason: "exceeded"} as const;
const unscored = {kind: "rule", code: "high-risk", effect: "review", reason: "inconclusive"} as const;

const decisionSeeds: Omit<DecisionSeed, "account">[] = [
  {amount: "18990", status: "reserved", verdict: "allow", findings: [], expires_at: minutesAgo(-3)},
  {amount: "150000", status: "denied", verdict: "deny", findings: [night]},
  {
    amount: "742500",
    status: "in_review",
    verdict: "review",
    findings: [risky],
    risk: "high",
    expires_at: minutesAgo(-1300),
  },
  {
    amount: "32000",
    status: "confirmed",
    verdict: "allow",
    findings: [],
    confirmed_amount: "31850",
    settled_at: minutesAgo(150),
  },
  {
    amount: "240000",
    status: "confirmed",
    verdict: "deny",
    outcome: "allow",
    mode: "advisory",
    context: "pix-scheduled",
    findings: [night],
    confirmed_amount: "240000",
    settled_at: minutesAgo(198),
  },
  {
    amount: "56000",
    status: "confirmed",
    verdict: "allow",
    findings: [],
    attempt: 2,
    late: true,
    confirmed_amount: "56000",
    settled_at: minutesAgo(200),
  },
  {amount: "9900", status: "released", verdict: "allow", findings: [], settled_at: minutesAgo(290)},
  {amount: "410000", status: "expired", verdict: "review", findings: [unscored], settled_at: daysAgo(1)},
  {
    amount: "6200000",
    status: "in_review",
    verdict: "review",
    findings: [large],
    expires_at: minutesAgo(-1052),
    request: {
      source: {account: accounts.livia.id, group: "retail"},
      destination: {account: accounts.oficina.id, group: holders.oficina.id},
      initiator: {id: orlaPeople.marina.id},
    },
  },
  {
    amount: "98000",
    status: "in_review",
    verdict: "review",
    findings: [unscored],
    expires_at: minutesAgo(-1005),
  },
  {
    amount: "5400000",
    status: "confirmed",
    verdict: "review",
    outcome: "allow",
    findings: [large],
    confirmed_amount: "5400000",
    settled_at: minutesAgo(410),
    review: {
      resolution: "approved",
      reason: "The customer confirmed the transfer by phone",
      reviewed_by: orlaPeople.lucia.id,
      reviewed_at: minutesAgo(430),
    },
  },
  {
    amount: "880000",
    status: "denied",
    verdict: "review",
    outcome: "deny",
    findings: [risky],
    risk: "high",
    settled_at: minutesAgo(500),
    review: {
      resolution: "refused",
      reason: "The customer does not know this payee",
      reviewed_by: orlaPeople.lucia.id,
      reviewed_at: minutesAgo(500),
    },
  },
];

// overLimitId is the review whose approval finds a limit that denies already used up.
export const overLimitId = makeId("decision:9");

export const decisionStore: DecisionDetail[] = decisionSeeds.map((seed, index) =>
  buildDecision(index, {...seed, account: index % 2 === 0 ? accounts.livia.id : accounts.gustavo.id}),
);
