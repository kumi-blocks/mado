import {queryOptions} from "@tanstack/react-query";
import {kagi, kanri, kiroku, kura, nagare} from "@/api/client";
import {readData} from "@/api/problem";
import type {components as KuraComponents} from "@/api/schema/kura";

export type OverviewTransaction = KuraComponents["schemas"]["Transaction"];

export const recentTransactionsQuery = queryOptions({
  queryKey: ["kura", "transactions", {scope: "overview"}],
  queryFn: () => readData(kura.GET("/kura/v1/transactions", {params: {query: {limit: 200}}})),
});

export const overviewAssetsQuery = queryOptions({
  queryKey: ["kura", "assets", {scope: "overview"}],
  queryFn: () => readData(kura.GET("/kura/v1/assets", {params: {query: {limit: 200}}})),
  staleTime: 5 * 60_000,
});

export const pendingHoldsQuery = queryOptions({
  queryKey: ["kura", "holds", {scope: "overview", status: "pending"}],
  queryFn: () => readData(kura.GET("/kura/v1/holds", {params: {query: {status: "pending", limit: 200}}})),
});

export const overviewSubscriptionsQuery = queryOptions({
  queryKey: ["nagare", "subscriptions", {scope: "overview"}],
  queryFn: () => readData(nagare.GET("/nagare/v1/subscriptions", {params: {query: {limit: 100}}})),
});

export const overviewEntriesQuery = queryOptions({
  queryKey: ["kiroku", "entries", {scope: "overview"}],
  queryFn: () => readData(kiroku.GET("/kiroku/v1/entries", {params: {query: {limit: 6}}})),
});

export const overviewUsersQuery = queryOptions({
  queryKey: ["kagi", "users", {scope: "overview"}],
  queryFn: () => readData(kagi.GET("/v1/users", {params: {query: {limit: "200"}}})),
});

export const overviewTenantsQuery = queryOptions({
  queryKey: ["kanri", "tenants", {scope: "overview"}],
  queryFn: () => readData(kanri.GET("/kanri/v1/tenants", {params: {query: {limit: 200}}})),
});

export const overviewPlansQuery = queryOptions({
  queryKey: ["kanri", "plans"],
  queryFn: () => readData(kanri.GET("/kanri/v1/plans")),
});

export const overviewAuditQuery = queryOptions({
  queryKey: ["kagi", "audit", {scope: "overview"}],
  queryFn: () => readData(kagi.GET("/v1/audit", {params: {query: {limit: "6"}}})),
});

export const overviewKeysQuery = queryOptions({
  queryKey: ["kagi", "keys"],
  queryFn: () => readData(kagi.GET("/v1/keys")),
});

// readVolume answers what a transaction moved in an asset: the principal credited, which equals the principal debited.
export function readVolume(transaction: OverviewTransaction, asset: string): bigint {
  return transaction.entries
    .filter((entry) => entry.kind === "principal" && entry.direction === "credit" && entry.asset === asset)
    .reduce((sum, entry) => sum + BigInt(entry.amount), 0n);
}

// readMainAsset answers the asset most of the transactions move.
export function readMainAsset(transactions: OverviewTransaction[]): string | undefined {
  const counts = new Map<string, number>();
  for (const transaction of transactions) {
    for (const asset of new Set(transaction.entries.map((entry) => entry.asset))) {
      counts.set(asset, (counts.get(asset) ?? 0) + 1);
    }
  }
  return [...counts.entries()].toSorted((a, b) => b[1] - a[1])[0]?.[0];
}
