import type {components} from "@/api/schema/kanri";
import {dayOf, daysAgo, daysAhead, makeId, operators, platform, tenants} from "../seed";
import type {Tenant} from "./kanri";

type Schemas = components["schemas"];
export type License = Schemas["LicenseBody"];
export type OwnLicense = Schemas["OwnLicenseBody"];

const DAY = 86_400_000;
const warningDays = 60;
const graceDays = 30;
const longestMonths = 13;
const signingKey = "license-signing-v1";

interface LicenseSeed {
  key: string;
  tenantId: string;
  registeredDays: number;
  expiresAt: string;
  contractEndsOn?: string;
  reason: string;
  supersededBy?: string;
  cancelReason?: string;
  matches?: boolean;
}

function buildLicense(seed: LicenseSeed): License {
  return {
    id: makeId(`license:${seed.key}`),
    tenant_id: seed.tenantId,
    kid: signingKey,
    origin: "registered",
    products: ["kura"],
    registry_sha256: makeId(`registry:${seed.key}`).replaceAll("-", ""),
    not_before: daysAgo(seed.registeredDays, 0),
    expires_at: seed.expiresAt,
    contract_ends_on: seed.contractEndsOn ?? null,
    matches_contract: seed.matches ?? true,
    state: "active",
    superseded_by: seed.supersededBy ? makeId(`license:${seed.supersededBy}`) : null,
    cancelled_at: seed.cancelReason ? daysAgo(seed.registeredDays - 1, 15) : null,
    cancel_reason: seed.cancelReason ?? null,
    created_at: daysAgo(seed.registeredDays, 14),
    created_by: operators.helena.id,
    reason: seed.reason,
  };
}

export const licenseStore: License[] = [
  buildLicense({
    key: "vereda:2",
    tenantId: tenants.vereda.id,
    registeredDays: 357,
    expiresAt: daysAhead(38, 0),
    contractEndsOn: dayOf(daysAhead(8)),
    reason: "Renewal of the yearly contract",
  }),
  buildLicense({
    key: "vereda:1",
    tenantId: tenants.vereda.id,
    registeredDays: 380,
    expiresAt: daysAhead(15, 0),
    contractEndsOn: dayOf(daysAgo(15)),
    reason: "First installation",
    supersededBy: "vereda:2",
  }),
  buildLicense({
    key: "ancora:2",
    tenantId: makeId("tenant:ancora"),
    registeredDays: 60,
    expiresAt: daysAhead(335, 0),
    contractEndsOn: dayOf(daysAhead(330)),
    reason: "Enterprise contract, second installation",
    matches: false,
  }),
  buildLicense({
    key: "ancora:1",
    tenantId: makeId("tenant:ancora"),
    registeredDays: 61,
    expiresAt: daysAhead(334, 0),
    contractEndsOn: dayOf(daysAhead(330)),
    reason: "Enterprise contract",
    cancelReason: "Issued for the wrong plan version",
  }),
  buildLicense({
    key: "trilha:1",
    tenantId: makeId("tenant:trilha"),
    registeredDays: 350,
    expiresAt: daysAgo(5, 0),
    contractEndsOn: dayOf(daysAgo(35)),
    reason: "First installation",
  }),
  buildLicense({
    key: "platform:1",
    tenantId: platform.tenantId,
    registeredDays: 120,
    expiresAt: daysAhead(275, 0),
    reason: "Kumi's own installation",
  }),
];

function readState(license: License): License["state"] {
  if (license.cancelled_at) return "cancelled";
  if (license.superseded_by) return "superseded";
  const left = new Date(license.expires_at).getTime() - Date.now();
  if (left <= 0) return "expired";
  return left <= warningDays * DAY ? "expiring" : "active";
}

export function describeLicense(license: License): License {
  return {...license, state: readState(license)};
}

export function describeOwnLicense(license: License): OwnLicense {
  const {created_by: _by, reason: _reason, cancel_reason: _cancel, ...own} = describeLicense(license);
  return own;
}

export function listTenantLicenses(tenantId: string): License[] {
  return licenseStore
    .filter((license) => license.tenant_id === tenantId)
    .toSorted((a, b) => b.created_at.localeCompare(a.created_at));
}

export function registerLicense(tenant: Tenant, reason: string): License {
  const now = new Date();
  const longest = new Date(now);
  longest.setUTCMonth(longest.getUTCMonth() + longestMonths);
  const contractEnd = tenant.contract_ends_on
    ? new Date(new Date(tenant.contract_ends_on).getTime() + graceDays * DAY)
    : longest;
  const license: License = {
    ...buildLicense({
      key: `registered:${now.toISOString()}`,
      tenantId: tenant.id,
      registeredDays: 0,
      expiresAt: (contractEnd < longest ? contractEnd : longest).toISOString(),
      contractEndsOn: tenant.contract_ends_on ?? undefined,
      reason,
    }),
    not_before: now.toISOString(),
    created_at: now.toISOString(),
  };
  for (const current of listTenantLicenses(tenant.id)) {
    if (!current.cancelled_at && !current.superseded_by) current.superseded_by = license.id;
  }
  licenseStore.push(license);
  return license;
}

const crcTable = Array.from({length: 256}, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function readChecksum(bytes: Uint8Array): number {
  let value = 0xffffffff;
  for (const byte of bytes) value = (crcTable[(value ^ byte) & 0xff] ?? 0) ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

// buildZip answers a zip that opens, with the files stored without compression.
export function buildZip(files: Record<string, string>): Blob {
  const encoder = new TextEncoder();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const central: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const encodedName = encoder.encode(name);
    const content = encoder.encode(text);
    const common = new DataView(new ArrayBuffer(26));
    common.setUint16(0, 20, true);
    common.setUint32(10, readChecksum(content), true);
    common.setUint32(14, content.length, true);
    common.setUint32(18, content.length, true);
    common.setUint16(22, encodedName.length, true);
    const shared = new Uint8Array(common.buffer);
    parts.push(new Uint8Array([0x50, 0x4b, 3, 4, ...shared, ...encodedName, ...content]));
    const tail = new DataView(new ArrayBuffer(14));
    tail.setUint32(10, offset, true);
    central.push(new Uint8Array([0x50, 0x4b, 1, 2, 20, 0, ...shared, ...new Uint8Array(tail.buffer), ...encodedName]));
    offset += 30 + encodedName.length + content.length;
  }
  const size = central.reduce((sum, part) => sum + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x504b0506);
  end.setUint16(8, central.length, true);
  end.setUint16(10, central.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], {type: "application/zip"});
}
