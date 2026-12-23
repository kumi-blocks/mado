import {afterEach, describe, expect, it, vi} from "vitest";
import {screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch} from "@/test/render";

const catalog = {
  modules: [
    {
      module: "kagi",
      block: "kagi",
      scopes: [
        {
          name: "kagi:users:read",
          description: "Read people",
          baseline: false,
          callers: ["person", "app"],
          label: {en: "Team", pt: "Equipe"},
        },
        {name: "kagi:apps:read", description: "Read apps", baseline: false, label: {en: "", pt: ""}},
        {
          name: "kanri:tenant:read",
          description: "Read the contract",
          baseline: true,
          label: {en: "Organization", pt: "Organização"},
        },
      ],
    },
  ],
  profiles: [{name: "admin", description: "Everything", scopes: ["kagi:users:read"]}],
};

const ana = {
  user_id: "u-1",
  username: "ana",
  display_name: "Ana",
  email: "ana@acme.test",
  enabled: true,
  locked: false,
  mfa_enrolled: true,
  federated: false,
  profiles: ["admin"],
  scopes: [],
  effective_scopes: ["kagi:users:read", "kura:ledgers:read", "kura:accounts:read"],
  created_at: "2026-12-01T10:00:00Z",
};

const caio = {
  ...ana,
  user_id: "u-3",
  username: "caio",
  display_name: "Caio",
  email: "caio@acme.test",
  enabled: false,
  mfa_enrolled: false,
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
    renderAt(`/org/users`, buildMe(["kagi.listUsers", "kagi.createUser"]));
    const link = await screen.findByRole("link", {name: "ana"});
    expect(within(link.closest("td") ?? document.body).getByText("Ana")).toBeInTheDocument();
    expect(link.closest("tr")).toHaveTextContent("Active");

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", {name: "Add person"}));
    const dialog = await screen.findByRole("dialog", {name: "Add person"});
    await user.type(within(dialog).getByLabelText("Username"), "bia");
    await user.type(within(dialog).getByLabelText("Email"), "bia@acme.test");
    await user.type(within(dialog).getByLabelText("Initial password"), "short");
    await user.click(within(dialog).getByRole("button", {name: "Add person"}));
    expect(await within(dialog).findByText("At least 12 characters")).toBeInTheDocument();

    await user.clear(within(dialog).getByLabelText("Initial password"));
    await user.type(within(dialog).getByLabelText("Initial password"), "a-long-password-1");
    await user.click(within(dialog).getByRole("button", {name: "Profiles"}));
    expect(await screen.findByRole("option", {name: /admin/})).toBeInTheDocument();
    await user.click(screen.getByRole("option", {name: /admin/}));
    await user.keyboard("{Escape}");
    await user.click(within(dialog).getByRole("button", {name: "Add person"}));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    const created = calls.find((c) => c.method === "POST");
    expect(created?.body).toEqual({
      username: "bia",
      email: "bia@acme.test",
      password: "a-long-password-1",
      profiles: ["admin"],
    });
    expect(created?.headers.get("X-Mado-CSRF")).toBe("csrf-1");
    expect(await screen.findByText("Person bia added")).toBeInTheDocument();
  });

  it("keeps the dialog open with the problem when adding fails", async () => {
    stubFetch(({method, path}) => {
      if (method === "GET" && path.startsWith("/api/kagi/v1/users"))
        return {body: {data: [ana], page: {has_more: false}}};
      if (method === "GET" && path === "/api/kagi/v1/scopes") return {body: catalog};
      if (method === "POST" && path === "/api/kagi/v1/users")
        return {status: 409, body: {code: "KAGI-0020", title: "Conflict", status: 409, trace_id: "trace-9"}};
      return undefined;
    });
    renderAt(`/org/users`, buildMe(["kagi.listUsers", "kagi.createUser"]));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Add person"}));
    const dialog = await screen.findByRole("dialog", {name: "Add person"});
    await user.type(within(dialog).getByLabelText("Username"), "bia");
    await user.type(within(dialog).getByLabelText("Email"), "ana@acme.test");
    await user.type(within(dialog).getByLabelText("Initial password"), "a-long-password-1");
    await user.click(within(dialog).getByRole("button", {name: "Add person"}));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "This email already belongs to someone; use another one.",
    );
    expect(within(dialog).getByText("trace-9")).toBeInTheDocument();
  });

  it("searches and filters the loaded people", async () => {
    stubFetch(({path}) =>
      path.startsWith("/api/kagi/v1/users") ? {body: {data: [ana, caio], page: {has_more: false}}} : undefined,
    );
    renderAt(`/org/users`, buildMe(["kagi.listUsers"]));
    expect(await screen.findByRole("link", {name: "caio"})).toBeInTheDocument();
    const user = userEvent.setup();
    await user.type(screen.getByRole("searchbox", {name: "Search by username, name or email"}), "ana@");
    expect(screen.getByRole("link", {name: "ana"})).toBeInTheDocument();
    expect(screen.queryByRole("link", {name: "caio"})).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", {name: "Clear filters"}));
    await user.click(screen.getByRole("combobox", {name: "Filter by Status"}));
    await user.click(await screen.findByRole("option", {name: "Disabled"}));
    expect(screen.getByRole("link", {name: "caio"})).toBeInTheDocument();
    expect(screen.queryByRole("link", {name: "ana"})).not.toBeInTheDocument();
  });

  it("does not offer to add people without the scope to", async () => {
    stubFetch(({path}) =>
      path.startsWith("/api/kagi/v1/users") ? {body: {data: [ana], page: {has_more: false}}} : undefined,
    );
    renderAt(`/org/users`, buildMe(["kagi.listUsers"]));
    expect(await screen.findByRole("link", {name: "ana"})).toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Add person"})).not.toBeInTheDocument();
  });

  it("shows the problem of the product with its trace", async () => {
    stubFetch(() => ({status: 503, body: {code: "MADO-0007", title: "Unavailable", trace_id: "trace-7"}}));
    renderAt(`/org/users`, buildMe(["kagi.listUsers"]));
    expect(await screen.findByText("The product did not answer. Try again in a moment.")).toBeInTheDocument();
    expect(screen.getByText("trace-7")).toBeInTheDocument();
    expect(screen.getByRole("button", {name: "Try again"})).toBeInTheDocument();
  });
});

const personOperations = ["kagi.getUser", "kagi.updateUserAccess", "kagi.disableUser", "kagi.listProfiles"];

function answerPerson(path: string) {
  if (path === "/api/kagi/v1/users/u-1") return {body: ana};
  if (path === "/api/kagi/v1/scopes") return {body: catalog};
  if (path === "/api/kagi/v1/profiles")
    return {
      body: {
        data: [
          {name: "admin", description: "Everything", scopes: [], kind: "system", users_count: 1},
          {name: "ledger-readers", description: "Ledgers", scopes: [], kind: "custom", users_count: 0},
        ],
      },
    };
  return undefined;
}

describe("a person", () => {
  it("shows the effective scopes by module and saves the access", async () => {
    const calls = stubFetch(({method, path}) => {
      if (method === "PUT" && path === "/api/kagi/v1/users/u-1/access")
        return {body: {...ana, profiles: ["admin", "ledger-readers"]}};
      return answerPerson(path);
    });
    renderAt(`/org/users/u-1`, buildMe(personOperations));
    expect(await screen.findByRole("heading", {level: 1, name: "Ana"})).toBeInTheDocument();
    const ledger = screen.getByRole("list", {name: /Ledger/});
    expect(within(ledger).getByText("kura:ledgers:read")).toBeInTheDocument();
    expect(within(ledger).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText("3 scopes")).toBeInTheDocument();

    const baseline = await screen.findByRole("checkbox", {name: /kanri:tenant:read/});
    expect(baseline).toBeChecked();
    expect(baseline).toHaveAttribute("aria-disabled", "true");

    const scopeList = screen.getByLabelText("Scopes by module");
    expect(within(scopeList).getByText("kagi:users:read").parentElement).toHaveTextContent("Team · kagi:users:read");
    expect(within(scopeList).getByText("kagi:apps:read").parentElement).toHaveTextContent(/^kagi:apps:read$/);

    const user = userEvent.setup();
    await user.type(screen.getByRole("searchbox", {name: "Search scopes"}), "team");
    expect(within(scopeList).getByRole("checkbox", {name: /kagi:users:read/})).toBeInTheDocument();
    expect(within(scopeList).queryByRole("checkbox", {name: /kagi:apps:read/})).not.toBeInTheDocument();
    await user.clear(screen.getByRole("searchbox", {name: "Search scopes"}));

    await user.click(screen.getByRole("button", {name: "Profiles"}));
    await user.click(await screen.findByRole("option", {name: /ledger-readers/}));
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("checkbox", {name: /kagi:apps:read/}));
    await user.click(screen.getByRole("button", {name: "Save"}));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
      profiles: ["admin", "ledger-readers"],
      scopes: ["kagi:apps:read"],
    });
    expect(await screen.findByText("Access of ana saved")).toBeInTheDocument();
  });

  it("asks before disabling and keeps the confirmation open when it fails", async () => {
    stubFetch(({method, path}) => {
      if (method === "POST" && path === "/api/kagi/v1/users/u-1/disable")
        return {status: 409, body: {code: "KAGI-0021", title: "Last admin", status: 409}};
      return answerPerson(path);
    });
    renderAt(`/org/users/u-1`, buildMe(personOperations));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Disable person"}));
    const dialog = await screen.findByRole("alertdialog", {name: "Disable ana?"});
    expect(dialog).toHaveTextContent("ana can no longer sign in, and their open sessions end.");
    await user.click(within(dialog).getByRole("button", {name: "Disable person"}));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "This is the last person with the tenant-admin profile.",
    );
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("shows the access read only without the scope to change it", async () => {
    stubFetch(({path}) => answerPerson(path));
    renderAt(`/org/users/u-1`, buildMe(["kagi.getUser", "kagi.listProfiles"]));
    expect(await screen.findByText("You can see this person's access but not change it.")).toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Save"})).not.toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Disable person"})).not.toBeInTheDocument();
  });
});

describe("a person who signs in through the organization's provider", () => {
  const link = {
    provider: "corp-sso",
    issuer: "https://idp.acme.test",
    subject: "sub-ana",
    email_at_link: "ana@acme.test",
    last_email: "ana.renamed@acme.test",
    linked_at: "2026-12-10T10:00:00Z",
    last_seen_at: "2026-12-18T10:00:00Z",
  };
  const ssoOperations = [
    ...personOperations,
    "kagi.listFederatedIdentities",
    "kagi.unlinkFederatedIdentity",
    "kagi.updateUserBreakGlass",
  ];

  it("lists the provider's account with the email it answers now, and unlinks it", async () => {
    let links = [link];
    const calls = stubFetch(({method, path}) => {
      if (path === "/api/kagi/v1/users/u-1/federated-identities" && method === "GET") return {body: {items: links}};
      if (path === "/api/kagi/v1/users/u-1/federated-identities/corp-sso" && method === "DELETE") {
        links = [];
        return {status: 204};
      }
      return answerPerson(path);
    });
    renderAt(`/org/users/u-1`, buildMe(ssoOperations));
    expect(await screen.findByText("ana.renamed@acme.test")).toBeInTheDocument();
    expect(
      screen.getByText(/corp-sso now answers ana.renamed@acme.test for this person, not ana@acme.test/),
    ).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", {name: "Unlink"}));
    const dialog = await screen.findByRole("alertdialog", {name: "Unlink the corp-sso account of ana?"});
    await user.click(within(dialog).getByRole("button", {name: "Unlink"}));
    expect(await screen.findByText("No linked account")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "DELETE")?.headers.get("X-Mado-CSRF")).toBe("csrf-1");
  });

  it("marks the emergency access and shows Kagi's refusal to take the last one", async () => {
    let breakGlass = false;
    const calls = stubFetch(({method, path, body}) => {
      if (path === "/api/kagi/v1/users/u-1/federated-identities") return {body: {items: []}};
      if (path === "/api/kagi/v1/users/u-1" && method === "GET") return {body: {...ana, break_glass: breakGlass}};
      if (path === "/api/kagi/v1/users/u-1/break-glass" && method === "PUT") {
        if (JSON.stringify(body) === JSON.stringify({break_glass: false}))
          return {status: 409, body: {code: "KAGI-0046", title: "Last break glass", status: 409}};
        breakGlass = true;
        return {body: {...ana, break_glass: true}};
      }
      return answerPerson(path);
    });
    renderAt(`/org/users/u-1`, buildMe(ssoOperations));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Mark as emergency access"}));
    const mark = await screen.findByRole("alertdialog", {name: "Make ana an emergency access?"});
    await user.click(within(mark).getByRole("button", {name: "Mark as emergency access"}));
    expect(await screen.findByText("ana is an emergency access")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({break_glass: true});

    await user.click(await screen.findByRole("button", {name: "Remove emergency access"}));
    const unmark = await screen.findByRole("alertdialog", {name: "Remove the emergency access of ana?"});
    await user.click(within(unmark).getByRole("button", {name: "Remove emergency access"}));
    expect(await within(unmark).findByRole("alert")).toHaveTextContent("This is the last emergency access");
  });

  it("adds a person who signs in with SSO, without a password", async () => {
    const calls = stubFetch(({method, path}) => {
      if (method === "GET" && path.startsWith("/api/kagi/v1/users"))
        return {body: {data: [ana], page: {has_more: false}}};
      if (method === "GET" && path.startsWith("/api/kagi/v1/identity-providers"))
        return {body: {data: [{name: "corp-sso", type: "oidc"}], page: {has_more: false}}};
      if (method === "GET" && path === "/api/kagi/v1/profiles") return {body: {data: []}};
      if (method === "POST" && path === "/api/kagi/v1/users")
        return {status: 201, body: {...ana, user_id: "u-2", username: "bia"}};
      return undefined;
    });
    renderAt(`/org/users`, buildMe(["kagi.listUsers", "kagi.createUser", "kagi.listIdentityProviders"]));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Add person"}));
    const dialog = await screen.findByRole("dialog", {name: "Add person"});
    await user.type(within(dialog).getByLabelText("Username"), "bia");
    await user.type(within(dialog).getByLabelText("Email"), "bia@acme.test");
    await user.click(await within(dialog).findByRole("radio", {name: /Sign in with SSO/}));
    expect(within(dialog).queryByLabelText("Initial password")).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", {name: "Add person"}));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      username: "bia",
      email: "bia@acme.test",
      initial_credential: "sso",
      profiles: [],
    });
  });
});

describe("the apps", () => {
  it("shows the client secret once after creating an app", async () => {
    const calls = stubFetch(({method, path}) => {
      if (method === "GET" && path.startsWith("/api/kagi/v1/apps")) return {body: {data: [], page: {has_more: false}}};
      if (method === "GET" && path === "/api/kagi/v1/scopes") return {body: catalog};
      if (method === "POST" && path === "/api/kagi/v1/apps") return {status: 201, body: {client_secret: "s3cret"}};
      return undefined;
    });
    renderAt(`/org/apps`, buildMe(["kagi.listApps", "kagi.createApp"]));
    expect(await screen.findByText("No apps yet")).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", {name: "Create your first app"}));
    const dialog = await screen.findByRole("dialog", {name: "Create app"});
    await user.type(within(dialog).getByLabelText("Name"), "billing");
    await user.click(within(dialog).getByRole("checkbox", {name: /kagi:users:read/}));
    await user.click(within(dialog).getByRole("button", {name: "Create app"}));
    const secret = await screen.findByRole("dialog", {name: "Client secret"});
    expect(within(secret).getByDisplayValue("s3cret")).toBeInTheDocument();
    expect(within(secret).getByRole("textbox", {name: "Client secret"})).toBeInTheDocument();
    expect(within(secret).getByText("Copy it now: it is shown only once.")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({name: "billing", scopes: ["kagi:users:read"]});

    const [done] = within(secret).getAllByRole("button", {name: "Close"});
    await user.click(done);
    await waitFor(() => expect(screen.queryByDisplayValue("s3cret")).not.toBeInTheDocument());
  });

  it("offers an app only the scopes that take apps", async () => {
    const [kagiModule] = catalog.modules;
    const scope = {description: "", baseline: false, label: {en: "", pt: ""}};
    const scopes = [
      {...scope, name: "kagi:users:read", callers: ["person", "app"]},
      {...scope, name: "kagi:idps:write", callers: ["person"]},
      {...scope, name: "kura:ledgers:read", callers: ["person", "app"]},
      {...scope, name: "mamori:decisions:write", callers: ["app"]},
    ];
    stubFetch(({path}) => {
      if (path.startsWith("/api/kagi/v1/apps")) return {body: {data: [], page: {has_more: false}}};
      if (path === "/api/kagi/v1/scopes") return {body: {...catalog, modules: [{...kagiModule, scopes}]}};
      return undefined;
    });
    renderAt(`/org/apps`, buildMe(["kagi.listApps", "kagi.createApp"]));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Create your first app"}));
    const dialog = await screen.findByRole("dialog", {name: "Create app"});
    expect(await within(dialog).findByRole("checkbox", {name: /kagi:users:read/})).toBeInTheDocument();
    expect(within(dialog).getByRole("checkbox", {name: /kura:ledgers:read/})).toBeInTheDocument();
    expect(within(dialog).queryByRole("checkbox", {name: /kagi:idps:write/})).not.toBeInTheDocument();
    expect(within(dialog).getByRole("checkbox", {name: /mamori:decisions:write/})).toBeEnabled();
  });

  it("asks before deleting an app and says what happens", async () => {
    const billing = {
      app_id: "a-1",
      name: "billing",
      client_id: "client-1",
      audiences: ["kura"],
      scopes: ["kagi:users:read"],
      created_at: "2026-12-01T10:00:00Z",
    };
    const calls = stubFetch(({method, path}) => {
      if (method === "DELETE" && path === "/api/kagi/v1/apps/a-1") return {status: 204};
      if (path === "/api/kagi/v1/apps/a-1") return {body: billing};
      if (path.startsWith("/api/kagi/v1/apps")) return {body: {data: [], page: {has_more: false}}};
      if (path === "/api/kagi/v1/scopes") return {body: catalog};
      return undefined;
    });
    const {router} = renderAt(`/org/apps/a-1`, buildMe(["kagi.getApp", "kagi.deleteApp", "kagi.listApps"]));
    expect(await screen.findByRole("heading", {level: 1, name: "billing"})).toBeInTheDocument();
    expect(screen.getByText("client-1")).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", {name: "Delete app"}));
    const dialog = await screen.findByRole("alertdialog", {name: "Delete billing?"});
    expect(dialog).toHaveTextContent("its tokens are refused from now on");
    await user.click(within(dialog).getByRole("button", {name: "Delete app"}));
    await waitFor(() => expect(router.state.location.pathname).toBe("/org/apps"));
    expect(calls.some((c) => c.method === "DELETE")).toBe(true);
  });

  it("shows a rotated secret once and ends the previous one", async () => {
    const app = {
      app_id: "a-1",
      name: "billing",
      client_id: "client-1",
      audiences: [],
      scopes: [],
      created_at: "2026-12-01T10:00:00Z",
    };
    let previous: string | undefined;
    const calls = stubFetch(({method, path}) => {
      if (method === "POST" && path === "/api/kagi/v1/apps/a-1/secret/rotate") {
        previous = "2026-12-23T10:00:00Z";
        return {body: {...app, previous_secret_expires_at: previous, client_secret: "new-secret"}};
      }
      if (method === "DELETE" && path === "/api/kagi/v1/apps/a-1/secret/previous") {
        previous = undefined;
        return {status: 204};
      }
      if (path === "/api/kagi/v1/apps/a-1") return {body: {...app, previous_secret_expires_at: previous}};
      if (path === "/api/kagi/v1/scopes") return {body: catalog};
      return undefined;
    });
    renderAt("/org/apps/a-1", buildMe(["kagi.getApp", "kagi.rotateAppSecret", "kagi.endPreviousAppSecret"]));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Rotate secret"}));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", {name: "Rotate secret"}));
    const reveal = await screen.findByRole("dialog", {name: "Client secret"});
    expect(within(reveal).getByRole("textbox")).toHaveValue("new-secret");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByDisplayValue("new-secret")).not.toBeInTheDocument());

    await user.click(await screen.findByRole("button", {name: "End previous secret"}));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", {name: "End previous secret"}));
    await waitFor(() => expect(screen.queryByText("The previous secret still works")).not.toBeInTheDocument());
    expect(calls.some((c) => c.method === "DELETE" && c.path.endsWith("/secret/previous"))).toBe(true);
  });
});

describe("the menu", () => {
  it("opens an old link with the tenant in the URL on the same page without it", async () => {
    stubFetch(({path}) =>
      path.startsWith("/api/kagi/v1/users") ? {body: {data: [], page: {has_more: false}}} : undefined,
    );
    const {router} = renderAt("/t/0199bbbb-0000-7000-8000-000000000002/org/users", buildMe(["kagi.listUsers"]));
    await waitFor(() => expect(router.state.location.pathname).toBe("/org/users"));
  });
});
