import {queryOptions} from "@tanstack/react-query";
import {kagi} from "@/api/client";
import {isApiError, readData, sendCommand} from "@/api/problem";
import type {components} from "@/api/schema/kagi";

export type PasswordPolicy = components["schemas"]["PasswordPolicyBody"];
export type Provider = components["schemas"]["ProviderBody"];
export type ProviderRequest = components["schemas"]["ProviderRequest"];
export type ProviderType = components["schemas"]["ProviderTypeBody"];
export type ProviderField = components["schemas"]["ProviderFieldBody"];
export type Branding = components["schemas"]["BrandingBody"];

export type MfaPolicy = components["schemas"]["MfaPolicyBody"];

export const mfaPolicyQuery = queryOptions({
  queryKey: ["kagi", "mfa-policy"],
  queryFn: () => readData(kagi.GET("/v1/mfa-policy")),
});

export type IpAllowlist = components["schemas"]["IpAllowlistBody"];
export type AllowlistKey = components["schemas"]["AllowlistEntryBody"]["key"];
export type AllowlistEntry = Omit<components["schemas"]["AllowlistEntryBody"], "key">;
export type AllowlistByKey = Record<AllowlistKey, AllowlistEntry[]>;

export const ipAllowlistQuery = queryOptions({
  queryKey: ["kagi", "ip-allowlist"],
  queryFn: () => readData(kagi.GET("/v1/ip-allowlist")),
});

// splitAllowlist groups Kagi's entries by key, for the editor's two lists.
export function splitAllowlist(body: IpAllowlist): AllowlistByKey {
  const lists: AllowlistByKey = {console: [], api: []};
  for (const {key, ...entry} of body.entries ?? []) lists[key].push(entry);
  return lists;
}

export function joinAllowlist(lists: AllowlistByKey): IpAllowlist {
  return {
    entries: (["console", "api"] as const).flatMap((key) => lists[key].map((entry) => ({...entry, key}))),
  };
}

export const systemSettingsQuery = queryOptions({
  queryKey: ["kagi", "system-settings"],
  queryFn: () => readData(kagi.GET("/v1/system-settings")),
});

export const passwordPolicyQuery = queryOptions({
  queryKey: ["kagi", "password-policy"],
  queryFn: () => readData(kagi.GET("/v1/password-policy")),
});

export const passwordRecoveryQuery = queryOptions({
  queryKey: ["kagi", "password-recovery"],
  queryFn: () => readData(kagi.GET("/v1/password-recovery")),
});

export const providersQuery = queryOptions({
  queryKey: ["kagi", "identity-providers"],
  queryFn: () =>
    readData(
      kagi.GET("/v1/identity-providers", {
        params: {query: {limit: "50"}},
      }),
    ),
});

export const providerTypesQuery = queryOptions({
  queryKey: ["kagi", "identity-provider-types"],
  queryFn: () => readData(kagi.GET("/v1/identity-provider-types")),
  staleTime: Infinity,
});

export const brandingQuery = queryOptions({
  queryKey: ["kagi", "branding"],
  queryFn: () => readData(kagi.GET("/v1/branding")),
});

export type IdentityDomain = components["schemas"]["DomainBody"];

export const identityDomainsQuery = queryOptions({
  queryKey: ["kagi", "identity-domains"],
  queryFn: () => readData(kagi.GET("/v1/identity-domains")),
});

export type Connection = components["schemas"]["ConnectionBody"];

export const connectionsQuery = queryOptions({
  queryKey: ["kagi", "connections"],
  queryFn: () => readData(kagi.GET("/v1/connections")),
});

export type Recovery = components["schemas"]["RecoveryBody"];

export const recoveryQuery = queryOptions({
  queryKey: ["kagi", "recovery"],
  queryFn: () => readData(kagi.GET("/v1/recovery")),
});

export function saveRecoveryContact(email: string) {
  return readData(kagi.PUT("/v1/recovery/contact", {body: {email}}));
}

export function deleteRecoveryContact() {
  return sendCommand(kagi.DELETE("/v1/recovery/contact"));
}

export function cancelRecovery() {
  return sendCommand(kagi.POST("/v1/recovery/cancel"));
}

export type SignInPolicy = components["schemas"]["SignInPolicyOutputBody"];

export const signInPolicyQuery = queryOptions({
  queryKey: ["kagi", "sign-in-policy"],
  queryFn: () => readData(kagi.GET("/v1/sign-in-policy")),
});

export type EmailProvider = components["schemas"]["EmailProviderBody"];
export type SmsProvider = components["schemas"]["SmsProviderBody"];
export type MessagingChannel = "email" | "sms";

// readUnlessMissing answers null for a provider the tenant never saved: Kagi answers 404 for it.
async function readUnlessMissing<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    if (isApiError(error) && error.status === 404) return null;
    throw error;
  }
}

export const emailProviderQuery = queryOptions({
  queryKey: ["kagi", "messaging", "email"],
  queryFn: () => readUnlessMissing(() => readData(kagi.GET("/v1/messaging/email"))),
});

export const smsProviderQuery = queryOptions({
  queryKey: ["kagi", "messaging", "sms"],
  queryFn: () => readUnlessMissing(() => readData(kagi.GET("/v1/messaging/sms"))),
});
