import {afterEach, describe, expect, it, vi} from "vitest";
import {screen, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch, TENANT} from "@/test/render";

const ownPath = "/api/kanri/kanri/v1/tenant/licenses";
const customer = ["kanri.getOwnTenant", "kanri.listOwnLicenses", "kanri.getOwnLicensePackage"];

function buildLicense(overrides = {}) {
  return {
    id: "0199dddd-0000-7000-8000-000000000001",
    tenant_id: TENANT,
    kid: "license-signing-v1",
    origin: "registered",
    products: ["kura"],
    registry_sha256: "ab",
    not_before: "2026-01-10T00:00:00Z",
    expires_at: "2027-01-31T00:00:00Z",
    contract_ends_on: "2027-01-01",
    matches_contract: true,
    state: "expiring",
    superseded_by: null,
    cancelled_at: null,
    created_at: "2026-01-10T00:00:00Z",
    ...overrides,
  };
}

const installed = {
  license_id: "0199dddd-0000-7000-8000-000000000001",
  products: ["kura"],
  not_before: "2026-01-10T00:00:00Z",
  expires_at: "2027-01-31T00:00:00Z",
  days_remaining: 40,
  state: "active",
  registry_matches: true,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the licenses of a customer with its own installation", () => {
  it("shows the current license, how to install it and the earlier ones", async () => {
    const earlier = buildLicense({id: "0199dddd-0000-7000-8000-000000000000", state: "superseded"});
    stubFetch(({path}) => (path === ownPath ? {body: {licenses: [buildLicense(), earlier]}} : undefined));
    renderAt("/licenses", buildMe(customer, {tenant_kind: "byoc"}));
    const current = await screen.findByTestId("current-license");
    expect(within(current).getByText("Expires soon")).toHaveAttribute("data-tone", "warning");
    expect(within(current).getByText(/Transactions keep working/)).toBeInTheDocument();
    expect(screen.getByText(/they only work together/)).toBeInTheDocument();
    expect(within(screen.getByRole("table", {name: "Earlier licenses"})).getByText("Replaced")).toBeInTheDocument();
  });

  it("downloads the package under the name the server gives it", async () => {
    stubFetch(({path}) => {
      if (path === ownPath) return {body: {licenses: [buildLicense()]}};
      if (path.endsWith("/package")) {
        return {
          body: {},
          headers: {"Content-Type": "application/zip", "Content-Disposition": 'attachment; filename="license-1.zip"'},
        };
      }
      return undefined;
    });
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function record(this: HTMLAnchorElement) {
      names.push(this.download);
    });
    URL.createObjectURL = vi.fn<() => string>(() => "blob:package");
    URL.revokeObjectURL = vi.fn<(url: string) => void>();
    renderAt("/licenses", buildMe(customer, {tenant_kind: "byoc"}));
    await userEvent.setup().click(await screen.findByRole("button", {name: "Download package"}));
    await vi.waitFor(() => expect(names).toEqual(["license-1.zip"]));
    vi.restoreAllMocks();
  });

  it("asks for a new license when the contract changed after it", async () => {
    stubFetch(({path}) =>
      path === ownPath ? {body: {licenses: [buildLicense({matches_contract: false})]}} : undefined,
    );
    renderAt("/licenses", buildMe(customer, {tenant_kind: "byoc"}));
    expect(await screen.findByText(/Your contract changed after this license was issued/)).toBeInTheDocument();
  });

  it("warns on the overview when the license is about to expire", async () => {
    stubFetch(({path}) => (path === ownPath ? {body: {licenses: [buildLicense()]}} : undefined));
    renderAt("/", buildMe(customer, {tenant_kind: "byoc"}));
    const notice = await screen.findByTestId("license-notice");
    expect(notice).toHaveTextContent(/Your license expires on/);
    expect(within(notice).getByRole("link", {name: "See licenses"})).toHaveAttribute("href", "/licenses");
  });

  it("never asks for a license in the cloud", async () => {
    const calls = stubFetch(() => undefined);
    renderAt("/", buildMe(customer));
    expect(await screen.findByRole("navigation", {name: "Main"})).toBeInTheDocument();
    expect(screen.queryByRole("link", {name: "Licenses"})).not.toBeInTheDocument();
    expect(calls.filter((call) => call.path === ownPath)).toHaveLength(0);
  });
});

describe("the license in the console of an installation", () => {
  const me = buildMe(["kura.getLicense"], {own_installation: true});

  it("reads it from the installation alone", async () => {
    const calls = stubFetch(({path}) => (path === "/api/kura/kura/v1/license" ? {body: installed} : undefined));
    renderAt("/license", me);
    const card = await screen.findByTestId("installed-license");
    expect(within(card).getByText("Active")).toHaveAttribute("data-tone", "success");
    expect(calls.filter((call) => call.path.startsWith("/api/kanri"))).toHaveLength(0);
  });

  it("warns when the two files are not from the same package", async () => {
    stubFetch(() => ({body: {...installed, registry_matches: false}}));
    renderAt("/license", me);
    expect(await screen.findByText(/are not from the same package/)).toBeInTheDocument();
  });

  it("says when no license is installed", async () => {
    stubFetch(({path}) =>
      path === "/api/kura/kura/v1/license"
        ? {status: 404, body: {code: "KUMI-0005", title: "Not found", status: 404}}
        : undefined,
    );
    renderAt("/license", me);
    expect(await screen.findByText("No license installed")).toBeInTheDocument();
  });
});
