import {queryOptions, useQuery} from "@tanstack/react-query";
import {kagi} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, type Me} from "@/api/session";

export function personQuery(userId: string) {
  return queryOptions({
    queryKey: ["kagi", "users", userId],
    queryFn: () => readData(kagi.GET("/v1/users/{user_id}", {params: {path: {user_id: userId}}})),
    staleTime: 5 * 60_000,
    retry: false,
  });
}

// usePersonName answers the name of a person of the tenant, read from Kagi when the signed-in person may read people,
// or "" while it is unknown (ADR 24, sections 13.1 and 13.7).
export function usePersonName(me: Me, userId: string): string {
  const {data} = useQuery({...personQuery(userId), enabled: userId !== "" && canCall(me, "kagi.getUser")});
  return data?.display_name || data?.username || "";
}
