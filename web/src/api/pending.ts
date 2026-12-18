import {buildClient} from "./client";

// The Kagi operations of ADR 32 (point 5 and the answers) that the copied contract does not carry yet: the IP
// allowlist and the tenant's system settings. Their
// paths and fields are all here, so the screens follow Kagi's contract in one place: once `make contracts` brings
// them, these types give way to the generated ones. The screens offer them only when /bff/me lists the operation,
// which happens only once the contract has it.

export interface AllowlistEntry {
  cidr: string;
  label?: string;
}

export interface IpAllowlist {
  console: AllowlistEntry[] | null;
  api: AllowlistEntry[] | null;
}

export interface SystemSettings {
  time_zone: string;
}

type Json<T> = {content: {"application/json": T}};
type Answers<T> = {200: Json<T>; 201: Json<T>; default: Json<Record<string, unknown>>};

interface PendingPaths {
  "/v1/ip-allowlist": {
    get: {responses: Answers<IpAllowlist>};
    put: {requestBody: Json<IpAllowlist>; responses: Answers<IpAllowlist>};
  };
  "/v1/system-settings": {
    get: {responses: Answers<SystemSettings>};
    put: {requestBody: Json<SystemSettings>; responses: Answers<SystemSettings>};
  };
}

export const kagiPending = buildClient<PendingPaths>("/api/kagi");

// The operation names the screens check in /bff/me before they offer these calls.
export const pendingOperations = {
  getIpAllowlist: "kagi.getIpAllowlist",
  replaceIpAllowlist: "kagi.replaceIpAllowlist",
  getSystemSettings: "kagi.getSystemSettings",
  updateSystemSettings: "kagi.updateSystemSettings",
} as const;
