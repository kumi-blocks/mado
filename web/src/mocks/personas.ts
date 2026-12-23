import {
  kagiOperations,
  kanriOperations,
  kirokuOperations,
  kuraOperations,
  mamoriOperations,
  nagareOperations,
} from "./operations";
import {chooseExtensions} from "./data/kanri";
import {operators, orlaPeople, platform, type Person, tenants, veredaPeople} from "./seed";

// operator is Kumi's, tenant a customer of the SaaS, byoc the account of a customer that runs its own installation,
// and installation the console inside that installation.
export type PersonaKey = "operator" | "tenant" | "byoc" | "installation";

export interface Persona {
  key: PersonaKey;
  area: "platform" | "tenant";
  tenantId: string;
  tenantName: string;
  person: Person;
  operations: string[];
}

const platformOnlyKagi = new Set<string>([
  "listAudit",
  "listSigningKeys",
  "rotateSigningKey",
  "applyTenantState",
  "releaseTenantDomain",
  "listInvitations",
  "inviteFirstAdmin",
  "resendInvitation",
  "cancelInvitation",
  "confirmInvitation",
  "listOperators",
  "confirmOperator",
  "getTenantRecovery",
  "startTenantRecovery",
]);

const customerKanri = new Set<string>(["getOwnTenant", "switchExtension", "listOwnLicenses", "getOwnLicensePackage"]);
const ownLicense = new Set<string>(["getLicense"]);

function name(service: string, ids: readonly string[]): string[] {
  return ids.map((id) => `${service}.${id}`);
}

const customerOperations = [
  ...name(
    "kagi",
    kagiOperations.filter((id) => !platformOnlyKagi.has(id)),
  ),
  ...name("kiroku", kirokuOperations),
];

const customerKanriOperations = name(
  "kanri",
  kanriOperations.filter((id) => customerKanri.has(id)),
);

export const personas: Record<PersonaKey, Persona> = {
  operator: {
    key: "operator",
    area: "platform",
    tenantId: platform.tenantId,
    tenantName: platform.name,
    person: operators.helena,
    operations: [
      ...name("kagi", kagiOperations),
      ...name(
        "kanri",
        kanriOperations.filter((id) => !customerKanri.has(id)),
      ),
      ...name("kiroku", kirokuOperations),
    ],
  },
  tenant: {
    key: "tenant",
    area: "tenant",
    tenantId: tenants.orla.id,
    tenantName: tenants.orla.name,
    person: orlaPeople.marina,
    operations: [
      ...customerOperations,
      ...customerKanriOperations,
      ...name(
        "kura",
        kuraOperations.filter((id) => !ownLicense.has(id)),
      ),
      ...name("mamori", mamoriOperations),
      ...name("nagare", nagareOperations),
    ],
  },
  byoc: {
    key: "byoc",
    area: "tenant",
    tenantId: tenants.vereda.id,
    tenantName: tenants.vereda.name,
    person: veredaPeople.sofia,
    operations: [...customerOperations, ...customerKanriOperations],
  },
  installation: {
    key: "installation",
    area: "tenant",
    tenantId: tenants.vereda.id,
    tenantName: "",
    person: veredaPeople.sofia,
    operations: [...customerOperations, ...name("kura", kuraOperations)],
  },
};

const PERSONA_KEY = "mado.mock.persona";
const SIGNED_OUT_KEY = "mado.mock.signedOut";
const SECOND_FACTOR_KEY = "mado.mock.secondFactorAt";

function isPersonaKey(value: unknown): value is PersonaKey {
  return typeof value === "string" && Object.hasOwn(personas, value);
}

export function readPersona(): Persona {
  const stored = localStorage.getItem(PERSONA_KEY);
  return personas[isPersonaKey(stored) ? stored : "tenant"];
}

export function choosePersona(key: PersonaKey) {
  localStorage.setItem(PERSONA_KEY, key);
}

export function readPersonaForEmail(email: string): PersonaKey {
  const domain = email.trim().toLowerCase().split("@").at(-1);
  if (domain === platform.domain) return "operator";
  return domain === tenants.vereda.domain ? "byoc" : "tenant";
}

export function isSignedOut(): boolean {
  return localStorage.getItem(SIGNED_OUT_KEY) === "1";
}

export function setSignedOut(signedOut: boolean) {
  if (signedOut) localStorage.setItem(SIGNED_OUT_KEY, "1");
  else localStorage.removeItem(SIGNED_OUT_KEY);
}

export function recordSecondFactor() {
  localStorage.setItem(SECOND_FACTOR_KEY, String(Date.now()));
}

export function hasRecentSecondFactor(maxAgeSeconds: number): boolean {
  return Date.now() - Number(localStorage.getItem(SECOND_FACTOR_KEY)) <= maxAgeSeconds * 1000;
}

export function applyPersonaFromURL() {
  const url = new URL(window.location.href);
  const extensions = url.searchParams.get("extensions");
  if (extensions !== null) {
    chooseExtensions(extensions.split(","));
    url.searchParams.delete("extensions");
    window.history.replaceState(null, "", url);
  }
  const asked = url.searchParams.get("persona");
  if (asked === null) return;
  localStorage.removeItem(SECOND_FACTOR_KEY);
  if (asked === "signed-out") setSignedOut(true);
  else if (isPersonaKey(asked)) {
    choosePersona(asked);
    setSignedOut(false);
  }
  url.searchParams.delete("persona");
  window.history.replaceState(null, "", url);
}
