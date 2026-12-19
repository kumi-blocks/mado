import type {components} from "@/api/schema/kura";
import {now, TIME_ZONE} from "../seed";
import {readLocalDay} from "./kura";
import {findAccount, type KuraStore} from "./kura-store";

type DailyClose = components["schemas"]["DailyClose"];
type DailyCloseBalance = components["schemas"]["DailyCloseBalance"];
type DailyCloseAsset = components["schemas"]["DailyCloseAsset"];

const DAY = 86_400_000;
const OFFSET = 3 * 3_600_000;
const CLOSED_DAYS = 30;
const UNBALANCED_DAY = 12;

function readStart(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + OFFSET).toISOString();
}

function readEnd(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + OFFSET + DAY).toISOString();
}

export function listCloseDays(): string[] {
  const today = readLocalDay(now.toISOString());
  const days: string[] = [];
  for (let back = 1; back <= CLOSED_DAYS; back += 1) {
    days.push(new Date(Date.parse(`${today}T12:00:00.000Z`) - back * DAY).toISOString().slice(0, 10));
  }
  return days;
}

export function buildCloseBalances(store: KuraStore, ledgerId: string, day: string): DailyCloseBalance[] {
  const start = readStart(day);
  const end = readEnd(day);
  const rows: DailyCloseBalance[] = [];
  for (const balance of store.balances.values()) {
    const account = findAccount(store, balance.account_id);
    if (!account || account.ledger_id !== ledgerId) continue;
    const before = balance.history.filter((point) => point.at < start).at(-1);
    const during = balance.history.filter((point) => point.at >= start && point.at < end);
    if (during.length === 0) continue;
    let credits = 0n;
    let debits = 0n;
    let operations = 0;
    for (const transaction of store.transactions) {
      if (transaction.created_at < start || transaction.created_at >= end || transaction.type === "noted") continue;
      for (const entry of transaction.entries) {
        if (
          entry.account_id !== balance.account_id ||
          entry.asset !== balance.asset ||
          entry.balance_key !== balance.balance_key
        ) {
          continue;
        }
        operations += 1;
        if (entry.direction === "credit") credits += BigInt(entry.amount);
        else debits += BigInt(entry.amount);
      }
    }
    const last = during.at(-1) ?? before;
    rows.push({
      account_id: balance.account_id,
      asset: balance.asset,
      balance_key: balance.balance_key,
      opening_posted: (before?.posted ?? 0n).toString(),
      opening_on_hold: (before?.on_hold ?? 0n).toString(),
      closing_posted: (last?.posted ?? 0n).toString(),
      closing_on_hold: (last?.on_hold ?? 0n).toString(),
      credits: credits.toString(),
      debits: debits.toString(),
      first_version: during[0]?.version ?? before?.version ?? 0,
      last_version: last?.version ?? 0,
      operations_count: operations,
    });
  }
  return rows.toSorted((a, b) => b.operations_count - a.operations_count || a.account_id.localeCompare(b.account_id));
}

export function buildClose(store: KuraStore, ledgerId: string, day: string): DailyClose {
  const start = readStart(day);
  const end = readEnd(day);
  const assets = new Map<string, {credits: bigint; debits: bigint; count: number}>();
  let transactions = 0;
  let operations = 0;
  for (const transaction of store.transactions) {
    if (transaction.ledger_id !== ledgerId || transaction.created_at < start || transaction.created_at >= end) continue;
    transactions += 1;
    for (const entry of transaction.entries) {
      operations += 1;
      const sums = assets.get(entry.asset) ?? {credits: 0n, debits: 0n, count: 0};
      if (entry.direction === "credit") sums.credits += BigInt(entry.amount);
      else sums.debits += BigInt(entry.amount);
      sums.count += 1;
      assets.set(entry.asset, sums);
    }
  }
  const assetRows: DailyCloseAsset[] = [...assets.entries()]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([asset, sums]) => ({
      asset,
      credits: sums.credits.toString(),
      debits: sums.debits.toString(),
      entries_count: sums.count,
      noted_credits: "0",
      noted_debits: "0",
    }));
  const balances = buildCloseBalances(store, ledgerId, day);
  const unbalanced = day === listCloseDays()[UNBALANCED_DAY - 1];
  const moved = balances.find((balance) => balance.operations_count > 0) ?? balances[0];
  return {
    ledger_id: ledgerId,
    day,
    timezone: TIME_ZONE,
    starts_at: start,
    ends_at: end,
    closed_at: new Date(Date.parse(end) + 17 * 60_000).toISOString(),
    assets: assetRows,
    balances_count: balances.length,
    operations_count: operations,
    transactions_count: transactions,
    status: unbalanced && moved ? "unbalanced" : "balanced",
    discrepancies:
      unbalanced && moved
        ? [
            {
              check: "opening_matches_previous_close",
              account_id: moved.account_id,
              asset: moved.asset,
              balance_key: moved.balance_key,
              expected: moved.opening_posted,
              actual: (BigInt(moved.opening_posted) - 1_000n).toString(),
              detail: "The opening balance differs from the previous close by 10.00; a re-close is scheduled.",
            },
          ]
        : [],
  };
}

export function buildCloses(store: KuraStore, ledgerId: string, from?: string, to?: string): DailyClose[] {
  return listCloseDays()
    .filter((day) => (!from || day >= from) && (!to || day <= to))
    .map((day) => buildClose(store, ledgerId, day));
}
