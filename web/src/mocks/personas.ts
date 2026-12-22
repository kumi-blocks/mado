import {kagiOperations, kanriOperations, kirokuOperations, kuraOperations, nagareOperations} from "./operations";
import {operators, orlaPeople, platform, type Person, tenants} from "./seed";

export type PersonaKey = "operator" | "tenant";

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
  "createTenantAdminApp",
  "releaseTenantDomain",
  "listOnboardings",
  "createOnboardingPerson",
  "cancelOnboarding",
  "reissueTemporaryPassword",
]);

function name(service: string, ids: readonly string[]): string[] {
  return ids.map((id) => `${service}.${id}`);
}

export const personas: Record<PersonaKey, Persona> = {
  operator: {
    key: "operator",
    area: "platform",
    tenantId: platform.tenantId,
    tenantName: platform.name,
    person: operators.helena,
    operations: [...name("kagi", kagiOperations), ...name("kanri", kanriOperations)],
  },
  tenant: {
    key: "tenant",
    area: "tenant",
    tenantId: tenants.orla.id,
    tenantName: tenants.orla.name,
    person: orlaPeople.marina,
    operations: [
      ...name(
        "kagi",
        kagiOperations.filter((id) => !platformOnlyKagi.has(id)),
      ),
      ...name("kura", kuraOperations),
      ...name("nagare", nagareOperations),
      ...name("kiroku", kirokuOperations),
    ],
  },
};

const PERSONA_KEY = "mado.mock.persona";
const SIGNED_OUT_KEY = "mado.mock.signedOut";
const SECOND_FACTOR_KEY = "mado.mock.secondFactorAt";

function isPersonaKey(value: unknown): value is PersonaKey {
  return value === "operator" || value === "tenant";
}

export function readPersona(): Persona {
  const stored = localStorage.getItem(PERSONA_KEY);
  return personas[isPersonaKey(stored) ? stored : "tenant"];
}

export function choosePersona(key: PersonaKey) {
  localStorage.setItem(PERSONA_KEY, key);
}

export function readPersonaForEmail(email: string): PersonaKey {
  return email.trim().toLowerCase().endsWith(`@${platform.domain}`) ? "operator" : "tenant";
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
