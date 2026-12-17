import {describe, expect, it} from "vitest";
import {buildMenu} from "./nav";
import {buildMe} from "@/test/render";

function listKeys(operations: string[]) {
  return buildMenu(buildMe(operations)).flatMap((section) => section.items.map((item) => item.key));
}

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
});
