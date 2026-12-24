import {describe, expect, it} from "vitest";
import type {Me} from "@/api/session";
import {buildMenu, buildSettingsMenu, isSwitchedOff, listPages} from "./nav";
import {buildMe} from "@/test/render";

function listKeys(operations: string[], area: "tenant" | "platform" = "tenant") {
  return buildMenu(buildMe(operations, {area})).flatMap((section) => section.items.map((item) => item.key));
}

function listSettings(operations: string[], area: "tenant" | "platform" = "tenant") {
  return buildSettingsMenu(buildMe(operations, {area})).map((section) => section.key);
}

const kura = ["kura.listLedgers", "kura.listAssets", "kura.createTransaction"];
const nagare = ["nagare.listSubscriptions", "nagare.listEvents", "nagare.createSubscription"];
const sectionsOf = (operations: string[]) => buildMenu(buildMe(operations)).map((section) => section.key);

function off(name: string) {
  return {name, installed: true, enabled: false, always_on: false};
}

describe("the menu", () => {
  it("offers the daily work the session may call", () => {
    expect(listKeys(["kagi.listUsers", "kagi.listApps"])).toEqual(["overview", "team", "apps"]);
  });

  it("hides a page whose operation the session may not call", () => {
    expect(listKeys(["kagi.listApps"])).toEqual(["overview", "apps"]);
  });

  it("keeps the settings out of the menu", () => {
    const keys = listKeys(["kagi.getMfaPolicy", "kagi.updateBranding", "kiroku.getSettings", "kagi.listProfiles"]);
    expect(keys).toEqual(["overview", "profiles"]);
  });

  it("follows the contract: the ledger with Kura, the events with Nagare, both with both", () => {
    expect(sectionsOf(["kagi.listUsers", ...kura])).toEqual(["home", "ledger", "access"]);
    expect(sectionsOf(["kagi.listUsers", ...nagare])).toEqual(["home", "events", "access"]);
    expect(sectionsOf([...kura, ...nagare])).toEqual(["home", "ledger", "events"]);
  });

  it("opens transaction control to who contracted only Mamori", () => {
    expect(sectionsOf(["kagi.listUsers", "mamori.listPolicies"])).toEqual(["home", "control", "access"]);
  });

  it("shows the audit trail when Kiroku is contracted", () => {
    expect(listKeys(["kiroku.listEntries", "kiroku.getSettings"])).toEqual(["overview", "trail"]);
  });

  it("shows the operator the operations", () => {
    const keys = listKeys(["kagi.listUsers", "kanri.listTenants", "kanri.listPlans", "kanri.listLicenses"], "platform");
    expect(keys).toEqual(["overview", "team", "tenants", "plans", "licenses"]);
  });

  it("drops the pages of Nagare while it is off, and keeps the audit trail while Kiroku is", () => {
    const me = buildMe([...nagare, "kiroku.listEntries"], {extensions: [off("nagare"), off("kiroku")]});
    const items = buildMenu(me).flatMap((section) => section.items);
    expect(items.map((item) => item.key)).toEqual(["overview", "trail"]);
    expect(items.filter((item) => isSwitchedOff(me, item)).map((item) => item.key)).toEqual(["trail"]);
  });

  it("shows the licenses only where the customer runs its own installation", () => {
    const operations = ["kanri.getOwnTenant", "kanri.listOwnLicenses", "kura.getLicense"];
    const listFor = (overrides: Partial<Me>) =>
      buildMenu(buildMe(operations, overrides)).flatMap((section) => section.items.map((item) => item.key));
    expect(listFor({})).toEqual(["overview", "extensions", "kumiAccess"]);
    expect(listFor({tenant_kind: "byoc"})).toEqual(["overview", "extensions", "kumiAccess", "ownLicenses"]);
    expect(listFor({own_installation: true})).toEqual(["overview", "extensions", "installedLicense"]);
  });
});

describe("the settings", () => {
  it("always offers the account and the system", () => {
    expect(listSettings([])).toEqual(["account", "system", "products"]);
    expect(listSettings([], "platform")).toEqual(["account", "system"]);
  });

  it("shows Security with any of its parts", () => {
    expect(listSettings(["kagi.getPasswordPolicy"])).toContain("security");
    expect(listSettings(["kagi.listIdentityProviders"])).toContain("security");
    expect(listSettings(["kagi.listIdentityDomains"])).toContain("security");
    expect(listSettings(["kagi.listConnections"])).toContain("security");
  });

  it("shows the brand and the audit retention with their operations", () => {
    expect(listSettings(["kagi.updateBranding", "kiroku.getSettings"])).toEqual([
      "account",
      "system",
      "brand",
      "products",
      "audit",
    ]);
  });

  it("lists the settings sections a profile opens with the pages", () => {
    const keys = listPages(buildMe([])).map((page) => page.key);
    expect(keys).toContain("ledgers");
    expect(keys).toContain("security");
    expect(keys).toContain("audit");
    expect(keys).not.toContain("account");
  });
});
