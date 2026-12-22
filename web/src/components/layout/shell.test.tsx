import {afterEach, describe, expect, it, vi} from "vitest";
import {screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch} from "@/test/render";

afterEach(() => {
  vi.unstubAllGlobals();
});

const admin = ["kagi.listUsers", "kagi.listApps", "kagi.listProfiles", "kagi.getMfaPolicy", "kagi.updateBranding"];

describe("the shell", () => {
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
    const palette = await screen.findByRole("dialog", {name: "Go to…"});
    expect(palette).toHaveAccessibleDescription("Type a page, a setting or an action");
    const input = within(palette).getByPlaceholderText("Type a page, a setting or an action");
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
