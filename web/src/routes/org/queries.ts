import {infiniteQueryOptions, queryOptions} from "@tanstack/react-query";
import {bff, kagi} from "@/api/client";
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

export type FederatedIdentity = components["schemas"]["FederatedIdentityBody"];

export function federatedIdentitiesQuery(userId: string) {
  return queryOptions({
    queryKey: ["kagi", "users", userId, "federated-identities"],
    queryFn: () => readData(kagi.GET("/v1/users/{user_id}/federated-identities", {params: {path: {user_id: userId}}})),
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

export type TenantProfile = components["schemas"]["TenantProfileBody"];
export type ProfileInput = components["schemas"]["CreateProfileInputBody"];

export const PROFILE_IN_USE = "KAGI-0022";

export const profilesQuery = queryOptions({
  queryKey: ["kagi", "profiles"],
  queryFn: () => readData(kagi.GET("/v1/profiles")),
});

export function profileQuery(name: string) {
  return queryOptions({
    queryKey: ["kagi", "profiles", name],
    queryFn: () => readData(kagi.GET("/v1/profiles/{profile_name}", {params: {path: {profile_name: name}}})),
  });
}

export const consoleCatalogQuery = queryOptions({
  queryKey: ["bff", "catalog"],
  queryFn: () => readData(bff.GET("/bff/catalog")),
  staleTime: 10 * 60_000,
});
