import {infiniteQueryOptions, queryOptions} from "@tanstack/react-query";
import {mamori} from "@/api/client";
import {readData} from "@/api/problem";
import type {components} from "@/api/schema/mamori";

type Schemas = components["schemas"];

export type Policy = Schemas["Policy"];
export type PolicySummary = Schemas["PolicySummary"];
export type PolicyVersion = Schemas["PolicyVersion"];
export type PolicyVersionSummary = Schemas["PolicyVersionSummary"];
export type Rule = Schemas["RuleBody"];
export type Limit = Schemas["LimitBody"];
export type PolicyContent = Pick<Policy, "rules" | "limits" | "review_expires_in">;
export type Effect = Rule["effect"];

export const REVISION_MISMATCH = "MAMORI-0003";

const pageSize = 50;
const wholePageSize = 200;

interface Page<T> {
  data: T[];
  page: {has_more: boolean; next_cursor?: string};
}

// readEveryPage follows the cursor to the end, for the lists a person writes by hand and other screens join by ID.
async function readEveryPage<T>(readPage: (cursor?: string) => Promise<Page<T>>): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  do {
    const {data, page} = await readPage(cursor);
    items.push(...data);
    cursor = page.has_more ? page.next_cursor : undefined;
  } while (cursor);
  return items;
}

export const policiesQuery = queryOptions({
  queryKey: ["mamori", "policies"],
  queryFn: () =>
    readEveryPage((cursor) =>
      readData(mamori.GET("/mamori/v1/policies", {params: {query: {limit: wholePageSize, cursor}}})),
    ),
});

export function policyQuery(policyId: string) {
  return queryOptions({
    queryKey: ["mamori", "policies", policyId],
    queryFn: () => readData(mamori.GET("/mamori/v1/policies/{policy_id}", {params: {path: {policy_id: policyId}}})),
  });
}

export function policyVersionsQuery(policyId: string) {
  return infiniteQueryOptions({
    queryKey: ["mamori", "policies", policyId, "versions"],
    queryFn: ({pageParam}) =>
      readData(
        mamori.GET("/mamori/v1/policies/{policy_id}/versions", {
          params: {path: {policy_id: policyId}, query: {limit: pageSize, cursor: pageParam || undefined}},
        }),
      ),
    initialPageParam: "",
    getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : undefined),
  });
}

// policyVersionQuery never goes stale: a published version does not change.
export function policyVersionQuery(policyId: string, version: number) {
  return queryOptions({
    queryKey: ["mamori", "policies", policyId, "versions", version],
    queryFn: () =>
      readData(
        mamori.GET("/mamori/v1/policies/{policy_id}/versions/{version}", {
          params: {path: {policy_id: policyId, version}},
        }),
      ),
    staleTime: Infinity,
  });
}

export type Context = Schemas["Context"];
export type ContextMode = Context["mode"];

export const contextsQuery = queryOptions({
  queryKey: ["mamori", "contexts"],
  queryFn: () =>
    readEveryPage((cursor) =>
      readData(mamori.GET("/mamori/v1/contexts", {params: {query: {limit: wholePageSize, cursor}}})),
    ),
});

export type Decision = Schemas["DecisionRecord"];
export type DecisionDetail = Schemas["DecisionDetail"];
export type DecisionStatus = Decision["status"];
export type Finding = Schemas["Finding"];
export type Review = Schemas["Review"];
export type Resolution = Review["resolution"];

// decisionsKey holds every read of a decision: the list, the reviews and each one alone.
export const decisionsKey = ["mamori", "decisions"];

export interface DecisionFilter {
  context?: string;
  verdict?: Effect;
}

export function decisionsQuery(filter: DecisionFilter) {
  return infiniteQueryOptions({
    queryKey: [...decisionsKey, filter],
    queryFn: ({pageParam}) =>
      readData(
        mamori.GET("/mamori/v1/decisions", {
          params: {query: {...filter, limit: pageSize, cursor: pageParam || undefined}},
        }),
      ),
    initialPageParam: "",
    getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : undefined),
  });
}

export interface ReviewFilter {
  context?: string;
}

// reviewsQuery reads the decisions that wait for a person, the oldest first.
export function reviewsQuery(filter: ReviewFilter) {
  return infiniteQueryOptions({
    queryKey: [...decisionsKey, "reviews", filter],
    queryFn: ({pageParam}) =>
      readData(
        mamori.GET("/mamori/v1/reviews", {
          params: {query: {...filter, limit: pageSize, cursor: pageParam || undefined}},
        }),
      ),
    initialPageParam: "",
    getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : undefined),
  });
}

export function decisionQuery(decisionId: string) {
  return queryOptions({
    queryKey: [...decisionsKey, "detail", decisionId],
    queryFn: () =>
      readData(mamori.GET("/mamori/v1/decisions/{decision_id}", {params: {path: {decision_id: decisionId}}})),
  });
}

export type Simulation = Schemas["Simulation"];
export type SimulationSummary = Schemas["SimulationSummary"];
export type SimulationMode = Simulation["mode"];
export type SimulationStatus = Simulation["status"];
export type SimulationReport = Schemas["Report"];
export type AssetReport = Schemas["AssetReport"];

const simulationPollInterval = 2000;

export const simulationsKey = ["mamori", "simulations"];

export function isSimulationOpen({status}: Pick<Simulation, "status">): boolean {
  return status === "pending" || status === "running";
}

export function simulationsQuery(policyId: string) {
  return infiniteQueryOptions({
    queryKey: [...simulationsKey, {policyId}],
    queryFn: ({pageParam}) =>
      readData(
        mamori.GET("/mamori/v1/simulations", {
          params: {query: {policy_id: policyId, limit: pageSize, cursor: pageParam || undefined}},
        }),
      ),
    initialPageParam: "",
    getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : undefined),
    refetchInterval: ({state}) =>
      state.data?.pages.some((page) => page.data.some(isSimulationOpen)) ? simulationPollInterval : false,
  });
}

export function simulationQuery(simulationId: string) {
  return queryOptions({
    queryKey: [...simulationsKey, "detail", simulationId],
    queryFn: () =>
      readData(mamori.GET("/mamori/v1/simulations/{simulation_id}", {params: {path: {simulation_id: simulationId}}})),
    refetchInterval: ({state}) => (state.data && isSimulationOpen(state.data) ? simulationPollInterval : false),
  });
}
