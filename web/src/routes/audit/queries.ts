import {infiniteQueryOptions, queryOptions} from "@tanstack/react-query";
import type {TFunction} from "i18next";
import {kagi, kiroku} from "@/api/client";
import {readData} from "@/api/problem";
import type {components as KagiComponents} from "@/api/schema/kagi";
import type {components} from "@/api/schema/kiroku";

type KagiSchemas = KagiComponents["schemas"];

export type Entry = components["schemas"]["EntryDocument"];
export type Settings = components["schemas"]["Settings"];
export type Export = components["schemas"]["Export"];
export type ExportFormat = Export["format"];

// isOperatorAct says a Kumi operator acted on the customer: the entry has the block that Kanri and Kagi write (ADR 27).
export function isOperatorAct(entry: Entry): boolean {
  const {operator} = entry.details as {operator?: {role?: string}};
  return operator?.role === "kumi_operator";
}

// readActorText names the actor where only text fits.
export function readActorText(t: TFunction<"audit">, entry: Entry): string {
  if (entry.actor.label) return entry.actor.label;
  return isOperatorAct(entry) ? `${t("trail.kumiOperator")} ${entry.actor.id}` : entry.actor.id;
}

export interface EntryFilter {
  kind?: "change" | "access";
  result?: "success" | "failure";
  source?: string;
  actor?: string;
  action?: string;
  from?: string;
  to?: string;
}

export function entriesQuery(filter: EntryFilter) {
  return infiniteQueryOptions({
    queryKey: ["kiroku", "entries", filter],
    queryFn: ({pageParam}) =>
      readData(
        kiroku.GET("/kiroku/v1/entries", {params: {query: {...filter, limit: 50, cursor: pageParam || undefined}}}),
      ),
    initialPageParam: "",
    getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : undefined),
  });
}

// kagiOperatorActions are what an operator does to a customer in Kagi. What one does in Kanri comes by its source.
const kagiOperatorActions = [
  "invitation.requested",
  "invitation.sent",
  "invitation.resent",
  "invitation.cancelled",
  "recovery.started",
  "recovery.cancelled",
  "domain.released",
];

// kumiActsQuery is what Kumi's operators did to the tenant, the latest first: the entries of its trail that say an
// operator acted, which are there with Kiroku off too (ADR 41, section 6).
export const kumiActsQuery = queryOptions({
  queryKey: ["kiroku", "entries", "kumi"],
  queryFn: async () => {
    const filters: EntryFilter[] = [
      {source: "kanri"},
      ...kagiOperatorActions.map((action) => ({source: "kagi", action})),
    ];
    const pages = await Promise.all(
      filters.map((query) => readData(kiroku.GET("/kiroku/v1/entries", {params: {query: {...query, limit: 50}}}))),
    );
    return pages
      .flatMap((page) => page.data ?? [])
      .filter(isOperatorAct)
      .toSorted((a, b) => b.occurred_at.localeCompare(a.occurred_at));
  },
});

export function entryQuery(entryId: string) {
  return queryOptions({
    queryKey: ["kiroku", "entries", entryId],
    queryFn: () => readData(kiroku.GET("/kiroku/v1/entries/{entry_id}", {params: {path: {entry_id: entryId}}})),
  });
}

export function exportQuery(exportId: string) {
  return queryOptions({
    queryKey: ["kiroku", "exports", exportId],
    queryFn: () => readData(kiroku.GET("/kiroku/v1/exports/{export_id}", {params: {path: {export_id: exportId}}})),
    refetchInterval: (query) => (query.state.data?.status === "pending" ? 2000 : false),
  });
}

export const settingsQuery = queryOptions({
  queryKey: ["kiroku", "settings"],
  queryFn: () => readData(kiroku.GET("/kiroku/v1/settings")),
});

export function buildExportURL(exportId: string): string {
  return `/api/kiroku/kiroku/v1/exports/${encodeURIComponent(exportId)}/content`;
}

export type PlatformEntry = KagiSchemas["AuditEntryBody"];
export type PlatformTargetType = PlatformEntry["target"]["type"];

// platformEntriesQuery is Kagi's own trail, the only one of the platform tenant, which has no Kiroku (ADR 32).
export const platformEntriesQuery = infiniteQueryOptions({
  queryKey: ["kagi", "audit"],
  queryFn: ({pageParam}) =>
    readData(kagi.GET("/v1/audit", {params: {query: {limit: "100", cursor: pageParam || undefined}}})),
  initialPageParam: "",
  getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : undefined),
});
