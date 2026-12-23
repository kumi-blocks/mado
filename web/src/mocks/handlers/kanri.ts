import type {HttpHandler} from "msw";
import {
  buildNewExtensions,
  changeSwitch,
  closeRequests,
  describeTenant,
  findPlanVersion,
  planStore,
  platformTenant,
  resolveEntitlements,
  type StoredPlan,
  type Tenant,
  tenantStore,
} from "../data/kanri";
import {
  buildZip,
  describeLicense,
  describeOwnLicense,
  type License,
  licenseStore,
  listTenantLicenses,
  registerLicense,
} from "../data/licenses";
import {kanriHttp} from "../http";
import {readPersona} from "../personas";
import {makeId} from "../seed";

const titles: Record<string, string> = {
  "KANRI-0002": "Invalid tenant transition",
  "KANRI-0004": "Close request cannot be approved",
  "KANRI-0005": "Tenant not found",
  "KANRI-0006": "Plan not found",
  "KANRI-0007": "Plan already exists",
  "KANRI-0010": "License not found",
  "KANRI-0011": "License cancelled or superseded",
  "KANRI-0012": "Not available for this kind of tenant",
  "KANRI-0013": "License token rejected",
  "KUMI-0008": "Validation failed",
};

function buildProblem<Code extends string>(
  status: number,
  code: Code,
  detail: string,
  errors?: {field: string; code: string; message: string}[],
) {
  return {
    type: `https://kumi.dev/errors/${code}`,
    title: titles[code] ?? code,
    status,
    code,
    detail,
    trace_id: makeId(`trace:kanri:${code}:${detail}`).replaceAll("-", ""),
    ...(errors ? {errors} : {}),
  };
}

function findTenant(tenantId: string): Tenant | undefined {
  return [platformTenant, ...tenantStore].find((tenant) => tenant.id === tenantId);
}

function readNow(): string {
  return new Date().toISOString();
}

function bumpTenant(tenant: Tenant) {
  const now = readNow();
  tenant.version += 1;
  tenant.updated_at = now;
  tenant.identity = {
    applied_version: tenant.identity.applied_version,
    desired_version: tenant.identity.desired_version + 1,
    attempts: 0,
    pending_since: now,
  };
  setTimeout(() => {
    tenant.identity = {
      applied_version: tenant.identity.desired_version,
      desired_version: tenant.identity.desired_version,
      attempts: 0,
    };
  }, 3_000);
}

function describePlan(plan: StoredPlan) {
  return {
    id: plan.id,
    name: plan.name,
    created_at: plan.created_at,
    latest_version: plan.versions.at(-1)?.version ?? 0,
  };
}

function isTransitionable(tenant: Tenant, from: Tenant["status"][]): boolean {
  return from.includes(tenant.status);
}

function isServed(license: License): boolean {
  const {state} = describeLicense(license);
  return state !== "cancelled" && state !== "superseded";
}

function serveZip(name: string, files: Record<string, string>): Response {
  return new Response(buildZip(files), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}

function buildPackage(license: License): Response {
  return serveZip(`license-${license.id}.zip`, {"license.jwt": "header.payload.signature\n", "tenants.json": "[]\n"});
}

const planIdPattern = /^[a-z][a-z0-9-]{1,39}$/;

export const kanriHandlers: HttpHandler[] = [
  kanriHttp.get("/kanri/v1/catalog", ({response}) =>
    response(200).json({
      products: [{name: "kura"}, {name: "mamori"}],
      extensions: [{name: "kiroku"}, {name: "nagare"}],
    }),
  ),
  kanriHttp.get("/kanri/v1/plans", ({response}) =>
    response(200).json({plans: [...planStore.values()].map(describePlan)}),
  ),
  kanriHttp.post("/kanri/v1/plans", async ({request, response}) => {
    const body = await request.json();
    const id = body.id.trim();
    const name = body.name.trim();
    const errors = [
      ...(planIdPattern.test(id)
        ? []
        : [{field: "id", code: "pattern", message: "Use 2 to 40 lowercase letters, digits or dashes"}]),
      ...(name ? [] : [{field: "name", code: "required", message: "Give the plan a name"}]),
    ];
    if (errors.length > 0) return response(422).json(buildProblem(422, "KUMI-0008", "The plan is invalid", errors));
    if (planStore.has(id)) return response(409).json(buildProblem(409, "KANRI-0007", `Plan ${id} already exists`));
    const plan: StoredPlan = {id, name, created_at: readNow(), versions: []};
    planStore.set(id, plan);
    return response(201).json(describePlan(plan));
  }),
  kanriHttp.get("/kanri/v1/plans/{plan_id}", ({params, response}) => {
    const plan = planStore.get(params.plan_id);
    if (!plan) return response(404).json(buildProblem(404, "KANRI-0006", `Plan ${params.plan_id} does not exist`));
    return response(200).json({...describePlan(plan), versions: plan.versions});
  }),
  kanriHttp.post("/kanri/v1/plans/{plan_id}/versions", async ({params, request, response}) => {
    const plan = planStore.get(params.plan_id);
    if (!plan) return response(404).json(buildProblem(404, "KANRI-0006", `Plan ${params.plan_id} does not exist`));
    const body = await request.json();
    if (Object.keys(body.products).length === 0) {
      return response(422).json(
        buildProblem(422, "KUMI-0008", "A version needs at least one product", [
          {field: "products", code: "required", message: "Add a product"},
        ]),
      );
    }
    const version = {
      plan_id: plan.id,
      version: (plan.versions.at(-1)?.version ?? 0) + 1,
      created_at: readNow(),
      products: body.products,
      extensions: body.extensions ?? {},
    };
    plan.versions.push(version);
    return response(201).json(version);
  }),
  kanriHttp.post("/kanri/v1/registry/republish", ({response}) => response(200).json({tenants: tenantStore.length})),
  kanriHttp.get("/kanri/v1/tenant", ({response}) => {
    const tenant = findTenant(readPersona().tenantId);
    if (!tenant) return response(404).json(buildProblem(404, "KANRI-0005", "The platform tenant has no contract"));
    return response(200).json(describeTenant(tenant));
  }),
  kanriHttp.put("/kanri/v1/tenant/extensions/{name}", async ({params, request, response}) => {
    const tenant = findTenant(readPersona().tenantId);
    if (!tenant) return response(404).json(buildProblem(404, "KANRI-0005", "Tenant not found"));
    if (tenant.kind !== "saas") {
      return response(409).json(
        buildProblem(409, "KANRI-0012", `The extensions of a ${tenant.kind} tenant are always on`),
      );
    }
    const body = await request.json();
    changeSwitch(params.name, body.enabled);
    const extension = describeTenant(tenant).extensions[params.name];
    if (!extension) return response(404).json(buildProblem(404, "KANRI-0005", `No extension ${params.name}`));
    return response(200).json(extension);
  }),
  kanriHttp.get("/kanri/v1/tenant/licenses", ({response}) =>
    response(200).json({licenses: listTenantLicenses(readPersona().tenantId).map(describeOwnLicense)}),
  ),
  kanriHttp.get("/kanri/v1/tenant/licenses/{license_id}/package", ({params, response}) => {
    const license = listTenantLicenses(readPersona().tenantId).find((item) => item.id === params.license_id);
    if (!license) return response(404).json(buildProblem(404, "KANRI-0010", "License not found"));
    if (!isServed(license)) return response(409).json(buildProblem(409, "KANRI-0011", "License replaced or cancelled"));
    return response.untyped(buildPackage(license));
  }),
  kanriHttp.get("/kanri/v1/licenses", ({query, response}) => {
    const days = Number(query.get("expiring_within_days") ?? 60);
    const licenses = licenseStore
      .map(describeLicense)
      .filter((license) => license.state !== "cancelled" && license.state !== "superseded")
      .filter((license) => new Date(license.expires_at).getTime() <= Date.now() + days * 86_400_000);
    return response(200).json({licenses});
  }),
  kanriHttp.get("/kanri/v1/tenants/{tenant_id}/licenses", ({params, response}) =>
    response(200).json({licenses: listTenantLicenses(params.tenant_id).map(describeLicense)}),
  ),
  kanriHttp.get("/kanri/v1/tenants/{tenant_id}/licenses/draft", ({params, response}) => {
    const tenant = findTenant(params.tenant_id);
    if (!tenant) return response(404).json(buildProblem(404, "KANRI-0005", `Tenant ${params.tenant_id} not found`));
    if (tenant.kind === "saas") {
      return response(409).json(buildProblem(409, "KANRI-0012", "A saas tenant has no license"));
    }
    return response.untyped(
      serveZip("draft.zip", {"claims.json": JSON.stringify({tenant_id: tenant.id}), "tenants.json": "[]"}),
    );
  }),
  kanriHttp.post("/kanri/v1/tenants/{tenant_id}/licenses/register", async ({params, request, response}) => {
    const tenant = findTenant(params.tenant_id);
    if (!tenant) return response(404).json(buildProblem(404, "KANRI-0005", `Tenant ${params.tenant_id} not found`));
    const body = await request.json();
    if (body.token.split(".").length !== 3) {
      return response(422).json(buildProblem(422, "KANRI-0013", "The token is not a signed license"));
    }
    return response(201).json(describeLicense(registerLicense(tenant, body.reason)));
  }),
  kanriHttp.post("/kanri/v1/tenants/{tenant_id}/licenses/{license_id}/cancel", async ({params, request, response}) => {
    const license = listTenantLicenses(params.tenant_id).find((item) => item.id === params.license_id);
    if (!license) return response(404).json(buildProblem(404, "KANRI-0010", "License not found"));
    const body = await request.json();
    license.cancelled_at = readNow();
    license.cancel_reason = body.reason;
    return response(200).json(describeLicense(license));
  }),
  kanriHttp.get("/kanri/v1/tenants/{tenant_id}/licenses/{license_id}/package", ({params, response}) => {
    const license = listTenantLicenses(params.tenant_id).find((item) => item.id === params.license_id);
    if (!license) return response(404).json(buildProblem(404, "KANRI-0010", "License not found"));
    if (!isServed(license)) return response(409).json(buildProblem(409, "KANRI-0011", "License replaced or cancelled"));
    return response.untyped(buildPackage(license));
  }),
  kanriHttp.get("/kanri/v1/tenants", ({query, response}) => {
    const limit = Math.min(Math.max(Number(query.get("limit") ?? 50) || 50, 1), 200);
    const after = query.get("after") ?? "";
    const sorted = tenantStore.toSorted((a, b) => a.id.localeCompare(b.id));
    const rest = after ? sorted.filter((tenant) => tenant.id > after) : sorted;
    const page = rest.slice(0, limit).map(describeTenant);
    const last = page.at(-1);
    return response(200).json({tenants: page, ...(rest.length > limit && last ? {next: last.id} : {})});
  }),
  kanriHttp.post("/kanri/v1/tenants", async ({request, response}) => {
    const body = await request.json();
    const name = body.name.trim();
    if (!name) {
      return response(422).json(
        buildProblem(422, "KUMI-0008", "The tenant is invalid", [
          {field: "name", code: "required", message: "Give the tenant a name"},
        ]),
      );
    }
    const version = findPlanVersion(body.plan_id, body.plan_version);
    if (!version) {
      return response(404).json(
        buildProblem(404, "KANRI-0006", `Plan ${body.plan_id} has no version ${body.plan_version}`),
      );
    }
    const now = readNow();
    const overrides = body.overrides ?? {};
    const kind = body.kind ?? "saas";
    const tenant: Tenant = {
      id: makeId(`tenant:created:${name}:${now}`),
      name,
      kind,
      contract_ends_on: body.contract_ends_on ?? null,
      extensions: buildNewExtensions(version, kind),
      status: "provisioning",
      plan: {id: body.plan_id, version: body.plan_version},
      overrides,
      products: resolveEntitlements(version, overrides),
      identity: {applied_version: 0, desired_version: 1, attempts: 0, pending_since: now},
      created_at: now,
      updated_at: now,
      version: 1,
    };
    tenantStore.push(tenant);
    setTimeout(() => {
      tenant.status = "active";
      tenant.version = 2;
      tenant.updated_at = readNow();
      tenant.identity = {applied_version: 2, desired_version: 2, attempts: 0};
    }, 4_000);
    return response(201).json(tenant);
  }),
  kanriHttp.get("/kanri/v1/tenants/{tenant_id}", ({params, response}) => {
    const tenant = findTenant(params.tenant_id);
    if (!tenant) return response(404).json(buildProblem(404, "KANRI-0005", `Tenant ${params.tenant_id} not found`));
    return response(200).json(describeTenant(tenant));
  }),
  kanriHttp.post("/kanri/v1/tenants/{tenant_id}/suspend", async ({params, request, response}) => {
    const tenant = findTenant(params.tenant_id);
    if (!tenant) return response(404).json(buildProblem(404, "KANRI-0005", `Tenant ${params.tenant_id} not found`));
    const body = await request.json();
    if (!isTransitionable(tenant, ["active"])) {
      return response(409).json(buildProblem(409, "KANRI-0002", `Cannot suspend a tenant that is ${tenant.status}`));
    }
    tenant.status = "suspended";
    tenant.status_reason = body.reason;
    bumpTenant(tenant);
    return response(200).json(tenant);
  }),
  kanriHttp.post("/kanri/v1/tenants/{tenant_id}/reactivate", ({params, response}) => {
    const tenant = findTenant(params.tenant_id);
    if (!tenant) return response(404).json(buildProblem(404, "KANRI-0005", `Tenant ${params.tenant_id} not found`));
    if (!isTransitionable(tenant, ["suspended"])) {
      return response(409).json(buildProblem(409, "KANRI-0002", `Cannot reactivate a tenant that is ${tenant.status}`));
    }
    tenant.status = "active";
    delete tenant.status_reason;
    bumpTenant(tenant);
    return response(200).json(tenant);
  }),
  kanriHttp.post("/kanri/v1/tenants/{tenant_id}/close", async ({params, request, response}) => {
    const tenant = findTenant(params.tenant_id);
    if (!tenant) return response(404).json(buildProblem(404, "KANRI-0005", `Tenant ${params.tenant_id} not found`));
    const body = await request.json();
    const reason = body.reason.trim();
    if (!reason) {
      return response(422).json(
        buildProblem(422, "KUMI-0008", "Say why the tenant closes", [
          {field: "reason", code: "required", message: "Give a reason"},
        ]),
      );
    }
    if (!isTransitionable(tenant, ["active", "suspended"])) {
      return response(409).json(buildProblem(409, "KANRI-0002", `Cannot close a tenant that is ${tenant.status}`));
    }
    const now = new Date();
    const closeRequest = {
      tenant_id: tenant.id,
      reason,
      requested_by: readPersona().person.id,
      requested_at: now.toISOString(),
      expires_at: new Date(now.getTime() + 24 * 3_600_000).toISOString(),
    };
    closeRequests.set(tenant.id, closeRequest);
    return response(202).json(closeRequest);
  }),
  kanriHttp.post("/kanri/v1/tenants/{tenant_id}/close/approve", ({params, response}) => {
    const tenant = findTenant(params.tenant_id);
    if (!tenant) return response(404).json(buildProblem(404, "KANRI-0005", `Tenant ${params.tenant_id} not found`));
    const closeRequest = closeRequests.get(tenant.id);
    if (!closeRequest || new Date(closeRequest.expires_at).getTime() < Date.now()) {
      return response(409).json(buildProblem(409, "KANRI-0004", "There is no open close request for this tenant"));
    }
    if (!isTransitionable(tenant, ["active", "suspended"])) {
      return response(409).json(buildProblem(409, "KANRI-0002", `Cannot close a tenant that is ${tenant.status}`));
    }
    const now = new Date();
    closeRequests.delete(tenant.id);
    tenant.status = "closed";
    tenant.status_reason = closeRequest.reason;
    tenant.closed_at = now.toISOString();
    tenant.purge_after = new Date(now.getTime() + 90 * 86_400_000).toISOString();
    bumpTenant(tenant);
    return response(200).json(tenant);
  }),
  kanriHttp.put("/kanri/v1/tenants/{tenant_id}/contract", async ({params, request, response}) => {
    const tenant = findTenant(params.tenant_id);
    if (!tenant) return response(404).json(buildProblem(404, "KANRI-0005", `Tenant ${params.tenant_id} not found`));
    const body = await request.json();
    if (tenant.status === "closed") {
      return response(409).json(buildProblem(409, "KANRI-0002", "Cannot change the contract of a closed tenant"));
    }
    const version = findPlanVersion(body.plan_id, body.plan_version);
    if (!version) {
      return response(404).json(
        buildProblem(404, "KANRI-0006", `Plan ${body.plan_id} has no version ${body.plan_version}`),
      );
    }
    const overrides = body.overrides ?? {};
    const blocked = Object.entries(tenant.products)
      .filter(([, entitlement]) => entitlement.usage_blocked)
      .map(([name]) => name);
    tenant.plan = {id: body.plan_id, version: body.plan_version};
    tenant.overrides = overrides;
    tenant.contract_ends_on = body.contract_ends_on ?? null;
    for (const license of listTenantLicenses(tenant.id)) license.matches_contract = false;
    tenant.products = resolveEntitlements(version, overrides, blocked);
    bumpTenant(tenant);
    return response(200).json(tenant);
  }),
];
