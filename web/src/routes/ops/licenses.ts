import {queryOptions} from "@tanstack/react-query";
import {kanri} from "@/api/client";
import {readData, readFile} from "@/api/problem";
import type {components} from "@/api/schema/kanri";
import {packageName} from "@/routes/licenses/queries";

export type License = components["schemas"]["LicenseBody"];

// licensesQuery answers every current license that expires within the days, with the expired ones always in it.
export function licensesQuery(expiringWithinDays: number) {
  return queryOptions({
    queryKey: ["kanri", "licenses", {expiringWithinDays}],
    queryFn: () =>
      readData(kanri.GET("/kanri/v1/licenses", {params: {query: {expiring_within_days: expiringWithinDays}}})),
  });
}

export function tenantLicensesQuery(tenantId: string) {
  return queryOptions({
    queryKey: ["kanri", "tenants", tenantId, "licenses"],
    queryFn: () =>
      readData(kanri.GET("/kanri/v1/tenants/{tenant_id}/licenses", {params: {path: {tenant_id: tenantId}}})),
  });
}

export function readDraft(tenantId: string) {
  return readFile(
    kanri.GET("/kanri/v1/tenants/{tenant_id}/licenses/draft", {
      params: {path: {tenant_id: tenantId}},
      parseAs: "blob",
    }),
    "draft.zip",
  );
}

export function readPackage(tenantId: string, licenseId: string) {
  return readFile(
    kanri.GET("/kanri/v1/tenants/{tenant_id}/licenses/{license_id}/package", {
      params: {path: {tenant_id: tenantId, license_id: licenseId}},
      parseAs: "blob",
    }),
    packageName,
  );
}

export function registerLicense(tenantId: string, token: string, reason: string, idempotencyKey: string) {
  return readData(
    kanri.POST("/kanri/v1/tenants/{tenant_id}/licenses/register", {
      params: {path: {tenant_id: tenantId}, header: {"Idempotency-Key": idempotencyKey}},
      body: {token, reason},
    }),
  );
}

export function cancelLicense(tenantId: string, licenseId: string, reason: string, idempotencyKey: string) {
  return readData(
    kanri.POST("/kanri/v1/tenants/{tenant_id}/licenses/{license_id}/cancel", {
      params: {path: {tenant_id: tenantId, license_id: licenseId}, header: {"Idempotency-Key": idempotencyKey}},
      body: {reason},
    }),
  );
}
