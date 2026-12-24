import type {RemixiconComponentType} from "@remixicon/react";
import {
  RiArchiveLine,
  RiAuctionLine,
  RiBaseStationLine,
  RiBookReadLine,
  RiBookShelfLine,
  RiBox3Line,
  RiBuilding2Line,
  RiChatCheckLine,
  RiCoinsLine,
  RiDashboardLine,
  RiDatabase2Line,
  RiFileHistoryLine,
  RiFileShield2Line,
  RiFileList3Line,
  RiGroupLine,
  RiHourglassLine,
  RiKey2Line,
  RiNotification3Line,
  RiPaletteLine,
  RiProfileLine,
  RiPuzzle2Line,
  RiRouteLine,
  RiSettings4Line,
  RiShieldCheckLine,
  RiShieldFlashLine,
  RiShieldKeyholeLine,
  RiShieldUserLine,
  RiTeamLine,
  RiUserLine,
  RiWebhookLine,
  RiWindow2Line,
} from "@remixicon/react";
import type {Me} from "@/api/session";
import {canCall, type ExtensionName, isExtensionOff} from "@/api/session";

// A page or a settings section shows when the session may call its operation; anyOf, when it may call one of
// them; neither, always. area limits it to the tenant's or the platform's console, and when, to what the account is.
interface Offer {
  operation?: string;
  anyOf?: string[];
  area?: Me["area"];
  when?: (me: Me) => boolean;
}

export interface NavItem extends Offer {
  key: string;
  label: string;
  to: string;
  icon: RemixiconComponentType;
  // extension is the one the page belongs to: off, the page leaves the menu, or stays marked when it still reads.
  extension?: ExtensionName;
  staysWhenOff?: boolean;
}

export interface NavSection {
  key: string;
  label: string;
  items: NavItem[];
}

export type SettingsSectionKey = "account" | "system" | "brand" | "security" | "notifications" | "products" | "audit";

export interface SettingsSection extends Offer {
  key: SettingsSectionKey;
  label: string;
  icon: RemixiconComponentType;
}

// securityOperations are the parts of Settings > Security; the section shows with any of them (ADR 32, point 1).
export const securityOperations = [
  "kagi.getMfaPolicy",
  "kagi.getIpAllowlist",
  "kagi.getPasswordPolicy",
  "kagi.getPasswordRecovery",
  "kagi.listIdentityProviders",
  "kagi.listIdentityDomains",
  "kagi.getSignInPolicy",
  "kagi.listConnections",
  "kagi.getRecovery",
];

// The main menu holds the daily work: the products, the access to them and, for Kumi's operators, the tenants.
// What is configured once and rarely changed lives in the Settings dialog.
// The operations come from contract ∩ installed ∩ scopes (ADR 24, section 8).
const sections: NavSection[] = [
  {
    key: "home",
    label: "nav.overview",
    items: [{key: "overview", label: "nav.overview", to: "/", icon: RiDashboardLine}],
  },
  {
    key: "ledger",
    label: "nav.ledger",
    items: [
      {key: "ledgers", label: "nav.ledgers", to: "/ledger", icon: RiBookShelfLine, operation: "kura.listLedgers"},
      {key: "assets", label: "nav.assets", to: "/ledger/assets", icon: RiCoinsLine, operation: "kura.listAssets"},
      {key: "holders", label: "nav.holders", to: "/ledger/holders", icon: RiTeamLine, operation: "kura.listHolders"},
      {key: "holds", label: "nav.holds", to: "/ledger/holds", icon: RiHourglassLine, operation: "kura.listHolds"},
    ],
  },
  {
    key: "control",
    label: "nav.control",
    items: [
      {
        key: "policies",
        label: "nav.policies",
        to: "/control/policies",
        icon: RiShieldFlashLine,
        operation: "mamori.listPolicies",
      },
      {
        key: "contexts",
        label: "nav.contexts",
        to: "/control/contexts",
        icon: RiRouteLine,
        operation: "mamori.listContexts",
      },
      {
        key: "reviews",
        label: "nav.reviews",
        to: "/control/reviews",
        icon: RiChatCheckLine,
        operation: "mamori.listReviews",
      },
      {
        key: "decisions",
        label: "nav.decisions",
        to: "/control/decisions",
        icon: RiAuctionLine,
        operation: "mamori.listDecisions",
      },
    ],
  },
  {
    key: "events",
    label: "nav.events",
    items: [
      {
        key: "subscriptions",
        label: "nav.subscriptions",
        to: "/events/subscriptions",
        icon: RiWebhookLine,
        operation: "nagare.listSubscriptions",
        extension: "nagare",
      },
      {
        key: "stream",
        label: "nav.stream",
        to: "/events",
        icon: RiBaseStationLine,
        operation: "nagare.listEvents",
        extension: "nagare",
      },
    ],
  },
  {
    key: "audit",
    label: "nav.audit",
    items: [
      {
        key: "trail",
        label: "nav.trail",
        to: "/audit",
        icon: RiFileHistoryLine,
        operation: "kiroku.listEntries",
        extension: "kiroku",
        staysWhenOff: true,
      },
      {
        key: "platformTrail",
        label: "nav.platformTrail",
        to: "/audit/platform",
        icon: RiFileList3Line,
        operation: "kagi.listAudit",
        area: "platform",
      },
    ],
  },
  {
    key: "access",
    label: "nav.access",
    items: [
      {key: "team", label: "nav.team", to: "/org/users", icon: RiGroupLine, operation: "kagi.listUsers"},
      {
        key: "profiles",
        label: "nav.profiles",
        to: "/org/profiles",
        icon: RiProfileLine,
        operation: "kagi.listProfiles",
      },
      {key: "apps", label: "nav.apps", to: "/org/apps", icon: RiWindow2Line, operation: "kagi.listApps"},
    ],
  },
  {
    key: "organization",
    label: "nav.organization",
    items: [
      {
        key: "extensions",
        label: "nav.extensions",
        to: "/extensions",
        icon: RiPuzzle2Line,
        area: "tenant",
        when: (me) => me.own_installation || canCall(me, "kanri.getOwnTenant"),
      },
      {
        key: "kumiAccess",
        label: "nav.kumiAccess",
        to: "/org/kumi-access",
        icon: RiShieldKeyholeLine,
        area: "tenant",
        when: (me) => !me.own_installation && canCall(me, "kanri.getOwnTenant"),
      },
      {
        key: "ownLicenses",
        label: "nav.ownLicenses",
        to: "/licenses",
        icon: RiFileShield2Line,
        operation: "kanri.listOwnLicenses",
        when: (me) => me.tenant_kind === "byoc" && !me.own_installation,
      },
      {
        key: "installedLicense",
        label: "nav.installedLicense",
        to: "/license",
        icon: RiFileShield2Line,
        operation: "kura.getLicense",
        when: (me) => me.own_installation,
      },
    ],
  },
  {
    key: "operations",
    label: "nav.operations",
    items: [
      {key: "tenants", label: "nav.tenants", to: "/ops/tenants", icon: RiBuilding2Line, operation: "kanri.listTenants"},
      {key: "plans", label: "nav.plans", to: "/ops/plans", icon: RiBookReadLine, operation: "kanri.listPlans"},
      {
        key: "people",
        label: "nav.clientPeople",
        to: "/ops/people",
        icon: RiTeamLine,
        operation: "kagi.listInvitations",
      },
      {
        key: "operators",
        label: "nav.operators",
        to: "/ops/operators",
        icon: RiShieldUserLine,
        operation: "kagi.listOperators",
      },
      {
        key: "accessMatrix",
        label: "nav.accessMatrix",
        to: "/ops/access",
        icon: RiShieldKeyholeLine,
        operation: "kagi.listOperators",
        area: "platform",
      },
      {
        key: "licenses",
        label: "nav.licenses",
        to: "/ops/licenses",
        icon: RiFileShield2Line,
        operation: "kanri.listLicenses",
      },
      {
        key: "registry",
        label: "nav.registry",
        to: "/ops/registry",
        icon: RiDatabase2Line,
        operation: "kanri.republishRegistry",
      },
      {key: "keys", label: "nav.signingKeys", to: "/ops/keys", icon: RiKey2Line, operation: "kagi.listSigningKeys"},
    ],
  },
];

// The sections of the Settings dialog, in the order the dialog lists them (ADR 32, point 1).
export const settingsSections: SettingsSection[] = [
  {key: "account", label: "settings.account", icon: RiUserLine},
  {key: "system", label: "settings.system", icon: RiSettings4Line},
  {key: "brand", label: "settings.brand", icon: RiPaletteLine, operation: "kagi.updateBranding"},
  {key: "security", label: "settings.security", icon: RiShieldCheckLine, anyOf: securityOperations},
  {
    key: "notifications",
    label: "settings.notifications",
    icon: RiNotification3Line,
    anyOf: ["kagi.getEmailProvider", "kagi.getSmsProvider"],
  },
  {key: "products", label: "settings.products", icon: RiBox3Line, area: "tenant"},
  {key: "audit", label: "settings.audit", icon: RiArchiveLine, operation: "kiroku.getSettings"},
];

function isOffered(me: Me, offer: Offer): boolean {
  if (offer.area !== undefined && offer.area !== me.area) return false;
  if (offer.when !== undefined && !offer.when(me)) return false;
  if (offer.anyOf !== undefined) return offer.anyOf.some((operation) => canCall(me, operation));
  return offer.operation === undefined || canCall(me, offer.operation);
}

// isSwitchedOff says whether the page belongs to an extension the tenant turned off (ADR 41).
export function isSwitchedOff(me: Me, item: NavItem): boolean {
  return item.extension !== undefined && isExtensionOff(me, item.extension);
}

export function buildMenu(me: Me): NavSection[] {
  return sections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => isOffered(me, item) && (item.staysWhenOff || !isSwitchedOff(me, item))),
    }))
    .filter((section) => section.items.length > 0);
}

export function buildSettingsMenu(me: Me): SettingsSection[] {
  return settingsSections.filter((section) => isOffered(me, section));
}

export function isSettingsSection(value: unknown): value is SettingsSectionKey {
  return settingsSections.some((section) => section.key === value);
}

export interface PageEntry {
  key: string;
  label: string;
  operation?: string;
  anyOf?: string[];
  when?: (me: Me) => boolean;
}

// listPages is every page and settings section that has an operation, for the preview of a profile.
export function listPages(me: Me): PageEntry[] {
  const pages: PageEntry[] = sections.flatMap((section) => section.items);
  const settings: PageEntry[] = settingsSections.map((section) => ({...section, label: `${section.label}Page`}));
  return [...pages, ...settings].filter(
    (page) => (page.operation !== undefined || page.anyOf !== undefined) && (page.when?.(me) ?? true),
  );
}
