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
];

export function buildMenu(me: Me): NavSection[] {
  return sections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => item.operation === undefined || canCall(me, item.operation)),
    }))
    .filter((section) => section.items.length > 0);
}
