import {afterEach, describe, expect, it, vi} from "vitest";
import {cleanup, screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch} from "@/test/render";

const plans = "/api/kanri/kanri/v1/plans";
const starter = {
  id: "starter",
  name: "Starter",
  latest_version: 1,
  created_at: "2026-12-01T10:00:00Z",
  versions: [
    {
      plan_id: "starter",
      version: 1,
      created_at: "2026-12-01T10:00:00Z",
      products: {kura: {rate: {rps: 50, burst: 100}, resource_limits: {}, meters: []}},
      extensions: {kiroku: {resource_limits: {}}},
    },
  ],
};

const catalog = {
  operations: ["createPlan", "createPlanVersion"].map((id) => ({
    name: `kanri.${id}`,
    scope: "kanri:plans:write",
    step_up: false,
    fresh_mfa: true,
  })),
};

function buildOperator(subject = "operator-1") {
  return buildMe(["kanri.listPlans", "kanri.getPlan", "kanri.createPlan", "kanri.createPlanVersion"], {
    area: "platform",
    mfa: true,
    mfa_required: false,
    user: {subject, name: "Operator", email: `${subject}@kumi.test`},
  });
}

// answerKanri refuses the writes with the challenge until the second factor is recent.
function answerKanri() {
  const session = {recent: false};
  const calls = stubFetch(({method, path}) => {
    if (path === "/bff/catalog") return {body: catalog};
    if (path === "/bff/logout") return {status: 204};
    if (method === "POST" && !session.recent) {
      return {
        status: 401,
        body: {code: "MADO-0001", title: "Second factor required", status: 401},
        headers: {"WWW-Authenticate": 'Session error="insufficient_user_authentication", max_age=600'},
      };
    }
    if (method === "POST") return {status: 201, body: {...starter, id: "growth", name: "Growth", versions: []}};
    if (path === "/api/kanri/kanri/v1/catalog") {
      return {body: {products: [{name: "kura"}], extensions: [{name: "kiroku"}, {name: "nagare"}]}};
    }
    if (path === plans) return {body: {plans: []}};
    if (path.startsWith(`${plans}/`)) return {body: starter};
    return undefined;
  });
  return {session, listWrites: () => calls.filter((c) => c.method === "POST" && c.path.startsWith("/api/"))};
}

function openPage(path: string) {
  const assign = vi.fn<(url: string) => void>();
  vi.stubGlobal("location", {origin: window.location.origin, pathname: path, search: "", assign});
  return assign;
}

async function submitPlan() {
  const assign = openPage("/ops/plans");
  renderAt("/ops/plans", buildOperator());
  const user = userEvent.setup();
  await user.click((await screen.findAllByRole("button", {name: "Create plan"}))[0]);
  const dialog = await screen.findByRole("dialog");
  expect(await within(dialog).findByText(/You may be asked for your second factor again/)).toHaveTextContent(
    "What you typed comes back",
  );
  await user.type(within(dialog).getByLabelText("ID"), "growth");
  await user.type(within(dialog).getByLabelText("Name"), "Growth");
  await user.click(within(dialog).getByRole("button", {name: "Create plan"}));
  await waitFor(() =>
    expect(assign).toHaveBeenCalledWith("/sign-in?return_to=%2Fops%2Fplans&step_up=true&max_age=600"),
  );
  cleanup();
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

describe("a write that asks for a recent second factor", () => {
  it("brings the form back and sends it only when the person confirms again", async () => {
    const {session, listWrites} = answerKanri();
    await submitPlan();
    expect(listWrites()).toHaveLength(1);

    session.recent = true;
    openPage("/ops/plans");
    renderAt("/ops/plans", buildOperator());
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("ID")).toHaveValue("growth");
    expect(within(dialog).getByLabelText("Name")).toHaveValue("Growth");
    expect(within(dialog).getByText(/Nothing was sent yet/)).toBeInTheDocument();
    expect(listWrites()).toHaveLength(1);

    await userEvent.setup().click(within(dialog).getByRole("button", {name: "Create plan"}));
    await waitFor(() => expect(listWrites()).toHaveLength(2));
    const [refused, confirmed] = listWrites();
    expect(confirmed.body).toEqual({id: "growth", name: "Growth"});
    expect(confirmed.headers.get("Idempotency-Key")).toBe(refused.headers.get("Idempotency-Key"));
  });

  it("does not show the form to another person who signs in", async () => {
    answerKanri();
    await submitPlan();
    openPage("/ops/plans");
    renderAt("/ops/plans", buildOperator("operator-2"));
    expect(await screen.findByText("No plans yet")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(JSON.stringify(Object.entries(window.sessionStorage))).not.toContain("growth");
  });

  it("brings back the version typed, with rows that can still grow", async () => {
    const {listWrites} = answerKanri();
    const path = "/ops/plans/starter/new-version";
    const assign = openPage(path);
    renderAt(path, buildOperator());
    const user = userEvent.setup();
    const rps = (await screen.findAllByLabelText("Requests per second"))[0];
    await user.clear(rps);
    await user.type(rps, "80");
    await user.click(screen.getByRole("button", {name: "Publish version 2"}));
    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    cleanup();

    openPage(path);
    renderAt(path, buildOperator());
    expect((await screen.findAllByLabelText("Requests per second"))[0]).toHaveValue("80");
    expect(screen.getByText(/Nothing was sent yet/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "Add meter"}));
    await user.click(screen.getByRole("button", {name: "Remove meter 1"}));
    expect(screen.getAllByLabelText("Requests per second")[0]).toHaveValue("80");
    expect(listWrites()).toHaveLength(1);
  });
});
