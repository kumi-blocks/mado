import {describe, expect, it} from "vitest";
import {buildMenu} from "./nav";
import {buildMe} from "@/test/render";

function listKeys(operations: string[]) {
  return buildMenu(buildMe(operations)).flatMap((section) => section.items.map((item) => item.key));
}

const kura = ["kura.listLedgers", "kura.listAssets", "kura.createTransaction"];
const nagare = ["nagare.listSubscriptions", "nagare.listEvents", "nagare.createSubscription"];
const sectionsOf = (operations: string[]) => buildMenu(buildMe(operations)).map((section) => section.key);

describe("the menu", () => {
  it("offers what the session may call", () => {
    expect(listKeys(["kagi.listUsers", "kagi.listApps"])).toEqual(["overview", "team", "apps"]);
  });

  it("hides a screen whose operation the session may not call", () => {
    expect(listKeys(["kagi.listApps"])).toEqual(["overview", "apps"]);
  });

  it("drops a section with nothing to offer", () => {
    const sections = buildMenu(buildMe([])).map((section) => section.key);
    expect(sections).toEqual(["home"]);
  });

  it("shows the ledger alone when only Kura is contracted", () => {
    expect(sectionsOf(["kagi.listUsers", ...kura])).toEqual(["home", "organization", "ledger"]);
  });

  it("shows the events alone when only Nagare is contracted", () => {
    expect(sectionsOf(["kagi.listUsers", ...nagare])).toEqual(["home", "organization", "events"]);
  });

  it("shows both when both are contracted", () => {
    expect(sectionsOf(["kagi.listUsers", ...kura, ...nagare])).toEqual(["home", "organization", "ledger", "events"]);
  });

  it("shows the operator the operations and never a customer product", () => {
    const menu = buildMenu(buildMe(["kagi.listUsers", "kanri.listTenants", "kanri.listPlans"], {area: "platform"}));
    expect(menu.map((section) => section.key)).toEqual(["home", "organization", "operations"]);
  });

  it("shows the audit when Kiroku is contracted", () => {
    expect(sectionsOf(["kagi.listUsers", "kiroku.listEntries", "kiroku.getSettings"])).toEqual([
      "home",
      "organization",
      "audit",
    ]);
  });
});
