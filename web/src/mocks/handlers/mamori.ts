import type {HttpHandler} from "msw";
import {
  contextStore,
  type DecisionDetail,
  decisionStore,
  overLimitId,
  type Policy,
  policyStore,
  type PolicyVersion,
  readReport,
  type Simulation,
  simulationStore,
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
  "MAMORI-0004": "Unknown policy",
  "MAMORI-0005": "Policy not published",
  "MAMORI-0006": "Context reserved",
  "MAMORI-0008": "Another attempt is current",
  "MAMORI-0009": "Decision not open",
  "MAMORI-0011": "A limit that denies does not fit it anymore",
  "MAMORI-0012": "Who started a transaction does not approve it",
  "MAMORI-0013": "Another simulation is open",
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
const otherAttempt = () => buildProblem(409, "MAMORI-0008", "Another attempt is current");
const notOpen = () => buildProblem(409, "MAMORI-0009", "The review is not open");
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

// readKept finds only `metadata.key`, which is what the rules of the mocks use.
function readKept(rules: Policy["rules"]): Policy["kept_metadata"] {
  const keys = rules.flatMap(({expression}) => [...expression.matchAll(/metadata\.(\w+)/g)].map(([, key]) => key));
  return {all: false, keys: [...new Set(keys)].filter((key) => key !== undefined).toSorted()};
}

function findInForce({policy, versions}: StoredPolicy) {
  return versions.find(({version}) => version === policy.published_version);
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
  stored.policy = {
    ...stored.policy,
    published_version: version.version,
    kept_metadata: readKept([...stored.policy.rules, ...content.rules]),
  };
  return version;
}

type Answered = DecisionDetail & Required<Pick<DecisionDetail, "review">>;

function isWaiting({status, expires_at: deadline}: DecisionDetail): boolean {
  return status === "in_review" && deadline !== undefined && new Date(deadline).getTime() > Date.now();
}

function saveAnswer(decision: DecisionDetail, resolution: Answered["review"]["resolution"], reason: string) {
  const at = new Date();
  const {expires_at: _deadline, ...rest} = decision;
  const answered: Answered = {
    ...rest,
    ...(resolution === "approved"
      ? {status: "reserved", outcome: "allow", expires_at: new Date(at.getTime() + 86_400_000).toISOString()}
      : {status: "denied", outcome: "deny", settled_at: at.toISOString()}),
    review: {resolution, reason, reviewed_by: readPersona().person.id, reviewed_at: at.toISOString()},
  };
  decisionStore[decisionStore.indexOf(decision)] = answered;
  const {request: _request, ...record} = answered;
  return record;
}

const waitMs = 2_000;
const runMs = 9_000;

function advance(simulation: Simulation): Simulation {
  if (simulation.status !== "pending" && simulation.status !== "running") return simulation;
  const elapsed = Date.now() - new Date(simulation.created_at).getTime();
  if (elapsed < waitMs) return simulation;
  const total = readReport(simulation.context).decisions;
  const evaluated = Math.floor((Math.min(elapsed, runMs) / runMs) * total);
  const next: Simulation =
    elapsed < runMs
      ? {...simulation, status: "running", evaluated}
      : {
          ...simulation,
          status: "done",
          evaluated,
          finished_at: new Date().toISOString(),
          report: readReport(simulation.context),
        };
  simulationStore[simulationStore.indexOf(simulation)] = next;
  return next;
}

export const mamoriHandlers: HttpHandler[] = [
  mamoriHttp.get("/mamori/v1/policies", ({query, response}) => {
    const summaries = [...policyStore.values()].map(
      ({policy: {rules: _rules, limits: _limits, review_expires_in: _deadline, kept_metadata: _kept, ...summary}}) =>
        summary,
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
      kept_metadata: readKept(rules),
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
      kept_metadata: readKept([...rules, ...(findInForce(stored)?.rules ?? [])]),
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
    if (context.startsWith("kura:") && !/^kura:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(context)) {
      return response(422).json(buildProblem(422, "MAMORI-0006", `${context} is not a ledger`));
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
  mamoriHttp.get("/mamori/v1/reviews", ({query, response}) => {
    const context = query.get("context");
    const records = decisionStore
      .filter((item) => isWaiting(item) && (!context || item.context === context))
      .toSorted((a, b) => a.created_at.localeCompare(b.created_at))
      .map(({request: _request, ...record}) => record);
    return response(200).json(paginate(records, query));
  }),
  mamoriHttp.post("/mamori/v1/reviews/{decision_id}/approve", async ({params, request, response}) => {
    const decision = decisionStore.find((item) => item.id === params.decision_id);
    if (!decision) return response(404).json(notFound(params.decision_id));
    const {attempt, reason} = await request.json();
    if (attempt !== decision.attempt) return response(409).json(otherAttempt());
    if (!isWaiting(decision)) return response(409).json(notOpen());
    if (decision.request?.initiator?.id === readPersona().person.id) {
      return response(403).json(buildProblem(403, "MAMORI-0012", "Somebody else approves it"));
    }
    if (decision.id === overLimitId) {
      return response(409).json(buildProblem(409, "MAMORI-0011", "Other transactions used the limit"));
    }
    return response(200).json(saveAnswer(decision, "approved", reason));
  }),
  mamoriHttp.post("/mamori/v1/reviews/{decision_id}/refuse", async ({params, request, response}) => {
    const decision = decisionStore.find((item) => item.id === params.decision_id);
    if (!decision) return response(404).json(notFound(params.decision_id));
    const {attempt, reason} = await request.json();
    if (attempt !== decision.attempt) return response(409).json(otherAttempt());
    if (!isWaiting(decision)) return response(409).json(notOpen());
    return response(200).json(saveAnswer(decision, "refused", reason));
  }),
  mamoriHttp.get("/mamori/v1/decisions/{decision_id}", ({params, response}) => {
    const decision = decisionStore.find((item) => item.id === params.decision_id);
    if (!decision) return response(404).json(notFound(params.decision_id));
    return response(200).json(decision);
  }),
  mamoriHttp.get("/mamori/v1/simulations", ({query, response}) => {
    const policyId = query.get("policy_id");
    const summaries = simulationStore
      .map(advance)
      .filter((item) => !policyId || item.policy.id === policyId)
      .map(({report: _report, ...summary}) => summary);
    return response(200).json(paginate(summaries, query));
  }),
  mamoriHttp.post("/mamori/v1/simulations", async ({request, response}) => {
    const {policy_id, revision, context, mode = "enforce", from, to} = await request.json();
    const stored = policyStore.get(policy_id);
    if (!stored) return response(422).json(buildProblem(422, "MAMORI-0004", "Unknown policy"));
    if (stored.policy.revision !== revision) return response(409).json(changed());
    if (simulationStore.map(advance).some(({status}) => status === "pending" || status === "running")) {
      return response(409).json(buildProblem(409, "MAMORI-0013", "Another simulation is open"));
    }
    const at = new Date().toISOString();
    const simulation: Simulation = {
      id: crypto.randomUUID(),
      policy: {id: policy_id, revision: stored.policy.revision},
      context,
      mode,
      from,
      to: to ?? at,
      status: "pending",
      evaluated: 0,
      requested_by: readPersona().person.id,
      created_at: at,
    };
    simulationStore.unshift(simulation);
    return response(202).json(simulation);
  }),
  mamoriHttp.get("/mamori/v1/simulations/{simulation_id}", ({params, response}) => {
    const simulation = simulationStore.find((item) => item.id === params.simulation_id);
    if (!simulation) return response(404).json(notFound(params.simulation_id));
    return response(200).json(advance(simulation));
  }),
];
