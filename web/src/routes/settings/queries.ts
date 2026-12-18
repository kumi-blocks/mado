import {queryOptions} from "@tanstack/react-query";
import {kagi} from "@/api/client";
import {kagiPending} from "@/api/pending";
import {readData} from "@/api/problem";
import type {components} from "@/api/schema/kagi";

export type PasswordPolicy = components["schemas"]["PasswordPolicyBody"];
export type Provider = components["schemas"]["ProviderBody"];
export type ProviderRequest = components["schemas"]["ProviderRequest"];
export type Branding = components["schemas"]["BrandingBody"];

export type MfaPolicy = components["schemas"]["MfaPolicyBody"];

export const mfaPolicyQuery = queryOptions({
  queryKey: ["kagi", "mfa-policy"],
  queryFn: () => readData(kagi.GET("/v1/mfa-policy")),
});

export const ipAllowlistQuery = queryOptions({
  queryKey: ["kagi", "ip-allowlist"],
  queryFn: () => readData(kagiPending.GET("/v1/ip-allowlist")),
});

export const systemSettingsQuery = queryOptions({
  queryKey: ["kagi", "system-settings"],
  queryFn: () => readData(kagiPending.GET("/v1/system-settings")),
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
  queryFn: () => readData(kagi.GET("/v1/identity-providers", {params: {query: {limit: "50"}}})),
});

export const brandingQuery = queryOptions({
  queryKey: ["kagi", "branding"],
  queryFn: () => readData(kagi.GET("/v1/branding")),
});
