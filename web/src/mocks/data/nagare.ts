import type {components} from "@/api/schema/nagare";
import type {components as KuraComponents} from "@/api/schema/kura";
import {
  accounts,
  daysAgo,
  holders,
  holdId,
  ledgers,
  makeId,
  now,
  orlaPeople,
  subscriptions,
  transactionId,
} from "../seed";

type Schemas = components["schemas"];
type KuraSchemas = KuraComponents["schemas"];
export type Subscription = Schemas["Subscription"];
export type Delivery = Schemas["Delivery"];
export type DeliveryAttempt = Schemas["DeliveryAttempt"];
export type StreamEvent = Schemas["StreamEvent"];
export type EventType = Schemas["EventType"];

export interface StoredDelivery {
  delivery: Delivery;
  attempts: DeliveryAttempt[];
}

export function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function readHash(seed: string): string {
  return `${makeId(`${seed}:a`)}${makeId(`${seed}:b`)}`.replaceAll("-", "");
}

export const eventTypes: EventType[] = [
  {type: "kura.transaction.created.v1", description: "A transaction was posted to a ledger."},
  {type: "kura.transaction.reversed.v1", description: "A posted transaction was reversed, in full or in part."},
  {type: "kura.hold.created.v1", description: "An amount was reserved on an account."},
  {type: "kura.hold.committed.v1", description: "A hold was settled into a transaction."},
  {type: "kura.hold.canceled.v1", description: "A hold was released before it settled."},
  {type: "kura.hold.expired.v1", description: "A hold reached its expiry and was released."},
  {type: "kura.account.created.v1", description: "An account was opened in a ledger."},
  {type: "kura.account.updated.v1", description: "An account's name, alias or metadata changed."},
  {type: "kura.account.status_changed.v1", description: "An account was blocked, unblocked or closed."},
  {type: "kura.holder.created.v1", description: "A holder, person or company, was registered."},
  {type: "kura.holder.updated.v1", description: "A holder's details changed."},
  {type: "kura.scheduled_transaction.posted.v1", description: "A scheduled transaction ran and was posted."},
  {type: "kura.scheduled_transaction.failed.v1", description: "A scheduled transaction could not be posted."},
  {type: "kura.daily_close.completed.v1", description: "The daily close of a ledger finished and balanced."},
  {type: "kagi.user.created.v1", description: "A person was added to the organization."},
  {type: "kagi.user.disabled.v1", description: "A person lost access to the organization."},
  {type: "kagi.access.granted.v1", description: "A person or app received a profile or scopes."},
  {type: "kagi.access.revoked.v1", description: "A profile or scopes were taken from a person or app."},
  {type: "kiroku.entry.recorded.v1", description: "An entry was added to the audit trail."},
  {type: "nagare.subscription.disabled.v1", description: "Nagare disabled a subscription that kept failing."},
];

export function matchesFilter(type: string, filter: string): boolean {
  if (filter.endsWith(".*")) return type.startsWith(filter.slice(0, -1));
  return type === filter;
}

export function matchesFilters(type: string, filters: readonly string[]): boolean {
  return filters.some((filter) => matchesFilter(type, filter));
}

const legacyDisabledAt = daysAgo(2, 14, 20);

export const subscriptionStore: Subscription[] = [
  {
    id: subscriptions.payments.id,
    url: subscriptions.payments.url,
    description: "Checkout confirmations for the payments service",
    event_types: [
      "kura.transaction.created.v1",
      "kura.transaction.reversed.v1",
      "kura.hold.created.v1",
      "kura.hold.committed.v1",
      "kura.hold.canceled.v1",
      "kura.hold.expired.v1",
    ],
    status: "active",
    created_at: daysAgo(210, 14, 5),
    updated_at: daysAgo(38, 11, 30),
    version: 4,
  },
  {
    id: subscriptions.ledger.id,
    url: subscriptions.ledger.url,
    description: "Ledger mirror for the finance data warehouse",
    event_types: [
      "kura.transaction.created.v1",
      "kura.transaction.reversed.v1",
      "kura.account.created.v1",
      "kura.account.updated.v1",
      "kura.account.status_changed.v1",
      "kura.holder.created.v1",
      "kura.holder.updated.v1",
      "kura.daily_close.completed.v1",
    ],
    status: "active",
    created_at: daysAgo(180, 16, 40),
    updated_at: daysAgo(64, 9, 15),
    version: 2,
  },
  {
    id: subscriptions.risk.id,
    url: subscriptions.risk.url,
    description: "Fraud and risk scoring",
    event_types: [
      "kura.transaction.created.v1",
      "kura.hold.created.v1",
      "kagi.access.granted.v1",
      "kagi.access.revoked.v1",
    ],
    status: "active",
    created_at: daysAgo(95, 10, 20),
    updated_at: daysAgo(21, 17, 5),
    version: 3,
  },
  {
    id: subscriptions.legacy.id,
    url: subscriptions.legacy.url,
    description: "Legacy notification relay, to be retired",
    event_types: ["kura.transaction.created.v1"],
    status: "disabled",
    disabled_at: legacyDisabledAt,
    disabled_reason: "failing",
    created_at: daysAgo(400, 12, 0),
    updated_at: legacyDisabledAt,
    version: 7,
  },
];

const merchantAccounts = [accounts.padaria, accounts.oficina, accounts.estudio];
const walletAccounts = [accounts.livia, accounts.gustavo, accounts.helio];
const routes = ["pix.cash_in", "card.purchase", "pix.transfer", "boleto.payment"];
const purchases = [
  "Card purchase at Padaria Grão Dourado",
  "Pix to Oficina Rota Sul",
  "Card purchase at Estúdio Maré Alta",
  "Boleto payment",
  "Pix cash-in",
  "Wallet transfer",
];

export function readTransactionAmount(index: number): string {
  const random = createRandom(index * 7919);
  const cents = Math.round((8 + random() * random() * 2_400) * 100);
  return (cents / 100).toFixed(2);
}

export function readTransactionDescription(index: number): string {
  return purchases[index % purchases.length] ?? "Pix transfer";
}

export function readTransactionRoute(index: number): string {
  return routes[index % routes.length] ?? "pix.transfer";
}

function readFeeCents(amount: string): number {
  return Math.max(Math.round(Number(amount) * 0.0149 * 100), 9);
}

function buildTransaction(index: number, time: string): KuraSchemas["Transaction"] {
  const amount = readTransactionAmount(index);
  const from = walletAccounts[index % walletAccounts.length] ?? accounts.livia;
  const to = merchantAccounts[index % merchantAccounts.length] ?? accounts.padaria;
  const fee = (readFeeCents(amount) / 100).toFixed(2);
  const net = ((Math.round(Number(amount) * 100) - readFeeCents(amount)) / 100).toFixed(2);
  const id = transactionId(index);
  return {
    id,
    ledger_id: ledgers.main.id,
    type: "posting",
    description: readTransactionDescription(index),
    route_code: readTransactionRoute(index),
    route_version: 3,
    external_id: `orla-${String(880_000 + index * 37)}`,
    created_at: time,
    version: 1,
    entries: [
      {
        id: makeId(`entry:${index}:1`),
        account_id: from.id,
        amount,
        asset: "BRL",
        balance_key: "default",
        direction: "debit",
        kind: "principal",
      },
      {
        id: makeId(`entry:${index}:2`),
        account_id: to.id,
        amount: net,
        asset: "BRL",
        balance_key: "default",
        direction: "credit",
        kind: "principal",
      },
      {
        id: makeId(`entry:${index}:3`),
        account_id: accounts.fees.id,
        amount: fee,
        asset: "BRL",
        balance_key: "default",
        direction: "credit",
        kind: "fee",
      },
    ],
  };
}

function buildHold(index: number, time: string, status: KuraSchemas["Hold"]["status"]): KuraSchemas["Hold"] {
  const amount = readTransactionAmount(index + 300);
  const account = walletAccounts[index % walletAccounts.length] ?? accounts.livia;
  const expires = new Date(new Date(time).getTime() + 7 * 86_400_000).toISOString();
  return {
    id: holdId(index),
    ledger_id: ledgers.main.id,
    account_id: account.id,
    amount,
    asset: "BRL",
    balance_key: "default",
    balance_version: 40 + index,
    committed_amount: status === "committed" ? amount : "0.00",
    status,
    description: "Card authorization",
    expires_at: expires,
    created_at: time,
    version: status === "pending" ? 1 : 2,
    ...(status === "committed" ? {settled_at: time, transaction_id: transactionId(100 + index)} : {}),
    ...(status === "canceled" ? {settled_at: time, cancel_reason: "requested" as const} : {}),
  };
}

function buildAccount(account: (typeof accounts)[keyof typeof accounts], name: string, time: string) {
  const body: KuraSchemas["Account"] = {
    id: account.id,
    alias: account.code,
    name,
    ledger_id: ledgers.main.id,
    holder_id: account.holder,
    allow_overdraft: false,
    normal_side: "credit",
    status: "active",
    created_at: time,
    version: 1,
  };
  return body;
}

function buildHolder(holder: (typeof holders)[keyof typeof holders], type: "individual" | "company", time: string) {
  const body: KuraSchemas["Holder"] = {
    id: holder.id,
    name: holder.name,
    type,
    document: type === "company" ? "**.384.511/0001-**" : "***.482.917-**",
    status: "active",
    created_at: time,
    version: 1,
  };
  return body;
}

interface Draft {
  type: string;
  source: string;
  subject: string;
  data: Record<string, unknown>;
}

function buildDrafts(): Draft[] {
  const random = createRandom(2026);
  const drafts: Draft[] = [];
  const pool: string[] = [
    ...Array.from({length: 52}, () => "transaction"),
    ...Array.from({length: 18}, () => "hold.created"),
    ...Array.from({length: 12}, () => "hold.committed"),
    ...Array.from({length: 4}, () => "hold.canceled"),
    ...Array.from({length: 2}, () => "hold.expired"),
    ...Array.from({length: 4}, () => "reversed"),
    ...Array.from({length: 4}, () => "account.updated"),
    ...Array.from({length: 5}, () => "scheduled"),
  ];
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const item = pool[i] ?? "";
    pool[i] = pool[j] ?? "";
    pool[j] = item;
  }
  let transaction = 96;
  let hold = 1;
  for (const kind of pool) {
    if (kind === "transaction") {
      const id = transactionId(transaction);
      drafts.push({type: "kura.transaction.created.v1", source: "/kura", subject: id, data: {index: transaction}});
      transaction += 1;
    } else if (kind.startsWith("hold.")) {
      drafts.push({
        type: `kura.${kind}.v1`,
        source: "/kura",
        subject: holdId(((hold - 1) % 12) + 1),
        data: {index: ((hold - 1) % 12) + 1, status: kind},
      });
      hold += 1;
    } else if (kind === "reversed") {
      const original = 96 + Math.floor(random() * 40);
      drafts.push({
        type: "kura.transaction.reversed.v1",
        source: "/kura",
        subject: transactionId(original),
        data: {index: original},
      });
    } else if (kind === "account.updated") {
      const account = [accounts.padaria, accounts.oficina, accounts.livia, accounts.float][drafts.length % 4];
      if (account) drafts.push({type: "kura.account.updated.v1", source: "/kura", subject: account.id, data: {}});
    } else {
      drafts.push({
        type: "kura.scheduled_transaction.posted.v1",
        source: "/kura",
        subject: makeId(`scheduled:${drafts.length}`),
        data: {index: 60 + (drafts.length % 80)},
      });
    }
  }
  return drafts;
}

function buildEventData(draft: Draft, time: string): Record<string, unknown> {
  const index = typeof draft.data.index === "number" ? draft.data.index : 0;
  if (draft.type === "kura.transaction.created.v1") return buildTransaction(index, time);
  if (draft.type === "kura.transaction.reversed.v1") {
    return {...buildTransaction(index, time), reversed_by: makeId(`reversal:${index}`), version: 2};
  }
  if (draft.type === "kura.hold.created.v1") return buildHold(index, time, "pending");
  if (draft.type === "kura.hold.committed.v1") return buildHold(index, time, "committed");
  if (draft.type === "kura.hold.canceled.v1") return buildHold(index, time, "canceled");
  if (draft.type === "kura.hold.expired.v1") {
    return {...buildHold(index, time, "canceled"), cancel_reason: "expired"};
  }
  if (draft.type === "kura.scheduled_transaction.posted.v1") {
    return {
      id: draft.subject,
      ledger_id: ledgers.main.id,
      status: "posted",
      scheduled_for: time,
      transaction_id: transactionId(index),
      description: "Monthly merchant settlement",
    };
  }
  return draft.data;
}

function buildEvents(): StreamEvent[] {
  const random = createRandom(7);
  const drafts = buildDrafts();
  const span = 7 * 86_400_000;
  const start = now.getTime() - span;
  const timed: {time: number; draft: Draft}[] = drafts.map((draft, index) => ({
    time: start + ((index + random() * 0.9) / drafts.length) * (span - 30 * 60_000),
    draft,
  }));
  for (let day = 6; day >= 0; day -= 1) {
    const time = new Date(daysAgo(day, 6, 10)).getTime();
    if (time < now.getTime()) {
      timed.push({
        time,
        draft: {
          type: "kura.daily_close.completed.v1",
          source: "/kura",
          subject: makeId(`daily-close:${day}`),
          data: {
            id: makeId(`daily-close:${day}`),
            ledger_id: ledgers.main.id,
            date: daysAgo(day + 1).slice(0, 10),
            status: "balanced",
            accounts: Object.keys(accounts).length,
            discrepancies: 0,
          },
        },
      });
    }
  }
  const extras: {time: string; draft: Draft}[] = [
    {
      time: daysAgo(5, 13, 12),
      draft: {
        type: "kura.holder.created.v1",
        source: "/kura",
        subject: holders.helio.id,
        data: buildHolder(holders.helio, "individual", daysAgo(5, 13, 12)),
      },
    },
    {
      time: daysAgo(5, 13, 14),
      draft: {
        type: "kura.account.created.v1",
        source: "/kura",
        subject: accounts.helio.id,
        data: buildAccount(accounts.helio, "Hélio Bastos wallet", daysAgo(5, 13, 14)),
      },
    },
    {
      time: daysAgo(3, 15, 2),
      draft: {
        type: "kura.holder.created.v1",
        source: "/kura",
        subject: holders.estudio.id,
        data: buildHolder(holders.estudio, "company", daysAgo(3, 15, 2)),
      },
    },
    {
      time: daysAgo(3, 15, 5),
      draft: {
        type: "kura.account.created.v1",
        source: "/kura",
        subject: accounts.estudio.id,
        data: buildAccount(accounts.estudio, "Estúdio Maré Alta settlement", daysAgo(3, 15, 5)),
      },
    },
    {
      time: daysAgo(4, 12, 40),
      draft: {
        type: "kagi.user.created.v1",
        source: "/kagi",
        subject: orlaPeople.beatriz.id,
        data: {
          id: orlaPeople.beatriz.id,
          username: orlaPeople.beatriz.username,
          name: orlaPeople.beatriz.name,
          profile: orlaPeople.beatriz.profile,
          status: "active",
        },
      },
    },
    {
      time: daysAgo(4, 12, 41),
      draft: {
        type: "kagi.access.granted.v1",
        source: "/kagi",
        subject: orlaPeople.beatriz.id,
        data: {subject: orlaPeople.beatriz.id, profile: "finance-operator", granted_by: orlaPeople.marina.id},
      },
    },
    {
      time: daysAgo(1, 16, 25),
      draft: {
        type: "kagi.access.revoked.v1",
        source: "/kagi",
        subject: orlaPeople.camila.id,
        data: {subject: orlaPeople.camila.id, scopes: ["kura:transactions:reverse"], revoked_by: orlaPeople.marina.id},
      },
    },
    {
      time: legacyDisabledAt,
      draft: {
        type: "nagare.subscription.disabled.v1",
        source: "/nagare",
        subject: subscriptions.legacy.id,
        data: {
          id: subscriptions.legacy.id,
          url: subscriptions.legacy.url,
          status: "disabled",
          disabled_reason: "failing",
        },
      },
    },
  ];
  for (const extra of extras) timed.push({time: new Date(extra.time).getTime(), draft: extra.draft});
  timed.sort((a, b) => a.time - b.time);
  return timed.map(({time, draft}, index) => {
    const seq = 48_211 + index;
    const iso = new Date(time).toISOString();
    return {
      id: makeId(`event:${seq}`),
      seq,
      type: draft.type,
      source: draft.source,
      subject: draft.subject,
      time: iso,
      specversion: "1.0",
      datacontenttype: "application/json",
      data: buildEventData(draft, iso),
    };
  });
}

export const eventStore: StreamEvent[] = buildEvents();

const backoffSeconds = [0, 30, 120, 600, 3_600, 10_800, 21_600, 43_200];

type Outcome = "ok" | "retried" | "pending" | "dead";

interface Failure {
  status?: number;
  error?: string;
  duration: number;
}

const failures: Failure[] = [
  {status: 503, duration: 84},
  {status: 502, duration: 61},
  {status: 500, duration: 212},
  {error: "context deadline exceeded: no response within 15s", duration: 15_000},
  {status: 429, duration: 38},
];

const legacyFailures: Failure[] = [
  {error: "dial tcp: connect: connection refused", duration: 12},
  {status: 502, duration: 45},
  {error: "context deadline exceeded: no response within 15s", duration: 15_000},
];

function buildAttempts(
  random: () => number,
  createdAt: number,
  count: number,
  success: number | undefined,
  pool: Failure[],
): DeliveryAttempt[] {
  const attempts: DeliveryAttempt[] = [];
  for (let number = 1; number <= count; number += 1) {
    const planned = createdAt + (backoffSeconds[number - 1] ?? 43_200) * 1_000 + Math.floor(random() * 900);
    const at = Math.min(planned, now.getTime() - (count - number + 1) * 45_000);
    const last = number === count;
    if (last && success !== undefined) {
      attempts.push({
        number,
        attempted_at: new Date(at).toISOString(),
        duration_ms: 40 + Math.floor(random() * 260),
        response_status: success,
      });
    } else {
      const failure = pool[Math.floor(random() * pool.length)] ?? {status: 503, duration: 80};
      attempts.push({
        number,
        attempted_at: new Date(at).toISOString(),
        duration_ms: failure.duration + Math.floor(random() * 40),
        ...(failure.status === undefined ? {} : {response_status: failure.status}),
        ...(failure.error === undefined ? {} : {error: failure.error}),
      });
    }
  }
  return attempts;
}

export function summarizeDelivery(base: Delivery, attempts: DeliveryAttempt[]): Delivery {
  const last = attempts.at(-1);
  return {
    id: base.id,
    subscription_id: base.subscription_id,
    event_id: base.event_id,
    event_type: base.event_type,
    status: base.status,
    created_at: base.created_at,
    attempts: attempts.length,
    ...(base.delivered_at === undefined ? {} : {delivered_at: base.delivered_at}),
    ...(base.next_attempt_at === undefined ? {} : {next_attempt_at: base.next_attempt_at}),
    ...(last ? {last_attempt_at: last.attempted_at} : {}),
    ...(last?.response_status === undefined ? {} : {last_response_status: last.response_status}),
    ...(last?.error === undefined ? {} : {last_error: last.error}),
  };
}

function pickOutcome(random: () => number, key: string, position: number): Outcome {
  if (key === "legacy") return "dead";
  if (position === 0 && key !== "ledger") return "pending";
  const roll = random();
  if (key === "payments" && position === 9) return "dead";
  if (key === "risk" && (position === 14 || position === 27)) return "dead";
  return roll < 0.88 ? "ok" : "retried";
}

function buildDeliveries(): Map<string, StoredDelivery[]> {
  const store = new Map<string, StoredDelivery[]>();
  const keys = Object.keys(subscriptions);
  for (const subscription of subscriptionStore) {
    const key = keys.find((name) => makeId(`subscription:${name}`) === subscription.id) ?? "";
    const random = createRandom(subscription.id.charCodeAt(0) * 131 + key.length);
    const cutoff = subscription.disabled_at ? new Date(subscription.disabled_at).getTime() : Infinity;
    const matching = eventStore
      .filter((event) => matchesFilters(event.type, subscription.event_types))
      .filter((event) => new Date(event.time).getTime() < cutoff)
      .toReversed()
      .slice(0, key === "legacy" ? 25 : 40);
    const success = key === "ledger" ? 204 : key === "risk" ? 202 : 200;
    const deliveries = matching.map((event, position): StoredDelivery => {
      const outcome = pickOutcome(random, key, position);
      const createdAt = new Date(event.time).getTime() + 200 + Math.floor(random() * 600);
      const pool = key === "legacy" ? legacyFailures : failures;
      const count =
        outcome === "ok" ? 1 : outcome === "retried" ? 2 + Math.floor(random() * 2) : outcome === "pending" ? 2 : 8;
      const attempts = buildAttempts(
        random,
        createdAt,
        count,
        outcome === "ok" || outcome === "retried" ? success : undefined,
        pool,
      );
      const last = attempts.at(-1);
      const base: Delivery = {
        id: makeId(`delivery:${key}:${event.seq}`),
        subscription_id: subscription.id,
        event_id: event.id,
        event_type: event.type,
        status: outcome === "pending" ? "pending" : outcome === "dead" ? "dead" : "delivered",
        attempts: attempts.length,
        created_at: new Date(createdAt).toISOString(),
      };
      if (last && base.status === "delivered") {
        base.delivered_at = new Date(new Date(last.attempted_at).getTime() + last.duration_ms).toISOString();
      }
      if (base.status === "pending") {
        base.next_attempt_at = new Date(now.getTime() + 90_000).toISOString();
      }
      return {delivery: summarizeDelivery(base, attempts), attempts};
    });
    store.set(subscription.id, deliveries);
  }
  return store;
}

export const deliveryStore: Map<string, StoredDelivery[]> = buildDeliveries();
