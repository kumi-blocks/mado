import type {Me} from "@/api/session";
import {canCall} from "@/api/session";

export interface NavItem {
  key: string;
  label: string;
  to: string;
  operation?: string;
}

export interface NavSection {
  key: string;
  label: string;
  items: NavItem[];
}

// The whole menu of the console. A section shows when the session may call at least one of its items'
// operations, and the operations come from contract ∩ installed ∩ scopes (ADR 24, section 8).
const sections: NavSection[] = [
  {
    key: "home",
    label: "nav.overview",
    items: [{key: "overview", label: "nav.overview", to: "/t/$tenant"}],
  },
  {
    key: "organization",
    label: "nav.organization",
    items: [
      {key: "team", label: "nav.team", to: "/t/$tenant/org/users", operation: "kagi.listUsers"},
      {key: "apps", label: "nav.apps", to: "/t/$tenant/org/apps", operation: "kagi.listApps"},
    ],
  },
  {
    key: "ledger",
    label: "nav.ledger",
    items: [
      {key: "ledgers", label: "nav.ledgers", to: "/t/$tenant/ledger", operation: "kura.listLedgers"},
      {key: "assets", label: "nav.assets", to: "/t/$tenant/ledger/assets", operation: "kura.listAssets"},
    ],
  },
  {
    key: "events",
    label: "nav.events",
    items: [
      {
        key: "subscriptions",
        label: "nav.subscriptions",
        to: "/t/$tenant/events/subscriptions",
        operation: "nagare.listSubscriptions",
      },
      {key: "stream", label: "nav.stream", to: "/t/$tenant/events", operation: "nagare.listEvents"},
    ],
  },
  {
    key: "audit",
    label: "nav.audit",
    items: [
      {key: "trail", label: "nav.trail", to: "/t/$tenant/audit", operation: "kiroku.listEntries"},
      {
        key: "auditSettings",
        label: "nav.auditSettings",
        to: "/t/$tenant/audit/settings",
        operation: "kiroku.getSettings",
      },
    ],
  },
  {
    key: "operations",
    label: "nav.operations",
    items: [
      {key: "tenants", label: "nav.tenants", to: "/t/$tenant/ops/tenants", operation: "kanri.listTenants"},
      {key: "plans", label: "nav.plans", to: "/t/$tenant/ops/plans", operation: "kanri.listPlans"},
      {key: "people", label: "nav.clientPeople", to: "/t/$tenant/ops/people", operation: "kanri.createTenant"},
    ],
  },
];

export function buildMenu(me: Me): NavSection[] {
  return sections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => item.operation === undefined || canCall(me, item.operation)),
    }))
    .filter((section) => section.items.length > 0);
}
