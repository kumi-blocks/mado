import {queryOptions} from "@tanstack/react-query";
import {kanri, kura} from "@/api/client";
import {readData, readFile} from "@/api/problem";
import type {components} from "@/api/schema/kanri";
import type {components as KuraComponents} from "@/api/schema/kura";

export type OwnLicense = components["schemas"]["OwnLicenseBody"];
export type LicenseState = OwnLicense["state"];
export type InstalledLicense = KuraComponents["schemas"]["License"];

export const packageName = "license-package.zip";

export const ownLicensesQuery = queryOptions({
  queryKey: ["kanri", "tenant", "licenses"],
  queryFn: () => readData(kanri.GET("/kanri/v1/tenant/licenses")),
});

export function readOwnPackage(licenseId: string) {
  return readFile(
    kanri.GET("/kanri/v1/tenant/licenses/{license_id}/package", {
      params: {path: {license_id: licenseId}},
      parseAs: "blob",
    }),
    packageName,
  );
}

export const installedLicenseQuery = queryOptions({
  queryKey: ["kura", "license"],
  queryFn: () => readData(kura.GET("/kura/v1/license")),
});

// findCurrentLicense answers the license an installation should be running: the one no other replaced and nobody
// cancelled, also after it expired.
export function findCurrentLicense<T extends {state: LicenseState}>(licenses: T[]): T | undefined {
  return licenses.find((license) => license.state !== "superseded" && license.state !== "cancelled");
}
