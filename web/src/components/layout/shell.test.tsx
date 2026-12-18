import {afterEach, describe, expect, it, vi} from "vitest";
import {screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch} from "@/test/render";

afterEach(() => {
  vi.unstubAllGlobals();
});

const admin = ["kagi.listUsers", "kagi.listApps", "kagi.listProfiles", "kagi.getMfaPolicy", "kagi.updateBranding"];

describe("the shell", () => {
  it("keeps the daily work in the menu and the settings out of it", async () => {
    stubFetch(() => undefined);
    renderAt("/", buildMe([...admin, "kura.listLedgers", "kiroku.listEntries", "kiroku.getSettings"]));
    const menu = await screen.findByRole("navigation", {name: "Main"});
    const links = within(menu)
      .getAllByRole("link")
      .map((link) => link.textContent);
    expect(links).toEqual(["Overview", "Ledgers", "Audit trail", "Team", "Profiles", "Apps"]);
    expect(within(menu).queryByRole("link", {name: /Security|Brand|System|retention/})).not.toBeInTheDocument();
  });

  it("says in the menu how the session signed in", async () => {
    stubFetch(() => undefined);
    renderAt("/", buildMe([], {mfa: false, mfa_required: false}));
    expect(await screen.findByText("The organization signs in without a second factor")).toBeInTheDocument();
  });

  it("opens the settings from the top bar and keeps the section in the address", async () => {
    stubFetch(({path}) => (path === "/api/kagi/v1/mfa-policy" ? {body: {mfa: "required"}} : undefined));
    const {router} = renderAt("/org/users", buildMe(admin));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Settings"}));
    const dialog = await screen.findByRole("dialog", {name: "Settings"});
    expect(router.state.location.search).toEqual({settings: "account"});
    expect(within(dialog).getByRole("heading", {name: "Account"})).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", {name: "Security"}));
    await waitFor(() => expect(router.state.location.search).toEqual({settings: "security"}));
    expect(await within(dialog).findByText("Required for everyone")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/org/users");

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(router.state.location.search).toEqual({});
  });

  it("opens the account instead of a section the person may not read", async () => {
    stubFetch(() => undefined);
    renderAt("/?settings=security", buildMe([]));
    const dialog = await screen.findByRole("dialog", {name: "Settings"});
    expect(within(dialog).getByRole("heading", {name: "Account"})).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", {name: "Security"})).not.toBeInTheDocument();
  });

  it("goes to a page or a setting by name with the keyboard", async () => {
    stubFetch(() => undefined);
    const {router} = renderAt("/", buildMe(admin));
    const user = userEvent.setup();
    await screen.findByRole("navigation", {name: "Main"});
    await user.keyboard("{Control>}k{/Control}");
    const input = await screen.findByPlaceholderText("Type a page or a setting");
    await user.type(input, "Profiles");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/org/profiles"));
  });

  it("signs out from the person's menu", async () => {
    const calls = stubFetch(({path}) => (path === "/bff/logout" ? {status: 204} : undefined));
    const assign = vi.fn<(url: string) => void>();
    renderAt("/", buildMe([]));
    vi.stubGlobal("location", {origin: window.location.origin, pathname: "/", search: "", assign});
    const user = userEvent.setup();
    await user.click(await screen.findByTestId("user-menu"));
    await user.click(await screen.findByRole("menuitem", {name: "Sign out"}));
    await waitFor(() => expect(calls.some((c) => c.path === "/bff/logout")).toBe(true));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/sign-in"));
  });
});
