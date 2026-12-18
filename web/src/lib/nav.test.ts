import {describe, expect, it} from "vitest";
import {buildMenu} from "./nav";
import {buildMe} from "@/test/render";

function listKeys(operations: string[], area: "tenant" | "platform" = "tenant") {
  return buildMenu(buildMe(operations, {area})).flatMap((section) => section.items.map((item) => item.key));
}

const kura = ["kura.listLedgers", "kura.listAssets", "kura.createTransaction"];
const nagare = ["nagare.listSubscriptions", "nagare.listEvents", "nagare.createSubscription"];
const sectionsOf = (operations: string[]) =>
  buildMenu(buildMe(operations))
    .filter((section) => section.group === "main")
    .map((section) => section.key);

describe("the menu", () => {
  it("offers what the session may call", () => {
    expect(listKeys(["kagi.listUsers", "kagi.listApps"])).toEqual([
      "overview",
      "team",
      "apps",
      "products",
      "systemSettings",
    ]);
  });

  it("hides a screen whose operation the session may not call", () => {
    expect(listKeys(["kagi.listApps"])).toEqual(["overview", "apps", "products", "systemSettings"]);
  });

  it("puts the administration under the settings, with System for everyone", () => {
    const menu = buildMenu(buildMe([]));
    expect(menu.map((section) => [section.key, section.group])).toEqual([
      ["home", "main"],
      ["system", "settings"],
    ]);
  });

  it("shows Security with any of its cards and Profiles with the profiles API", () => {
    expect(listKeys(["kagi.getPasswordPolicy", "kagi.listProfiles"])).toContain("security");
    expect(listKeys(["kagi.getPasswordPolicy", "kagi.listProfiles"])).toContain("profiles");
    expect(listKeys([])).not.toContain("security");
  });

  it("shows the ledger alone when only Kura is contracted", () => {
    expect(sectionsOf(["kagi.listUsers", ...kura])).toEqual(["home", "ledger"]);
  });

  it("shows the events alone when only Nagare is contracted", () => {
    expect(sectionsOf(["kagi.listUsers", ...nagare])).toEqual(["home", "events"]);
  });

  it("shows both when both are contracted", () => {
    expect(sectionsOf(["kagi.listUsers", ...kura, ...nagare])).toEqual(["home", "ledger", "events"]);
  });

  it("shows the operator the operations and never the products page", () => {
    const keys = listKeys(["kagi.listUsers", "kanri.listTenants", "kanri.listPlans"], "platform");
    expect(keys).toEqual(["overview", "tenants", "plans", "team", "systemSettings"]);
  });

  it("shows the audit when Kiroku is contracted", () => {
    expect(sectionsOf(["kagi.listUsers", "kiroku.listEntries", "kiroku.getSettings"])).toEqual(["home", "audit"]);
  });
});
