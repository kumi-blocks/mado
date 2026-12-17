import {afterEach, describe, expect, it, vi} from "vitest";
import {screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch, TENANT} from "@/test/render";

const catalog = {
  modules: [{module: "kagi", block: "kagi", scopes: [{name: "kagi:users:read", description: "Read people"}]}],
  profiles: [
    {name: "admin", description: "Everything", scopes: ["kagi:users:read"]},
    {name: "platform-operator", description: "Runs the platform", scopes: ["kanri:tenants:write"]},
  ],
};

const ana = {
  user_id: "u-1",
  username: "ana",
  display_name: "Ana",
  enabled: true,
  locked: false,
  mfa_enrolled: true,
  federated: false,
  profiles: ["admin"],
  scopes: [],
  effective_scopes: ["kagi:users:read"],
  created_at: "2026-12-01T10:00:00Z",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the team", () => {
  it("lists the people and adds one", async () => {
    const calls = stubFetch(({method, path}) => {
      if (method === "GET" && path.startsWith("/api/kagi/v1/users"))
        return {body: {data: [ana], page: {has_more: false}}};
      if (method === "GET" && path === "/api/kagi/v1/scopes") return {body: catalog};
      if (method === "POST" && path === "/api/kagi/v1/users")
        return {status: 201, body: {...ana, user_id: "u-2", username: "bia"}};
      return undefined;
    });
    renderAt(`/t/${TENANT}/org/users`, buildMe(["kagi.listUsers", "kagi.createUser"]));
    expect(await screen.findByRole("link", {name: "ana"})).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", {name: "Add person"}));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Username"), "bia");
    await user.type(within(dialog).getByLabelText("Initial password"), "short");
    await user.click(within(dialog).getByRole("button", {name: "Create"}));
    expect(await within(dialog).findByText("At least 12 characters")).toBeInTheDocument();

    await user.clear(within(dialog).getByLabelText("Initial password"));
    await user.type(within(dialog).getByLabelText("Initial password"), "a-long-password-1");
    await user.click(within(dialog).getByRole("button", {name: "Profiles"}));
    expect(await screen.findByRole("option", {name: /admin/})).toBeInTheDocument();
    expect(screen.queryByRole("option", {name: /platform-operator/})).not.toBeInTheDocument();
    await user.click(screen.getByRole("option", {name: /admin/}));
    await user.keyboard("{Escape}");
    await user.click(within(dialog).getByRole("button", {name: "Create"}));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    const created = calls.find((c) => c.method === "POST");
    expect(created?.body).toEqual({username: "bia", password: "a-long-password-1", profiles: ["admin"]});
    expect(created?.headers.get("X-Mado-CSRF")).toBe("csrf-1");
  });

  it("does not offer to add people without the scope to", async () => {
    stubFetch(({path}) =>
      path.startsWith("/api/kagi/v1/users") ? {body: {data: [ana], page: {has_more: false}}} : undefined,
    );
    renderAt(`/t/${TENANT}/org/users`, buildMe(["kagi.listUsers"]));
    expect(await screen.findByRole("link", {name: "ana"})).toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Add person"})).not.toBeInTheDocument();
  });

  it("shows the problem of the product with its trace", async () => {
    stubFetch(() => ({status: 503, body: {code: "MADO-0007", title: "Unavailable", trace_id: "trace-7"}}));
    renderAt(`/t/${TENANT}/org/users`, buildMe(["kagi.listUsers"]));
    expect(await screen.findByText("The product did not answer. Try again in a moment.")).toBeInTheDocument();
    expect(screen.getByText("trace-7")).toBeInTheDocument();
  });
});

describe("the apps", () => {
  it("shows the client secret once after creating an app", async () => {
    stubFetch(({method, path}) => {
      if (method === "GET" && path.startsWith("/api/kagi/v1/apps")) return {body: {data: [], page: {has_more: false}}};
      if (method === "GET" && path === "/api/kagi/v1/scopes") return {body: catalog};
      if (method === "POST" && path === "/api/kagi/v1/apps") return {status: 201, body: {client_secret: "s3cret"}};
      return undefined;
    });
    renderAt(`/t/${TENANT}/org/apps`, buildMe(["kagi.listApps", "kagi.createApp"]));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Create app"}));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name"), "billing");
    await user.click(within(dialog).getByRole("button", {name: "Create"}));
    expect(await within(dialog).findByDisplayValue("s3cret")).toBeInTheDocument();
    expect(within(dialog).getByText("Copy it now: it is shown only once.")).toBeInTheDocument();
  });
});

describe("the tenant of the URL", () => {
  it("is not opened by a session of another tenant", async () => {
    stubFetch(() => undefined);
    renderAt("/t/0199bbbb-0000-7000-8000-000000000002/org/users", buildMe(["kagi.listUsers"]));
    expect(await screen.findByText("You are signed in to another organization")).toBeInTheDocument();
  });

  it("shows only the menu the session may use", async () => {
    stubFetch(({path}) =>
      path.startsWith("/api/kagi/v1/apps") ? {body: {data: [], page: {has_more: false}}} : undefined,
    );
    renderAt(`/t/${TENANT}/org/apps`, buildMe(["kagi.listApps"]));
    const nav = await screen.findByRole("navigation");
    expect(within(nav).getByRole("link", {name: "Apps"})).toBeInTheDocument();
    expect(within(nav).queryByRole("link", {name: "Team"})).not.toBeInTheDocument();
  });
});
