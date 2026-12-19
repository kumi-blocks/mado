import {infiniteQueryOptions, queryOptions} from "@tanstack/react-query";
import {kagi, kiroku} from "@/api/client";
import {readData} from "@/api/problem";
import type {components as KagiComponents} from "@/api/schema/kagi";
import type {components} from "@/api/schema/kiroku";

type KagiSchemas = KagiComponents["schemas"];

export type Entry = components["schemas"]["EntryDocument"];
export type Settings = components["schemas"]["Settings"];
export type Export = components["schemas"]["Export"];
export type ExportFormat = Export["format"];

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
