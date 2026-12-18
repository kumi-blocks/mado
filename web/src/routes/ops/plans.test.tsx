import {afterEach, describe, expect, it, vi} from "vitest";
import {screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch} from "@/test/render";
import {checkPlanVersion, type ProductDraft} from "./PlanVersionPage";

const starter = {id: "starter", name: "Starter", latest_version: 1, created_at: "2026-12-01T10:00:00Z"};

const version = {
  plan_id: "starter",
  version: 1,
  created_at: "2026-12-01T10:00:00Z",
  products: {
    kura: {
      rate: {rps: 50, burst: 100},
      resource_limits: {ledgers: 5},
      meters: [{name: "transactions", included: 10000, period: "month", quota_policy: "soft"}],
    },
  },
};

const detail = {...starter, versions: [version]};

const operations = ["kanri.listPlans", "kanri.getPlan", "kanri.createPlan", "kanri.createPlanVersion"];

function buildOperator(ops = operations) {
  return buildMe(ops, {area: "platform"});
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the plans", () => {
  it("creates a plan and opens it", async () => {
    const calls = stubFetch(({method, path}) => {
      if (method === "GET" && path === "/api/kanri/kanri/v1/plans") return {body: {plans: []}};
      if (method === "POST" && path === "/api/kanri/kanri/v1/plans") {
        return {status: 201, body: {id: "growth", name: "Growth", latest_version: 0, created_at: ""}};
      }
      if (path === "/api/kanri/kanri/v1/plans/growth") {
        return {body: {id: "growth", name: "Growth", latest_version: 0, created_at: "", versions: []}};
      }
      return undefined;
    });
    renderAt("/ops/plans", buildOperator());
    expect(await screen.findByText("No plans yet")).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getAllByRole("button", {name: "Create plan"})[0]);
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("ID"), "Growth");
    await user.type(within(dialog).getByLabelText("Name"), "Growth");
    await user.click(within(dialog).getByRole("button", {name: "Create plan"}));
    expect(await within(dialog).findByText(/Use 2 to 63 lower case letters/)).toBeInTheDocument();
    await user.clear(within(dialog).getByLabelText("ID"));
    await user.type(within(dialog).getByLabelText("ID"), "growth");
    await user.click(within(dialog).getByRole("button", {name: "Create plan"}));

    expect(await screen.findByRole("heading", {level: 1, name: "Growth"})).toBeInTheDocument();
    expect(screen.getAllByText("No versions yet").length).toBeGreaterThan(0);
    const create = calls.find((c) => c.method === "POST");
    expect(create?.body).toEqual({id: "growth", name: "Growth"});
    expect(create?.headers.get("Idempotency-Key")).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("shows what the latest version gives each product", async () => {
    stubFetch(({path}) => (path === "/api/kanri/kanri/v1/plans/starter" ? {body: detail} : undefined));
    renderAt("/ops/plans/starter", buildOperator());
    const terms = await screen.findByRole("table", {name: "What version 1 gives"});
    expect(within(terms).getByText("kura")).toBeInTheDocument();
    expect(within(terms).getByText("ledgers 5")).toBeInTheDocument();
    expect(within(terms).getByText(/10000 a month, soft/)).toBeInTheDocument();
    expect(screen.getByRole("link", {name: "New version"})).toHaveAttribute("href", "/ops/plans/starter/new-version");
  });

  it("shows a plan that failed to load", async () => {
    stubFetch(({path}) =>
      path === "/api/kanri/kanri/v1/plans/starter"
        ? {status: 404, body: {code: "KUMI-0005", title: "Not found", status: 404, detail: "No plan starter."}}
        : undefined,
    );
    renderAt("/ops/plans/starter", buildOperator());
    expect(await screen.findByText("No plan starter.")).toBeInTheDocument();
  });

  it("publishes the next version from the latest one", async () => {
    const calls = stubFetch(({method, path}) => {
      if (method === "GET" && path === "/api/kanri/kanri/v1/plans/starter") return {body: detail};
      if (method === "POST" && path === "/api/kanri/kanri/v1/plans/starter/versions") {
        return {status: 201, body: {...version, version: 2}};
      }
      return undefined;
    });
    renderAt("/ops/plans/starter/new-version", buildOperator());
    const user = userEvent.setup();
    const rps = await screen.findByLabelText("Requests per second");
    expect(rps).toHaveValue("50");
    await user.clear(rps);
    await user.type(rps, "80");
    await user.click(screen.getByRole("button", {name: "Add meter"}));
    await user.click(screen.getByRole("button", {name: "Publish version 2"}));
    expect(
      await screen.findByText("Use lower case letters, digits and underscores, starting with a letter"),
    ).toBeVisible();
    expect(calls.some((c) => c.method === "POST")).toBe(false);

    await user.click(screen.getByRole("button", {name: "Remove meter 2"}));
    await user.click(screen.getByRole("button", {name: "Publish version 2"}));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      products: {
        kura: {
          rate: {rps: 80, burst: 100},
          resource_limits: {ledgers: 5},
          meters: [{name: "transactions", included: 10000, period: "month", quota_policy: "soft"}],
        },
      },
    });
    expect(await screen.findByText("Version 2 published")).toBeInTheDocument();
  });

  it("keeps the create actions from an operator who may only read plans", async () => {
    stubFetch(({path}) =>
      path === "/api/kanri/kanri/v1/plans"
        ? {body: {plans: [starter]}}
        : path === "/api/kanri/kanri/v1/plans/starter"
          ? {body: detail}
          : undefined,
    );
    renderAt("/ops/plans", buildOperator(["kanri.listPlans", "kanri.getPlan"]));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("link", {name: "starter"}));
    expect(await screen.findByRole("heading", {level: 1, name: "Starter"})).toBeInTheDocument();
    expect(screen.queryByRole("link", {name: "New version"})).not.toBeInTheDocument();
  });
});

function buildDraft(part: Partial<ProductDraft> = {}): ProductDraft {
  return {id: 1, name: "kura", rps: "10", burst: "20", limits: [], meters: [], ...part};
}

describe("the check of a plan version", () => {
  it("names a product twice, a rate of zero and a negative limit", () => {
    const {errors} = checkPlanVersion([
      buildDraft({limits: [{id: 3, name: "ledgers", value: "-1"}]}),
      buildDraft({id: 2, rps: "0"}),
    ]);
    expect(errors.get("2.name")).toBe("productTaken");
    expect(errors.get("2.rps")).toBe("rps");
    expect(errors.get("3.value")).toBe("limitValue");
  });

  it("refuses a version with no product", () => {
    expect(checkPlanVersion([]).errors.get("products")).toBe("noProduct");
  });
});
