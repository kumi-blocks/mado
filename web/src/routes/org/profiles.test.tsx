import {afterEach, describe, expect, it, vi} from "vitest";
import {screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch} from "@/test/render";

function buildScope(
  name: string,
  marks: {money?: boolean; step_up?: boolean; baseline?: boolean; label?: {en: string; pt: string}} = {},
) {
  return {
    name,
    description: `Can ${name}`,
    money: false,
    step_up: false,
    platform_only: false,
    separated: false,
    baseline: false,
    label: {en: "", pt: ""},
    ...marks,
  };
}

const scopes = {
  modules: [
    {module: "kagi", block: "kagi", scopes: [buildScope("kagi:users:read"), buildScope("kagi:users:write")]},
    {
      module: "kura",
      block: "kura",
      scopes: [
        buildScope("kura:transactions:read", {label: {en: "Transactions", pt: "Transações"}}),
        buildScope("kura:transactions:write", {money: true}),
        buildScope("kura:transactions:reverse", {money: true}),
      ],
    },
    {module: "nagare", block: "nagare", scopes: [buildScope("nagare:events:read")]},
    {module: "kanri", block: "kanri", scopes: [buildScope("kanri:tenant:read", {baseline: true})]},
  ],
  profiles: [],
};

const consoleCatalog = {
  operations: [
    {name: "kagi.listUsers", scope: "kagi:users:read", step_up: false},
    {name: "kura.listLedgers", scope: "kura:transactions:read", step_up: false},
  ],
};

const operators = {
  name: "operators",
  description: "Read the team",
  scopes: ["kagi:users:read"],
  kind: "custom",
  platform_only: false,
  users_count: 3,
  recompute_pending: false,
};

const admin = {
  ...buildMe(
    [
      "kagi.listProfiles",
      "kagi.getProfile",
      "kagi.createProfile",
      "kagi.replaceProfile",
      "kagi.deleteProfile",
      "kagi.listUsers",
      "kura.listLedgers",
    ],
    {
      products: [
        {name: "kura", installed: true, contracted: true, usage_blocked: false},
        {name: "nagare", installed: true, contracted: false, usage_blocked: false},
      ],
      scopes: ["kagi:users:read", "kagi:users:write", "kura:transactions:read", "kura:transactions:write"],
    },
  ),
};

function answerCatalogs(path: string) {
  if (path === "/api/kagi/v1/scopes") return {body: scopes};
  if (path === "/bff/catalog") return {body: consoleCatalog};
  return undefined;
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

describe("the profiles", () => {
  it("lists the system profiles next to the tenant's own", async () => {
    stubFetch(({path}) =>
      path.startsWith("/api/kagi/v1/profiles")
        ? {
            body: {
              data: [
                {name: "tenant-admin", description: "Everything", scopes: [], kind: "system", platform_only: false},
                operators,
              ],
            },
          }
        : undefined,
    );
    renderAt("/org/profiles", admin);
    expect((await screen.findByRole("link", {name: "tenant-admin"})).closest("tr")).toHaveTextContent("System");
    expect(screen.getByRole("link", {name: "operators"}).closest("tr")).toHaveTextContent("Custom");
    expect(screen.getByRole("link", {name: "New profile"})).toBeInTheDocument();
  });

  it("creates a profile from the scopes the editor holds and the modules contracted, with the pages it opens", async () => {
    const calls = stubFetch(({method, path}) => {
      if (method === "POST" && path === "/api/kagi/v1/profiles")
        return {status: 201, body: {...operators, name: "ledger-readers", users_count: 0}};
      if (path === "/api/kagi/v1/profiles/ledger-readers") return {body: {...operators, name: "ledger-readers"}};
      return answerCatalogs(path);
    });
    renderAt("/org/new-profile", admin);
    const reverse = await screen.findByRole("checkbox", {name: "kura:transactions:reverse"});
    expect(reverse).toBeDisabled();
    expect(screen.getByRole("checkbox", {name: "kura:transactions:write"})).toBeEnabled();
    const ledger = screen.getByRole("region", {name: "Ledger"});
    expect(within(ledger).getByText("Transactions").closest("td")).toHaveTextContent("kura:transactions");
    expect(within(screen.getByRole("region", {name: "Access"})).getByText("Users")).toBeInTheDocument();
    expect(screen.queryByRole("region", {name: "Events"})).not.toBeInTheDocument();
    expect(screen.getAllByTitle("Moves money").length).toBeGreaterThan(0);
    const baseline = screen.getByRole("checkbox", {name: "kanri:tenant:read"});
    expect(baseline).toBeChecked();
    expect(baseline).toBeDisabled();
    expect(baseline.closest("label")).toHaveAttribute("title", "Can kanri:tenant:read — every person has it");

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", {name: "Create"}));
    expect(await screen.findByText("Pick at least one scope")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Name"), "ledger-readers");
    await user.click(screen.getByRole("checkbox", {name: "kura:transactions:read"}));
    const preview = screen.getByRole("list", {name: "Pages this profile opens"});
    expect(within(preview).getByText("Ledgers")).toBeInTheDocument();
    expect(within(preview).queryByText("Team")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", {name: "Create"}));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      name: "ledger-readers",
      description: "",
      scopes: ["kura:transactions:read"],
    });
  });

  it("refuses to delete a profile people still have", async () => {
    stubFetch(({method, path}) => {
      if (method === "DELETE" && path === "/api/kagi/v1/profiles/operators")
        return {
          status: 409,
          body: {code: "KAGI-0022", title: "In use", status: 409, detail: "3 people have the profile operators"},
        };
      if (path === "/api/kagi/v1/profiles/operators") return {body: operators};
      return answerCatalogs(path);
    });
    const {router} = renderAt("/org/profiles/operators", admin);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Delete profile"}));
    const dialog = await screen.findByRole("alertdialog", {name: "Delete the profile operators?"});
    expect(dialog).toHaveTextContent("3 people have this profile. Deleting it is refused");
    await user.click(within(dialog).getByRole("button", {name: "Delete profile"}));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "3 people have the profile operators. Give them another profile before deleting it.",
    );
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/org/profiles/operators");
  });

  it("shows a refused save inside the confirmation, which stays open", async () => {
    const calls = stubFetch(({method, path}) => {
      if (method === "PUT" && path === "/api/kagi/v1/profiles/operators")
        return {status: 403, body: {code: "KAGI-0011", title: "Forbidden", status: 403}};
      if (path === "/api/kagi/v1/profiles/operators") return {body: operators};
      return answerCatalogs(path);
    });
    renderAt("/org/profiles/operators", admin);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("checkbox", {name: "kagi:users:write"}));
    await user.click(screen.getByRole("button", {name: "Save"}));
    const dialog = await screen.findByRole("alertdialog", {name: "Save the profile operators?"});
    await user.click(within(dialog).getByRole("button", {name: "Save"}));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "You can only give access that you have yourself.",
    );
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
      description: "Read the team",
      scopes: ["kagi:users:read", "kagi:users:write"],
    });
  });

  it("keeps a system profile read only", async () => {
    stubFetch(({path}) =>
      path === "/api/kagi/v1/profiles/viewer"
        ? {
            body: {
              name: "viewer",
              description: "Reads",
              scopes: ["kagi:users:read"],
              kind: "system",
              platform_only: false,
            },
          }
        : answerCatalogs(path),
    );
    renderAt("/org/profiles/viewer", admin);
    expect(await screen.findByText(/System profiles come with the console/)).toBeInTheDocument();
    expect(await screen.findByRole("checkbox", {name: "kagi:users:read"})).toBeDisabled();
    expect(screen.queryByRole("button", {name: "Save"})).not.toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Delete profile"})).not.toBeInTheDocument();
  });

  it("says a change reaches the people who have the profile, and that it asks for the second factor", async () => {
    stubFetch(({path}) => {
      if (path === "/api/kagi/v1/profiles/operators") return {body: operators};
      if (path === "/bff/catalog")
        return {
          body: {
            ...consoleCatalog,
            operations: [
              ...consoleCatalog.operations,
              {name: "kagi.replaceProfile", scope: "kagi:profiles:write", step_up: true},
            ],
          },
        };
      return answerCatalogs(path);
    });
    renderAt("/org/profiles/operators", {...admin, mfa: false});
    expect(await screen.findByText(/Saving asks for your second factor/)).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", {name: "Save"}));
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("3 people have this profile");
  });

  it("keeps the editor's draft across the sign-in the second factor asks for", async () => {
    window.history.replaceState(null, "", "/org/new-profile");
    window.sessionStorage.setItem(
      "mado.draft./org/new-profile|profile:new",
      JSON.stringify({name: "kept", description: "Typed before", scopes: ["kagi:users:read"]}),
    );
    stubFetch(({path}) => answerCatalogs(path));
    renderAt("/org/new-profile", admin);
    expect(await screen.findByDisplayValue("kept")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Typed before")).toBeInTheDocument();
    expect(await screen.findByRole("checkbox", {name: "kagi:users:read"})).toBeChecked();
    window.history.replaceState(null, "", "/");
  });
});
