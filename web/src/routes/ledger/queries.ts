import {infiniteQueryOptions, queryOptions} from "@tanstack/react-query";
import {kura} from "@/api/client";
import {readData} from "@/api/problem";
import type {components} from "@/api/schema/kura";
import {projectingRetryDelay, retryWhileProjecting} from "@/lib/projection";

export type Ledger = components["schemas"]["Ledger"];
export type Account = components["schemas"]["Account"];
export type Asset = components["schemas"]["Asset"];
export type Transaction = components["schemas"]["Transaction"];
export type Leg = components["schemas"]["Leg"];
export type Entry = components["schemas"]["Entry"];
export type Balance = components["schemas"]["Balance"];
export type StatementEntry = components["schemas"]["StatementEntry"];

const pageSize = 50;

function readCursor(cursor: string): string | undefined {
  return cursor || undefined;
}

export const ledgersQuery = infiniteQueryOptions({
  queryKey: ["kura", "ledgers"],
  queryFn: ({pageParam}) =>
    readData(kura.GET("/kura/v1/ledgers", {params: {query: {limit: pageSize, cursor: readCursor(pageParam)}}})),
  initialPageParam: "",
  getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : undefined),
});

export function ledgerQuery(ledgerId: string) {
  return queryOptions({
    queryKey: ["kura", "ledgers", ledgerId],
    retry: retryWhileProjecting,
    retryDelay: projectingRetryDelay,
    queryFn: () => readData(kura.GET("/kura/v1/ledgers/{ledger_id}", {params: {path: {ledger_id: ledgerId}}})),
  });
}

export function accountsQuery(ledgerId: string) {
  return infiniteQueryOptions({
    queryKey: ["kura", "accounts", {ledgerId}],
    queryFn: ({pageParam}) =>
      readData(
        kura.GET("/kura/v1/accounts", {
          params: {query: {ledger_id: ledgerId, limit: pageSize, cursor: readCursor(pageParam)}},
        }),
      ),
    initialPageParam: "",
    getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : undefined),
  });
}

export function accountQuery(accountId: string) {
  return queryOptions({
    queryKey: ["kura", "accounts", accountId],
    retry: retryWhileProjecting,
    retryDelay: projectingRetryDelay,
    queryFn: () => readData(kura.GET("/kura/v1/accounts/{account_id}", {params: {path: {account_id: accountId}}})),
  });
}

export function balancesQuery(accountId: string) {
  return queryOptions({
    queryKey: ["kura", "balances", accountId],
    queryFn: () =>
      readData(
        kura.GET("/kura/v1/accounts/{account_id}/balances", {
          params: {path: {account_id: accountId}, query: {limit: 200}},
        }),
      ),
  });
}

export function statementQuery(accountId: string, asset: string) {
  return infiniteQueryOptions({
    queryKey: ["kura", "statement", accountId, asset],
    queryFn: ({pageParam}) =>
      readData(
        kura.GET("/kura/v1/accounts/{account_id}/statement", {
          params: {path: {account_id: accountId}, query: {asset, limit: pageSize, cursor: readCursor(pageParam)}},
        }),
      ),
    initialPageParam: "",
    getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : undefined),
    enabled: asset !== "",
  });
}

export const assetsQuery = infiniteQueryOptions({
  queryKey: ["kura", "assets"],
  queryFn: ({pageParam}) =>
    readData(kura.GET("/kura/v1/assets", {params: {query: {limit: 200, cursor: readCursor(pageParam)}}})),
  initialPageParam: "",
  getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : undefined),
});

export function transactionsQuery(ledgerId: string) {
  return infiniteQueryOptions({
    queryKey: ["kura", "transactions", {ledgerId}],
    queryFn: ({pageParam}) =>
      readData(
        kura.GET("/kura/v1/transactions", {
          params: {query: {ledger_id: ledgerId, limit: pageSize, cursor: readCursor(pageParam)}},
        }),
      ),
    initialPageParam: "",
    getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : undefined),
  });
}

export function transactionQuery(transactionId: string) {
  return queryOptions({
    queryKey: ["kura", "transactions", transactionId],
    retry: retryWhileProjecting,
    retryDelay: projectingRetryDelay,
    queryFn: () =>
      readData(kura.GET("/kura/v1/transactions/{transaction_id}", {params: {path: {transaction_id: transactionId}}})),
  });
}

export function readScale(assets: Asset[], code: string): number {
  return assets.find((asset) => asset.code === code)?.scale ?? 0;
}

// compareMinorUnits orders two amounts in minor units as numbers, for a table sorted by amount.
export function compareMinorUnits(a: string, b: string): number {
  const difference = BigInt(a || "0") - BigInt(b || "0");
  return difference === 0n ? 0 : difference > 0n ? 1 : -1;
}
