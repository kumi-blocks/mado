import type {components} from "@/api/schema/kiroku";
import {
  accounts,
  daysAgo,
  holders,
  holdId,
  ledgers,
  makeId,
  now,
  operators,
  orlaApps,
  orlaPeople,
  platform,
  subscriptions,
  tenants,
  transactionId,
} from "../seed";
import {
  createRandom,
  readHash,
  readTransactionAmount,
  readTransactionDescription,
  readTransactionRoute,
} from "./nagare";

type Schemas = components["schemas"];
export type Entry = Schemas["EntryDocument"];
export type Settings = Schemas["Settings"];
export type Export = Schemas["Export"];
export type Checkpoint = Schemas["CheckpointDocument"];
export type ArchiveRef = Schemas["ArchiveRef"];
type Chain = "change" | "access";

interface Actor {
  id: string;
  type: string;
  label: string;
}

const people = Object.values(orlaPeople);
const peopleActors: Record<keyof typeof orlaPeople, Actor> = {
  marina: {id: orlaPeople.marina.id, type: "user", label: orlaPeople.marina.name},
  rafael: {id: orlaPeople.rafael.id, type: "user", label: orlaPeople.rafael.name},
  lucia: {id: orlaPeople.lucia.id, type: "user", label: orlaPeople.lucia.name},
  tiago: {id: orlaPeople.tiago.id, type: "user", label: orlaPeople.tiago.name},
  camila: {id: orlaPeople.camila.id, type: "user", label: orlaPeople.camila.name},
  otavio: {id: orlaPeople.otavio.id, type: "user", label: orlaPeople.otavio.name},
  beatriz: {id: orlaPeople.beatriz.id, type: "user", label: orlaPeople.beatriz.name},
};
const appActors = {
  payments: {id: orlaApps.payments.id, type: "app", label: orlaApps.payments.displayName},
  backoffice: {id: orlaApps.backoffice.id, type: "app", label: orlaApps.backoffice.displayName},
  reconciler: {id: orlaApps.reconciler.id, type: "app", label: orlaApps.reconciler.displayName},
};
const nagareActor: Actor = {id: "nagare", type: "service", label: "Nagare"};

const officeIps: Record<string, string> = {
  marina: "198.51.100.24",
  rafael: "198.51.100.31",
  lucia: "198.51.100.17",
  tiago: "192.0.2.58",
  camila: "198.51.100.42",
  otavio: "192.0.2.77",
  beatriz: "198.51.100.36",
};
const appIp = "203.0.113.10";

interface Draft {
  kind: Chain;
  source: string;
  action: string;
  actor: Actor;
  target: {type: string; id: string};
  result: "success" | "failure";
  details: Record<string, unknown>;
  errorCode?: string;
  ip?: string;
  businessHours: boolean;
}

function pickOf<T>(random: () => number, items: readonly T[], fallback: T): T {
  return items[Math.floor(random() * items.length)] ?? fallback;
}

function readPersonKey(actor: Actor): string {
  return Object.entries(peopleActors).find(([, value]) => value.id === actor.id)?.[0] ?? "";
}

function buildUserDraft(draft: Omit<Draft, "ip" | "businessHours">): Draft {
  return {...draft, ip: officeIps[readPersonKey(draft.actor)], businessHours: true};
}

function buildAppDraft(draft: Omit<Draft, "ip" | "businessHours">): Draft {
  return {...draft, ip: appIp, businessHours: false};
}

type Template = (random: () => number, counter: {transaction: number; hold: number}) => Draft;

const templates: [number, Template][] = [
  [
    50,
    (random, counter) => {
      const index = counter.transaction;
      counter.transaction += 1;
      const failed = random() < 0.06;
      return buildAppDraft({
        kind: "change",
        source: "kura",
        action: "kura.transaction.created",
        actor: random() < 0.85 ? appActors.payments : appActors.backoffice,
        target: {type: "transaction", id: transactionId(index)},
        result: failed ? "failure" : "success",
        ...(failed ? {errorCode: "KURA-0001"} : {}),
        details: {
          ledger_id: ledgers.main.id,
          type: "posting",
          amount: readTransactionAmount(index),
          asset: "BRL",
          route_code: readTransactionRoute(index),
          description: readTransactionDescription(index),
        },
      });
    },
  ],
  [
    16,
    (random, counter) => {
      const index = ((counter.hold - 1) % 12) + 1;
      counter.hold += 1;
      return buildAppDraft({
        kind: "change",
        source: "kura",
        action: "kura.hold.created",
        actor: appActors.payments,
        target: {type: "hold", id: holdId(index)},
        result: "success",
        details: {
          account_id: pickOf(random, [accounts.livia, accounts.gustavo, accounts.helio], accounts.livia).id,
          amount: readTransactionAmount(index + 300),
          asset: "BRL",
          description: "Card authorization",
        },
      });
    },
  ],
  [
    10,
    (random, counter) => {
      const index = ((Math.max(counter.hold - 1 - Math.floor(random() * 5), 1) - 1) % 12) + 1;
      return buildAppDraft({
        kind: "change",
        source: "kura",
        action: "kura.hold.committed",
        actor: appActors.payments,
        target: {type: "hold", id: holdId(index)},
        result: "success",
        details: {
          transaction_id: transactionId(100 + index),
          committed_amount: readTransactionAmount(index + 300),
          asset: "BRL",
        },
      });
    },
  ],
  [
    4,
    (random, counter) => {
      const index = Math.max(counter.transaction - 3 - Math.floor(random() * 10), 1);
      const actor = random() < 0.5 ? peopleActors.rafael : peopleActors.beatriz;
      return buildUserDraft({
        kind: "change",
        source: "kura",
        action: "kura.transaction.reversed",
        actor,
        target: {type: "transaction", id: transactionId(index)},
        result: "success",
        details: {
          reversal_id: makeId(`reversal:${index}`),
          amount: readTransactionAmount(index),
          asset: "BRL",
          reason: pickOf(
            random,
            ["Duplicate charge reported by the merchant", "Customer dispute accepted", "Wrong destination account"],
            "Customer dispute accepted",
          ),
        },
      });
    },
  ],
  [
    4,
    (_random, counter) => {
      const index = counter.transaction;
      counter.transaction += 1;
      return buildAppDraft({
        kind: "change",
        source: "kura",
        action: "kura.transaction.created",
        actor: appActors.reconciler,
        target: {type: "transaction", id: transactionId(index)},
        result: "success",
        details: {
          ledger_id: ledgers.main.id,
          type: "posting",
          route_code: "settlement.daily",
          description: "Daily settlement to the float account",
          amount: readTransactionAmount(index),
          asset: "BRL",
        },
      });
    },
  ],
  [
    3,
    (random) => {
      const account = pickOf(random, [accounts.padaria, accounts.oficina, accounts.estudio], accounts.padaria);
      return buildUserDraft({
        kind: "change",
        source: "kura",
        action: "kura.account.created",
        actor: peopleActors.beatriz,
        target: {type: "account", id: account.id},
        result: "success",
        details: {ledger_id: ledgers.main.id, alias: account.code, holder_id: account.holder, normal_side: "credit"},
      });
    },
  ],
  [
    2,
    (random) => {
      const holder = pickOf(random, [holders.estudio, holders.helio, holders.gustavo], holders.helio);
      return buildUserDraft({
        kind: "change",
        source: "kura",
        action: "kura.holder.created",
        actor: peopleActors.rafael,
        target: {type: "holder", id: holder.id},
        result: "success",
        details: {name: holder.name, type: holder === holders.estudio ? "company" : "individual"},
      });
    },
  ],
  [
    2,
    (random) =>
      buildUserDraft({
        kind: "change",
        source: "kagi",
        action: "kagi.profile.updated",
        actor: peopleActors.marina,
        target: {type: "profile", id: pickOf(random, ["finance-operator", "support", "developer"], "support")},
        result: "success",
        details: {scopes_added: ["kura:statements:read"], scopes_removed: []},
      }),
  ],
  [
    2,
    (random) => {
      const person = pickOf(random, [orlaPeople.beatriz, orlaPeople.otavio, orlaPeople.camila], orlaPeople.beatriz);
      return buildUserDraft({
        kind: "change",
        source: "kagi",
        action: "kagi.user.access_updated",
        actor: peopleActors.marina,
        target: {type: "user", id: person.id},
        result: "success",
        details: {profile: person.profile, break_glass: false},
      });
    },
  ],
  [
    2,
    (random) => {
      const app = pickOf(random, [orlaApps.payments, orlaApps.backoffice, orlaApps.reconciler], orlaApps.payments);
      return buildUserDraft({
        kind: "change",
        source: "kagi",
        action: "kagi.app.secret_rotated",
        actor: peopleActors.tiago,
        target: {type: "app", id: app.id},
        result: "success",
        details: {app: app.name, previous_secret_valid_for_seconds: 86_400},
      });
    },
  ],
  [
    2,
    (random) =>
      buildUserDraft({
        kind: "change",
        source: "nagare",
        action: "nagare.subscription.secret_rotated",
        actor: peopleActors.tiago,
        target: {
          type: "subscription",
          id: pickOf(random, [subscriptions.payments.id, subscriptions.ledger.id], subscriptions.payments.id),
        },
        result: "success",
        details: {overlap_seconds: 86_400},
      }),
  ],
  [
    2,
    (random) =>
      buildUserDraft({
        kind: "change",
        source: "nagare",
        action: "nagare.delivery.retried",
        actor: random() < 0.5 ? peopleActors.tiago : peopleActors.camila,
        target: {type: "delivery", id: makeId(`delivery:retried:${Math.floor(random() * 1e6)}`)},
        result: "success",
        details: {subscription_id: subscriptions.risk.id},
      }),
  ],
  [
    30,
    (random) => {
      const person = pickOf(random, people, orlaPeople.marina);
      const actor = Object.values(peopleActors).find((item) => item.id === person.id) ?? peopleActors.marina;
      return buildUserDraft({
        kind: "access",
        source: "kagi",
        action: "kagi.signin.succeeded",
        actor,
        target: {type: "user", id: person.id},
        result: "success",
        details: {method: "password", mfa: "totp", application: "console"},
      });
    },
  ],
  [
    5,
    (random) => {
      const person = pickOf(random, [orlaPeople.rafael, orlaPeople.camila, orlaPeople.beatriz], orlaPeople.rafael);
      const actor = Object.values(peopleActors).find((item) => item.id === person.id) ?? peopleActors.rafael;
      return buildUserDraft({
        kind: "access",
        source: "kagi",
        action: "kagi.signin.failed",
        actor,
        target: {type: "user", id: person.id},
        result: "failure",
        errorCode: "KUMI-0002",
        details: {method: "password", reason: "invalid_credentials", application: "console"},
      });
    },
  ],
  [
    3,
    (random, counter) =>
      buildUserDraft({
        kind: "access",
        source: "kura",
        action: "kura.transaction.reversed",
        actor: peopleActors.camila,
        target: {
          type: "transaction",
          id: transactionId(Math.max(counter.transaction - 1 - Math.floor(random() * 8), 1)),
        },
        result: "failure",
        errorCode: "KUMI-0003",
        details: {required_scope: "kura:transactions:reverse"},
      }),
  ],
];

const fixedDrafts: {days: number; hour: number; minute: number; draft: Draft}[] = [
  {
    days: 20,
    hour: 14,
    minute: 32,
    draft: buildUserDraft({
      kind: "change",
      source: "kiroku",
      action: "kiroku.settings.updated",
      actor: peopleActors.marina,
      target: {type: "settings", id: "audit"},
      result: "success",
      details: {archive_years: {from: 2, to: 5}, change_hot_days: {from: 180, to: 365}},
    }),
  },
  {
    days: 26,
    hour: 10,
    minute: 4,
    draft: buildUserDraft({
      kind: "change",
      source: "kagi",
      action: "kagi.mfa_policy.updated",
      actor: peopleActors.marina,
      target: {type: "mfa_policy", id: "default"},
      result: "success",
      details: {required: true, methods: ["totp", "passkey"]},
    }),
  },
  {
    days: 12,
    hour: 11,
    minute: 18,
    draft: buildUserDraft({
      kind: "change",
      source: "kagi",
      action: "kagi.user.created",
      actor: peopleActors.marina,
      target: {type: "user", id: orlaPeople.beatriz.id},
      result: "success",
      details: {username: orlaPeople.beatriz.username, profile: orlaPeople.beatriz.profile},
    }),
  },
  {
    days: 3,
    hour: 9,
    minute: 47,
    draft: buildUserDraft({
      kind: "change",
      source: "nagare",
      action: "nagare.subscription.updated",
      actor: peopleActors.tiago,
      target: {type: "subscription", id: subscriptions.legacy.id},
      result: "success",
      details: {status: {from: "active", to: "paused"}},
    }),
  },
  {
    days: 3,
    hour: 16,
    minute: 2,
    draft: buildUserDraft({
      kind: "change",
      source: "nagare",
      action: "nagare.subscription.updated",
      actor: peopleActors.tiago,
      target: {type: "subscription", id: subscriptions.legacy.id},
      result: "success",
      details: {status: {from: "paused", to: "active"}},
    }),
  },
  {
    days: 2,
    hour: 14,
    minute: 20,
    draft: {
      kind: "change",
      source: "nagare",
      action: "nagare.subscription.disabled",
      actor: nagareActor,
      target: {type: "subscription", id: subscriptions.legacy.id},
      result: "success",
      details: {reason: "failing", url: subscriptions.legacy.url},
      businessHours: false,
    },
  },
];

const firstSeq: Record<Chain, number> = {change: 18_204, access: 9_731};

function readTime(random: () => number, businessHours: boolean): number {
  const days = random() * 30;
  const base = new Date(now.getTime() - days * 86_400_000);
  if (businessHours)
    base.setUTCHours(11 + Math.floor(random() * 10), Math.floor(random() * 60), Math.floor(random() * 60));
  return Math.min(base.getTime(), now.getTime() - 5 * 60_000);
}

interface TimedDraft {
  time: number;
  draft: Draft;
}

function listOrlaDrafts(random: () => number): TimedDraft[] {
  const total = templates.reduce((sum, [weight]) => sum + weight, 0);
  const counter = {transaction: 76, hold: 1};
  const timed: TimedDraft[] = [];
  for (let i = 0; i < 194; i += 1) {
    let roll = random() * total;
    const template = templates.find(([weight]) => (roll -= weight) < 0)?.[1] ?? templates[0]?.[1];
    if (!template) continue;
    const draft = template(random, counter);
    timed.push({time: readTime(random, draft.businessHours), draft});
  }
  for (const fixed of fixedDrafts) {
    timed.push({time: new Date(daysAgo(fixed.days, fixed.hour, fixed.minute)).getTime(), draft: fixed.draft});
  }
  return timed;
}

function buildAct(
  days: number,
  operator: keyof typeof operators,
  action: string,
  target: Draft["target"],
  details = {},
  source = "kanri",
): TimedDraft {
  return {
    time: new Date(daysAgo(days, 14, days % 60)).getTime(),
    draft: {
      kind: "change",
      source,
      action,
      actor: {id: operators[operator].id, type: "user", label: operators[operator].name},
      target,
      result: "success",
      details: {...details, operator: {id: operators[operator].id, role: "kumi_operator", mfa: true}},
      ip: "203.0.113.24",
      businessHours: true,
    },
  };
}

// listOperatorDrafts are the acts of Kumi's operators: Kanri records them in Kumi's own trail and, without the name of the
// operator, in the customer's (ADR 27).
function listOperatorDrafts(tenantId?: string): TimedDraft[] {
  return [
    buildAct(
      110,
      "helena",
      "tenant.contract_changed",
      {type: "tenant", id: tenants.vereda.id},
      {plan: "enterprise v2"},
    ),
    buildAct(45, "helena", "tenant.contract_changed", {type: "tenant", id: tenants.orla.id}, {plan: "growth v3"}),
    buildAct(200, "bruno", "invitation.sent", {type: "tenant", id: tenants.orla.id}, {}, "kagi"),
    buildAct(30, "bruno", "tenant.contract_changed", {type: "tenant", id: makeId("tenant:ancora")}),
    buildAct(12, "bruno", "tenant.suspended", {type: "tenant", id: makeId("tenant:vento-sul")}, {reason: "request"}),
    buildAct(6, "bruno", "tenant.suspended", {type: "tenant", id: tenants.pacato.id}, {reason: "payment"}),
    buildAct(5, "helena", "tenant.close_requested", {type: "tenant", id: tenants.ferro.id}),
    buildAct(4, "bruno", "tenant.closed", {type: "tenant", id: tenants.ferro.id}),
    buildAct(2, "helena", "tenant.created", {type: "tenant", id: tenants.nimbo.id}, {plan: "growth v3"}),
  ]
    .filter((entry) => tenantId === undefined || entry.draft.target.id === tenantId)
    .map(({time, draft}) => ({
      time,
      draft: tenantId === undefined ? draft : {...draft, actor: {...draft.actor, label: ""}},
    }));
}

function buildEntries(random: () => number, drafts: TimedDraft[]): Entry[] {
  const timed = drafts.toSorted((a, b) => a.time - b.time);
  const heads: Record<Chain, {seq: number; hash: string}> = {
    change: {seq: firstSeq.change - 1, hash: readHash("chain:change:archive")},
    access: {seq: firstSeq.access - 1, hash: readHash("chain:access:archive")},
  };
  return timed.map(({time, draft}, index) => {
    const head = heads[draft.kind];
    const seq = head.seq + 1;
    const id = makeId(`entry:${draft.kind}:${seq}`);
    const recordHash = readHash(`record:${id}`);
    const integrity = {seq, prev_hash: head.hash, record_hash: recordHash, data_hash: readHash(`data:${id}`)};
    heads[draft.kind] = {seq, hash: recordHash};
    const occurred = new Date(time).toISOString();
    return {
      id,
      event_id: makeId(`audit-event:${index}`),
      chain: draft.kind,
      kind: draft.kind,
      source: draft.source,
      action: draft.action,
      actor: draft.actor,
      target: draft.target,
      result: draft.result,
      details: draft.details,
      occurred_at: occurred,
      recorded_at: new Date(time + 400 + Math.floor(random() * 2_200)).toISOString(),
      trace_id: readHash(`trace:${id}`).slice(0, 32),
      integrity,
      ...(draft.ip ? {client_ip: draft.ip} : {}),
      ...(draft.errorCode ? {error_code: draft.errorCode} : {}),
    };
  });
}

const orlaRandom = createRandom(30);

export const entryStore: Entry[] = buildEntries(orlaRandom, [
  ...listOrlaDrafts(orlaRandom),
  ...listOperatorDrafts(tenants.orla.id),
]).toReversed();

const platformEntries = buildEntries(createRandom(7), listOperatorDrafts()).toReversed();
const veredaEntries = buildEntries(createRandom(8), listOperatorDrafts(tenants.vereda.id)).toReversed();

export function listEntriesOf(tenantId: string): Entry[] {
  if (tenantId === tenants.orla.id) return entryStore;
  return tenantId === platform.tenantId ? platformEntries : veredaEntries;
}

export function readChainEntries(chain: Chain): Entry[] {
  return entryStore.filter((entry) => entry.chain === chain).toSorted((a, b) => a.integrity.seq - b.integrity.seq);
}

export function readFirstSeq(chain: Chain): number {
  return firstSeq[chain];
}

export function buildArchive(chain: Chain): ArchiveRef {
  const month = new Date(now.getTime() - 400 * 86_400_000).toISOString().slice(0, 7);
  return {
    month,
    first_seq: chain === "change" ? 16_902 : 9_105,
    last_seq: firstSeq[chain] - 1,
    last_hash: readHash(`chain:${chain}:archive`),
    manifest: `orla-pay/${chain}/${month}/manifest.json`,
  };
}

export const signingKid = "kiroku-2026-09";

function readBase64URL(seed: string, length: number): string {
  const bytes = readHash(seed)
    .repeat(3)
    .match(/../g)
    ?.map((pair) => Number.parseInt(pair, 16));
  const text = btoa(String.fromCharCode(...(bytes ?? [])))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  return text.slice(0, length);
}

export const checkpointKey = {
  kty: "EC" as const,
  crv: "P-256" as const,
  alg: "ES256" as const,
  use: "sig" as const,
  kid: signingKid,
  x: readBase64URL("jwk:x", 43),
  y: readBase64URL("jwk:y", 43),
};

export function buildCheckpoints(chain: Chain): Checkpoint[] {
  const entries = readChainEntries(chain);
  return entries
    .filter((_, index) => (index + 1) % 10 === 0 || index === entries.length - 1)
    .map((entry) => ({
      id: makeId(`checkpoint:${chain}:${entry.integrity.seq}`),
      chain,
      seq: entry.integrity.seq,
      record_hash: entry.integrity.record_hash,
      at: new Date(new Date(entry.recorded_at).getTime() + 60_000).toISOString(),
      kid: signingKid,
      signature: readBase64URL(`signature:${chain}:${entry.integrity.seq}`, 86),
    }))
    .toReversed();
}

export const settingsStore: Settings = {
  change_hot_days: 365,
  access_hot_days: 90,
  archive_years: 5,
  access_reads: "sensitive",
  stream_kinds: ["change"],
  version: 3,
  updated_at: daysAgo(20, 14, 32),
};

export interface StoredExport {
  body: Export;
  entries: Entry[];
  readyAt: number;
}

export const exportStore = new Map<string, StoredExport>();
