import type {components} from "@/api/schema/kura";
import {now} from "../seed";
import {
  type Account,
  type Asset,
  buildAccounts,
  buildAssets,
  buildFeePackages,
  buildHolders,
  buildLedgers,
  buildRoutes,
  type FeePackage,
  type Holder,
  type Ledger,
  type Route,
} from "./kura-catalog";

type Schemas = components["schemas"];
export type Transaction = Schemas["Transaction"];
export type Entry = Schemas["Entry"];
export type Hold = Schemas["Hold"];
export type Balance = Schemas["Balance"];
export type Leg = Schemas["Leg"];
export type ScheduledTransaction = Schemas["ScheduledTransaction"];
export type StatementEntry = Schemas["StatementEntry"];
export type SimulatedLeg = Schemas["SimulatedLeg"];
export type Direction = "debit" | "credit";

export type PostingCode =
  | "KURA-0001"
  | "KURA-0002"
  | "KURA-0004"
  | "KURA-0008"
  | "KURA-0009"
  | "KURA-0010"
  | "KURA-0011"
  | "KURA-0016"
  | "KURA-0019";

export interface Failure<Code extends string> {
  failure: Code;
  detail: string;
}

export interface Draft {
  account_id: string;
  asset: string;
  balance_key: string;
  direction: Direction;
  amount: bigint;
  kind: "principal" | "fee";
}

interface BalancePoint {
  at: string;
  posted: bigint;
  on_hold: bigint;
  version: number;
}

export interface BalanceState {
  account_id: string;
  asset: string;
  balance_key: string;
  posted: bigint;
  on_hold: bigint;
  version: number;
  updated_at: string;
  overdraft_limit?: string;
  history: BalancePoint[];
}

export interface PostInput {
  ledger_id: string;
  drafts: Draft[];
  at: string;
  id?: string;
  type?: Transaction["type"];
  description?: string;
  external_id?: string;
  group_id?: string;
  metadata?: Record<string, string>;
  route_code?: string;
  route_version?: number;
  hold_id?: string;
  reversal_of?: string;
  scheduled_transaction_id?: string;
  noted?: boolean;
  release?: {account_id: string; asset: string; balance_key: string; amount: bigint};
}

export interface KuraStore {
  ledgers: Ledger[];
  assets: Asset[];
  holders: Holder[];
  accounts: Account[];
  routes: Route[];
  fees: FeePackage[];
  transactions: Transaction[];
  holds: Hold[];
  scheduled: ScheduledTransaction[];
  balances: Map<string, BalanceState>;
  feeUsage: Map<string, number>;
}

export function createStore(): KuraStore {
  return {
    ledgers: buildLedgers(),
    assets: buildAssets(),
    holders: buildHolders(),
    accounts: buildAccounts(),
    routes: buildRoutes(),
    fees: buildFeePackages(),
    transactions: [],
    holds: [],
    scheduled: [],
    balances: new Map(),
    feeUsage: new Map(),
  };
}

export function readBalanceId(accountId: string, asset: string, balanceKey: string): string {
  return `${accountId}/${asset}/${balanceKey}`;
}

export function findAccount(store: KuraStore, accountId: string): Account | undefined {
  return store.accounts.find((account) => account.id === accountId);
}

export function findTransaction(store: KuraStore, transactionId: string): Transaction | undefined {
  return store.transactions.find((transaction) => transaction.id === transactionId);
}

export function ensureBalance(store: KuraStore, accountId: string, asset: string, balanceKey: string): BalanceState {
  const id = readBalanceId(accountId, asset, balanceKey);
  const existing = store.balances.get(id);
  if (existing) return existing;
  const created: BalanceState = {
    account_id: accountId,
    asset,
    balance_key: balanceKey,
    posted: 0n,
    on_hold: 0n,
    version: 0,
    updated_at: now.toISOString(),
    history: [],
  };
  store.balances.set(id, created);
  return created;
}

function readSign(account: Account, direction: Direction): bigint {
  return account.normal_side === direction ? 1n : -1n;
}

function readFloor(account: Account, balance: BalanceState): bigint | undefined {
  if (!account.allow_overdraft) return 0n;
  if (balance.overdraft_limit === undefined) return undefined;
  return -BigInt(balance.overdraft_limit);
}

export function toBalance(store: KuraStore, balance: BalanceState, point?: BalancePoint): Balance {
  const account = findAccount(store, balance.account_id);
  const posted = point ? point.posted : balance.posted;
  const onHold = point ? point.on_hold : balance.on_hold;
  const limit = account?.allow_overdraft && balance.overdraft_limit ? BigInt(balance.overdraft_limit) : 0n;
  return {
    account_id: balance.account_id,
    asset: balance.asset,
    balance_key: balance.balance_key,
    posted: posted.toString(),
    on_hold: onHold.toString(),
    available: (posted - onHold + limit).toString(),
    overdraft_limit: balance.overdraft_limit,
    updated_at: point ? point.at : balance.updated_at,
    version: point ? point.version : balance.version,
  };
}

export function readPointAt(balance: BalanceState, at: string): BalancePoint | undefined {
  let found: BalancePoint | undefined;
  for (const point of balance.history) {
    if (point.at <= at) found = point;
  }
  return found;
}

function recordPoint(balance: BalanceState, at: string) {
  balance.version += 1;
  balance.updated_at = at;
  balance.history.push({at, posted: balance.posted, on_hold: balance.on_hold, version: balance.version});
}

export function readAvailable(store: KuraStore, accountId: string, asset: string, balanceKey = "default"): bigint {
  const balance = store.balances.get(readBalanceId(accountId, asset, balanceKey));
  if (!balance) return 0n;
  return balance.posted - balance.on_hold;
}

function checkAccounts(store: KuraStore, ledgerId: string, drafts: Draft[]): Failure<PostingCode> | undefined {
  for (const draft of drafts) {
    const account = findAccount(store, draft.account_id);
    if (!account || account.ledger_id !== ledgerId) {
      return {failure: "KURA-0008", detail: `Account ${draft.account_id} is not in this ledger.`};
    }
    if (account.status === "blocked") return {failure: "KURA-0002", detail: `Account ${account.alias} is blocked.`};
    if (account.status === "closed") return {failure: "KURA-0016", detail: `Account ${account.alias} is closed.`};
    if (!store.assets.some((asset) => asset.code === draft.asset)) {
      return {failure: "KURA-0009", detail: `Asset ${draft.asset} is not in the catalog.`};
    }
  }
  return undefined;
}

function checkBalanced(drafts: Draft[]): Failure<"KURA-0004"> | undefined {
  const sums = new Map<string, bigint>();
  for (const draft of drafts) {
    const signed = draft.direction === "debit" ? draft.amount : -draft.amount;
    sums.set(draft.asset, (sums.get(draft.asset) ?? 0n) + signed);
  }
  for (const [asset, sum] of sums) {
    if (sum !== 0n) return {failure: "KURA-0004", detail: `Debits and credits in ${asset} differ by ${sum}.`};
  }
  if (drafts.length < 2) return {failure: "KURA-0004", detail: "A transaction needs at least two legs."};
  return undefined;
}

function checkFunds(store: KuraStore, input: PostInput): Failure<"KURA-0001"> | undefined {
  const deltas = new Map<string, bigint>();
  for (const draft of input.drafts) {
    const account = findAccount(store, draft.account_id);
    if (!account) continue;
    const id = readBalanceId(draft.account_id, draft.asset, draft.balance_key);
    deltas.set(id, (deltas.get(id) ?? 0n) + readSign(account, draft.direction) * draft.amount);
  }
  for (const [id, delta] of deltas) {
    if (delta >= 0n) continue;
    const [accountId, asset, balanceKey] = id.split("/");
    const account = findAccount(store, accountId);
    if (!account) continue;
    const balance = ensureBalance(store, accountId, asset, balanceKey);
    const floor = readFloor(account, balance);
    if (floor === undefined) continue;
    const release =
      input.release && readBalanceId(input.release.account_id, input.release.asset, input.release.balance_key) === id
        ? input.release.amount
        : 0n;
    if (balance.posted + delta - (balance.on_hold - release) < floor) {
      return {failure: "KURA-0001", detail: `Account ${account.alias} has no funds for this ${asset} posting.`};
    }
  }
  return undefined;
}

export function postTransaction(store: KuraStore, input: PostInput): Transaction | Failure<PostingCode> {
  const drafts = input.drafts.filter((draft) => draft.amount > 0n);
  const failure =
    checkAccounts(store, input.ledger_id, drafts) ??
    checkBalanced(drafts) ??
    (input.noted ? undefined : checkFunds(store, {...input, drafts}));
  if (failure) return failure;
  const id = input.id ?? crypto.randomUUID();
  if (input.noted) {
    const noted: Transaction = {
      id,
      ledger_id: input.ledger_id,
      type: "noted",
      description: input.description,
      external_id: input.external_id,
      group_id: input.group_id,
      metadata: input.metadata,
      route_code: input.route_code,
      route_version: input.route_version,
      created_at: input.at,
      entries: drafts.map((draft, index) => ({
        id: `${id.slice(0, 24)}${(index + 1).toString(16).padStart(12, "0")}`,
        account_id: draft.account_id,
        asset: draft.asset,
        balance_key: draft.balance_key,
        direction: draft.direction,
        amount: draft.amount.toString(),
        kind: draft.kind,
      })),
      version: 1,
    };
    store.transactions.push(noted);
    return noted;
  }
  if (input.release) {
    const held = ensureBalance(store, input.release.account_id, input.release.asset, input.release.balance_key);
    held.on_hold -= input.release.amount;
  }
  const entries: Entry[] = drafts.map((draft, index) => {
    const account = findAccount(store, draft.account_id);
    const balance = ensureBalance(store, draft.account_id, draft.asset, draft.balance_key);
    const before = balance.posted;
    balance.posted += (account ? readSign(account, draft.direction) : 1n) * draft.amount;
    recordPoint(balance, input.at);
    return {
      id: `${id.slice(0, 24)}${(index + 1).toString(16).padStart(12, "0")}`,
      account_id: draft.account_id,
      asset: draft.asset,
      balance_key: draft.balance_key,
      direction: draft.direction,
      amount: draft.amount.toString(),
      kind: draft.kind,
      balance_before: before.toString(),
      balance_after: balance.posted.toString(),
      version: balance.version,
    };
  });
  const transaction: Transaction = {
    id,
    ledger_id: input.ledger_id,
    type: input.type ?? "posting",
    description: input.description,
    external_id: input.external_id,
    group_id: input.group_id,
    metadata: input.metadata,
    route_code: input.route_code,
    route_version: input.route_version,
    hold_id: input.hold_id,
    reversal_of: input.reversal_of,
    scheduled_transaction_id: input.scheduled_transaction_id,
    created_at: input.at,
    entries,
    version: 1,
  };
  store.transactions.push(transaction);
  return transaction;
}

export function isFailure<Code extends string>(value: object | Failure<Code>): value is Failure<Code> {
  return "failure" in value;
}

export function findRoute(store: KuraStore, ledgerId: string, code: string, version?: number): Route | undefined {
  const versions = store.routes.filter((route) => route.ledger_id === ledgerId && route.code === code);
  if (version === undefined) return versions.at(-1);
  return versions.find((route) => route.version === version);
}

export function findRouteAt(store: KuraStore, ledgerId: string, code: string, at: string): Route | undefined {
  const versions = store.routes.filter(
    (route) => route.ledger_id === ledgerId && route.code === code && route.created_at <= at,
  );
  return versions.at(-1);
}

export function findFees(store: KuraStore, ledgerId: string, code: string, version?: number): FeePackage | undefined {
  const versions = store.fees.filter((fees) => fees.ledger_id === ledgerId && fees.route_code === code);
  if (version === undefined) return versions.at(-1);
  return versions.find((fees) => fees.version === version);
}

function findFeesAt(store: KuraStore, ledgerId: string, code: string, at: string): FeePackage | undefined {
  return store.fees
    .filter((fees) => fees.ledger_id === ledgerId && fees.route_code === code && fees.created_at <= at)
    .at(-1);
}

export function buildRouteDrafts(
  route: Route,
  amount: bigint,
  params: Record<string, string>,
): Draft[] | Failure<"KURA-0011"> {
  const wanted = new Set(route.legs.flatMap((leg) => (leg.account_param ? [leg.account_param] : [])));
  for (const name of wanted) {
    if (!params[name]) return {failure: "KURA-0011", detail: `The route needs the account "${name}".`};
  }
  for (const name of Object.keys(params)) {
    if (!wanted.has(name)) return {failure: "KURA-0011", detail: `The route has no account "${name}".`};
  }
  const drafts: Draft[] = route.legs.map((leg) => {
    const source = leg.amount.source;
    const value =
      source === "amount"
        ? amount
        : source === "fixed"
          ? BigInt(leg.amount.value ?? "0")
          : (amount * BigInt(leg.amount.basis_points ?? 0)) / 10_000n;
    return {
      account_id: leg.account_id ?? params[leg.account_param ?? ""] ?? "",
      asset: leg.asset,
      balance_key: leg.balance_key ?? "default",
      direction: leg.direction,
      amount: value,
      kind: "principal",
    };
  });
  for (const direction of ["debit", "credit"] as const) {
    for (const asset of new Set(route.legs.map((leg) => leg.asset))) {
      const indexes = route.legs.flatMap((leg, index) =>
        leg.amount.source === "share" && leg.direction === direction && leg.asset === asset ? [index] : [],
      );
      if (indexes.length === 0) continue;
      const basis = indexes.reduce((sum, index) => sum + BigInt(route.legs[index].amount.basis_points ?? 0), 0n);
      const total = (amount * basis) / 10_000n;
      const last = indexes[indexes.length - 1];
      const others = indexes.slice(0, -1).reduce((sum, index) => sum + drafts[index].amount, 0n);
      drafts[last].amount = total - others;
    }
  }
  return drafts;
}

export function computeFee(fee: FeePackage["fees"][number], amount: bigint): bigint {
  const tier = fee.tiers.filter((candidate) => BigInt(candidate.from_amount) <= amount).at(-1);
  if (!tier) return 0n;
  const percent = amount * BigInt(tier.basis_points ?? 0);
  const rounded = percent / 10_000n + (percent % 10_000n >= 5_000n ? 1n : 0n);
  let value = BigInt(tier.fixed ?? "0") + rounded;
  if (fee.minimum !== undefined && value < BigInt(fee.minimum)) value = BigInt(fee.minimum);
  if (fee.maximum !== undefined && value > BigInt(fee.maximum)) value = BigInt(fee.maximum);
  return value;
}

export function buildFeeDrafts(
  store: KuraStore,
  fees: FeePackage | undefined,
  amount: bigint,
  params: Record<string, string>,
  at: string,
  count: boolean,
): Draft[] {
  if (!fees || fees.status !== "active") return [];
  const drafts: Draft[] = [];
  for (const fee of fees.fees) {
    const debitId = fee.debit.account_id ?? params[fee.debit.account_param ?? ""] ?? "";
    const creditId = fee.credit.account_id ?? params[fee.credit.account_param ?? ""] ?? "";
    const debitAccount = findAccount(store, debitId);
    const exempt =
      (fees.exemptions.account_ids ?? []).includes(debitId) ||
      (debitAccount?.holder_id !== undefined && (fees.exemptions.holder_ids ?? []).includes(debitAccount.holder_id));
    if (exempt) continue;
    const free = fees.exemptions.free_per_month ?? 0;
    if (free > 0) {
      const key = `${fees.ledger_id}/${fees.route_code}/${debitId}/${at.slice(0, 7)}`;
      const used = store.feeUsage.get(key) ?? 0;
      if (count) store.feeUsage.set(key, used + 1);
      if (used < free) continue;
    }
    const value = computeFee(fee, amount);
    if (value === 0n) continue;
    drafts.push(
      {
        account_id: debitId,
        asset: fee.asset,
        balance_key: fee.debit.balance_key ?? "default",
        direction: "debit",
        amount: value,
        kind: "fee",
      },
      {
        account_id: creditId,
        asset: fee.asset,
        balance_key: fee.credit.balance_key ?? "default",
        direction: "credit",
        amount: value,
        kind: "fee",
      },
    );
  }
  return drafts;
}

export interface RoutePosting {
  ledger_id: string;
  route_code: string;
  route_version?: number;
  amount: bigint;
  accounts: Record<string, string>;
  at: string;
}

export interface RoutedDrafts {
  route: Route;
  drafts: Draft[];
}

export function buildRoutedDrafts(
  store: KuraStore,
  posting: RoutePosting,
  count: boolean,
  historical = false,
): RoutedDrafts | Failure<"KURA-0010" | "KURA-0011" | "KURA-0019"> {
  const latest = findRoute(store, posting.ledger_id, posting.route_code);
  if (!latest) return {failure: "KURA-0010", detail: `The ledger has no route ${posting.route_code}.`};
  if (latest.status !== "active") return {failure: "KURA-0019", detail: `Route ${posting.route_code} is inactive.`};
  const route = historical
    ? (findRouteAt(store, posting.ledger_id, posting.route_code, posting.at) ?? latest)
    : posting.route_version
      ? findRoute(store, posting.ledger_id, posting.route_code, posting.route_version)
      : latest;
  if (!route) return {failure: "KURA-0010", detail: `Route ${posting.route_code} has no such version.`};
  const principal = buildRouteDrafts(route, posting.amount, posting.accounts);
  if (isFailure(principal)) return principal;
  const fees = historical
    ? findFeesAt(store, posting.ledger_id, posting.route_code, posting.at)
    : findFees(store, posting.ledger_id, posting.route_code);
  return {
    route,
    drafts: [...principal, ...buildFeeDrafts(store, fees, posting.amount, posting.accounts, posting.at, count)],
  };
}

export function placeHold(store: KuraStore, hold: Omit<Hold, "balance_version" | "version">): Hold {
  const balance = ensureBalance(store, hold.account_id, hold.asset, hold.balance_key);
  balance.on_hold += BigInt(hold.amount);
  recordPoint(balance, hold.created_at);
  const placed: Hold = {...hold, balance_version: balance.version, version: 1};
  store.holds.push(placed);
  return placed;
}

export function cancelHold(store: KuraStore, hold: Hold, at: string, reason: "requested" | "expired") {
  const balance = ensureBalance(store, hold.account_id, hold.asset, hold.balance_key);
  balance.on_hold -= BigInt(hold.amount);
  recordPoint(balance, at);
  hold.status = "canceled";
  hold.cancel_reason = reason;
  hold.settled_at = at;
  hold.version += 1;
}

export function commitHold(
  store: KuraStore,
  hold: Hold,
  drafts: Draft[],
  input: Omit<PostInput, "drafts" | "ledger_id" | "type" | "hold_id" | "release">,
): Transaction | Failure<PostingCode> {
  const posted = postTransaction(store, {
    ...input,
    drafts,
    ledger_id: hold.ledger_id,
    type: "hold_commit",
    hold_id: hold.id,
    release: {
      account_id: hold.account_id,
      asset: hold.asset,
      balance_key: hold.balance_key,
      amount: BigInt(hold.amount),
    },
  });
  if (isFailure(posted)) return posted;
  const committed = drafts
    .filter(
      (draft) => draft.account_id === hold.account_id && draft.direction === "debit" && draft.kind === "principal",
    )
    .reduce((sum, draft) => sum + draft.amount, 0n);
  hold.status = "committed";
  hold.committed_amount = committed.toString();
  hold.transaction_id = posted.id;
  hold.settled_at = input.at;
  hold.version += 1;
  return posted;
}

export type ReversalCode =
  | "KURA-0001"
  | "KURA-0002"
  | "KURA-0004"
  | "KURA-0016"
  | "KURA-0006"
  | "KURA-0007"
  | "KURA-0018";

export interface ReversalLeg {
  account_id: string;
  asset: string;
  balance_key?: string;
  direction: Direction;
  amount: string;
}

export function reverseTransaction(
  store: KuraStore,
  original: Transaction,
  input: {
    at: string;
    legs?: ReversalLeg[];
    description?: string;
    external_id?: string;
    metadata?: Record<string, string>;
    id?: string;
  },
): Transaction | Failure<ReversalCode> {
  if (original.type === "reversal" || original.type === "noted") {
    return {failure: "KURA-0007", detail: "Only postings and hold commits can be reversed."};
  }
  const remaining = original.entries.map((entry) => BigInt(entry.amount) - BigInt(entry.reversed_amount ?? "0"));
  if (remaining.every((value) => value === 0n)) {
    return {failure: "KURA-0006", detail: "Everything in this transaction is already reversed."};
  }
  const amounts = original.entries.map(() => 0n);
  if (input.legs && input.legs.length > 0) {
    for (const leg of input.legs) {
      const index = original.entries.findIndex(
        (entry, position) =>
          entry.account_id === leg.account_id &&
          entry.asset === leg.asset &&
          entry.balance_key === (leg.balance_key ?? "default") &&
          entry.direction === leg.direction &&
          amounts[position] === 0n,
      );
      if (index < 0) return {failure: "KURA-0018", detail: "A reversal leg names no leg of the original."};
      const value = BigInt(leg.amount);
      if (value > remaining[index]) {
        return {failure: "KURA-0018", detail: "A reversal leg exceeds what remains of the original."};
      }
      amounts[index] = value;
    }
  } else {
    remaining.forEach((value, index) => {
      amounts[index] = value;
    });
  }
  const drafts: Draft[] = original.entries.map((entry, index) => ({
    account_id: entry.account_id,
    asset: entry.asset,
    balance_key: entry.balance_key,
    direction: entry.direction === "debit" ? "credit" : "debit",
    amount: amounts[index],
    kind: entry.kind,
  }));
  const posted = postTransaction(store, {
    id: input.id,
    ledger_id: original.ledger_id,
    drafts,
    at: input.at,
    type: "reversal",
    description: input.description ?? `Estorno: ${original.description ?? original.id}`,
    external_id: input.external_id,
    group_id: original.group_id,
    metadata: input.metadata ?? {reason: "requested", original_external_id: original.external_id ?? ""},
    route_code: original.route_code,
    route_version: original.route_version,
    reversal_of: original.id,
  });
  if (isFailure(posted)) {
    return posted.failure === "KURA-0008" ||
      posted.failure === "KURA-0009" ||
      posted.failure === "KURA-0010" ||
      posted.failure === "KURA-0011" ||
      posted.failure === "KURA-0019"
      ? {failure: "KURA-0004", detail: posted.detail}
      : {failure: posted.failure, detail: posted.detail};
  }
  original.entries.forEach((entry, index) => {
    if (amounts[index] > 0n) {
      entry.reversed_amount = (BigInt(entry.reversed_amount ?? "0") + amounts[index]).toString();
    }
  });
  original.reversals = [...(original.reversals ?? []), posted.id];
  original.reversed_by = posted.id;
  original.version += 1;
  return posted;
}

export function buildStatement(
  store: KuraStore,
  accountId: string,
  asset: string,
  balanceKey: string,
): StatementEntry[] {
  const rows: StatementEntry[] = [];
  for (const transaction of store.transactions) {
    if (transaction.type === "noted") continue;
    for (const entry of transaction.entries) {
      if (entry.account_id !== accountId || entry.asset !== asset || entry.balance_key !== balanceKey) continue;
      rows.push({
        entry_id: entry.id,
        transaction_id: transaction.id,
        amount: entry.amount,
        asset: entry.asset,
        balance_key: entry.balance_key,
        balance_before: entry.balance_before ?? "0",
        balance_after: entry.balance_after ?? "0",
        created_at: transaction.created_at,
        description: transaction.description,
        direction: entry.direction,
        group_id: transaction.group_id,
        kind: entry.kind,
        reversal_of: transaction.reversal_of,
        reversed_amount: entry.reversed_amount,
        reversed_by: transaction.reversed_by,
        version: entry.version ?? 0,
      });
    }
  }
  return rows.toReversed();
}
