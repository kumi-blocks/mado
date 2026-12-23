import type {components} from "@/api/schema/kagi";
import {daysAgo, makeId, orlaApps, platform, tenants} from "../seed";
import {takesPeople} from "@/lib/scopes";
import {listScopes} from "./kagiScopes";

export type CatalogProfile = components["schemas"]["ProfileBody"];
export type TenantProfile = components["schemas"]["TenantProfileBody"];
export type App = components["schemas"]["AppBody"];

const isRead = (name: string) => name.endsWith(":read");

export const systemProfiles: CatalogProfile[] = [
  {
    name: "tenant-admin",
    description: "Administers the tenant and uses every product it contracts",
    platform_only: false,
    rule: {actions: ["*"], exclude_marks: ["platform_only", "separated"], marks: [], modules: ["*"]},
    scopes: listScopes((s) => !s.baseline && !s.platform_only && !s.separated && takesPeople(s)),
  },
  {
    name: "viewer",
    description: "Reads everything of the tenant and changes nothing",
    platform_only: false,
    rule: {actions: ["read"], exclude_marks: ["platform_only"], marks: [], modules: ["*"]},
    scopes: listScopes((s) => !s.baseline && !s.platform_only && isRead(s.name)),
  },
  {
    name: "auditor",
    description: "Reads and verifies the audit trail of the tenant",
    platform_only: false,
    scopes: ["kiroku:audit:read", "kiroku:audit:verify"],
  },
  {
    name: "platform-operator",
    description: "Operates the Kumi platform and reads its audit trail; only meaningful in the platform tenant",
    platform_only: true,
    rule: {actions: [], exclude_marks: [], marks: ["platform_only"], modules: []},
    scopes: ["kagi:audit:read", ...listScopes((s) => s.platform_only)],
  },
  {
    name: "platform-viewer",
    description:
      "Reads the tenants, plans, registry files, signing keys and audit trail of the platform; only meaningful in the platform tenant",
    platform_only: true,
    rule: {actions: ["read"], exclude_marks: [], marks: ["platform_only"], modules: []},
    scopes: ["kagi:audit:read", ...listScopes((s) => s.platform_only && isRead(s.name))],
  },
];

interface CustomSeed {
  name: string;
  description: string;
  scopes: string[];
  createdDaysAgo: number;
  updatedDaysAgo: number;
}

function buildCustom(seed: CustomSeed): TenantProfile {
  return {
    name: seed.name,
    description: seed.description,
    kind: "custom",
    platform_only: false,
    recompute_pending: false,
    scopes: seed.scopes.toSorted(),
    created_at: daysAgo(seed.createdDaysAgo, 14, 12),
    updated_at: daysAgo(seed.updatedDaysAgo, 16, 41),
    users_count: 0,
  };
}

function buildSystem(profile: CatalogProfile): TenantProfile {
  return {
    name: profile.name,
    description: profile.description,
    kind: "system",
    platform_only: profile.platform_only,
    recompute_pending: false,
    scopes: profile.scopes,
    users_count: 0,
  };
}

const ledgerReads = [
  "kura:ledgers:read",
  "kura:assets:read",
  "kura:accounts:read",
  "kura:holders:read",
  "kura:balances:read",
  "kura:statements:read",
  "kura:transactions:read",
  "kura:holds:read",
];

export function buildOrlaProfiles(): TenantProfile[] {
  return [
    ...systemProfiles.filter((p) => !p.platform_only).map(buildSystem),
    buildCustom({
      name: "finance-operator",
      description: "Books transfers and holds and keeps holders and accounts up to date",
      scopes: [
        ...ledgerReads,
        "kura:routes:read",
        "kura:fees:read",
        "kura:transactions:write",
        "kura:holds:write",
        "kura:holders:write",
        "kura:accounts:write",
      ],
      createdDaysAgo: 200,
      updatedDaysAgo: 41,
    }),
    buildCustom({
      name: "finance-approver",
      description: "Reverses transactions and changes overdraft limits and fee packages",
      scopes: [
        ...ledgerReads,
        "kura:routes:read",
        "kura:fees:read",
        "kura:fees:write",
        "kura:limits:write",
        "kura:transactions:reverse",
      ],
      createdDaysAgo: 200,
      updatedDaysAgo: 63,
    }),
    buildCustom({
      name: "developer",
      description: "Builds the integrations: apps, webhooks and transfer routes",
      scopes: [
        "kagi:apps:read",
        "kagi:apps:write",
        "kura:ledgers:read",
        "kura:assets:read",
        "kura:accounts:read",
        "kura:transactions:read",
        "kura:routes:read",
        "nagare:subscriptions:read",
        "nagare:subscriptions:write",
        "nagare:deliveries:read",
        "nagare:events:read",
      ],
      createdDaysAgo: 198,
      updatedDaysAgo: 12,
    }),
    buildCustom({
      name: "support",
      description: "Answers customers: reads holders, balances and statements and unlocks people",
      scopes: [
        "kagi:users:read",
        "kagi:users:status",
        "kura:holders:read",
        "kura:accounts:read",
        "kura:balances:read",
        "kura:statements:read",
        "kura:transactions:read",
        "nagare:deliveries:read",
      ],
      createdDaysAgo: 190,
      updatedDaysAgo: 27,
    }),
  ];
}

export function buildPlatformProfiles(): TenantProfile[] {
  return [
    ...systemProfiles.map(buildSystem),
    buildCustom({
      name: "platform-admin",
      description: "Administers the Kumi platform: operators, tenants, keys and sign-in settings",
      scopes: listScopes((s) => !s.baseline && (s.name.startsWith("kagi:") || s.platform_only)),
      createdDaysAgo: 402,
      updatedDaysAgo: 88,
    }),
    buildCustom({
      name: "platform-operations",
      description: "Runs the tenants' lifecycle, invites their first administrators and rotates the signing key",
      scopes: [
        "kagi:audit:read",
        "kagi:domains:release",
        "kagi:tenants:invite",
        "kagi:keys:read",
        "kagi:keys:write",
        "kanri:tenants:read",
        "kanri:tenants:write",
        "kanri:tenants:lifecycle",
        "kanri:registry:write",
        "kanri:licenses:read",
        "kanri:plans:read",
      ],
      createdDaysAgo: 390,
      updatedDaysAgo: 34,
    }),
    buildCustom({
      name: "platform-support",
      description: "Helps the customers' first people sign in and reads the tenants and plans",
      scopes: [
        "kagi:audit:read",
        "kagi:users:read",
        "kagi:users:status",
        "kagi:tenants:invite",
        "kanri:tenants:read",
        "kanri:plans:read",
      ],
      createdDaysAgo: 301,
      updatedDaysAgo: 58,
    }),
    buildCustom({
      name: "platform-auditor",
      description: "Reads the platform audit trail, the signing keys and the tenants' registry files",
      scopes: ["kagi:audit:read", "kagi:keys:read", "kanri:tenants:read", "kanri:licenses:read", "kanri:plans:read"],
      createdDaysAgo: 254,
      updatedDaysAgo: 120,
    }),
  ];
}

export function listAudiences(scopes: string[]): string[] {
  return [...new Set(scopes.map((scope) => scope.split(":")[0] ?? ""))].filter(Boolean).toSorted();
}

export function buildApp(tenantId: string, appId: string, name: string, scopes: string[], createdAt: string): App {
  return {
    app_id: appId,
    name,
    client_id: `${tenantId}.${appId}`,
    scopes: scopes.toSorted(),
    audiences: listAudiences(scopes),
    created_at: createdAt,
  };
}

export function buildOrlaApps(): App[] {
  const tid = tenants.orla.id;
  return [
    buildApp(
      tid,
      orlaApps.payments.id,
      orlaApps.payments.name,
      [
        "kura:accounts:read",
        "kura:balances:read",
        "kura:holders:read",
        "kura:holders:write",
        "kura:holds:read",
        "kura:holds:write",
        "kura:transactions:read",
        "kura:transactions:write",
      ],
      daysAgo(196, 13, 5),
    ),
    buildApp(
      tid,
      orlaApps.backoffice.id,
      orlaApps.backoffice.name,
      ["kura:accounts:read", "kura:accounts:write", "kura:holders:read", "kura:statements:read", "nagare:events:read"],
      daysAgo(181, 15, 22),
    ),
    buildApp(
      tid,
      orlaApps.reconciler.id,
      orlaApps.reconciler.name,
      ["kura:ledgers:read", "kura:statements:read", "kura:transactions:read", "kiroku:audit:read"],
      daysAgo(150, 9, 48),
    ),
    buildApp(
      tid,
      makeId("app:orla-webhooks"),
      "webhook-relay",
      ["nagare:subscriptions:read", "nagare:subscriptions:write", "nagare:deliveries:read", "nagare:deliveries:write"],
      daysAgo(58, 17, 3),
    ),
  ];
}

export const controlPlaneApp = {id: makeId("app:kumi-control-plane"), name: "kanri-control-plane"};

export function buildPlatformApps(): App[] {
  const tid = platform.tenantId;
  return [
    buildApp(
      tid,
      controlPlaneApp.id,
      controlPlaneApp.name,
      ["kagi:users:read", "kanri:tenants:read"],
      daysAgo(402, 8, 30),
    ),
    buildApp(
      tid,
      makeId("app:kumi-billing"),
      "billing-exporter",
      ["kanri:tenants:read", "kanri:plans:read", "kanri:licenses:read"],
      daysAgo(212, 10, 15),
    ),
  ];
}
