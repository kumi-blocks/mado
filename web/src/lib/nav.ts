import type {Me} from "@/api/session";
import {canCall} from "@/api/session";

export interface NavItem {
  key: string;
  label: string;
  to: string;
  // operation shows the item when the session may call it; anyOf, when it may call one of them; neither, always.
  operation?: string;
  anyOf?: string[];
  area?: Me["area"];
}

export type NavGroup = "main" | "settings";

export interface NavSection {
  key: string;
  label: string;
  group: NavGroup;
  items: NavItem[];
}

// securityOperations are the cards of Access Manager > Security; the page shows with any of them (ADR 32, point 1).
export const securityOperations = [
  "kagi.getMfaPolicy",
  "kagi.getIpAllowlist",
  "kagi.getPasswordPolicy",
  "kagi.getPasswordRecovery",
  "kagi.listIdentityProviders",
];

// The whole menu of the console: the products in the main menu and the administration under Settings, as in the
// Lerian console (ADR 32, point 1). An item shows when the session may call its operation, and the operations come
// from contract ∩ installed ∩ scopes (ADR 24, section 8).
const sections: NavSection[] = [
  {
    key: "home",
    label: "nav.overview",
    group: "main",
    items: [{key: "overview", label: "nav.overview", to: "/"}],
  },
  {
    key: "ledger",
    label: "nav.ledger",
    group: "main",
    items: [
      {key: "ledgers", label: "nav.ledgers", to: "/ledger", operation: "kura.listLedgers"},
      {key: "assets", label: "nav.assets", to: "/ledger/assets", operation: "kura.listAssets"},
    ],
  },
  {
    key: "events",
    label: "nav.events",
    group: "main",
    items: [
      {
        key: "subscriptions",
        label: "nav.subscriptions",
        to: "/events/subscriptions",
        operation: "nagare.listSubscriptions",
      },
      {key: "stream", label: "nav.stream", to: "/events", operation: "nagare.listEvents"},
    ],
  },
  {
    key: "audit",
    label: "nav.audit",
    group: "main",
    items: [
      {key: "trail", label: "nav.trail", to: "/audit", operation: "kiroku.listEntries"},
      {
        key: "auditSettings",
        label: "nav.auditSettings",
        to: "/audit/settings",
        operation: "kiroku.getSettings",
      },
    ],
  },
  {
    key: "operations",
    label: "nav.operations",
    group: "main",
    items: [
      {key: "tenants", label: "nav.tenants", to: "/ops/tenants", operation: "kanri.listTenants"},
      {key: "plans", label: "nav.plans", to: "/ops/plans", operation: "kanri.listPlans"},
      {key: "people", label: "nav.clientPeople", to: "/ops/people", operation: "kagi.listOnboardings"},
    ],
  },
  {
    key: "accessManager",
    label: "nav.accessManager",
    group: "settings",
    items: [
      {key: "team", label: "nav.team", to: "/org/users", operation: "kagi.listUsers"},
      {key: "profiles", label: "nav.profiles", to: "/org/profiles", operation: "kagi.listProfiles"},
      {key: "apps", label: "nav.apps", to: "/org/apps", operation: "kagi.listApps"},
      {key: "security", label: "nav.security", to: "/org/security", anyOf: securityOperations},
      {key: "brand", label: "nav.brand", to: "/org/brand", operation: "kagi.updateBranding"},
    ],
  },
  {
    key: "system",
    label: "nav.systemArea",
    group: "settings",
    items: [
      {key: "products", label: "nav.products", to: "/settings/products", area: "tenant"},
      {key: "systemSettings", label: "nav.system", to: "/settings/system"},
    ],
  },
];

function isOffered(me: Me, item: NavItem): boolean {
  if (item.area !== undefined && item.area !== me.area) return false;
  if (item.anyOf !== undefined) return item.anyOf.some((operation) => canCall(me, operation));
  return item.operation === undefined || canCall(me, item.operation);
}

export function buildMenu(me: Me): NavSection[] {
  return sections
    .map((section) => ({...section, items: section.items.filter((item) => isOffered(me, item))}))
    .filter((section) => section.items.length > 0);
}

// listPages is every page of the menu that has an operation, for the preview of a profile.
export function listPages(): NavItem[] {
  return sections
    .flatMap((section) => section.items)
    .filter((item) => item.operation !== undefined || item.anyOf !== undefined);
}
