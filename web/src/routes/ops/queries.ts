import {infiniteQueryOptions, queryOptions} from "@tanstack/react-query";
import {kanri} from "@/api/client";
import {readData} from "@/api/problem";
import type {components} from "@/api/schema/kanri";

export type Tenant = components["schemas"]["TenantBody"];
export type TenantStatus = Tenant["status"];
export type Plan = components["schemas"]["PlanBody"];
export type CloseRequest = components["schemas"]["CloseRequestOutputBody"];
export type SuspendReason = components["schemas"]["SuspendInputBody"]["reason"];

export const tenantsQuery = infiniteQueryOptions({
  queryKey: ["kanri", "tenants"],
  queryFn: ({pageParam}) =>
    readData(kanri.GET("/kanri/v1/tenants", {params: {query: {limit: 50, after: pageParam || undefined}}})),
  initialPageParam: "",
  getNextPageParam: (last) => last.next || undefined,
});

export function tenantQuery(tenantId: string) {
  return queryOptions({
    queryKey: ["kanri", "tenants", tenantId],
    queryFn: () => readData(kanri.GET("/kanri/v1/tenants/{tenant_id}", {params: {path: {tenant_id: tenantId}}})),
  });
}

export const plansQuery = queryOptions({
  queryKey: ["kanri", "plans"],
  queryFn: () => readData(kanri.GET("/kanri/v1/plans")),
});
