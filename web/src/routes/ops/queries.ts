import {infiniteQueryOptions, queryOptions} from "@tanstack/react-query";
import {kagi, kanri} from "@/api/client";
import {readData} from "@/api/problem";
import type {components as KagiComponents} from "@/api/schema/kagi";
import type {components} from "@/api/schema/kanri";

type KagiSchemas = KagiComponents["schemas"];

export type Tenant = components["schemas"]["TenantBody"];
export type TenantStatus = Tenant["status"];
export type TenantKind = Tenant["kind"];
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

// catalogQuery is what Kanri lets a plan list: the products Kumi sells and the extensions.
export const catalogQuery = queryOptions({
  queryKey: ["kanri", "catalog"],
  queryFn: async () => {
    const catalog = await readData(kanri.GET("/kanri/v1/catalog"));
    return {
      products: (catalog.products ?? []).map((product) => product.name),
      extensions: (catalog.extensions ?? []).map((extension) => extension.name),
    };
  },
});

export type Catalog = Awaited<ReturnType<NonNullable<typeof catalogQuery.queryFn>>>;

export type PlanDetail = components["schemas"]["PlanDetailOutputBody"];
export type PlanVersion = components["schemas"]["VersionBody"];
export type ProductTerms = components["schemas"]["ProductTerms"];
export type ExtensionTerms = components["schemas"]["ExtensionTerms"];
export type Meter = components["schemas"]["Meter"];
export type NewPlan = components["schemas"]["CreatePlanInputBody"];
export type NewPlanVersion = components["schemas"]["CreateVersionInputBody"];

export function planQuery(planId: string) {
  return queryOptions({
    queryKey: ["kanri", "plans", planId],
    queryFn: () => readData(kanri.GET("/kanri/v1/plans/{plan_id}", {params: {path: {plan_id: planId}}})),
  });
}

export function createPlan(body: NewPlan, idempotencyKey: string) {
  return readData(kanri.POST("/kanri/v1/plans", {params: {header: {"Idempotency-Key": idempotencyKey}}, body}));
}

export function createPlanVersion(planId: string, body: NewPlanVersion, idempotencyKey: string) {
  return readData(
    kanri.POST("/kanri/v1/plans/{plan_id}/versions", {
      params: {path: {plan_id: planId}, header: {"Idempotency-Key": idempotencyKey}},
      body,
    }),
  );
}

export type Onboarding = KagiSchemas["OnboardingBody"];
export type OnboardingStatus = Onboarding["status"];
export type NewOnboarding = KagiSchemas["CreateOnboardingPersonInputBody"];

export function onboardingsQuery(tenantId: string) {
  return infiniteQueryOptions({
    queryKey: ["kagi", "onboardings", tenantId],
    queryFn: ({pageParam}) =>
      readData(
        kagi.GET("/v1/tenants/{tenant_id}/onboarding/people", {
          params: {path: {tenant_id: tenantId}, query: {limit: "50", cursor: pageParam || undefined}},
        }),
      ),
    initialPageParam: "",
    getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : undefined),
    enabled: tenantId !== "",
  });
}

export function createOnboarding(tenantId: string, body: NewOnboarding) {
  return readData(
    kagi.POST("/v1/tenants/{tenant_id}/onboarding/people", {params: {path: {tenant_id: tenantId}}, body}),
  );
}

export function reissueTemporaryPassword(tenantId: string, userId: string) {
  return readData(
    kagi.POST("/v1/tenants/{tenant_id}/onboarding/people/{user_id}/reissue", {
      params: {path: {tenant_id: tenantId, user_id: userId}},
    }),
  );
}

export function cancelOnboarding(tenantId: string, userId: string) {
  return readData(
    kagi.POST("/v1/tenants/{tenant_id}/onboarding/people/{user_id}/cancel", {
      params: {path: {tenant_id: tenantId, user_id: userId}},
    }),
  );
}

export type SigningKey = KagiSchemas["SigningKeyBody"];
export type SigningKeyStatus = SigningKey["status"];

export const signingKeysQuery = queryOptions({
  queryKey: ["kagi", "keys"],
  queryFn: () => readData(kagi.GET("/v1/keys")),
});

export function rotateSigningKey() {
  return readData(kagi.POST("/v1/keys/rotate"));
}

export function republishRegistry(idempotencyKey: string) {
  return readData(kanri.POST("/kanri/v1/registry/republish", {params: {header: {"Idempotency-Key": idempotencyKey}}}));
}
