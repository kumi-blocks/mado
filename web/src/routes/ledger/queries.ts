import {infiniteQueryOptions, queryOptions} from "@tanstack/react-query";
import {kura} from "@/api/client";
import {isApiError, readData} from "@/api/problem";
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
export type Holder = components["schemas"]["Holder"];
export type Hold = components["schemas"]["Hold"];
export type Route = components["schemas"]["Route"];
export type RouteLeg = components["schemas"]["RouteLeg"];
export type FeePackage = components["schemas"]["FeePackage"];
export type Fee = components["schemas"]["Fee"];
export type SimulatedLeg = components["schemas"]["SimulatedLeg"];
export type ScheduledTransaction = components["schemas"]["ScheduledTransaction"];
export type DailyClose = components["schemas"]["DailyClose"];
export type DailyCloseBalance = components["schemas"]["DailyCloseBalance"];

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

export const holdersQuery = infiniteQueryOptions({
  queryKey: ["kura", "holders"],
  queryFn: ({pageParam}) =>
    readData(kura.GET("/kura/v1/holders", {params: {query: {limit: pageSize, cursor: readCursor(pageParam)}}})),
  initialPageParam: "",
  getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : undefined),
});

export function holderQuery(holderId: string) {
  return queryOptions({
    queryKey: ["kura", "holders", holderId],
    retry: retryWhileProjecting,
    retryDelay: projectingRetryDelay,
    queryFn: () => readData(kura.GET("/kura/v1/holders/{holder_id}", {params: {path: {holder_id: holderId}}})),
  });
}

export function holderAccountsQuery(holderId: string) {
  return infiniteQueryOptions({
    queryKey: ["kura", "accounts", {holderId}],
    queryFn: ({pageParam}) =>
      readData(
        kura.GET("/kura/v1/holders/{holder_id}/accounts", {
          params: {path: {holder_id: holderId}, query: {limit: pageSize, cursor: readCursor(pageParam)}},
        }),
      ),
    initialPageParam: "",
    getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : undefined),
  });
}

export function holdsQuery(accountId?: string) {
  return infiniteQueryOptions({
    queryKey: ["kura", "holds", {accountId: accountId ?? ""}],
    queryFn: ({pageParam}) =>
      readData(
        kura.GET("/kura/v1/holds", {
          params: {query: {account_id: accountId, limit: pageSize, cursor: readCursor(pageParam)}},
        }),
      ),
    initialPageParam: "",
    getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : undefined),
  });
}

export function holdQuery(holdId: string) {
  return queryOptions({
    queryKey: ["kura", "holds", holdId],
    retry: retryWhileProjecting,
    retryDelay: projectingRetryDelay,
    queryFn: () => readData(kura.GET("/kura/v1/holds/{hold_id}", {params: {path: {hold_id: holdId}}})),
  });
}

export function routesQuery(ledgerId: string) {
  return infiniteQueryOptions({
    queryKey: ["kura", "routes", {ledgerId}],
    queryFn: ({pageParam}) =>
      readData(
        kura.GET("/kura/v1/ledgers/{ledger_id}/routes", {
          params: {path: {ledger_id: ledgerId}, query: {limit: pageSize, cursor: readCursor(pageParam)}},
        }),
      ),
    initialPageParam: "",
    getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : undefined),
  });
}

export function routeQuery(ledgerId: string, routeCode: string) {
  return queryOptions({
    queryKey: ["kura", "routes", ledgerId, routeCode],
    retry: retryWhileProjecting,
    retryDelay: projectingRetryDelay,
    queryFn: () =>
      readData(
        kura.GET("/kura/v1/ledgers/{ledger_id}/routes/{route_code}", {
          params: {path: {ledger_id: ledgerId, route_code: routeCode}},
        }),
      ),
  });
}

export function routeVersionQuery(ledgerId: string, routeCode: string, version: number) {
  return queryOptions({
    queryKey: ["kura", "routes", ledgerId, routeCode, "versions", version],
    queryFn: () =>
      readData(
        kura.GET("/kura/v1/ledgers/{ledger_id}/routes/{route_code}/versions/{route_version}", {
          params: {path: {ledger_id: ledgerId, route_code: routeCode, route_version: version}},
        }),
      ),
    enabled: version > 0,
    staleTime: Infinity,
  });
}

// feePackageQuery answers null for a route without a fee package, which Kura answers with 404.
export function feePackageQuery(ledgerId: string, routeCode: string) {
  return queryOptions({
    queryKey: ["kura", "fees", ledgerId, routeCode],
    queryFn: async () => {
      try {
        return await readData(
          kura.GET("/kura/v1/ledgers/{ledger_id}/routes/{route_code}/fees", {
            params: {path: {ledger_id: ledgerId, route_code: routeCode}},
          }),
        );
      } catch (error) {
        if (isApiError(error) && error.status === 404) return null;
        throw error;
      }
    },
  });
}

export function feeVersionQuery(ledgerId: string, routeCode: string, version: number) {
  return queryOptions({
    queryKey: ["kura", "fees", ledgerId, routeCode, "versions", version],
    queryFn: () =>
      readData(
        kura.GET("/kura/v1/ledgers/{ledger_id}/routes/{route_code}/fees/versions/{fee_version}", {
          params: {path: {ledger_id: ledgerId, route_code: routeCode, fee_version: version}},
        }),
      ),
    enabled: version > 0,
    staleTime: Infinity,
  });
}

export function scheduledTransactionsQuery(ledgerId: string) {
  return infiniteQueryOptions({
    queryKey: ["kura", "scheduled", {ledgerId}],
    queryFn: ({pageParam}) =>
      readData(
        kura.GET("/kura/v1/scheduled-transactions", {
          params: {query: {ledger_id: ledgerId, limit: pageSize, cursor: readCursor(pageParam)}},
        }),
      ),
    initialPageParam: "",
    getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : undefined),
  });
}

export function scheduledTransactionQuery(scheduledId: string) {
  return queryOptions({
    queryKey: ["kura", "scheduled", scheduledId],
    retry: retryWhileProjecting,
    retryDelay: projectingRetryDelay,
    queryFn: () =>
      readData(
        kura.GET("/kura/v1/scheduled-transactions/{scheduled_transaction_id}", {
          params: {path: {scheduled_transaction_id: scheduledId}},
        }),
      ),
  });
}

export function closesQuery(ledgerId: string) {
  return infiniteQueryOptions({
    queryKey: ["kura", "closes", {ledgerId}],
    queryFn: ({pageParam}) =>
      readData(
        kura.GET("/kura/v1/ledgers/{ledger_id}/closes", {
          params: {path: {ledger_id: ledgerId}, query: {limit: pageSize, cursor: readCursor(pageParam)}},
        }),
      ),
    initialPageParam: "",
    getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : undefined),
  });
}

export function closeQuery(ledgerId: string, day: string) {
  return queryOptions({
    queryKey: ["kura", "closes", ledgerId, day],
    queryFn: () =>
      readData(kura.GET("/kura/v1/ledgers/{ledger_id}/closes/{day}", {params: {path: {ledger_id: ledgerId, day}}})),
  });
}

export function closeBalancesQuery(ledgerId: string, day: string) {
  return infiniteQueryOptions({
    queryKey: ["kura", "closes", ledgerId, day, "balances"],
    queryFn: ({pageParam}) =>
      readData(
        kura.GET("/kura/v1/ledgers/{ledger_id}/closes/{day}/balances", {
          params: {path: {ledger_id: ledgerId, day}, query: {limit: 200, cursor: readCursor(pageParam)}},
        }),
      ),
    initialPageParam: "",
    getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : undefined),
  });
}

export interface BalanceAt {
  accountId: string;
  asset: string;
  balanceKey: string;
  at: string;
}

// balanceAtQuery answers the balance as it was at an instant, or null when it had not moved by then (Kura's 404).
export function balanceAtQuery(point: BalanceAt) {
  return queryOptions({
    queryKey: ["kura", "balances", point.accountId, "at", point],
    queryFn: async () => {
      try {
        return await readData(
          kura.GET("/kura/v1/accounts/{account_id}/balances/{asset}", {
            params: {
              path: {account_id: point.accountId, asset: point.asset},
              query: {balance_key: point.balanceKey, at: point.at},
            },
          }),
        );
      } catch (error) {
        if (isApiError(error) && error.status === 404) return null;
        throw error;
      }
    },
    enabled: point.asset !== "" && point.at !== "",
    staleTime: Infinity,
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
