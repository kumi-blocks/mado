import {afterEach, describe, expect, it, vi} from "vitest";
import {screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch, TENANT} from "@/test/render";

const customer = "0199bbbb-0000-7000-8000-000000000002";

const tenant = {
  id: customer,
  name: "Acme",
  status: "active",
  version: 3,
  plan: {id: "starter", version: 2},
  overrides: {},
  products: {kura: {rate: {rps: 50, burst: 100}, resource_limits: {}, usage_blocked: false}},
  identity: {desired_version: 1, applied_version: 1, attempts: 0},
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
};

const operations = [
  "kanri.listTenants",
  "kanri.getTenant",
  "kanri.createTenant",
  "kanri.listPlans",
  "kanri.suspendTenant",
  "kanri.reactivateTenant",
  "kanri.requestTenantClose",
  "kanri.approveTenantClose",
  "kanri.changeTenantContract",
];

function buildOperator(overrides = {}) {
  return buildMe(operations, {area: "platform", ...overrides});
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the operations area", () => {
  it("creates a tenant on the latest version of the plan picked", async () => {
    const calls = stubFetch(({method, path}) => {
      if (method === "GET" && path.startsWith("/api/kanri/kanri/v1/tenants?")) return {body: {tenants: []}};
      if (method === "GET" && path === "/api/kanri/kanri/v1/plans") {
        return {body: {plans: [{id: "starter", name: "Starter", latest_version: 2, created_at: ""}]}};
      }
      if (method === "POST" && path === "/api/kanri/kanri/v1/tenants") return {status: 201, body: tenant};
      if (method === "GET" && path === `/api/kanri/kanri/v1/tenants/${customer}`) return {body: tenant};
      return undefined;
    });
    renderAt(`/t/${TENANT}/ops/tenants`, buildOperator());
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Create tenant"}));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name"), "Acme");
    await user.click(within(dialog).getByLabelText("Plan"));
    await user.click(await screen.findByRole("option", {name: "Starter (starter)"}));
    expect(within(dialog).getByLabelText("Version")).toHaveValue(2);
    await user.click(within(dialog).getByRole("button", {name: "Create"}));

    expect(await screen.findByRole("heading", {name: "Acme"})).toBeInTheDocument();
    const create = calls.find((c) => c.method === "POST");
    expect(create?.body).toEqual({name: "Acme", plan_id: "starter", plan_version: 2});
    expect(create?.headers.get("Idempotency-Key")).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("asks a second operator to approve the close", async () => {
    const calls = stubFetch(({method, path}) => {
      if (method === "GET" && path === `/api/kanri/kanri/v1/tenants/${customer}`) return {body: tenant};
      if (method === "POST" && path === `/api/kanri/kanri/v1/tenants/${customer}/close`) {
        return {
          status: 202,
          body: {
            tenant_id: customer,
            requested_by: "operator-1",
            reason: "Contract ended",
            requested_at: "2026-12-17T10:00:00Z",
            expires_at: "2026-12-18T10:00:00Z",
          },
        };
      }
      if (method === "POST" && path === `/api/kanri/kanri/v1/tenants/${customer}/close/approve`) {
        return {status: 409, body: {code: "KANRI-0004", title: "Close request cannot be approved", status: 409}};
      }
      return undefined;
    });
    renderAt(`/t/${TENANT}/ops/tenants/${customer}`, buildOperator());
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Request close"}));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Reason"), "Contract ended");
    await user.click(within(dialog).getByRole("button", {name: "Request close"}));
    expect(await screen.findByText(/Another operator must approve it before/)).toBeInTheDocument();
    expect(calls.find((c) => c.path.endsWith("/close"))?.body).toEqual({reason: "Contract ended"});

    await user.click(screen.getByRole("button", {name: "Approve close"}));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", {name: "Approve close"}));
    expect(await screen.findByText(/you asked for it yourself: another operator must approve/)).toBeInTheDocument();
  });

  it("sends an operator without a second factor to the step-up when suspending", async () => {
    const assign = vi.fn<(url: string) => void>();
    stubFetch(({method, path}) => {
      if (method === "GET" && path === `/api/kanri/kanri/v1/tenants/${customer}`) return {body: tenant};
      if (method === "POST" && path === `/api/kanri/kanri/v1/tenants/${customer}/suspend`) {
        return {status: 401, body: {code: "MADO-0001", title: "Second factor required", status: 401}};
      }
      return undefined;
    });
    renderAt(`/t/${TENANT}/ops/tenants/${customer}`, buildOperator({mfa: false}));
    vi.stubGlobal("location", {
      origin: window.location.origin,
      pathname: `/t/${TENANT}/ops/tenants/${customer}`,
      search: "",
      assign,
    });
    const user = userEvent.setup();
    expect(await screen.findByText(/ask for your second factor/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "Suspend"}));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", {name: "Suspend"}));
    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    expect(assign).toHaveBeenCalledWith(
      `/bff/login?step_up=1&return_to=${encodeURIComponent(`/t/${TENANT}/ops/tenants/${customer}`)}`,
    );
  });
});
