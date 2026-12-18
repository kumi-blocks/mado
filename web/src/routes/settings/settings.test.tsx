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

afterEach(() => {
  vi.unstubAllGlobals();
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
        {name: "directory_id", required: false, secret: false},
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

describe("the system settings", () => {
  it("is open to everyone and shows the tenant's time zone", async () => {
    stubFetch(() => undefined);
    renderAt("/?settings=system", buildMe([], {time_zone: "America/Sao_Paulo"}));
    const dialog = await screen.findByRole("dialog", {name: "Settings"});
    expect(await within(dialog).findByText("America/Sao_Paulo")).toBeInTheDocument();
    const sections = within(dialog).getByRole("navigation", {name: "Settings sections"});
    expect(within(sections).getByRole("button", {name: "System"})).toHaveAttribute("aria-current", "page");
  });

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
  it("shows the customer's name and logo in the console", async () => {
    stubFetch(() => undefined);
    renderAt("/", buildMe([], {brand: {display_name: "Acme Bank"}}));
    expect(await screen.findByText("Acme Bank")).toBeInTheDocument();
  });

  it("refuses a logo that is not served over https", async () => {
    stubFetch(({path}) => (path === "/api/kagi/v1/branding" ? {body: {display_name: "Acme"}} : undefined));
    const {router} = renderAt("/org/brand", buildMe(["kagi.getBranding", "kagi.updateBranding"]));
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Logo URL"), "http://acme.test/logo.png");
    expect(screen.getByText("Use an https address")).toBeInTheDocument();
    expect(screen.getByRole("button", {name: "Save"})).toBeDisabled();
    expect(router.state.location.search).toEqual({settings: "brand"});
  });
});

describe("the products", () => {
  it("lists the contract read only", async () => {
    stubFetch(() => undefined);
    renderAt(
      "/settings/products",
      buildMe([], {products: [{name: "kura", installed: true, contracted: true, usage_blocked: false}]}),
    );
    const dialog = await screen.findByRole("dialog", {name: "Settings"});
    const row = (await within(dialog).findByText("kura")).closest("tr");
    expect(row).toHaveTextContent("Contracted");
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
