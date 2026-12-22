import {queryOptions} from "@tanstack/react-query";
import {kanri} from "@/api/client";
import {readData} from "@/api/problem";
import type {ExtensionName} from "@/api/session";
import type {components} from "@/api/schema/kanri";

export type Extension = components["schemas"]["ExtensionBody"];

export const ownTenantQuery = queryOptions({
  queryKey: ["kanri", "tenant"],
  queryFn: () => readData(kanri.GET("/kanri/v1/tenant")),
});

export function switchExtension(name: ExtensionName, enabled: boolean, reason: string, idempotencyKey: string) {
  return readData(
    kanri.PUT("/kanri/v1/tenant/extensions/{name}", {
      params: {path: {name}, header: {"Idempotency-Key": idempotencyKey}},
      body: {enabled, reason},
    }),
  );
}
