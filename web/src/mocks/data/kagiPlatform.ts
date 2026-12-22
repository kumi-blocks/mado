import type {components} from "@/api/schema/kagi";
import {daysAgo, makeId, minutesAgo, operators, orlaPeople, tenants} from "../seed";
import {controlPlaneApp} from "./kagiAccess";

type Schemas = components["schemas"];
export type SigningKey = Schemas["SigningKeyBody"];
export type AuditEntry = Schemas["AuditEntryBody"];
export type Invitation = Schemas["InvitationBody"];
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

interface InvitationSeed {
  key: string;
  username: string;
  name?: string;
  email?: string;
  sentDaysAgo: number;
  sentBy: string;
  status: Invitation["status"];
}

function buildInvitation(seed: InvitationSeed): Invitation {
  const body: Invitation = {
    id: makeId(`user:${seed.key}`),
    username: seed.username,
    status: seed.status,
    requested_by: seed.sentBy,
    requested_at: daysAgo(seed.sentDaysAgo, 13, 20),
    expires_at: daysAgo(seed.sentDaysAgo - 3, 13, 20),
  };
  if (seed.status !== "awaiting_confirmation") {
    body.sent_at = daysAgo(seed.sentDaysAgo, 13, 20);
    body.sent_by = seed.sentBy === operators.helena.id ? operators.bruno.id : operators.helena.id;
  }
  if (seed.name) body.display_name = seed.name;
  if (seed.email) body.email = seed.email;
  if (seed.status === "accepted") body.accepted_at = daysAgo(seed.sentDaysAgo - 1, 9, 12);
  if (seed.status === "cancelled") body.cancelled_at = daysAgo(seed.sentDaysAgo - 2, 17, 45);
  return body;
}

// TenantInvitations are the invitations of a tenant; the emails and names leave them once someone enters.
export interface TenantInvitations {
  enteredAt?: string;
  list: Invitation[];
}

function person(name: string, domain: string) {
  const username = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, ".");
  return {name, username, email: `${username}@${domain}`};
}

function enteredInvitation(key: string, username: string, sentDaysAgo: number, sentBy: string): TenantInvitations {
  return {
    enteredAt: daysAgo(sentDaysAgo - 1, 9, 20),
    list: [buildInvitation({key, username, sentDaysAgo, sentBy, status: "accepted"})],
  };
}

export function buildInvitations(): Map<string, TenantInvitations> {
  const helena = operators.helena.id;
  const bruno = operators.bruno.id;
  const iara = operators.iara.id;
  return new Map<string, TenantInvitations>([
    [tenants.orla.id, enteredInvitation("marina", person(orlaPeople.marina.name, "").username, 215, helena)],
    [tenants.vereda.id, enteredInvitation("vereda:silvia", "silvia.carvalhal", 92, helena)],
    [tenants.pacato.id, enteredInvitation("pacato:heloisa", "heloisa.rangel", 160, bruno)],
    [tenants.ferro.id, enteredInvitation("ferro:augusto", "augusto.prado", 300, helena)],
    [
      tenants.nimbo.id,
      {
        list: [
          buildInvitation({
            key: "nimbo:otto",
            ...person("Otto Mendonça", tenants.nimbo.domain),
            sentDaysAgo: 0,
            sentBy: bruno,
            status: "awaiting_confirmation",
          }),
          buildInvitation({
            key: "nimbo:clara",
            ...person("Clara Esteves", tenants.nimbo.domain),
            sentDaysAgo: 12,
            sentBy: iara,
            status: "cancelled",
          }),
        ],
      },
    ],
  ]);
}

export interface OperatorAccess {
  confirmedBy: string;
  confirmedDaysAgo?: number;
  request?: Schemas["OperatorRequestBody"];
}

export const OPERATOR_PROFILES = new Set(["platform-admin", "platform-operations", "platform-support"]);

export function buildOperatorAccess(): Map<string, OperatorAccess> {
  const {helena, bruno, iara} = operators;
  return new Map<string, OperatorAccess>([
    [helena.id, {confirmedBy: "configuration", confirmedDaysAgo: 402}],
    [bruno.id, {confirmedBy: "configuration", confirmedDaysAgo: 388}],
    [iara.id, {confirmedBy: helena.id, confirmedDaysAgo: 300}],
    [
      makeId("user:kumi:rafaela"),
      {
        confirmedBy: "",
        request: {
          request_id: makeId("operator-request:rafaela"),
          profiles: ["platform-operations"],
          scopes: [],
          requested_by: [bruno.id],
          requested_at: minutesAgo(180),
          expires_at: minutesAgo(180 - 24 * 60),
        },
      },
    ],
  ]);
}

export interface TenantRecovery {
  contact?: Schemas["RecoveryContactBody"];
  recovery?: Schemas["RecoveryBody"];
}

export function buildRecoveries(): Map<string, TenantRecovery> {
  return new Map<string, TenantRecovery>([
    [
      tenants.orla.id,
      {
        contact: {
          email: `diretoria@${tenants.orla.domain}`,
          set_by: orlaPeople.marina.id,
          set_at: daysAgo(120, 14, 5),
        },
      },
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
  {action: "kagi.invitation.sent", target: "tenant", targetId: tenants.nimbo.id},
  {action: "kagi.tenant.products_updated", target: "tenant", targetId: tenants.nimbo.id, client: controlPlaneApp.id},
  {action: "kagi.invitation.sent", target: "tenant", targetId: tenants.vereda.id},
  {action: "kagi.signin.failed", target: "user", targetId: operators.bruno.id, failed: "KAGI-0014"},
  {action: "kagi.signin.succeeded", target: "user", targetId: operators.bruno.id, actor: operators.bruno.id},
  {action: "kagi.user.created", target: "user", targetId: makeId("user:kumi:caio")},
  {action: "kagi.tenant.provisioned", target: "tenant", targetId: tenants.nimbo.id, client: controlPlaneApp.id},
  {action: "kagi.tenant_admin_app.created", target: "app", targetId: makeId("app:nimbo-admin")},
  {action: "kagi.signing_key.prepublished", target: "signing_key", targetId: ""},
  {action: "kagi.password_policy.updated", target: "login_settings", targetId: "password"},
  {action: "kagi.allowlist.updated", target: "login_settings", targetId: "allowlist"},
  {action: "kagi.invitation.resent", target: "tenant", targetId: tenants.nimbo.id},
  {action: "kagi.user.access_updated", target: "user", targetId: makeId("user:kumi:rafaela")},
  {action: "kagi.tenant.suspended", target: "tenant", targetId: tenants.pacato.id, client: controlPlaneApp.id},
  {action: "kagi.invitation.cancelled", target: "tenant", targetId: tenants.ferro.id},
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
  {action: "kagi.invitation.sent", target: "tenant", targetId: tenants.vereda.id},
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
  {action: "kagi.invitation.sent", target: "tenant", targetId: tenants.ferro.id},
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
