import type {components} from "@/api/schema/kanri";
import {daysAgo, daysAhead, makeId, minutesAgo, operators, plans, tenants} from "../seed";

type Schemas = components["schemas"];
export type Tenant = Schemas["TenantBody"];
export type PlanVersion = Schemas["VersionBody"];
export type ProductTerms = Schemas["ProductTerms"];
export type ProductOverride = Schemas["ProductOverride"];
export type Entitlement = Schemas["Entitlement"];
export type CloseRequest = Schemas["CloseRequestOutputBody"];
export type RegistryRecord = Schemas["Record"];

export interface StoredPlan {
  id: string;
  name: string;
  created_at: string;
  versions: PlanVersion[];
}

interface KuraTerms {
  rps: number;
  burst: number;
  ledgers: number;
  accounts: number;
  holders: number;
  transactions: number;
  policy: "soft" | "hard";
}

function buildKuraTerms(terms: KuraTerms): ProductTerms {
  return {
    rate: {rps: terms.rps, burst: terms.burst},
    resource_limits: {ledgers: terms.ledgers, accounts: terms.accounts, holders: terms.holders},
    meters: [{name: "transactions", included: terms.transactions, period: "month", quota_policy: terms.policy}],
  };
}

function buildNagareTerms(
  rps: number,
  burst: number,
  subscriptions: number,
  deliveries: number,
  policy: "soft" | "hard",
): ProductTerms {
  return {
    rate: {rps, burst},
    resource_limits: {subscriptions},
    meters: [{name: "deliveries", included: deliveries, period: "month", quota_policy: policy}],
  };
}

function buildKirokuTerms(rps: number, burst: number, exports: number): ProductTerms {
  return {
    rate: {rps, burst},
    resource_limits: {exports_per_month: exports},
    meters: [],
  };
}

function buildVersion(planId: string, version: number, createdAt: string, products: PlanVersion["products"]) {
  return {plan_id: planId, version, created_at: createdAt, products};
}

const starter = plans.starter.code;
const growth = plans.growth.code;
const enterprise = plans.enterprise.code;

export const planStore = new Map<string, StoredPlan>([
  [
    starter,
    {
      id: starter,
      name: plans.starter.name,
      created_at: daysAgo(540, 13),
      versions: [
        buildVersion(starter, 1, daysAgo(540, 13), {
          kura: buildKuraTerms({
            rps: 20,
            burst: 40,
            ledgers: 1,
            accounts: 2_000,
            holders: 1_000,
            transactions: 50_000,
            policy: "hard",
          }),
          kiroku: buildKirokuTerms(5, 10, 5),
        }),
        buildVersion(starter, 2, daysAgo(210, 14), {
          kura: buildKuraTerms({
            rps: 25,
            burst: 50,
            ledgers: 1,
            accounts: 5_000,
            holders: 2_500,
            transactions: 100_000,
            policy: "hard",
          }),
          nagare: buildNagareTerms(10, 20, 2, 100_000, "hard"),
          kiroku: buildKirokuTerms(5, 10, 5),
        }),
      ],
    },
  ],
  [
    growth,
    {
      id: growth,
      name: plans.growth.name,
      created_at: daysAgo(480, 15),
      versions: [
        buildVersion(growth, 1, daysAgo(480, 15), {
          kura: buildKuraTerms({
            rps: 50,
            burst: 100,
            ledgers: 3,
            accounts: 25_000,
            holders: 10_000,
            transactions: 500_000,
            policy: "soft",
          }),
          nagare: buildNagareTerms(25, 50, 5, 1_000_000, "soft"),
          kiroku: buildKirokuTerms(10, 20, 20),
        }),
        buildVersion(growth, 2, daysAgo(300, 12), {
          kura: buildKuraTerms({
            rps: 80,
            burst: 160,
            ledgers: 3,
            accounts: 50_000,
            holders: 25_000,
            transactions: 1_000_000,
            policy: "soft",
          }),
          nagare: buildNagareTerms(30, 60, 10, 2_000_000, "soft"),
          kiroku: buildKirokuTerms(10, 20, 30),
        }),
        buildVersion(growth, 3, daysAgo(90, 16), {
          kura: buildKuraTerms({
            rps: 100,
            burst: 200,
            ledgers: 5,
            accounts: 100_000,
            holders: 50_000,
            transactions: 2_000_000,
            policy: "soft",
          }),
          nagare: buildNagareTerms(40, 80, 15, 5_000_000, "soft"),
          kiroku: buildKirokuTerms(15, 30, 50),
        }),
      ],
    },
  ],
  [
    enterprise,
    {
      id: enterprise,
      name: plans.enterprise.name,
      created_at: daysAgo(450, 11),
      versions: [
        buildVersion(enterprise, 1, daysAgo(450, 11), {
          kura: buildKuraTerms({
            rps: 250,
            burst: 500,
            ledgers: 20,
            accounts: 1_000_000,
            holders: 500_000,
            transactions: 20_000_000,
            policy: "soft",
          }),
          nagare: buildNagareTerms(100, 200, 50, 50_000_000, "soft"),
          kiroku: buildKirokuTerms(25, 50, 200),
        }),
        buildVersion(enterprise, 2, daysAgo(120, 17), {
          kura: buildKuraTerms({
            rps: 400,
            burst: 800,
            ledgers: 50,
            accounts: 5_000_000,
            holders: 2_000_000,
            transactions: 50_000_000,
            policy: "soft",
          }),
          nagare: buildNagareTerms(150, 300, 100, 100_000_000, "soft"),
          kiroku: buildKirokuTerms(40, 80, 500),
        }),
      ],
    },
  ],
]);

export function findPlanVersion(planId: string, version: number): PlanVersion | undefined {
  return planStore.get(planId)?.versions.find((item) => item.version === version);
}

export function resolveEntitlements(
  version: PlanVersion,
  overrides: Record<string, ProductOverride>,
  blocked: readonly string[] = [],
): Record<string, Entitlement> {
  const products: Record<string, Entitlement> = {};
  for (const [name, terms] of Object.entries(version.products)) {
    const override = overrides[name];
    products[name] = {
      rate: override?.rate ?? terms.rate,
      resource_limits: {...terms.resource_limits, ...override?.resource_limits},
      usage_blocked: blocked.includes(name),
    };
  }
  return products;
}

interface TenantSeed {
  id: string;
  name: string;
  planId: string;
  planVersion: number;
  createdDays: number;
  updatedDays: number;
  version: number;
  status: Tenant["status"];
  statusReason?: string;
  overrides?: Record<string, ProductOverride>;
  blocked?: string[];
}

function buildTenant(seed: TenantSeed): Tenant {
  const version = findPlanVersion(seed.planId, seed.planVersion);
  const overrides = seed.overrides ?? {};
  return {
    id: seed.id,
    name: seed.name,
    status: seed.status,
    ...(seed.statusReason ? {status_reason: seed.statusReason} : {}),
    plan: {id: seed.planId, version: seed.planVersion},
    overrides,
    products: version ? resolveEntitlements(version, overrides, seed.blocked) : {},
    identity: {applied_version: seed.version, desired_version: seed.version, attempts: 0},
    created_at: daysAgo(seed.createdDays, 13, 20),
    updated_at: daysAgo(seed.updatedDays, 15, 45),
    version: seed.version,
  };
}

const orlaTenant = buildTenant({
  id: tenants.orla.id,
  name: tenants.orla.name,
  planId: growth,
  planVersion: 3,
  createdDays: 420,
  updatedDays: 45,
  version: 9,
  status: "active",
  overrides: {kura: {rate: {rps: 150, burst: 300}, resource_limits: {accounts: 150_000}}},
});

const nimboTenant: Tenant = {
  ...buildTenant({
    id: tenants.nimbo.id,
    name: tenants.nimbo.name,
    planId: growth,
    planVersion: 3,
    createdDays: 0,
    updatedDays: 0,
    version: 1,
    status: "provisioning",
  }),
  created_at: minutesAgo(95),
  updated_at: minutesAgo(95),
  identity: {
    applied_version: 0,
    desired_version: 1,
    attempts: 3,
    pending_since: minutesAgo(95),
    last_error: "kagi: create organization nimbo-cash: admin email domain nimbocash.example is not verified yet",
  },
};

const ferroTenant: Tenant = {
  ...buildTenant({
    id: tenants.ferro.id,
    name: tenants.ferro.name,
    planId: enterprise,
    planVersion: 1,
    createdDays: 440,
    updatedDays: 4,
    version: 14,
    status: "closed",
    statusReason: "Contract ended at the customer's request after the portfolio migration (ticket OPS-2291)",
  }),
  closed_at: daysAgo(4, 15, 45),
  purge_after: daysAhead(86, 15),
};

export const tenantStore: Tenant[] = [
  orlaTenant,
  buildTenant({
    id: tenants.vereda.id,
    name: tenants.vereda.name,
    planId: enterprise,
    planVersion: 2,
    createdDays: 380,
    updatedDays: 110,
    version: 6,
    status: "active",
  }),
  buildTenant({
    id: tenants.pacato.id,
    name: tenants.pacato.name,
    planId: starter,
    planVersion: 2,
    createdDays: 300,
    updatedDays: 6,
    version: 8,
    status: "suspended",
    statusReason: "payment",
  }),
  nimboTenant,
  ferroTenant,
  buildTenant({
    id: makeId("tenant:trilha"),
    name: "Trilha Seguros",
    planId: growth,
    planVersion: 2,
    createdDays: 350,
    updatedDays: 160,
    version: 5,
    status: "active",
  }),
  buildTenant({
    id: makeId("tenant:ancora"),
    name: "Âncora Câmbio",
    planId: enterprise,
    planVersion: 2,
    createdDays: 260,
    updatedDays: 30,
    version: 7,
    status: "active",
    overrides: {kura: {resource_limits: {accounts: 8_000_000, ledgers: 80}}},
  }),
  buildTenant({
    id: makeId("tenant:lume"),
    name: "Lume Pagamentos",
    planId: starter,
    planVersion: 2,
    createdDays: 150,
    updatedDays: 150,
    version: 2,
    status: "active",
  }),
  buildTenant({
    id: makeId("tenant:cobre"),
    name: "Cobre Digital",
    planId: growth,
    planVersion: 3,
    createdDays: 70,
    updatedDays: 2,
    version: 4,
    status: "active",
    blocked: ["nagare"],
  }),
  buildTenant({
    id: makeId("tenant:sereno"),
    name: "Sereno Benefícios",
    planId: starter,
    planVersion: 1,
    createdDays: 500,
    updatedDays: 320,
    version: 3,
    status: "active",
  }),
  buildTenant({
    id: makeId("tenant:quartzo"),
    name: "Quartzo Crédito",
    planId: growth,
    planVersion: 3,
    createdDays: 30,
    updatedDays: 29,
    version: 2,
    status: "active",
  }),
  buildTenant({
    id: makeId("tenant:vento-sul"),
    name: "Vento Sul Cooperativa",
    planId: growth,
    planVersion: 2,
    createdDays: 200,
    updatedDays: 12,
    version: 6,
    status: "suspended",
    statusReason: "request",
  }),
];

export const closeRequests = new Map<string, CloseRequest>();

export const closeRequester = operators.bruno.id;

export function buildRegistryRecord(tenant: Tenant): RegistryRecord {
  return {
    tenant_id: tenant.id,
    version: tenant.version,
    status: tenant.status,
    status_reason: tenant.status_reason ?? null,
    plan: tenant.plan,
    products: tenant.products,
    updated_at: tenant.updated_at,
  };
}
