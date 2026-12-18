import {afterEach, describe, expect, it, vi} from "vitest";
import {screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch} from "@/test/render";

const customer = "0199bbbb-0000-7000-8000-000000000002";

const tenant = {
  id: customer,
  name: "Acme",
  status: "active",
  version: 3,
  plan: {id: "starter", version: 2},
  overrides: {},
  products: {},
  identity: {desired_version: 1, applied_version: 1, attempts: 0},
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
};

const record = {
  tenant_id: customer,
  status: "active",
  status_reason: null,
  plan: {id: "starter", version: 2},
  products: {kura: {rate: {rps: 50, burst: 100}, resource_limits: {}, usage_blocked: false}, kiroku: {}},
  version: 3,
  updated_at: "2026-12-01T10:00:00Z",
};

const operations = ["kanri.listTenants", "kanri.getRegistryFile", "kanri.republishRegistry"];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the registry", () => {
  it("asks for a tenant, then shows its registry file", async () => {
    stubFetch(({path}) => {
      if (path.startsWith("/api/kanri/kanri/v1/tenants?")) return {body: {tenants: [tenant]}};
      if (path === `/api/kanri/kanri/v1/tenants/${customer}/registry-file`) return {body: [record]};
      return undefined;
    });
    renderAt("/ops/registry", buildMe(operations, {area: "platform"}));
    expect(
      await screen.findByText("Pick a tenant above to see the registry file its installation reads."),
    ).toBeVisible();
    const user = userEvent.setup();
    await user.click(screen.getByLabelText("Tenant"));
    await user.click(await screen.findByRole("option", {name: /Acme/}));
    const table = await screen.findByRole("table", {name: "Registry file"});
    expect(await within(table).findByText("starter v2")).toBeInTheDocument();
    expect(within(table).getByText("kiroku, kura")).toBeInTheDocument();
    expect(screen.getByRole("button", {name: "Download tenants.json"})).toBeInTheDocument();
  });

  it("says when the registry has no record for the tenant", async () => {
    stubFetch(({path}) => {
      if (path.startsWith("/api/kanri/kanri/v1/tenants?")) return {body: {tenants: [tenant]}};
      if (path.endsWith("/registry-file")) return {body: []};
      return undefined;
    });
    renderAt(`/ops/registry?tenant=${customer}`, buildMe(operations, {area: "platform"}));
    expect(await screen.findByText("The registry has no record for this tenant")).toBeInTheDocument();
  });

  it("shows a registry file that failed to load", async () => {
    stubFetch(({path}) => {
      if (path.startsWith("/api/kanri/kanri/v1/tenants?")) return {body: {tenants: [tenant]}};
      if (path.endsWith("/registry-file")) {
        return {status: 404, body: {code: "KUMI-0005", title: "Not found", status: 404, detail: "No such tenant."}};
      }
      return undefined;
    });
    renderAt(`/ops/registry?tenant=${customer}`, buildMe(operations, {area: "platform"}));
    expect(await screen.findByText("No such tenant.")).toBeInTheDocument();
  });

  it("republishes every live tenant after the confirmation", async () => {
    const calls = stubFetch(({method, path}) => {
      if (path.startsWith("/api/kanri/kanri/v1/tenants?")) return {body: {tenants: []}};
      if (method === "POST" && path === "/api/kanri/kanri/v1/registry/republish") return {body: {tenants: 7}};
      return undefined;
    });
    renderAt("/ops/registry", buildMe(["kanri.republishRegistry"], {area: "platform"}));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Republish registry"}));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", {name: "Republish registry"}));
    expect(await screen.findByText("7 tenants republished")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(calls.find((c) => c.method === "POST")?.headers.get("Idempotency-Key")).toMatch(/^[0-9a-f-]{36}$/);
    expect(screen.queryByText("Registry file")).not.toBeInTheDocument();
  });
});
