import {queryOptions, useQuery} from "@tanstack/react-query";
import {bff, setCSRFToken} from "./client";
import {readData} from "./problem";
import type {components} from "./schema/mado";

export type Me = components["schemas"]["MeBody"];

export const meQuery = queryOptions({
  queryKey: ["bff", "me"],
  queryFn: async (): Promise<Me> => {
    const me = await readData(bff.GET("/bff/me"));
    setCSRFToken(me.csrf_token);
    return me;
  },
  staleTime: 60_000,
  retry: false,
});

export function useMe(): Me {
  const {data} = useQuery(meQuery);
  if (!data) {
    throw new Error("useMe needs the tenant route, which loads /bff/me first");
  }
  return data;
}

// canCall answers whether the menu and the screens may offer an operation, named <service>.<operationId>.
export function canCall(me: Me, operation: string): boolean {
  return (me.operations ?? []).includes(operation);
}

// readTenantLabel answers what the console calls the tenant: its contract name, "Kumi" in the platform area, or the
// ID when there is no contract to read (ADR 24, section 13.2).
export function readTenantLabel(me: Me, platformName: string): string {
  if (me.area === "platform") return platformName;
  return me.tenant_name || me.tenant_id;
}

export async function logout() {
  const {logout_url: logoutURL} = await readData(bff.POST("/bff/logout"));
  return logoutURL;
}
