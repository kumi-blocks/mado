import {afterEach, describe, expect, it, vi} from "vitest";
import {screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch} from "@/test/render";

const customer = "0199bbbb-0000-7000-8000-000000000002";

const tenant = {
  id: customer,
  name: "Acme",
  kind: "saas",
  contract_ends_on: null,
  extensions: {
    kiroku: {
      name: "kiroku",
      enabled: true,
      desired: true,
      effective_at: null,
      always_on: false,
      resource_limits: {exports: 100},
    },
  },
  status: "active",
  version: 3,
  plan: {id: "starter", version: 2},
  overrides: {},
  products: {kura: {rate: {rps: 50, burst: 100}, resource_limits: {}, usage_blocked: false}},
  identity: {desired_version: 1, applied_version: 1, attempts: 0},
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
};

const starterPlan = {
  id: "starter",
  name: "Starter",
  latest_version: 2,
  created_at: "",
  versions: [
    {
      plan_id: "starter",
      version: 2,
      created_at: "",
      extensions: {},
      products: {
        kura: {
          rate: {rps: 50, burst: 100},
          resource_limits: {ledgers: 5, accounts: 25_000},
          meters: [{name: "transactions", included: 10_000, period: "month", quota_policy: "soft"}],
        },
        kawase: {rate: null, resource_limits: {}, meters: null},
      },
    },
  ],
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
      if (path === "/api/kanri/kanri/v1/plans/starter") return {body: starterPlan};
      if (method === "POST" && path === "/api/kanri/kanri/v1/tenants") return {status: 201, body: tenant};
      if (method === "GET" && path === `/api/kanri/kanri/v1/tenants/${customer}`) return {body: tenant};
      return undefined;
    });
    renderAt(`/ops/tenants`, buildOperator());
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Create tenant"}));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name"), "Acme");
    await user.click(within(dialog).getByLabelText("Plan"));
    await user.click(await screen.findByRole("option", {name: "Starter (starter)"}));
    expect(within(dialog).getByLabelText("Version")).toHaveValue(2);
    const gives = await within(dialog).findByRole("region", {name: "What the tenant gets"});
    expect(within(gives).getByText("Kura")).toBeInTheDocument();
    expect(within(gives).getByText("kawase")).toBeInTheDocument();
    expect(
      within(gives).getByText("50 requests per second · 25,000 accounts · 5 ledgers · 10,000 transactions a month"),
    ).toBeInTheDocument();
    await user.clear(within(dialog).getByLabelText("Version"));
    await user.type(within(dialog).getByLabelText("Version"), "9");
    expect(within(dialog).getByText("Starter has no version 9")).toBeInTheDocument();
    await user.clear(within(dialog).getByLabelText("Version"));
    await user.type(within(dialog).getByLabelText("Version"), "2");
    await user.click(within(dialog).getByRole("button", {name: "Create tenant"}));

    expect(await screen.findByRole("heading", {name: "Acme"})).toBeInTheDocument();
    const create = calls.find((c) => c.method === "POST");
    expect(create?.body).toEqual({name: "Acme", kind: "saas", plan_id: "starter", plan_version: 2});
    expect(create?.headers.get("Idempotency-Key")).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("asks for the end of the contract of a customer that runs its own installation", async () => {
    const calls = stubFetch(({method, path}) => {
      if (method === "GET" && path.startsWith("/api/kanri/kanri/v1/tenants?")) return {body: {tenants: []}};
      if (method === "GET" && path === "/api/kanri/kanri/v1/plans") {
        return {body: {plans: [{id: "starter", name: "Starter", latest_version: 2, created_at: ""}]}};
      }
      if (method === "POST" && path === "/api/kanri/kanri/v1/tenants") return {status: 201, body: tenant};
      return undefined;
    });
    renderAt(`/ops/tenants`, buildOperator());
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Create tenant"}));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name"), "Acme");
    await user.click(within(dialog).getByRole("radio", {name: /Own installation/}));
    await user.click(within(dialog).getByLabelText("Plan"));
    await user.click(await screen.findByRole("option", {name: "Starter (starter)"}));
    await user.click(within(dialog).getByRole("button", {name: "Create tenant"}));
    expect(within(dialog).getByText("Required")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);

    await user.click(within(dialog).getByLabelText("Contract ends"));
    await user.click(await screen.findByRole("button", {name: /\b15th\b/}));
    await user.click(within(dialog).getByRole("button", {name: "Create tenant"}));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      name: "Acme",
      kind: "byoc",
      plan_id: "starter",
      plan_version: 2,
      contract_ends_on: expect.stringMatching(/^\d{4}-\d{2}-15$/),
    });
  });

  it("keeps the end of the contract when only the plan version changes", async () => {
    const calls = stubFetch(({method, path}) => {
      if (method === "PUT") return {body: tenant};
      if (path === `/api/kanri/kanri/v1/tenants/${customer}`) {
        return {body: {...tenant, contract_ends_on: "2030-06-30"}};
      }
      if (path === "/api/kanri/kanri/v1/plans") {
        return {body: {plans: [{id: "starter", name: "Starter", latest_version: 3, created_at: ""}]}};
      }
      return undefined;
    });
    renderAt(`/ops/tenants/${customer}`, buildOperator());
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Change contract"}));
    const dialog = await screen.findByRole("dialog");
    const version = await within(dialog).findByLabelText("Version");
    await user.clear(version);
    await user.type(version, "3");
    await user.click(within(dialog).getByRole("button", {name: "Change contract"}));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(calls.find((c) => c.method === "PUT")?.body).toMatchObject({
      plan_version: 3,
      contract_ends_on: "2030-06-30",
    });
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
    renderAt(`/ops/tenants/${customer}`, buildOperator());
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Request close"}));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Reason"), "Contract ended");
    await user.click(within(dialog).getByRole("button", {name: "Request close"}));
    expect(await screen.findByText(/Another operator must approve it before/)).toBeInTheDocument();
    expect(calls.find((c) => c.path.endsWith("/close"))?.body).toEqual({reason: "Contract ended"});

    await user.click(screen.getByRole("button", {name: "Approve close"}));
    const confirmation = await screen.findByRole("alertdialog");
    expect(within(confirmation).getByRole("heading", {name: "Close Acme?"})).toBeInTheDocument();
    await user.click(within(confirmation).getByRole("button", {name: "Approve close"}));
    expect(
      await within(confirmation).findByText(/you asked for it yourself: another operator must approve/),
    ).toBeInTheDocument();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("lists the tenants with a search by name or ID and a filter by status", async () => {
    const globex = {...tenant, id: "0199cccc-0000-7000-8000-000000000003", name: "Globex", status: "suspended"};
    stubFetch(({method, path}) => {
      if (method === "GET" && path.startsWith("/api/kanri/kanri/v1/tenants?"))
        return {body: {tenants: [tenant, globex]}};
      return undefined;
    });
    renderAt(`/ops/tenants`, buildOperator());
    const user = userEvent.setup();
    const table = await screen.findByRole("table", {name: "Tenants"});
    expect(await within(table).findByRole("link", {name: "Acme"})).toHaveAttribute("href", `/ops/tenants/${customer}`);
    expect(within(table).getByText("Active")).toHaveAttribute("data-tone", "success");
    expect(within(table).getByText("Suspended")).toHaveAttribute("data-tone", "warning");
    expect(within(table).getAllByText("starter")).toHaveLength(2);

    await user.type(screen.getByRole("searchbox", {name: "Search by name or ID"}), "0199cccc");
    expect(within(table).queryByRole("link", {name: "Acme"})).not.toBeInTheDocument();
    expect(within(table).getByRole("link", {name: "Globex"})).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "Clear filters"}));

    await user.click(screen.getByRole("combobox", {name: "Filter by Status"}));
    await user.click(await screen.findByRole("option", {name: "Active"}));
    expect(within(table).getByRole("link", {name: "Acme"})).toBeInTheDocument();
    expect(within(table).queryByRole("link", {name: "Globex"})).not.toBeInTheDocument();
  });

  it("keeps the create dialog open with the problem inside when the tenant is refused", async () => {
    stubFetch(({method, path}) => {
      if (method === "GET" && path.startsWith("/api/kanri/kanri/v1/tenants?")) return {body: {tenants: [tenant]}};
      if (method === "GET" && path === "/api/kanri/kanri/v1/plans") {
        return {body: {plans: [{id: "starter", name: "Starter", latest_version: 2, created_at: ""}]}};
      }
      if (path === "/api/kanri/kanri/v1/plans/starter") return {body: starterPlan};
      if (method === "POST" && path === "/api/kanri/kanri/v1/tenants") {
        return {status: 409, body: {code: "KANRI-9999", title: "A tenant with this name exists", status: 409}};
      }
      return undefined;
    });
    renderAt(`/ops/tenants`, buildOperator());
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Create tenant"}));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", {name: "Create tenant"}));
    expect(within(dialog).getAllByText("Required")).toHaveLength(2);
    await user.type(within(dialog).getByLabelText("Name"), "Acme");
    await user.click(within(dialog).getByLabelText("Plan"));
    await user.click(await screen.findByRole("option", {name: "Starter (starter)"}));
    await user.click(within(dialog).getByRole("button", {name: "Create tenant"}));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("A tenant with this name exists");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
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
    renderAt(`/ops/tenants/${customer}`, buildOperator({mfa: false}));
    vi.stubGlobal("location", {
      origin: window.location.origin,
      pathname: `/ops/tenants/${customer}`,
      search: "",
      assign,
    });
    const user = userEvent.setup();
    expect(await screen.findByText(/ask for your second factor/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "Suspend tenant"}));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", {name: "Suspend tenant"}));
    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    expect(assign).toHaveBeenCalledWith(
      `/sign-in?return_to=${encodeURIComponent(`/ops/tenants/${customer}`)}&step_up=true`,
    );
  });
});

function buildOnboarder() {
  return buildOperator({
    operations: [
      ...operations,
      "kagi.listOnboardings",
      "kagi.createOnboardingPerson",
      "kagi.reissueTemporaryPassword",
      "kagi.cancelOnboarding",
    ],
  });
}

describe("the onboarding of customer people", () => {
  const onboardings = `/api/kagi/v1/tenants/${customer}/onboarding/people`;
  const pending = {
    user_id: "u-1",
    username: "ana",
    email: "ana@acme.test",
    profile: "tenant-admin",
    status: "pending",
    issued_by: "op-1",
    issued_at: "2026-12-01T10:00:00Z",
    expires_at: "2026-12-04T10:00:00Z",
  };
  const activated = {
    ...pending,
    user_id: "u-2",
    username: "bia",
    email: undefined,
    profile: undefined,
    status: "activated",
    activated_at: "2026-12-02T10:00:00Z",
  };
  it("onboards a person and shows the temporary password once", async () => {
    const calls = stubFetch(({method, path}) => {
      if (method === "GET" && path.startsWith("/api/kanri/kanri/v1/tenants?")) return {body: {tenants: [tenant]}};
      if (method === "GET" && path.startsWith(onboardings)) return {body: {data: [pending], page: {has_more: false}}};
      if (method === "POST" && path === onboardings) {
        return {status: 201, body: {...pending, user_id: "u-3", username: "caio", temporary_password: "Temp-Pass-123"}};
      }
      return undefined;
    });
    renderAt(`/ops/people?tenant=${customer}`, buildOnboarder());
    expect(await screen.findByText("ana")).toBeInTheDocument();
    expect(screen.getByText("Waiting for the first sign-in")).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", {name: "Add person"}));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Username"), "caio");
    await user.click(within(dialog).getByRole("button", {name: "Create person"}));
    expect(await within(dialog).findByText("Not an email address")).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Email"), "caio@acme.test");
    await user.click(within(dialog).getByRole("button", {name: "Create person"}));

    expect(await screen.findByText("Temporary password of caio")).toBeInTheDocument();
    expect(screen.getByLabelText("Temporary password")).toHaveValue("Temp-Pass-123");
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      username: "caio",
      email: "caio@acme.test",
      profile: "tenant-admin",
    });
  });

  it("says why nobody else is onboarded once a person entered the tenant", async () => {
    stubFetch(({method, path}) => {
      if (method === "GET" && path.startsWith("/api/kanri/kanri/v1/tenants?")) return {body: {tenants: [tenant]}};
      if (method === "GET" && path.startsWith(onboardings))
        return {body: {data: [pending, activated], page: {has_more: false}}};
      if (method === "POST") {
        return {status: 409, body: {code: "KAGI-0047", title: "Someone already entered the tenant", status: 409}};
      }
      return undefined;
    });
    renderAt(`/ops/people?tenant=${customer}`, buildOnboarder());
    expect(await screen.findByText("Signed in")).toBeInTheDocument();
    expect(screen.getAllByRole("button", {name: "Issue new password"})).toHaveLength(1);

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", {name: "Issue new password"}));
    const alert = await screen.findByRole("alertdialog");
    await user.click(within(alert).getByRole("button", {name: "Issue new password"}));
    expect(await screen.findByText(/^Someone already entered this tenant/)).toBeInTheDocument();
    expect(screen.queryByText("Temporary password of ana")).not.toBeInTheDocument();
  });

  it("reissues the temporary password and cancels an onboarding", async () => {
    const calls = stubFetch(({method, path}) => {
      if (method === "GET" && path.startsWith("/api/kanri/kanri/v1/tenants?")) return {body: {tenants: [tenant]}};
      if (method === "GET" && path.startsWith(onboardings)) return {body: {data: [pending], page: {has_more: false}}};
      if (method === "POST" && path === `${onboardings}/u-1/reissue`) {
        return {body: {...pending, temporary_password: "Other-Pass-456"}};
      }
      if (method === "POST" && path === `${onboardings}/u-1/cancel`) return {body: {...pending, status: "cancelled"}};
      return undefined;
    });
    renderAt(`/ops/people?tenant=${customer}`, buildOnboarder());
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Issue new password"}));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", {name: "Issue new password"}));
    expect(await screen.findByLabelText("Temporary password")).toHaveValue("Other-Pass-456");

    await user.click(screen.getByRole("button", {name: "Cancel onboarding"}));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", {name: "Cancel onboarding"}));
    await waitFor(() => expect(calls.some((c) => c.path === `${onboardings}/u-1/cancel`)).toBe(true));
  });

  it("asks for the second factor again when the session has none", async () => {
    const assign = vi.fn<(url: string) => void>();
    vi.stubGlobal("location", {
      origin: window.location.origin,
      pathname: "/ops/people",
      search: `?tenant=${customer}`,
      assign,
    });
    stubFetch(({method, path}) => {
      if (method === "GET" && path.startsWith("/api/kanri/kanri/v1/tenants?")) return {body: {tenants: [tenant]}};
      if (method === "GET" && path.startsWith(onboardings)) {
        return {status: 401, body: {code: "MADO-0001", title: "Second factor required", status: 401}};
      }
      if (method === "POST" && path === "/bff/logout") return {status: 204};
      return undefined;
    });
    renderAt(`/ops/people?tenant=${customer}`, buildOnboarder());
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith(
        `/sign-in?return_to=${encodeURIComponent(`/ops/people?tenant=${customer}`)}&step_up=true`,
      ),
    );
  });
});
