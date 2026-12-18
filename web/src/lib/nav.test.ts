import {describe, expect, it} from "vitest";
import {buildMenu, buildSettingsMenu, listPages} from "./nav";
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

  it("shows the ledger alone when only Kura is contracted", () => {
    expect(sectionsOf(["kagi.listUsers", ...kura])).toEqual(["home", "ledger", "access"]);
  });

  it("shows the events alone when only Nagare is contracted", () => {
    expect(sectionsOf(["kagi.listUsers", ...nagare])).toEqual(["home", "events", "access"]);
  });

  it("shows both when both are contracted", () => {
    expect(sectionsOf([...kura, ...nagare])).toEqual(["home", "ledger", "events"]);
  });

  it("shows the audit trail when Kiroku is contracted", () => {
    expect(listKeys(["kiroku.listEntries", "kiroku.getSettings"])).toEqual(["overview", "trail"]);
  });

  it("shows the operator the operations", () => {
    const keys = listKeys(["kagi.listUsers", "kanri.listTenants", "kanri.listPlans"], "platform");
    expect(keys).toEqual(["overview", "team", "tenants", "plans"]);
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
    const keys = listPages().map((page) => page.key);
    expect(keys).toContain("ledgers");
    expect(keys).toContain("security");
    expect(keys).toContain("audit");
    expect(keys).not.toContain("account");
  });
});
