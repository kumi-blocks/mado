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

export type Invitation = KagiSchemas["InvitationBody"];
export type InvitationStatus = Invitation["status"];
export type NewInvitation = KagiSchemas["InviteFirstAdminInputBody"];

export function invitationsQuery(tenantId: string) {
  return infiniteQueryOptions({
    queryKey: ["kagi", "invitations", tenantId],
    queryFn: ({pageParam}) =>
      readData(
        kagi.GET("/v1/tenants/{tenant_id}/invitations", {
          params: {path: {tenant_id: tenantId}, query: {limit: "50", cursor: pageParam || undefined}},
        }),
      ),
    initialPageParam: "",
    getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : undefined),
    enabled: tenantId !== "",
  });
}

export function inviteFirstAdmin(tenantId: string, body: NewInvitation) {
  return readData(kagi.POST("/v1/tenants/{tenant_id}/invitations", {params: {path: {tenant_id: tenantId}}, body}));
}

export function resendInvitation(tenantId: string, invitationId: string) {
  return readData(
    kagi.POST("/v1/tenants/{tenant_id}/invitations/{invitation_id}/resend", {
      params: {path: {tenant_id: tenantId, invitation_id: invitationId}},
    }),
  );
}

export function cancelInvitation(tenantId: string, invitationId: string) {
  return readData(
    kagi.POST("/v1/tenants/{tenant_id}/invitations/{invitation_id}/cancel", {
      params: {path: {tenant_id: tenantId, invitation_id: invitationId}},
    }),
  );
}

export function confirmInvitation(tenantId: string, invitationId: string) {
  return readData(
    kagi.POST("/v1/tenants/{tenant_id}/invitations/{invitation_id}/confirm", {
      params: {path: {tenant_id: tenantId, invitation_id: invitationId}},
    }),
  );
}

export function customerRecoveryQuery(tenantId: string) {
  return queryOptions({
    queryKey: ["kagi", "customer-recovery", tenantId],
    queryFn: () => readData(kagi.GET("/v1/tenants/{tenant_id}/recovery", {params: {path: {tenant_id: tenantId}}})),
  });
}

export function startRecovery(tenantId: string) {
  return readData(kagi.POST("/v1/tenants/{tenant_id}/recovery", {params: {path: {tenant_id: tenantId}}}));
}

export type Operator = KagiSchemas["OperatorBody"];
export type OperatorStatus = Operator["status"];

export const operatorsQuery = queryOptions({
  queryKey: ["kagi", "operators"],
  queryFn: () => readData(kagi.GET("/v1/operators")),
});

export function confirmOperator(requestId: string) {
  return readData(kagi.POST("/v1/operators/requests/{request_id}/confirm", {params: {path: {request_id: requestId}}}));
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
