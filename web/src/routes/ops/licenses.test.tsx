import {afterEach, describe, expect, it, vi} from "vitest";
import {screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch} from "@/test/render";

const customer = "0199bbbb-0000-7000-8000-000000000002";
const tenantPath = `/api/kanri/kanri/v1/tenants/${customer}`;

const reader = ["kanri.listTenants", "kanri.getTenant", "kanri.listLicenses", "kanri.listTenantLicenses"];
const issuer = [
  ...reader,
  "kanri.getLicenseDraft",
  "kanri.registerLicense",
  "kanri.cancelLicense",
  "kanri.getLicensePackage",
];

function buildTenant(kind: string) {
  return {
    id: customer,
    name: "Acme",
    kind,
    contract_ends_on: kind === "byoc" ? "2027-06-30" : null,
    status: "active",
    version: 3,
    plan: {id: "starter", version: 2},
    overrides: {},
    products: {},
    extensions: {},
    identity: {desired_version: 1, applied_version: 1, attempts: 0},
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
  };
}

const license = {
  id: "0199dddd-0000-7000-8000-000000000001",
  tenant_id: customer,
  kid: "license-signing-v1",
  origin: "registered",
  products: ["kura"],
  registry_sha256: "ab",
  not_before: "2026-01-10T00:00:00Z",
  expires_at: "2027-01-31T00:00:00Z",
  contract_ends_on: "2027-01-01",
  matches_contract: false,
  state: "expiring",
  superseded_by: null,
  cancelled_at: null,
  cancel_reason: null,
  created_at: "2026-01-10T00:00:00Z",
  created_by: "operator-1",
  reason: "First installation",
};

function stubTenant({kind = "byoc", licenses = [license]}: {kind?: string; licenses?: object[]} = {}) {
  return stubFetch(({method, path}) => {
    if (method === "POST") return {status: path.endsWith("/cancel") ? 200 : 201, body: license};
    if (path === tenantPath) return {body: buildTenant(kind)};
    if (path === `${tenantPath}/licenses`) return {body: {licenses}};
    if (path.startsWith("/api/kanri/kanri/v1/licenses")) return {body: {licenses}};
    if (path.startsWith("/api/kanri/kanri/v1/tenants?")) return {body: {tenants: [buildTenant(kind)]}};
    return undefined;
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

describe("the licenses of a tenant", () => {
  it("registers the signed file with a reason and a key", async () => {
    const calls = stubTenant({licenses: []});
    renderAt(`/ops/tenants/${customer}`, buildMe(issuer, {area: "platform"}));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Issue license"}));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", {name: "Download draft"})).toBeInTheDocument();
    expect(within(dialog).getByText(/kumi-license sign/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", {name: "Register license"}));
    expect(within(dialog).getAllByText("Required")).toHaveLength(2);
    expect(calls.some((call) => call.method === "POST")).toBe(false);

    await user.upload(within(dialog).getByLabelText("Choose file"), new File(["a.b.c\n"], "license.jwt"));
    await waitFor(() => expect(within(dialog).getByLabelText("license.jwt")).toHaveValue("a.b.c"));
    await user.type(within(dialog).getByLabelText("Reason"), "First installation");
    await user.click(within(dialog).getByRole("button", {name: "Register license"}));
    expect(await screen.findByText("License registered")).toBeInTheDocument();
    const register = calls.find((call) => call.method === "POST");
    expect(register?.path).toBe(`${tenantPath}/licenses/register`);
    expect(register?.body).toEqual({token: "a.b.c", reason: "First installation"});
    expect(register?.headers.get("Idempotency-Key")).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("says that a cancelled license keeps working where it is installed", async () => {
    const calls = stubTenant();
    renderAt(`/ops/tenants/${customer}`, buildMe(issuer, {area: "platform"}));
    expect(await screen.findByText(/The contract changed after the current license was issued/)).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", {name: "Cancel license"}));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/keeps working until .*: a license cannot be revoked/)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Reason"), "Wrong plan");
    await user.click(within(dialog).getByRole("button", {name: "Cancel license"}));
    await waitFor(() =>
      expect(calls.find((call) => call.method === "POST")?.path).toBe(`${tenantPath}/licenses/${license.id}/cancel`),
    );
  });

  it("offers nothing to issue or cancel to an operator who only reads", async () => {
    stubTenant();
    renderAt(`/ops/tenants/${customer}`, buildMe(reader, {area: "platform"}));
    expect(await screen.findByText(license.id)).toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Issue license"})).not.toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Cancel license"})).not.toBeInTheDocument();
  });

  it("has no licenses for a tenant in Kumi's cloud", async () => {
    const calls = stubTenant({kind: "saas"});
    renderAt(`/ops/tenants/${customer}`, buildMe(issuer, {area: "platform"}));
    expect(await screen.findByRole("heading", {name: "Acme"})).toBeInTheDocument();
    expect(calls.filter((call) => call.path.endsWith("/licenses"))).toHaveLength(0);
  });
});

describe("the licenses about to expire", () => {
  it("lists them with the tenant and links to it", async () => {
    stubTenant();
    renderAt("/ops/licenses", buildMe(reader, {area: "platform"}));
    const table = await screen.findByRole("table", {name: "Licenses"});
    expect(await within(table).findByRole("link", {name: "Acme"})).toHaveAttribute("href", `/ops/tenants/${customer}`);
    expect(within(table).getByText("Contract changed")).toBeInTheDocument();
  });

  it("warns the operator on the overview", async () => {
    stubTenant();
    renderAt("/", buildMe(reader, {area: "platform"}));
    const notice = await screen.findByTestId("license-notice");
    expect(notice).toHaveTextContent("1 license expires within 60 days.");
    expect(within(notice).getByRole("link", {name: "See licenses"})).toHaveAttribute("href", "/ops/licenses");
  });
});
