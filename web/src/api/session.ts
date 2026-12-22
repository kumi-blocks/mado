import {queryOptions, useQuery} from "@tanstack/react-query";
import {bff, setCSRFToken} from "./client";
import {setSignedInEmail} from "./navigation";
import {readData, sendCommand} from "./problem";
import {setTimeZone} from "@/lib/dates";
import {clearDrafts, setDraftOwner} from "@/lib/draft";
import type {components} from "./schema/mado";

export type Me = components["schemas"]["MeBody"];

export const meQuery = queryOptions({
  queryKey: ["bff", "me"],
  queryFn: async (): Promise<Me> => {
    const me = await readData(bff.GET("/bff/me"));
    setCSRFToken(me.csrf_token);
    setSignedInEmail(me.user.email);
    setDraftOwner(me.tenant_id, me.user.subject);
    setTimeZone(me.time_zone);
    return me;
  },
  staleTime: 60_000,
  retry: false,
});

export function useMe(): Me {
  const {data} = useQuery(meQuery);
  if (!data) {
    throw new Error("useMe needs the console route, which loads /bff/me first");
  }
  return data;
}

// canCall answers whether the menu and the screens may offer an operation, named <service>.<operationId>.
export function canCall(me: Me, operation: string): boolean {
  return (me.operations ?? []).includes(operation);
}

export type ExtensionName = "kiroku" | "nagare";

// isExtensionOff says whether the tenant has the extension turned off; Kumi's own console has no extension to turn.
export function isExtensionOff(me: Me, name: ExtensionName): boolean {
  return (me.extensions ?? []).some((extension) => extension.name === name && !extension.enabled);
}

// holdsScope answers whether the person holds a scope: the profile editor offers only those (ADR 32, point 4).
export function holdsScope(me: Me, scope: string): boolean {
  return (me.scopes ?? []).includes(scope);
}

// readTenantLabel answers what the console calls the tenant: its contract name, "Kumi" in the platform area, or the
// ID when there is no contract to read (ADR 24, section 13.2).
export function readTenantLabel(me: Me, platformName: string): string {
  if (me.area === "platform") return platformName;
  return me.tenant_name || me.tenant_id;
}

export async function logout() {
  clearDrafts();
  await sendCommand(bff.POST("/bff/logout"));
}
