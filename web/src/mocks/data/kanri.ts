import type {components} from "@/api/schema/kanri";
import {dayOf, daysAgo, daysAhead, makeId, minutesAgo, operators, plans, platform, tenants} from "../seed";

type Schemas = components["schemas"];
export type Tenant = Schemas["TenantBody"];
export type PlanVersion = Schemas["VersionBody"];
export type ProductTerms = Schemas["ProductTerms"];
export type ProductOverride = Schemas["ProductOverride"];
export type Entitlement = Schemas["Entitlement"];
export type CloseRequest = Schemas["CloseRequestOutputBody"];
export type ExtensionTerms = Schemas["ExtensionTerms"];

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

function buildExtensions(webhooks: number, exports: number): Record<string, ExtensionTerms> {
  return {nagare: {resource_limits: {webhooks}}, kiroku: {resource_limits: {exports}}};
}

function buildVersion(
  planId: string,
  version: number,
  createdAt: string,
  products: PlanVersion["products"],
  extensions: PlanVersion["extensions"],
): PlanVersion {
  return {plan_id: planId, version, created_at: createdAt, products, extensions};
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
        buildVersion(
          starter,
          1,
          daysAgo(540, 13),
          {
            kura: buildKuraTerms({
              rps: 20,
              burst: 40,
              ledgers: 1,
              accounts: 2_000,
              holders: 1_000,
              transactions: 50_000,
              policy: "hard",
            }),
          },
          buildExtensions(0, 5),
        ),
        buildVersion(
          starter,
          2,
          daysAgo(210, 14),
          {
            kura: buildKuraTerms({
              rps: 25,
              burst: 50,
              ledgers: 1,
              accounts: 5_000,
              holders: 2_500,
              transactions: 100_000,
              policy: "hard",
            }),
          },
          buildExtensions(2, 5),
        ),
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
        buildVersion(
          growth,
          1,
          daysAgo(480, 15),
          {
            kura: buildKuraTerms({
              rps: 50,
              burst: 100,
              ledgers: 3,
              accounts: 25_000,
              holders: 10_000,
              transactions: 500_000,
              policy: "soft",
            }),
          },
          buildExtensions(5, 20),
        ),
        buildVersion(
          growth,
          2,
          daysAgo(300, 12),
          {
            kura: buildKuraTerms({
              rps: 80,
              burst: 160,
              ledgers: 3,
              accounts: 50_000,
              holders: 25_000,
              transactions: 1_000_000,
              policy: "soft",
            }),
          },
          buildExtensions(10, 30),
        ),
        buildVersion(
          growth,
          3,
          daysAgo(90, 16),
          {
            kura: buildKuraTerms({
              rps: 100,
              burst: 200,
              ledgers: 5,
              accounts: 100_000,
              holders: 50_000,
              transactions: 2_000_000,
              policy: "soft",
            }),
          },
          buildExtensions(15, 50),
        ),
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
        buildVersion(
          enterprise,
          1,
          daysAgo(450, 11),
          {
            kura: buildKuraTerms({
              rps: 250,
              burst: 500,
              ledgers: 20,
              accounts: 1_000_000,
              holders: 500_000,
              transactions: 20_000_000,
              policy: "soft",
            }),
          },
          buildExtensions(50, 200),
        ),
        buildVersion(
          enterprise,
          2,
          daysAgo(120, 17),
          {
            kura: buildKuraTerms({
              rps: 400,
              burst: 800,
              ledgers: 50,
              accounts: 5_000_000,
              holders: 2_000_000,
              transactions: 50_000_000,
              policy: "soft",
            }),
          },
          buildExtensions(100, 500),
        ),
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

interface StoredSwitch {
  enabled: boolean;
  desired: boolean;
  effective_at: string | null;
}

const switchDelay = 2 * 60_000;
const switchesKey = "mado.mock.extensions";
const switchable = ["kiroku", "nagare"] as const;
type ExtensionName = (typeof switchable)[number];

function buildSwitch(on: boolean): StoredSwitch {
  return {enabled: on, desired: on, effective_at: null};
}

// readSwitches answers what the customer persona has on, kept across reloads and settled once its time comes.
export function readSwitches(): Record<ExtensionName, StoredSwitch> {
  const stored = localStorage.getItem(switchesKey);
  const switches: Record<ExtensionName, StoredSwitch> = stored
    ? JSON.parse(stored)
    : {kiroku: buildSwitch(true), nagare: buildSwitch(true)};
  for (const name of switchable) {
    const current = switches[name];
    if (current.effective_at && new Date(current.effective_at).getTime() <= Date.now()) {
      switches[name] = buildSwitch(current.desired);
    }
  }
  return switches;
}

export function changeSwitch(name: ExtensionName, desired: boolean) {
  const switches = readSwitches();
  const {enabled} = switches[name];
  switches[name] = {
    enabled,
    desired,
    effective_at: enabled === desired ? null : new Date(Date.now() + switchDelay).toISOString(),
  };
  localStorage.setItem(switchesKey, JSON.stringify(switches));
}

// chooseExtensions turns on exactly the extensions named, for ?extensions=kiroku.
export function chooseExtensions(names: string[]) {
  localStorage.setItem(
    switchesKey,
    JSON.stringify({kiroku: buildSwitch(names.includes("kiroku")), nagare: buildSwitch(names.includes("nagare"))}),
  );
}

function buildTenantExtensions(
  version: PlanVersion | undefined,
  kind: Tenant["kind"],
  on: readonly ExtensionName[],
): Tenant["extensions"] {
  const alwaysOn = kind !== "saas";
  const names = kind === "platform" ? (["kiroku"] as const) : switchable;
  return Object.fromEntries(
    names.map((name) => [
      name,
      {
        name,
        ...buildSwitch(alwaysOn || on.includes(name)),
        always_on: alwaysOn,
        resource_limits: version?.extensions[name]?.resource_limits ?? {},
      },
    ]),
  );
}

// describeTenant answers a tenant with the switches of the customer persona as they are now.
export function describeTenant(tenant: Tenant): Tenant {
  if (tenant.id !== tenants.orla.id) return tenant;
  const switches = readSwitches();
  return {
    ...tenant,
    extensions: Object.fromEntries(
      Object.entries(tenant.extensions).map(([name, extension]) => [name, {...extension, ...switches[extension.name]}]),
    ),
  };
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
  kind?: Tenant["kind"];
  contractEndsOn?: string;
  extensions?: readonly ExtensionName[];
}

export function buildNewExtensions(version: PlanVersion, kind: Tenant["kind"]): Tenant["extensions"] {
  return buildTenantExtensions(version, kind, []);
}

function buildTenant(seed: TenantSeed): Tenant {
  const version = findPlanVersion(seed.planId, seed.planVersion);
  const overrides = seed.overrides ?? {};
  return {
    id: seed.id,
    name: seed.name,
    kind: seed.kind ?? "saas",
    contract_ends_on: seed.contractEndsOn ?? null,
    extensions: buildTenantExtensions(version, seed.kind ?? "saas", seed.extensions ?? ["kiroku"]),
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
  contractEndsOn: dayOf(daysAhead(410)),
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
    extensions: [],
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
    kind: "byoc",
    contractEndsOn: dayOf(daysAhead(8)),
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
    kind: "byoc",
    contractEndsOn: dayOf(daysAgo(35)),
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
    kind: "byoc",
    contractEndsOn: dayOf(daysAhead(330)),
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
    blocked: ["kura"],
    extensions: ["kiroku", "nagare"],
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

// platformTenant is Kumi's own record: no plan, no lifecycle and no place in the list, only its license (ADR 39).
export const platformTenant: Tenant = {
  id: platform.tenantId,
  name: platform.name,
  kind: "platform",
  contract_ends_on: null,
  status: "active",
  overrides: {},
  products: {},
  extensions: buildTenantExtensions(undefined, "platform", []),
  identity: {applied_version: 1, desired_version: 1, attempts: 0},
  created_at: daysAgo(560, 9),
  updated_at: daysAgo(560, 9),
  version: 1,
};

export const closeRequests = new Map<string, CloseRequest>();

export const closeRequester = operators.bruno.id;
