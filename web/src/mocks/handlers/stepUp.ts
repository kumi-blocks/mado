import {http, HttpResponse} from "msw";
import {hasRecentSecondFactor} from "../personas";
import {makeId} from "../seed";

const MAX_AGE = 600;

// refuseWithoutSecondFactor refuses a write until a sign-in of the last ten minutes, as Mado answers a product's
// challenge (ADR 40). A session chosen with ?persona= has no second factor yet, so its first write shows the flow.
function refuseWithoutSecondFactor({request}: {request: Request}) {
  if (request.method === "GET" || hasRecentSecondFactor(MAX_AGE)) return undefined;
  return HttpResponse.json(
    {
      type: "about:blank",
      title: "Second factor required",
      status: 401,
      code: "MADO-0001",
      trace_id: makeId("trace:step-up").replaceAll("-", ""),
    },
    {
      status: 401,
      headers: {
        "Content-Type": "application/problem+json",
        "WWW-Authenticate": `Session error="insufficient_user_authentication", max_age=${MAX_AGE}`,
      },
    },
  );
}

export const stepUpHandlers = [
  http.all("/api/kanri/*", refuseWithoutSecondFactor),
  http.all("/api/kagi/v1/connections/:service", refuseWithoutSecondFactor),
  http.all("/api/mamori/mamori/v1/policies/:policyId/publish", refuseWithoutSecondFactor),
  http.all("/api/mamori/mamori/v1/policies/:policyId/revert", refuseWithoutSecondFactor),
  http.all("/api/mamori/mamori/v1/contexts/:context", refuseWithoutSecondFactor),
];
