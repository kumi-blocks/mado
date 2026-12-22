import {afterEach, describe, expect, it, vi} from "vitest";
import {screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch} from "@/test/render";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the registry", () => {
  it("republishes every live tenant after the confirmation", async () => {
    const calls = stubFetch(({method, path}) => {
      if (method === "POST" && path === "/api/kanri/kanri/v1/registry/republish") return {body: {tenants: 7}};
      return undefined;
    });
    renderAt("/ops/registry", buildMe(["kanri.republishRegistry"], {area: "platform"}));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Republish registry"}));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", {name: "Republish registry"}));
    expect(await screen.findByText("7 tenants republished")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(calls.find((c) => c.method === "POST")?.headers.get("Idempotency-Key")).toMatch(/^[0-9a-f-]{36}$/);
  });
});
