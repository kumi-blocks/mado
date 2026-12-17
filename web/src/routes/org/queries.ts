import {infiniteQueryOptions, queryOptions} from "@tanstack/react-query";
import {kagi} from "@/api/client";
import {readData} from "@/api/problem";
import type {components} from "@/api/schema/kagi";

export type User = components["schemas"]["UserBody"];
export type App = components["schemas"]["AppBody"];
export type ScopeCatalog = components["schemas"]["ScopeCatalogOutputBody"];

const pageSize = "50";

export const usersQuery = infiniteQueryOptions({
  queryKey: ["kagi", "users"],
  queryFn: ({pageParam}) =>
    readData(kagi.GET("/v1/users", {params: {query: {limit: pageSize, cursor: pageParam || undefined}}})),
  initialPageParam: "",
  getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : undefined),
});

export function userQuery(userId: string) {
  return queryOptions({
    queryKey: ["kagi", "users", userId],
    queryFn: () => readData(kagi.GET("/v1/users/{user_id}", {params: {path: {user_id: userId}}})),
  });
}

export const appsQuery = infiniteQueryOptions({
  queryKey: ["kagi", "apps"],
  queryFn: ({pageParam}) =>
    readData(kagi.GET("/v1/apps", {params: {query: {limit: pageSize, cursor: pageParam || undefined}}})),
  initialPageParam: "",
  getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : undefined),
});

export function appQuery(appId: string) {
  return queryOptions({
    queryKey: ["kagi", "apps", appId],
    queryFn: () => readData(kagi.GET("/v1/apps/{app_id}", {params: {path: {app_id: appId}}})),
  });
}

export const scopeCatalogQuery = queryOptions({
  queryKey: ["kagi", "scopes"],
  queryFn: () => readData(kagi.GET("/v1/scopes")),
  staleTime: 10 * 60_000,
});
