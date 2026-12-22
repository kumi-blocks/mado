import {afterEach, describe, expect, it, vi} from "vitest";
import {screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch} from "@/test/render";

const readOnly = ["kanri.getOwnTenant"];
const admin = [...readOnly, "kanri.switchExtension"];
const tenantPath = "/api/kanri/kanri/v1/tenant";

function buildExtension(name: string, overrides = {}) {
  return {
    name,
    enabled: true,
    desired: true,
    effective_at: null,
    always_on: false,
    resource_limits: name === "nagare" ? {webhooks: 25} : {},
    ...overrides,
  };
}

function buildTenant(overrides: {kind?: string; kiroku?: object; nagare?: object; status?: string} = {}) {
  return {
    id: "0199aaaa-0000-7000-8000-000000000001",
    name: "Acme",
    kind: overrides.kind ?? "saas",
    contract_ends_on: null,
    status: overrides.status ?? "active",
    version: 3,
    overrides: {},
    products: {},
    extensions: {
      kiroku: buildExtension("kiroku", overrides.kiroku),
      nagare: buildExtension("nagare", overrides.nagare),
    },
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
  };
}

function stubTenant(tenant: object) {
  return stubFetch(({method, path}) => {
    if (method === "PUT") return {body: buildExtension("kiroku", {desired: false})};
    return path === tenantPath ? {body: tenant} : undefined;
  });
}

function buildSwitch(name: string, enabled: boolean) {
  return {name, installed: true, enabled, always_on: false};
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

describe("the extensions page", () => {
  it("shows what is on, its limits and a change on its way", async () => {
    const effectiveAt = new Date(Date.now() + 90_000).toISOString();
    stubTenant(buildTenant({nagare: {enabled: false, effective_at: effectiveAt}}));
    renderAt("/extensions", buildMe(admin));
    const kiroku = await screen.findByTestId("extension-kiroku");
    expect(within(kiroku).getByText("On")).toHaveAttribute("data-tone", "success");
    expect(within(kiroku).getByRole("button", {name: "Turn off Kiroku"})).toBeInTheDocument();
    const nagare = screen.getByTestId("extension-nagare");
    expect(within(nagare).getByText("Off")).toHaveAttribute("data-tone", "neutral");
    expect(within(nagare).getByText("25")).toBeInTheDocument();
    expect(within(nagare).getByRole("alert")).toHaveTextContent(/Turns on at \d/);
  });

  it("says what stops before turning Kiroku off, and sends the reason with its key", async () => {
    const calls = stubTenant(buildTenant());
    renderAt("/extensions", buildMe(admin));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Turn off Kiroku"}));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/never recovered/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Kumi's operators do in your organization is still recorded/)).toBeInTheDocument();
    expect(within(dialog).getByText(/read, verify and export the existing trail/)).toBeInTheDocument();
    expect(within(dialog).getByText(/check your legal duty/)).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", {name: "Turn off Kiroku"}));
    expect(within(dialog).getByText("Required")).toBeInTheDocument();
    expect(calls.some((call) => call.method === "PUT")).toBe(false);

    await user.type(within(dialog).getByLabelText("Reason"), "Another tool records it");
    await user.click(within(dialog).getByRole("button", {name: "Turn off Kiroku"}));
    expect(await screen.findByText("Kiroku turns off in 2 minutes")).toBeInTheDocument();
    const change = calls.find((call) => call.method === "PUT");
    expect(change?.path).toBe(`${tenantPath}/extensions/kiroku`);
    expect(change?.body).toEqual({enabled: false, reason: "Another tool records it"});
    expect(change?.headers.get("Idempotency-Key")).toMatch(/^[0-9a-f-]{36}$/);
    await waitFor(() => expect(calls.filter((call) => call.path === tenantPath).length).toBeGreaterThan(1));
  });

  it("says what is missing while every extension of a new customer is off, and offers to turn each one on", async () => {
    const off = {enabled: false, desired: false};
    const calls = stubTenant(buildTenant({kiroku: off, nagare: off}));
    renderAt("/extensions", buildMe(admin));
    const kiroku = await screen.findByTestId("extension-kiroku");
    expect(within(kiroku).getByText(/is not recorded while it is off/)).toBeInTheDocument();
    expect(within(screen.getByTestId("extension-nagare")).getByText(/No webhooks are sent/)).toBeInTheDocument();
    expect(screen.getByRole("button", {name: "Turn on Nagare"})).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(within(kiroku).getByRole("button", {name: "Turn on Kiroku"}));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Reason"), "We need the trail");
    await user.click(within(dialog).getByRole("button", {name: "Turn on Kiroku"}));
    await waitFor(() =>
      expect(calls.find((call) => call.method === "PUT")?.body).toEqual({enabled: true, reason: "We need the trail"}),
    );
  });

  it("shows and turns off an extension the console has no words for", async () => {
    const tenant = buildTenant();
    stubTenant({...tenant, extensions: {...tenant.extensions, tsuchi: buildExtension("tsuchi")}});
    renderAt("/extensions", buildMe(admin));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Turn off tsuchi"}));
    expect(within(await screen.findByRole("dialog")).getByText(/It stops 2 minutes after you confirm/)).toBeVisible();
  });

  it("asks for a recent second factor and brings the reason back", async () => {
    stubFetch(({method, path}) => {
      if (method === "PUT") {
        return {
          status: 401,
          body: {code: "MADO-0001", title: "Second factor required", status: 401},
          headers: {"WWW-Authenticate": 'Session error="insufficient_user_authentication", max_age=600'},
        };
      }
      return path === tenantPath ? {body: buildTenant()} : undefined;
    });
    const assign = vi.fn<(url: string) => void>();
    vi.stubGlobal("location", {origin: window.location.origin, pathname: "/extensions", search: "", assign});
    const {unmount} = renderAt("/extensions", buildMe(admin));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Turn off Nagare"}));
    await user.type(screen.getByLabelText("Reason"), "Not used");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", {name: "Turn off Nagare"}));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith("/sign-in?return_to=%2Fextensions&step_up=true&max_age=600"),
    );
    unmount();

    renderAt("/extensions", buildMe(admin));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Reason")).toHaveValue("Not used");
    expect(within(dialog).getByText(/Nothing was sent yet/)).toBeInTheDocument();
  });

  it("is read only without the scope", async () => {
    stubTenant(buildTenant());
    renderAt("/extensions", buildMe(readOnly));
    expect(await screen.findByText(/can see the extensions but not turn them on or off/)).toBeInTheDocument();
    expect(screen.queryByRole("button", {name: /Turn off/})).not.toBeInTheDocument();
  });

  it("has nothing to turn for a customer that runs its own installation", async () => {
    stubTenant(buildTenant({kind: "byoc", kiroku: {always_on: true}, nagare: {always_on: true}}));
    renderAt("/extensions", buildMe(admin, {tenant_kind: "byoc"}));
    expect(await screen.findAllByText("Always on")).toHaveLength(2);
    expect(screen.queryByRole("button", {name: /Turn/})).not.toBeInTheDocument();
  });

  it("shows what is installed in the console of an installation, without asking Kumi", async () => {
    const calls = stubFetch(() => undefined);
    renderAt(
      "/extensions",
      buildMe(["kiroku.listEntries"], {
        own_installation: true,
        extensions: [
          {name: "nagare", installed: false, enabled: true, always_on: true},
          {name: "kiroku", installed: true, enabled: true, always_on: true},
        ],
      }),
    );
    expect(within(await screen.findByTestId("extension-kiroku")).getByText("Installed")).toBeInTheDocument();
    expect(within(screen.getByTestId("extension-nagare")).getByText("Not installed")).toBeInTheDocument();
    expect(calls.filter((call) => call.path.startsWith("/api/kanri"))).toHaveLength(0);
  });
});

describe("the pages of an extension that is off", () => {
  it("tells on the overview that Kiroku is off, with a link to the extensions", async () => {
    stubFetch(({path}) => (path.startsWith("/api/kiroku/") ? {body: {data: [], page: {has_more: false}}} : undefined));
    const operations = ["kiroku.listEntries", ...readOnly];
    renderAt("/", buildMe(operations, {extensions: [buildSwitch("kiroku", false)]}));
    expect(await screen.findByText(/what your people and apps do is not recorded/)).toBeInTheDocument();
    expect(screen.getByRole("link", {name: "See extensions"})).toHaveAttribute("href", "/extensions");
  });

  it("says Nagare is off and links to the extensions, without calling it", async () => {
    const calls = stubFetch(() => undefined);
    renderAt(
      "/events",
      buildMe(["nagare.listSubscriptions", ...readOnly], {extensions: [buildSwitch("nagare", false)]}),
    );
    expect(await screen.findByText("Nagare is off")).toBeInTheDocument();
    expect(screen.getByRole("button", {name: "See extensions"})).toHaveAttribute("href", "/extensions");
    expect(calls.filter((call) => call.path.startsWith("/api/nagare"))).toHaveLength(0);
  });

  it("keeps the audit trail readable while Kiroku is off", async () => {
    const calls = stubFetch(({path}) =>
      path.startsWith("/api/kiroku/") ? {body: {data: [], page: {has_more: false}}} : undefined,
    );
    renderAt("/audit", buildMe(["kiroku.listEntries", ...readOnly], {extensions: [buildSwitch("kiroku", false)]}));
    expect(await screen.findByText(/Kiroku is off/)).toBeInTheDocument();
    await waitFor(() => expect(calls.some((call) => call.path.startsWith("/api/kiroku/"))).toBe(true));
  });
});
