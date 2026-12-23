import type {HttpHandler} from "msw";
import {
  contextStore,
  decisionStore,
  type Policy,
  policyStore,
  type PolicyVersion,
  type StoredPolicy,
} from "../data/mamori";
import {mamoriHttp} from "../http";
import {readPersona} from "../personas";
import {makeId} from "../seed";

const titles: Record<string, string> = {
  "KUMI-0005": "Not found",
  "MAMORI-0001": "Invalid policy",
  "MAMORI-0002": "Already exists",
  "MAMORI-0003": "Changed since it was read",
  "MAMORI-0005": "Policy not published",
  "MAMORI-0006": "Context reserved",
};

interface FieldProblem {
  field: string;
  code: string;
  message: string;
}

function buildProblem<Code extends string>(status: number, code: Code, detail: string, errors?: FieldProblem[]) {
  return {
    type: `https://kumi.dev/errors/${code}`,
    title: titles[code] ?? code,
    status,
    code,
    detail,
    errors,
    trace_id: makeId(`trace:mamori:${code}:${detail}`).replaceAll("-", ""),
  };
}

const notFound = (id: string) => buildProblem(404, "KUMI-0005", `${id} not found`);
const changed = () => buildProblem(409, "MAMORI-0003", "It changed since it was read");

function paginate<T>(items: T[], query: {get: (name: "limit" | "cursor") => string | number | null}) {
  const limit = Number(query.get("limit") ?? 50);
  const offset = Number(query.get("cursor") ?? 0);
  const next = offset + limit;
  return {
    data: items.slice(offset, next),
    page: next < items.length ? {has_more: true, next_cursor: String(next)} : {has_more: false},
  };
}

// findProblems checks the one thing of a rule the console cannot: that an expression on the amount names its asset.
function findProblems(rules: Policy["rules"]): FieldProblem[] {
  return rules.flatMap((rule, index) =>
    /\bamount\b/.test(rule.expression) && !rule.asset
      ? [
          {
            field: `body.rules[${index}].expression`,
            code: "invalid_policy",
            message: "a rule that reads amount must name its asset",
          },
        ]
      : [],
  );
}

function publishContent(
  stored: StoredPolicy,
  content: Pick<Policy, "rules" | "limits" | "review_expires_in">,
  revertedFrom?: number,
) {
  const version: PolicyVersion = {
    policy_id: stored.policy.id,
    version: stored.versions.length + 1,
    rules: content.rules,
    limits: content.limits,
    review_expires_in: content.review_expires_in,
    published_by: readPersona().person.id,
    published_at: new Date().toISOString(),
    ...(revertedFrom !== undefined && {reverted_from: revertedFrom}),
  };
  stored.versions.push(version);
  stored.policy = {...stored.policy, published_version: version.version};
  return version;
}

export const mamoriHandlers: HttpHandler[] = [
  mamoriHttp.get("/mamori/v1/policies", ({query, response}) => {
    const summaries = [...policyStore.values()].map(
      ({policy: {rules: _rules, limits: _limits, review_expires_in: _deadline, ...summary}}) => summary,
    );
    return response(200).json(paginate(summaries, query));
  }),
  mamoriHttp.post("/mamori/v1/policies", async ({request, response}) => {
    const {name, rules, limits, review_expires_in = 86_400} = await request.json();
    if ([...policyStore.values()].some(({policy}) => policy.name === name)) {
      return response(409).json(buildProblem(409, "MAMORI-0002", `A policy named ${name} exists`));
    }
    const at = new Date().toISOString();
    const policy: Policy = {
      id: crypto.randomUUID(),
      name,
      revision: 1,
      rules,
      limits,
      review_expires_in,
      created_at: at,
      updated_at: at,
    };
    policyStore.set(policy.id, {policy, versions: []});
    return response(201).json(policy);
  }),
  mamoriHttp.get("/mamori/v1/policies/{policy_id}", ({params, response}) => {
    const stored = policyStore.get(params.policy_id);
    if (!stored) return response(404).json(notFound(params.policy_id));
    return response(200).json(stored.policy);
  }),
  mamoriHttp.put("/mamori/v1/policies/{policy_id}/draft", async ({params, request, response}) => {
    const stored = policyStore.get(params.policy_id);
    if (!stored) return response(404).json(notFound(params.policy_id));
    const {revision, rules, limits, review_expires_in = 86_400} = await request.json();
    if (revision !== stored.policy.revision) return response(409).json(changed());
    const problems = findProblems(rules);
    if (problems.length > 0) {
      return response(422).json(buildProblem(422, "MAMORI-0001", "The draft has invalid rules", problems));
    }
    stored.policy = {
      ...stored.policy,
      rules,
      limits,
      review_expires_in,
      revision: revision + 1,
      updated_at: new Date().toISOString(),
    };
    return response(200).json(stored.policy);
  }),
  mamoriHttp.post("/mamori/v1/policies/{policy_id}/publish", async ({params, request, response}) => {
    const stored = policyStore.get(params.policy_id);
    if (!stored) return response(404).json(notFound(params.policy_id));
    const {revision} = await request.json();
    if (revision !== stored.policy.revision) return response(409).json(changed());
    return response(200).json(publishContent(stored, stored.policy));
  }),
  mamoriHttp.post("/mamori/v1/policies/{policy_id}/revert", async ({params, request, response}) => {
    const stored = policyStore.get(params.policy_id);
    const {version, published_version: inForce} = await request.json();
    const earlier = stored?.versions.find((item) => item.version === version);
    if (!stored || !earlier) return response(404).json(notFound(params.policy_id));
    if (inForce !== stored.policy.published_version) return response(409).json(changed());
    return response(200).json(publishContent(stored, earlier, version));
  }),
  mamoriHttp.get("/mamori/v1/policies/{policy_id}/versions", ({params, query, response}) => {
    const stored = policyStore.get(params.policy_id);
    if (!stored) return response(404).json(notFound(params.policy_id));
    const summaries = stored.versions
      .toReversed()
      .map(
        ({policy_id: _policyId, rules: _rules, limits: _limits, review_expires_in: _deadline, ...summary}) => summary,
      );
    return response(200).json(paginate(summaries, query));
  }),
  mamoriHttp.get("/mamori/v1/policies/{policy_id}/versions/{version}", ({params, response}) => {
    const version = policyStore.get(params.policy_id)?.versions.find((item) => item.version === Number(params.version));
    if (!version) return response(404).json(notFound(`Version ${params.version}`));
    return response(200).json(version);
  }),
  mamoriHttp.get("/mamori/v1/contexts", ({query, response}) => {
    const contexts = [...contextStore.values()].toSorted((a, b) => a.context.localeCompare(b.context));
    return response(200).json(paginate(contexts, query));
  }),
  mamoriHttp.put("/mamori/v1/contexts/{context}", async ({params: {context}, request, response}) => {
    if (context.startsWith("kura:")) {
      return response(422).json(buildProblem(422, "MAMORI-0006", `${context} is reserved`));
    }
    const {policy_id, mode, revision} = await request.json();
    if (revision !== (contextStore.get(context)?.revision ?? 0)) return response(409).json(changed());
    if (policyStore.get(policy_id)?.policy.published_version === undefined) {
      return response(422).json(buildProblem(422, "MAMORI-0005", "Publish the policy first"));
    }
    const saved = {context, policy_id, mode, revision: revision + 1, updated_at: new Date().toISOString()};
    contextStore.set(context, saved);
    return response(200).json(saved);
  }),
  mamoriHttp.get("/mamori/v1/decisions", ({query, response}) => {
    const context = query.get("context");
    const verdict = query.get("verdict");
    const records = decisionStore
      .filter((item) => (!context || item.context === context) && (!verdict || item.verdict === verdict))
      .map(({request: _request, ...record}) => record);
    return response(200).json(paginate(records, query));
  }),
  mamoriHttp.get("/mamori/v1/decisions/{decision_id}", ({params, response}) => {
    const decision = decisionStore.find((item) => item.id === params.decision_id);
    if (!decision) return response(404).json(notFound(params.decision_id));
    return response(200).json(decision);
  }),
];
