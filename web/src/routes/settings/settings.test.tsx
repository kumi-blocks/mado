import {afterEach, describe, expect, it, vi} from "vitest";
import {screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch} from "@/test/render";

const securityOperations = [
  "kagi.getMfaPolicy",
  "kagi.updateMfaPolicy",
  "kagi.getIpAllowlist",
  "kagi.replaceIpAllowlist",
];

function answerSecurity(method: string, path: string) {
  if (path === "/api/kagi/v1/mfa-policy" && method === "GET") return {body: {mfa: "required"}};
  if (path === "/api/kagi/v1/mfa-policy" && method === "PUT") return {body: {mfa: "optional"}};
  if (path === "/api/kagi/v1/ip-allowlist" && method === "GET") return {body: {entries: []}};
  if (path === "/bff/catalog") return {body: {operations: []}};
  if (path === "/api/kagi/v1/scopes") return {body: {modules: [], profiles: []}};
  return undefined;
}

function stubRecovery(body: object) {
  return stubFetch(({method, path}) => {
    if (path === "/api/kagi/v1/recovery" && method === "GET") return {body};
    if (path === "/api/kagi/v1/recovery/cancel") return {status: 204};
    return answerSecurity(method, path);
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the recovery of the organization", () => {
  const operations = ["kagi.getRecovery", "kagi.saveRecoveryContact", "kagi.cancelRecovery"];

  it("asks the only administrator for a contact on every page", async () => {
    stubRecovery({available: true, admins: 1, needs_setup: true});
    renderAt("/", buildMe(operations));
    expect(await screen.findByTestId("recovery-setup")).toHaveTextContent("You are the only administrator");
    expect(screen.getByRole("button", {name: "Register a contact"})).toBeInTheDocument();
  });

  it("lets an administrator cancel the recovery under way", async () => {
    const recovery = {
      id: "r-1",
      status: "waiting",
      requested_at: "2026-12-20T10:00:00Z",
      usable_at: "2026-12-23T10:00:00Z",
      expires_at: "2026-12-26T10:00:00Z",
    };
    const calls = stubRecovery({available: true, admins: 2, needs_setup: false, recovery});
    renderAt("/", buildMe(operations));
    expect(await screen.findByTestId("recovery-notice")).toHaveTextContent("Someone asked to recover the access");
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", {name: "Cancel the recovery"}));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", {name: "Cancel the recovery"}));
    await waitFor(() => expect(calls.some((c) => c.path === "/api/kagi/v1/recovery/cancel")).toBe(true));
  });
});

describe("the security", () => {
  it("turns the second factor off after warning what it gives up", async () => {
    const calls = stubFetch(({method, path}) => answerSecurity(method, path));
    renderAt("/?settings=security", buildMe(securityOperations));
    expect(await screen.findByText("Required for everyone")).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", {name: "Turn off the second factor"}));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("A stolen password is then enough");
    await user.click(within(dialog).getByRole("button", {name: "Turn off the second factor"}));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({mfa: "optional"});
  });

  it("keeps the second factor of the platform tenant", async () => {
    stubFetch(({method, path}) => answerSecurity(method, path));
    renderAt("/?settings=security", buildMe(securityOperations, {area: "platform"}));
    expect(await screen.findByText(/The Kumi operators always sign in with a second factor/)).toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Turn off the second factor"})).not.toBeInTheDocument();
  });

  it("does not save a console allowlist that leaves the editor out", async () => {
    const calls = stubFetch(({method, path}) => answerSecurity(method, path));
    renderAt("/?settings=security", buildMe(securityOperations));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", {name: "IP allowlist"}));
    const consoleList = await screen.findByRole("region", {name: "Console"});
    await user.type(within(consoleList).getByLabelText("Range (CIDR)"), "10.0.0.0/4");
    await user.click(within(consoleList).getByRole("button", {name: "Add"}));
    expect(await within(consoleList).findByText(/The range is too wide/)).toBeInTheDocument();

    await user.clear(within(consoleList).getByLabelText("Range (CIDR)"));
    await user.type(within(consoleList).getByLabelText("Range (CIDR)"), "203.0.113.0/24");
    await user.click(within(consoleList).getByRole("button", {name: "Add"}));
    expect(await screen.findByText(/This list leaves out your address \(198.51.100.7\)/)).toBeInTheDocument();
    expect(screen.getByRole("button", {name: "Save"})).toBeDisabled();

    await user.click(within(consoleList).getByRole("button", {name: "Add my address (198.51.100.7)"}));
    expect(screen.queryByText(/This list leaves out your address/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "Save"}));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("The first range closes the console");
    await user.click(within(dialog).getByRole("button", {name: "Save"}));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
      entries: [
        {cidr: "203.0.113.0/24", key: "console"},
        {cidr: "198.51.100.7/32", label: "My address", key: "console"},
      ],
    });
  });
});

const ssoOperations = [
  "kagi.listIdentityProviders",
  "kagi.listIdentityProviderTypes",
  "kagi.createIdentityProvider",
  "kagi.replaceIdentityProvider",
  "kagi.deleteIdentityProvider",
];

const providerTypes = {
  redirect_uri: "https://auth.kumi.test/callback",
  data: [
    {
      type: "oidc",
      display_name: "OpenID Connect",
      fields: [
        {name: "issuer", required: true, secret: false},
        {name: "client_id", required: true, secret: false},
        {name: "client_secret", required: true, secret: true},
      ],
    },
    {
      type: "google",
      display_name: "Google",
      fields: [
        {name: "client_id", required: true, secret: false},
        {name: "client_secret", required: true, secret: true},
      ],
    },
    {
      type: "microsoft",
      display_name: "Microsoft Entra ID",
      fields: [
        {name: "client_id", required: true, secret: false},
        {name: "client_secret", required: true, secret: true},
        {name: "directory_id", required: true, secret: false},
      ],
    },
  ],
};

function answerSSO(method: string, path: string) {
  if (path.startsWith("/api/kagi/v1/identity-providers?") && method === "GET") return {body: {data: []}};
  if (path === "/api/kagi/v1/identity-provider-types") return {body: providerTypes};
  return answerSecurity(method, path);
}

async function openNewProvider() {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", {name: "Single sign-on"}));
  await user.click(await screen.findByRole("button", {name: "New identity provider"}));
  return {user, dialog: await screen.findByRole("dialog")};
}

describe("the single sign-on", () => {
  it("asks only for the fields of the chosen type and gives the redirect URI to copy", async () => {
    const calls = stubFetch(({method, path}) => {
      if (path === "/api/kagi/v1/identity-providers" && method === "POST") {
        return {
          status: 201,
          body: {name: "google", type: "google", client_id: "g", redirect_uri: providerTypes.redirect_uri},
        };
      }
      return answerSSO(method, path);
    });
    renderAt("/?settings=security", buildMe(ssoOperations));
    const {user, dialog} = await openNewProvider();
    expect(within(dialog).getByLabelText("Issuer")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("combobox", {name: "Type"}));
    await user.click(await screen.findByRole("option", {name: "Google"}));
    expect(within(dialog).queryByLabelText("Issuer")).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Directory (tenant) ID")).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText("Redirect URI")).toHaveValue("https://auth.kumi.test/callback");
    await user.click(within(dialog).getByRole("button", {name: "Copy"}));
    expect(await navigator.clipboard.readText()).toBe("https://auth.kumi.test/callback");

    await user.type(within(dialog).getByLabelText("Name"), "google");
    await user.type(within(dialog).getByLabelText("Client ID"), "g");
    await user.click(within(dialog).getByRole("button", {name: "Save"}));
    expect(await within(dialog).findByText("Required")).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Client secret"), "s");
    await user.click(within(dialog).getByRole("button", {name: "Save"}));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      name: "google",
      type: "google",
      client_id: "g",
      client_secret: "s",
    });
  });

  it("shows under the issuer why its discovery was refused", async () => {
    stubFetch(({method, path}) => {
      if (path === "/api/kagi/v1/identity-providers" && method === "POST") {
        return {
          status: 400,
          body: {
            code: "KAGI-0026",
            title: "The issuer does not answer a valid OpenID discovery document",
            status: 400,
            errors: [{field: "issuer", code: "KAGI-0026", message: "the OIDC discovery names another issuer"}],
          },
        };
      }
      return answerSSO(method, path);
    });
    renderAt("/?settings=security", buildMe(ssoOperations));
    const {user, dialog} = await openNewProvider();
    await user.type(within(dialog).getByLabelText("Name"), "corp");
    await user.type(within(dialog).getByLabelText("Issuer"), "https://idp.example.com");
    await user.type(within(dialog).getByLabelText("Client ID"), "c");
    await user.type(within(dialog).getByLabelText("Client secret"), "s");
    await user.click(within(dialog).getByRole("button", {name: "Save"}));
    await waitFor(() =>
      expect(within(dialog).getByLabelText("Issuer").closest("[data-invalid]")).toHaveTextContent(
        "the OIDC discovery names another issuer",
      ),
    );
    expect(
      within(dialog).queryByText("The issuer does not answer a valid OpenID discovery document"),
    ).not.toBeInTheDocument();
  });
});

const domainOperations = [
  "kagi.listIdentityDomains",
  "kagi.claimIdentityDomain",
  "kagi.verifyIdentityDomain",
  "kagi.deleteIdentityDomain",
];

const acmeDomain = {
  domain: "acme.com",
  status: "pending",
  txt_name: "_kumi-challenge.acme.com",
  txt_value: "kumi-verify=0123456789abcdef0123456789abcdef",
  created_at: "2026-12-18T12:00:00Z",
};

describe("the connections", () => {
  const operations = ["kagi.listConnections", "kagi.createConnection", "kagi.deleteConnection"];
  const kura = {
    service: "kura",
    name: "Kura",
    status: "available",
    scopes: ["mamori:decisions:write"],
    audiences: ["mamori"],
  };

  function stubConnections(connections: object[]) {
    let data = connections;
    return stubFetch(({method, path}) => {
      if (path === "/api/kagi/v1/connections") return {body: {data}};
      if (path === "/api/kagi/v1/connections/kura" && method === "PUT") {
        data = [{...kura, status: "active", client_id: "t.kura-connection", created_at: "2026-12-24T10:00:00Z"}];
        return {body: data[0]};
      }
      if (path === "/api/kagi/v1/connections/kura" && method === "DELETE") {
        data = [kura];
        return {status: 204};
      }
      return answerSecurity(method, path);
    });
  }

  it("connects a service after showing its access, and warns what stops before disconnecting", async () => {
    const calls = stubConnections([kura]);
    renderAt("/?settings=security", buildMe(operations));
    const card = await screen.findByRole("region", {name: "Kura"});
    expect(card).toHaveTextContent("Not connected");
    expect(card).toHaveTextContent("mamori:decisions:write");
    expect(screen.getByText(/the IP allowlist does not apply to it/)).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(within(card).getByRole("button", {name: "Connect"}));
    let dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("only this access: mamori:decisions:write");
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
    await user.click(within(dialog).getByRole("button", {name: "Connect"}));

    await user.click(await within(card).findByRole("button", {name: "Disconnect"}));
    dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Turn off transaction control in your ledgers first");
    expect(dialog).toHaveTextContent("can last about 5 minutes");
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    await user.click(within(dialog).getByRole("button", {name: "Disconnect"}));
    expect(await within(card).findByText("Not connected")).toBeInTheDocument();
  });

  it("offers nothing to who only reads", async () => {
    stubConnections([kura]);
    renderAt("/?settings=security", buildMe(["kagi.listConnections"]));
    const card = await screen.findByRole("region", {name: "Kura"});
    expect(within(card).queryByRole("button")).not.toBeInTheDocument();
  });

  it("only takes out a service that left the installation", async () => {
    stubConnections([
      {...kura, status: "disabled", client_id: "t.kura-connection", created_at: "2026-12-24T10:00:00Z"},
    ]);
    renderAt("/?settings=security", buildMe(operations));
    const card = await screen.findByRole("region", {name: "Kura"});
    expect(card).toHaveTextContent("no longer part of the installation");
    expect(within(card).getByRole("button", {name: "Disconnect"})).toBeInTheDocument();
    expect(within(card).queryByRole("button", {name: "Connect"})).not.toBeInTheDocument();
  });

  it("says when the installation has no service to connect", async () => {
    stubConnections([]);
    renderAt("/?settings=security", buildMe(operations));
    expect(await screen.findByText("No service to connect")).toBeInTheDocument();
  });
});

describe("the email domains", () => {
  it("claims a domain, gives its TXT record to copy and verifies it once the record is there", async () => {
    let domains: (typeof acmeDomain)[] = [];
    let published = false;
    const calls = stubFetch(({method, path}) => {
      if (path === "/api/kagi/v1/identity-domains" && method === "GET") return {body: {data: domains}};
      if (path === "/api/kagi/v1/identity-domains" && method === "POST") {
        domains = [acmeDomain];
        return {status: 201, body: acmeDomain};
      }
      if (path === "/api/kagi/v1/identity-domains/acme.com/verify" && method === "POST") {
        if (!published) {
          return {
            status: 409,
            body: {code: "KAGI-0042", title: "The domain does not answer the TXT record of its challenge", status: 409},
          };
        }
        domains = [{...acmeDomain, status: "verified"}];
        return {body: domains[0]};
      }
      return answerSecurity(method, path);
    });
    renderAt("/?settings=security", buildMe(domainOperations));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", {name: "Domains"}));
    expect(await screen.findByText("No domain yet")).toBeInTheDocument();

    await user.click(screen.getByRole("button", {name: "Add domain"}));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", {name: "Add domain"}));
    expect(await within(dialog).findByText("Required")).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Domain"), "Acme.com");
    await user.click(within(dialog).getByRole("button", {name: "Add domain"}));
    await waitFor(() => expect(screen.queryByRole("dialog", {name: "Add domain"})).not.toBeInTheDocument());
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({domain: "Acme.com"});

    const table = await screen.findByRole("table");
    expect(await within(table).findByText("Pending")).toBeInTheDocument();
    expect(within(table).getByText("_kumi-challenge.acme.com")).toBeInTheDocument();
    await user.click(within(table).getByRole("button", {name: "Copy Value"}));
    expect(await navigator.clipboard.readText()).toBe(acmeDomain.txt_value);

    await user.click(within(table).getByRole("button", {name: "Verify now"}));
    expect(await screen.findByText(/The TXT record is not in the domain's DNS yet/)).toBeInTheDocument();
    published = true;
    await user.click(within(table).getByRole("button", {name: "Verify now"}));
    expect(await within(table).findByText("Verified")).toBeInTheDocument();
    expect(within(table).queryByRole("button", {name: "Verify now"})).not.toBeInTheDocument();
  });

  it("only lists the domains without the write operation", async () => {
    stubFetch(({method, path}) => {
      if (path === "/api/kagi/v1/identity-domains" && method === "GET") return {body: {data: [acmeDomain]}};
      return answerSecurity(method, path);
    });
    renderAt("/?settings=security", buildMe(["kagi.listIdentityDomains"]));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", {name: "Domains"}));
    expect(await screen.findByText("acme.com")).toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Add domain"})).not.toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Verify now"})).not.toBeInTheDocument();
  });
});

describe("the SSO policy", () => {
  const policyOperations = [
    "kagi.getSignInPolicy",
    "kagi.updateSignInPolicy",
    "kagi.listUsers",
    "kagi.updateUserBreakGlass",
  ];
  const root = {
    user_id: "u-root",
    username: "root",
    display_name: "Root",
    email: "root@acme.test",
    enabled: true,
    locked: false,
    mfa_enrolled: true,
    federated: false,
    break_glass: false,
    profiles: ["tenant-admin"],
    scopes: [],
    effective_scopes: [],
    created_at: "2026-12-01T10:00:00Z",
  };

  it("says how many passwords requiring SSO clears and shows Kagi's refusal in the console's words", async () => {
    let people = [root];
    const calls = stubFetch(({method, path}) => {
      if (path === "/api/kagi/v1/sign-in-policy" && method === "GET")
        return {
          body: {
            sso: "optional",
            break_glass: people.filter((p) => p.break_glass).map((p) => p.user_id),
            passwords_to_clear: 3,
          },
        };
      if (path === "/api/kagi/v1/sign-in-policy" && method === "PUT") {
        if (!people.some((p) => p.break_glass))
          return {status: 409, body: {code: "KAGI-0045", title: "SSO policy locked", status: 409}};
        return {body: {sso: "required", break_glass: ["u-root"], passwords_to_clear: 2}};
      }
      if (path.startsWith("/api/kagi/v1/users") && method === "GET")
        return {body: {data: people, page: {has_more: false}}};
      if (path === "/api/kagi/v1/users/u-root/break-glass" && method === "PUT") {
        people = [{...root, break_glass: true}];
        return {body: people[0]};
      }
      return answerSecurity(method, path);
    });
    renderAt("/?settings=security", buildMe(policyOperations));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", {name: "SSO policy"}));
    expect(await screen.findByText("Optional: people may also sign in with a password")).toBeInTheDocument();

    await user.click(screen.getByRole("button", {name: "Require single sign-on"}));
    const dialog = await screen.findByRole("alertdialog", {name: "Require single sign-on?"});
    expect(dialog).toHaveTextContent("Saving makes 3 passwords unusable");
    await user.click(within(dialog).getByRole("button", {name: "Require single sign-on"}));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "SSO can be required only with a provider on the console",
    );
    await user.click(within(dialog).getByRole("button", {name: "Cancel"}));

    await user.click(await screen.findByRole("switch", {name: "Emergency access of root"}));
    expect(await screen.findByText("root is an emergency access")).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "Require single sign-on"}));
    const again = await screen.findByRole("alertdialog", {name: "Require single sign-on?"});
    await user.click(within(again).getByRole("button", {name: "Require single sign-on"}));
    expect(await screen.findByText("Required for everyone")).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "PUT").map((c) => [c.path, c.body])).toEqual([
      ["/api/kagi/v1/sign-in-policy", {sso: "required"}],
      ["/api/kagi/v1/users/u-root/break-glass", {break_glass: true}],
      ["/api/kagi/v1/sign-in-policy", {sso: "required"}],
    ]);
  });
});

describe("the system settings", () => {
  it("saves the tenant's time zone", async () => {
    const calls = stubFetch(({method, path}) => {
      if (path === "/api/kagi/v1/system-settings" && method === "GET") return {body: {time_zone: "America/Sao_Paulo"}};
      if (path === "/api/kagi/v1/system-settings" && method === "PUT") return {body: {time_zone: "UTC"}};
      return undefined;
    });
    renderAt("/settings/system", buildMe(["kagi.getSystemSettings", "kagi.updateSystemSettings"]));
    const user = userEvent.setup();
    expect(await screen.findByRole("button", {name: "Time zone"})).toHaveTextContent("America/Sao_Paulo");
    await user.click(screen.getByRole("button", {name: "Time zone"}));
    await user.type(screen.getByPlaceholderText("Search a zone"), "UTC");
    await user.click(await screen.findByRole("option", {name: "UTC"}));
    await user.click(screen.getByRole("button", {name: "Save"}));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({time_zone: "UTC"});
  });
});

describe("the brand", () => {
  const logo = {version: "abc123", content_type: "image/png" as const, width: 64, height: 32};

  it("uploads a logo and shows the one Kagi keeps", async () => {
    let branding: Record<string, unknown> = {display_name: "Acme", logo_upload: true};
    const calls = stubFetch(({method, path}) => {
      if (path === "/api/kagi/v1/branding/logo/light" && method === "PUT") {
        branding = {...branding, logo};
        return {body: branding};
      }
      return path === "/api/kagi/v1/branding" ? {body: branding} : undefined;
    });
    renderAt("/org/brand", buildMe(["kagi.getBranding", "kagi.updateBranding", "kagi.replaceBrandingLogo"]));
    const user = userEvent.setup();
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "logo.png", {type: "image/png"});
    await user.upload(await screen.findByLabelText("Logo for a light background"), file);
    expect(await screen.findByRole("img", {name: "Logo for a light background"})).toHaveAttribute(
      "src",
      expect.stringMatching(/^data:image\/png;base64,/),
    );
    await user.click(screen.getByRole("button", {name: "Upload"}));
    await waitFor(() =>
      expect(screen.getByRole("img", {name: "Logo for a light background"})).toHaveAttribute(
        "src",
        "/api/kagi/v1/branding/logo/light?v=abc123",
      ),
    );
    const put = calls.find((c) => c.method === "PUT");
    expect(put?.headers.get("Content-Type")).toBe("image/png");
    expect(screen.getByText("64×32 pixels")).toBeInTheDocument();
  });

  it("refuses a file Kagi would refuse and shows what Kagi says", async () => {
    stubFetch(({method, path}) => {
      if (path === "/api/kagi/v1/branding/logo/dark" && method === "PUT") {
        return {
          status: 400,
          body: {code: "KAGI-0030", title: "The logo must be from 32x32 to 1024x1024 pixels", status: 400},
        };
      }
      return path === "/api/kagi/v1/branding" ? {body: {logo_upload: true}} : undefined;
    });
    renderAt("/org/brand", buildMe(["kagi.getBranding", "kagi.updateBranding", "kagi.replaceBrandingLogo"]));
    const user = userEvent.setup({applyAccept: false});
    const input = await screen.findByLabelText("Logo for a dark background");
    await user.upload(input, new File(["<svg/>"], "logo.svg", {type: "image/svg+xml"}));
    expect(screen.getByText("Use a PNG, JPEG or WebP image")).toBeInTheDocument();
    await user.upload(input, new File([new Uint8Array(600 * 1024)], "big.png", {type: "image/png"}));
    expect(screen.getByText("The file is larger than 512 KiB")).toBeInTheDocument();
    await user.upload(input, new File([new Uint8Array(8)], "tiny.png", {type: "image/png"}));
    await user.click(await screen.findByRole("button", {name: "Upload"}));
    expect(await screen.findByText("The logo must be from 32x32 to 1024x1024 pixels")).toBeInTheDocument();
  });

  it("removes a logo", async () => {
    let branding: Record<string, unknown> = {logo_upload: true, logo};
    const calls = stubFetch(({method, path}) => {
      if (path === "/api/kagi/v1/branding/logo/light" && method === "DELETE") {
        branding = {logo_upload: true};
        return {status: 204};
      }
      return path === "/api/kagi/v1/branding" ? {body: branding} : undefined;
    });
    renderAt(
      "/org/brand",
      buildMe(["kagi.getBranding", "kagi.updateBranding", "kagi.replaceBrandingLogo", "kagi.deleteBrandingLogo"]),
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Remove"}));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
    expect(await screen.findAllByText("No logo")).toHaveLength(2);
  });

  it("says when the installation keeps no logos", async () => {
    stubFetch(({path}) =>
      path === "/api/kagi/v1/branding" ? {body: {display_name: "Acme", logo_upload: false}} : undefined,
    );
    renderAt("/org/brand", buildMe(["kagi.getBranding", "kagi.updateBranding", "kagi.replaceBrandingLogo"]));
    expect(await screen.findByText(/no storage for logos/)).toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Choose a file"})).not.toBeInTheDocument();
  });

  it("saves the name with the rest of the brand Kagi keeps", async () => {
    const calls = stubFetch(({method, path}) =>
      path === "/api/kagi/v1/branding"
        ? {
            body:
              method === "PUT"
                ? {display_name: "Acme Bank", logo_upload: true}
                : {display_name: "Acme", logo_upload: true, logo, primary_color: "#112233"},
          }
        : undefined,
    );
    renderAt("/org/brand", buildMe(["kagi.getBranding", "kagi.updateBranding"]));
    const user = userEvent.setup();
    const name = await screen.findByLabelText("Display name");
    await user.clear(name);
    await user.type(name, "Acme Bank");
    await user.click(screen.getByRole("button", {name: "Save"}));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({display_name: "Acme Bank", primary_color: "#112233"});
  });
});

describe("the audit retention", () => {
  it("moved from the audit menu into the settings", async () => {
    stubFetch(({path}) =>
      path === "/api/kiroku/kiroku/v1/settings"
        ? {body: {access_reads: "sensitive", change_hot_days: 395, access_hot_days: 90, archive_years: 5, version: 1}}
        : undefined,
    );
    const {router} = renderAt("/audit/settings", buildMe(["kiroku.getSettings", "kiroku.listEntries"]));
    const dialog = await screen.findByRole("dialog", {name: "Settings"});
    expect(await within(dialog).findByLabelText("Days changes stay searchable")).toHaveValue(395);
    expect(router.state.location.pathname).toBe("/audit");
    expect(screen.queryByRole("link", {name: "Audit retention"})).not.toBeInTheDocument();
  });
});
