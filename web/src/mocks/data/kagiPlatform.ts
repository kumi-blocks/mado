import type {components} from "@/api/schema/kagi";
import {daysAgo, makeId, operators, orlaPeople, tenants} from "../seed";
import {controlPlaneApp} from "./kagiAccess";

type Schemas = components["schemas"];
export type SigningKey = Schemas["SigningKeyBody"];
export type AuditEntry = Schemas["AuditEntryBody"];
export type Onboarding = Schemas["OnboardingBody"];
type TargetType = Schemas["AuditEntryBodyTargetStruct"]["type"];

export function buildKid(iso: string): string {
  return `kagi-${iso.slice(0, 10).replaceAll("-", "")}-${makeId(`kid:${iso}`).slice(0, 4)}`;
}

export function buildSigningKeys(): SigningKey[] {
  const signing = daysAgo(46, 3, 0);
  const previous = daysAgo(137, 3, 0);
  const retired = daysAgo(228, 3, 0);
  return [
    {kid: buildKid(signing), status: "signing", published_at: daysAgo(53, 3, 0), activated_at: signing},
    {kid: buildKid(previous), status: "previous", published_at: daysAgo(144, 3, 0), activated_at: previous},
    {kid: buildKid(retired), status: "retired", published_at: daysAgo(235, 3, 0), activated_at: retired},
  ];
}

export function buildTemporaryPassword(seed: string): string {
  const raw = makeId(`temporary:${seed}`).replaceAll("-", "");
  return `Kumi-${raw.slice(0, 4).toUpperCase()}-${raw.slice(4, 8)}-${raw.slice(8, 12).toUpperCase()}!`;
}

interface OnboardingSeed {
  key: string;
  name: string;
  username: string;
  email: string;
  profile: "tenant-admin" | "auditor";
  issuedDaysAgo: number;
  issuedBy: string;
  status: Onboarding["status"];
  userId?: string;
}

function buildOnboarding(seed: OnboardingSeed): Onboarding {
  const issued = daysAgo(seed.issuedDaysAgo, 13, 20);
  const body: Onboarding = {
    user_id: seed.userId ?? makeId(`user:${seed.key}`),
    username: seed.username,
    display_name: seed.name,
    email: seed.email,
    profile: seed.profile,
    status: seed.status,
    issued_at: issued,
    issued_by: seed.issuedBy,
    expires_at: daysAgo(seed.issuedDaysAgo - 7, 13, 20),
  };
  if (seed.status === "activated") body.activated_at = daysAgo(seed.issuedDaysAgo - 1, 9, 12);
  if (seed.status === "cancelled") body.cancelled_at = daysAgo(seed.issuedDaysAgo - 2, 17, 45);
  return body;
}

function person(name: string, domain: string) {
  const username = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, ".");
  return {name, username, email: `${username}@${domain}`};
}

export function buildOnboardings(): Map<string, Onboarding[]> {
  const helena = operators.helena.id;
  const bruno = operators.bruno.id;
  const iara = operators.iara.id;
  return new Map([
    [
      tenants.orla.id,
      [
        buildOnboarding({
          key: "marina",
          ...person(orlaPeople.marina.name, tenants.orla.domain),
          userId: orlaPeople.marina.id,
          profile: "tenant-admin",
          issuedDaysAgo: 215,
          issuedBy: helena,
          status: "activated",
        }),
        buildOnboarding({
          key: "otavio",
          ...person(orlaPeople.otavio.name, tenants.orla.domain),
          userId: orlaPeople.otavio.id,
          profile: "auditor",
          issuedDaysAgo: 176,
          issuedBy: bruno,
          status: "activated",
        }),
      ],
    ],
    [
      tenants.vereda.id,
      [
        buildOnboarding({
          key: "vereda:silvia",
          ...person("Sílvia Carvalhal", tenants.vereda.domain),
          profile: "tenant-admin",
          issuedDaysAgo: 92,
          issuedBy: helena,
          status: "activated",
        }),
        buildOnboarding({
          key: "vereda:marcos",
          ...person("Marcos Ventura", tenants.vereda.domain),
          profile: "auditor",
          issuedDaysAgo: 2,
          issuedBy: iara,
          status: "pending",
        }),
      ],
    ],
    [
      tenants.pacato.id,
      [
        buildOnboarding({
          key: "pacato:heloisa",
          ...person("Heloísa Rangel", tenants.pacato.domain),
          profile: "tenant-admin",
          issuedDaysAgo: 160,
          issuedBy: bruno,
          status: "activated",
        }),
      ],
    ],
    [
      tenants.nimbo.id,
      [
        buildOnboarding({
          key: "nimbo:otto",
          ...person("Otto Mendonça", tenants.nimbo.domain),
          profile: "tenant-admin",
          issuedDaysAgo: 1,
          issuedBy: bruno,
          status: "pending",
        }),
        buildOnboarding({
          key: "nimbo:clara",
          ...person("Clara Esteves", tenants.nimbo.domain),
          profile: "tenant-admin",
          issuedDaysAgo: 12,
          issuedBy: iara,
          status: "expired",
        }),
      ],
    ],
    [
      tenants.ferro.id,
      [
        buildOnboarding({
          key: "ferro:augusto",
          ...person("Augusto Prado", tenants.ferro.domain),
          profile: "tenant-admin",
          issuedDaysAgo: 300,
          issuedBy: helena,
          status: "activated",
        }),
        buildOnboarding({
          key: "ferro:telma",
          ...person("Telma Rocha", tenants.ferro.domain),
          profile: "auditor",
          issuedDaysAgo: 41,
          issuedBy: iara,
          status: "cancelled",
        }),
      ],
    ],
  ]);
}

interface AuditSeed {
  action: string;
  target: TargetType;
  targetId: string;
  actor?: string;
  client?: string;
  failed?: string;
}

const people = [operators.helena.id, operators.bruno.id, operators.iara.id, operators.davi.id];
const ips = ["198.51.100.24", "198.51.100.37", "203.0.113.18", "198.51.100.61"];

const auditSeeds: AuditSeed[] = [
  {action: "kagi.signin.succeeded", target: "user", targetId: operators.helena.id, actor: operators.helena.id},
  {action: "kagi.onboarding.person_created", target: "tenant", targetId: tenants.nimbo.id},
  {action: "kagi.tenant.products_updated", target: "tenant", targetId: tenants.nimbo.id, client: controlPlaneApp.id},
  {action: "kagi.onboarding.person_created", target: "tenant", targetId: tenants.vereda.id},
  {action: "kagi.signin.failed", target: "user", targetId: operators.bruno.id, failed: "KAGI-0014"},
  {action: "kagi.signin.succeeded", target: "user", targetId: operators.bruno.id, actor: operators.bruno.id},
  {action: "kagi.user.created", target: "user", targetId: makeId("user:kumi:caio")},
  {action: "kagi.tenant.provisioned", target: "tenant", targetId: tenants.nimbo.id, client: controlPlaneApp.id},
  {action: "kagi.tenant_admin_app.created", target: "app", targetId: makeId("app:nimbo-admin")},
  {action: "kagi.signing_key.prepublished", target: "signing_key", targetId: ""},
  {action: "kagi.password_policy.updated", target: "login_settings", targetId: "password"},
  {action: "kagi.allowlist.updated", target: "login_settings", targetId: "allowlist"},
  {action: "kagi.onboarding.password_reissued", target: "tenant", targetId: tenants.nimbo.id},
  {action: "kagi.user.access_updated", target: "user", targetId: makeId("user:kumi:rafaela")},
  {action: "kagi.tenant.suspended", target: "tenant", targetId: tenants.pacato.id, client: controlPlaneApp.id},
  {action: "kagi.onboarding.cancelled", target: "tenant", targetId: tenants.ferro.id},
  {action: "kagi.messaging_provider.tested", target: "messaging_provider", targetId: "email"},
  {action: "kagi.user.mfa_reset", target: "user", targetId: makeId("user:kumi:murilo")},
  {action: "kagi.signin.succeeded", target: "user", targetId: operators.iara.id, actor: operators.iara.id},
  {action: "kagi.app.scopes_updated", target: "app", targetId: makeId("app:kumi-billing")},
  {action: "kagi.tenant.deactivated", target: "tenant", targetId: tenants.ferro.id, client: controlPlaneApp.id},
  {action: "kagi.mfa_policy.updated", target: "login_settings", targetId: "mfa"},
  {action: "kagi.user.disabled", target: "user", targetId: makeId("user:kumi:joana")},
  {action: "kagi.signin.succeeded", target: "user", targetId: operators.davi.id, actor: operators.davi.id},
  {action: "kagi.messaging_provider.saved", target: "messaging_provider", targetId: "email"},
  {action: "kagi.tenant.activated", target: "tenant", targetId: tenants.vereda.id, client: controlPlaneApp.id},
  {action: "kagi.onboarding.person_created", target: "tenant", targetId: tenants.vereda.id},
  {action: "kagi.signing_key.rotation_requested", target: "signing_key", targetId: ""},
  {action: "kagi.app.secret_rotated", target: "app", targetId: controlPlaneApp.id},
  {action: "kagi.signin.failed", target: "user", targetId: operators.davi.id, failed: "KAGI-0017"},
  {action: "kagi.user.unlocked", target: "user", targetId: operators.davi.id},
  {action: "kagi.identity_provider.updated", target: "identity_provider", targetId: "kumi-google"},
  {action: "kagi.tenant.products_updated", target: "tenant", targetId: tenants.orla.id, client: controlPlaneApp.id},
  {action: "kagi.profile.updated", target: "login_settings", targetId: "platform-support"},
  {action: "kagi.signin.succeeded", target: "user", targetId: operators.helena.id, actor: operators.helena.id},
  {action: "kagi.user.created", target: "user", targetId: makeId("user:kumi:murilo")},
  {action: "kagi.signing_key.activated", target: "signing_key", targetId: ""},
  {action: "kagi.app.created", target: "app", targetId: makeId("app:kumi-billing")},
  {action: "kagi.onboarding.person_created", target: "tenant", targetId: tenants.ferro.id},
  {action: "kagi.system_settings.updated", target: "login_settings", targetId: "system"},
  {action: "kagi.signin.succeeded", target: "user", targetId: operators.bruno.id, actor: operators.bruno.id},
  {action: "kagi.tenant.reactivated", target: "tenant", targetId: tenants.pacato.id, client: controlPlaneApp.id},
];

export function buildAudit(keys: SigningKey[]): AuditEntry[] {
  const kid = keys[0]?.kid ?? "";
  return auditSeeds.map((seed, index) => {
    const minutes = Math.round((index * 30 * 24 * 60) / auditSeeds.length) + ((index * 37) % 90);
    const created = new Date(Date.now() - minutes * 60_000 - 25 * 60_000).toISOString();
    const subject =
      seed.actor ?? (seed.action.startsWith("kagi.signin.") ? seed.targetId : (people[index % people.length] ?? ""));
    const entry: AuditEntry = {
      id: makeId(`audit:platform:${index}`),
      action: seed.action,
      created_at: created,
      result: seed.failed ? "failure" : "success",
      actor: seed.client ? {subject: seed.client, client_id: `admin.${seed.client}`} : {subject},
      origin: seed.client ? {channel: "event"} : {channel: "api", ip: ips[index % ips.length]},
      target: {type: seed.target, id: seed.target === "signing_key" ? kid : seed.targetId},
    };
    if (seed.failed) entry.error_code = seed.failed;
    return entry;
  });
}
