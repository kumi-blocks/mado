import {listScopes} from "../data/kagiScopes";
import {bffHttp} from "../http";
import {readSessionBrand} from "./kagi";
import {kagiCatalog, kanriCatalog, kirokuCatalog, kuraCatalog, nagareCatalog} from "../operations";
import {
  choosePersona,
  isSignedOut,
  readPersona,
  readPersonaForEmail,
  recordSecondFactor,
  setSignedOut,
} from "../personas";
import {makeId, now, TIME_ZONE, tenants} from "../seed";

const CSRF = "mock-csrf-token";

const freshScopes = new Set(listScopes((scope) => scope.fresh_mfa));

const catalog = Object.entries({
  kagi: kagiCatalog,
  kanri: kanriCatalog,
  kura: kuraCatalog,
  nagare: nagareCatalog,
  kiroku: kirokuCatalog,
}).flatMap(([service, operations]) =>
  operations.map(([id, scope, stepUp]) => ({
    name: `${service}.${id}`,
    scope,
    step_up: stepUp,
    fresh_mfa: freshScopes.has(scope),
  })),
);

const sessionRequired = {
  type: "about:blank",
  title: "Sign in to continue",
  status: 401,
  code: "MADO-0002" as const,
  trace_id: makeId("trace:session"),
};

let pendingEmail = "";
let returnTo = "/";
let stepUp = false;

export const bffHandlers = [
  bffHttp.get("/bff/me", ({response}) => {
    if (isSignedOut()) return response(401).json(sessionRequired);
    const persona = readPersona();
    const scopes = [...new Set(catalog.filter((op) => persona.operations.includes(op.name)).map((op) => op.scope))];
    return response(200).json({
      area: persona.area,
      brand: persona.area === "tenant" ? {display_name: tenants.orla.name, ...readSessionBrand()} : {},
      client_ip: "",
      contract_unavailable: false,
      csrf_token: CSRF,
      expires_at: new Date(now.getTime() + 8 * 3_600_000).toISOString(),
      mfa: true,
      mfa_required: true,
      operations: persona.operations,
      products:
        persona.area === "tenant"
          ? [
              {name: "kura", installed: true, contracted: true, usage_blocked: false},
              {name: "nagare", installed: true, contracted: true, usage_blocked: false},
              {name: "kiroku", installed: true, contracted: true, usage_blocked: false},
            ]
          : [],
      scopes: scopes.filter(Boolean),
      tenant_id: persona.tenantId,
      tenant_name: persona.tenantName,
      time_zone: TIME_ZONE,
      user: {email: persona.person.email, name: persona.person.name, subject: persona.person.id},
    });
  }),
  bffHttp.get("/bff/catalog", ({response}) => response(200).json({operations: catalog})),
  bffHttp.post("/bff/logout", ({response}) => {
    setSignedOut(true);
    return response(204).empty();
  }),
  bffHttp.get("/bff/sign-in", ({query, response}) => {
    returnTo = query.get("return_to") ?? "/";
    stepUp = query.get("step_up") === "true";
    return response(200).json({csrf_token: CSRF});
  }),
  bffHttp.get("/bff/sign-in/flow", ({response}) =>
    response(200).json({
      csrf_token: CSRF,
      email: pendingEmail,
      return_to: returnTo,
      step_up: stepUp,
      stage: pendingEmail ? "password" : "email",
    }),
  ),
  bffHttp.post("/bff/sign-in/discover", async ({request, response}) => {
    const {email} = await request.json();
    pendingEmail = email;
    return response(200).json({passkey: false, password: true, password_reset: true, sso: {display_name: "", id: ""}});
  }),
  bffHttp.post("/bff/sign-in/password", ({response}) =>
    response(200).json({next: "mfa", methods: ["totp", "recovery_code"]}),
  ),
  bffHttp.post("/bff/sign-in/password-change", ({response}) => response(200).json({next: "mfa"})),
  bffHttp.post("/bff/sign-in/mfa/setup", ({response}) =>
    response(200).json({
      otpauth_url: "otpauth://totp/Kumi:mock?secret=JBSWY3DPEHPK3PXP&issuer=Kumi",
      secret: "JBSWY3DPEHPK3PXP",
    }),
  ),
  bffHttp.post("/bff/sign-in/mfa/confirm", ({response}) => {
    finishSignIn();
    return response(200).json({next: "done", return_to: returnTo});
  }),
  bffHttp.post("/bff/sign-in/mfa/verify", ({response}) => {
    finishSignIn();
    return response(200).json({next: "done", return_to: returnTo});
  }),
  bffHttp.post("/bff/sign-in/password-reset", ({response}) => response(202).empty()),
  bffHttp.post("/bff/sign-in/password-reset/confirm", ({response}) => response(204).empty()),
  bffHttp.post("/bff/sign-in/sso/start", ({response}) => response(200).json({authorize_url: "/"})),
];

function finishSignIn() {
  if (pendingEmail) choosePersona(readPersonaForEmail(pendingEmail));
  setSignedOut(false);
  recordSecondFactor();
  pendingEmail = "";
}
