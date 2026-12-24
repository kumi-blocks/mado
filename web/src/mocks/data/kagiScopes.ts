import type {components} from "@/api/schema/kagi";
import type {CatalogScope} from "@/lib/scopes";

type Module = components["schemas"]["ModuleBody"];
type Scope = components["schemas"]["ScopeBody"];
type Mark =
  | "apps_only"
  | "baseline"
  | "fresh_mfa"
  | "money"
  | "people_only"
  | "platform_only"
  | "separated"
  | "step_up";
type ScopeRow = readonly [name: string, description: string, en: string, pt: string, marks?: readonly Mark[]];

const rows: Record<string, readonly ScopeRow[]> = {
  kura: [
    ["kura:ledgers:read", "Read ledgers", "Ledgers", "Ledgers"],
    ["kura:ledgers:write", "Create ledgers", "Ledgers", "Ledgers"],
    ["kura:assets:read", "Read assets", "Assets", "Ativos"],
    ["kura:assets:write", "Create assets", "Assets", "Ativos"],
    ["kura:accounts:read", "Read accounts, including the accounts of a holder", "Accounts", "Contas"],
    ["kura:accounts:write", "Create and update accounts", "Accounts", "Contas"],
    ["kura:holders:read", "Read holders", "Holders", "Titulares"],
    ["kura:holders:write", "Create and update holders", "Holders", "Titulares"],
    ["kura:balances:read", "Read balances", "Balances", "Saldos"],
    ["kura:limits:write", "Set the overdraft limit of an account", "Balances", "Saldos", ["step_up"]],
    ["kura:statements:read", "Read account statements and daily closings", "Statements", "Extratos"],
    ["kura:transactions:read", "Read transactions and scheduled transactions", "Transactions", "Transações"],
    [
      "kura:transactions:write",
      "Post transactions, and schedule and cancel scheduled transactions",
      "Transactions",
      "Transações",
      ["money"],
    ],
    ["kura:transactions:reverse", "Reverse transactions", "Transactions", "Transações", ["money"]],
    ["kura:holds:read", "Read holds", "Holds", "Bloqueios"],
    ["kura:holds:write", "Create, commit and cancel holds", "Holds", "Bloqueios", ["money"]],
    ["kura:routes:read", "Read routes", "Routes", "Rotas"],
    ["kura:routes:write", "Create, update and delete routes", "Routes", "Rotas"],
    ["kura:fees:read", "Read and simulate fees", "Fees", "Tarifas"],
    ["kura:fees:write", "Set and delete fees", "Fees", "Tarifas", ["step_up"]],
    ["kura:license:read", "Read the license of this installation", "License", "Licença"],
  ],
  mamori: [
    ["mamori:decisions:read", "Read decisions and what was asked in each one", "Decisions", "Decisões"],
    [
      "mamori:decisions:write",
      "Ask for decisions, confirm and release them",
      "Decisions",
      "Decisões",
      ["apps_only", "money"],
    ],
    [
      "mamori:reviews:write",
      "Approve and refuse the transactions that wait for a review",
      "Reviews",
      "Revisões",
      ["people_only", "step_up"],
    ],
    ["mamori:policies:read", "Read policies, their versions and the contexts that use them", "Policies", "Políticas"],
    ["mamori:policies:write", "Create policies and edit their drafts", "Policies", "Políticas", ["step_up"]],
    [
      "mamori:policies:publish",
      "Publish and revert policies, and choose the policy and mode of a context",
      "Policies",
      "Políticas",
      ["people_only", "fresh_mfa"],
    ],
  ],
  nagare: [
    [
      "nagare:subscriptions:read",
      "Read webhook subscriptions and the event types they can receive",
      "Subscriptions",
      "Assinaturas",
    ],
    [
      "nagare:subscriptions:write",
      "Create, change, delete webhook subscriptions and rotate their secret",
      "Subscriptions",
      "Assinaturas",
    ],
    ["nagare:deliveries:read", "Read webhook deliveries and their attempts", "Deliveries", "Entregas"],
    ["nagare:deliveries:write", "Send a webhook delivery again and replay dead deliveries", "Deliveries", "Entregas"],
    ["nagare:events:read", "Read the event stream of the tenant and its retained events", "Stream", "Stream"],
  ],
  kanri: [
    [
      "kanri:tenant:read",
      "Read the caller's own tenant: its contract, plan and products",
      "Home",
      "Início",
      ["baseline"],
    ],
    [
      "kanri:tenants:read",
      "Read every tenant, its contract and its state in Kagi",
      "Tenants",
      "Tenants",
      ["platform_only"],
    ],
    [
      "kanri:tenants:write",
      "Create tenants and change their contract",
      "Tenants",
      "Tenants",
      ["platform_only", "fresh_mfa"],
    ],
    [
      "kanri:tenants:lifecycle",
      "Suspend and reactivate tenants and request or approve their closing",
      "Tenants",
      "Tenants",
      ["platform_only", "fresh_mfa"],
    ],
    ["kanri:registry:write", "Publish the tenant registry again", "Registry", "Registro", ["platform_only"]],
    [
      "kanri:extensions:write",
      "Turn the extensions of your own tenant on and off",
      "Extensions",
      "Extensões",
      ["people_only", "fresh_mfa"],
    ],
    [
      "kanri:licenses:read",
      "Read the licenses of every tenant and download their drafts and packages",
      "Licenses",
      "Licenças",
      ["platform_only"],
    ],
    ["kanri:licenses:issue", "Register and cancel licenses", "Licenses", "Licenças", ["platform_only", "fresh_mfa"]],
    ["kanri:tenant_licenses:read", "Read and download the licenses of your own tenant", "Licenses", "Licenças"],
    ["kanri:plans:read", "Read plans and their versions", "Plans", "Planos", ["platform_only"]],
    ["kanri:plans:write", "Create plans and their versions", "Plans", "Planos", ["platform_only", "fresh_mfa"]],
  ],
  kiroku: [
    ["kiroku:audit:read", "Read the audit trail of the tenant, its exports and its settings", "Trail", "Trilha"],
    [
      "kiroku:audit:verify",
      "Verify the audit trail of the tenant and read its signed checkpoints",
      "Verification",
      "Verificação",
    ],
    ["kiroku:exports:write", "Export the audit trail of the tenant", "Exports", "Exportações", ["step_up"]],
    [
      "kiroku:settings:write",
      "Change which reads go to the audit trail, its retention and its stream",
      "Audit settings",
      "Configurações da trilha",
      ["step_up"],
    ],
  ],
  kagi: [
    ["kagi:users:read", "Read the people of the tenant", "People", "Pessoas"],
    ["kagi:users:write", "Create people and change their profiles and scopes", "People", "Pessoas", ["step_up"]],
    ["kagi:users:status", "Disable, enable and unlock people", "People", "Pessoas"],
    ["kagi:users:mfa", "Reset the second factor of other people", "People", "Pessoas", ["people_only", "fresh_mfa"]],
    ["kagi:profiles:read", "Read the profiles of the tenant", "Profiles", "Perfis"],
    ["kagi:profiles:write", "Create, change and delete the profiles of the tenant", "Profiles", "Perfis", ["step_up"]],
    ["kagi:apps:read", "Read apps", "Apps", "Apps"],
    ["kagi:apps:write", "Create and delete apps and change their scopes", "Apps", "Apps", ["step_up"]],
    ["kagi:idps:read", "Read the identity providers of the tenant", "Single sign-on", "Login único"],
    [
      "kagi:idps:write",
      "Add, change and remove the identity providers of the tenant",
      "Single sign-on",
      "Login único",
      ["people_only", "fresh_mfa"],
    ],
    [
      "kagi:policies:read",
      "Read the sign-in policy: password, recovery, second factor and system settings",
      "Security",
      "Segurança",
    ],
    [
      "kagi:policies:write",
      "Change the sign-in policy: password, recovery, second factor and system settings",
      "Security",
      "Segurança",
      ["step_up"],
    ],
    ["kagi:allowlist:read", "Read the IP allowlist of the tenant", "IP allowlist", "IPs permitidos"],
    ["kagi:allowlist:write", "Change the IP allowlist of the tenant", "IP allowlist", "IPs permitidos", ["step_up"]],
    ["kagi:connections:read", "Read the connections of the services of Kumi to the tenant", "Connections", "Conexões"],
    [
      "kagi:connections:write",
      "Let a service of Kumi act in the tenant and take it back",
      "Connections",
      "Conexões",
      ["people_only", "fresh_mfa"],
    ],
    ["kagi:messaging:read", "Read the email and SMS providers of the tenant", "Email and SMS", "E-mail e SMS"],
    [
      "kagi:messaging:write",
      "Set, test and remove the email and SMS providers of the tenant",
      "Email and SMS",
      "E-mail e SMS",
      ["people_only", "fresh_mfa"],
    ],
    ["kagi:branding:write", "Change the branding of the tenant", "Brand", "Marca", ["step_up"]],
    [
      "kagi:recovery:read",
      "Read who recovers the access of the tenant and the recovery under way",
      "Security",
      "Segurança",
      ["people_only"],
    ],
    [
      "kagi:recovery:write",
      "Register who recovers the access of the tenant and cancel a recovery",
      "Security",
      "Segurança",
      ["people_only", "fresh_mfa"],
    ],
    ["kagi:audit:read", "Read the audit log of the tenant", "Audit trail", "Trilha de auditoria"],
    [
      "kagi:tenants:invite",
      "Invite the first admin of a customer tenant and follow the invitation",
      "Tenants",
      "Tenants",
      ["platform_only", "fresh_mfa"],
    ],
    [
      "kagi:tenants:recover",
      "Start the recovery of a customer tenant that lost its admins, through the contact it registered",
      "Tenants",
      "Tenants",
      ["platform_only", "fresh_mfa"],
    ],
    [
      "kagi:operators:read",
      "List who operates the installation and the access that waits for a second operator",
      "Operators",
      "Operadores",
      ["platform_only"],
    ],
    [
      "kagi:operators:confirm",
      "Confirm the operator access another operator asked for",
      "Operators",
      "Operadores",
      ["platform_only", "fresh_mfa"],
    ],
    [
      "kagi:domains:release",
      "Release an email domain a customer tenant verified, in a dispute",
      "Tenants",
      "Tenants",
      ["platform_only", "fresh_mfa"],
    ],
    ["kagi:keys:read", "List the access token signing keys", "Signing keys", "Chaves de assinatura", ["platform_only"]],
    [
      "kagi:keys:write",
      "Rotate the access token signing key",
      "Signing keys",
      "Chaves de assinatura",
      ["platform_only", "step_up"],
    ],
  ],
};

function listCallers(marks: readonly Mark[]): string[] {
  if (marks.includes("platform_only")) return ["operator"];
  if (marks.includes("apps_only")) return ["app"];
  return marks.includes("people_only") ? ["person"] : ["person", "app"];
}

function buildScope([name, description, en, pt, marks = []]: ScopeRow): Scope {
  return {
    name,
    description,
    label: {en, pt},
    baseline: marks.includes("baseline"),
    callers: listCallers(marks),
    fresh_mfa: marks.includes("fresh_mfa"),
    money: marks.includes("money"),
    platform_only: marks.includes("platform_only"),
    separated: marks.includes("separated"),
    step_up: marks.includes("step_up"),
  };
}

export const scopeModules: Module[] = Object.entries(rows).map(([block, scopes]) => ({
  block,
  module: block,
  scopes: scopes.map(buildScope),
}));

export const allScopes: Scope[] = scopeModules.flatMap((module) => module.scopes ?? []);

export const baselineScopes: string[] = allScopes.filter((scope) => scope.baseline).map((scope) => scope.name);

export function listScopes(test: (scope: Scope) => boolean): string[] {
  return allScopes.filter(test).map((scope) => scope.name);
}

const customerScopes = new Set([
  "kagi:tenants:invite",
  "kagi:tenants:recover",
  "kagi:domains:release",
  "kanri:tenants:read",
  "kanri:tenants:write",
  "kanri:tenants:lifecycle",
  "kanri:licenses:read",
  "kanri:licenses:issue",
]);

const grants: Record<string, CatalogScope["grants"]> = {
  "kagi:users:write": "credential",
  "kagi:users:mfa": "credential",
  "kagi:profiles:write": "credential",
  "kagi:apps:write": "credential",
  "kagi:idps:write": "credential",
  "kagi:messaging:write": "credential",
  "kagi:recovery:write": "credential",
  "kagi:connections:write": "credential",
  "kagi:operators:confirm": "credential",
  "kagi:tenants:invite": "invitation",
  "kagi:tenants:recover": "invitation",
};

function readReach(scope: Scope): CatalogScope["tenant"] {
  if (customerScopes.has(scope.name)) return "customers";
  return scope.platform_only ? "installation" : "own";
}

// contractScopes are the scopes as the contracts declare them, with the one only Kanri holds, which Kagi's catalog
// never offers to a person.
export const contractScopes: CatalogScope[] = [
  ...allScopes.map((scope) => ({
    name: scope.name,
    service: scope.name.split(":")[0],
    description: scope.description,
    label: scope.label,
    callers: scope.callers,
    tenant: readReach(scope),
    grants: grants[scope.name],
    money: scope.money,
    step_up: scope.step_up,
    fresh_mfa: scope.fresh_mfa,
  })),
  {
    name: "kagi:tenants:apply",
    service: "kagi",
    description: "Apply the state of a tenant from the Kanri",
    label: {en: "Tenants", pt: "Tenants"},
    callers: ["service:kanri"],
    tenant: "customers",
    money: false,
    step_up: false,
    fresh_mfa: false,
  },
];
