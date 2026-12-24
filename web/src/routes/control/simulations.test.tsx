import {afterEach, describe, expect, it, vi} from "vitest";
import {cleanup, screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, type Call, renderAt, stubFetch} from "@/test/render";
import type {Policy, Simulation} from "./queries";

const base = "/api/mamori/mamori/v1";

const policy: Policy = {
  id: "0199bbbb-0000-7000-8000-000000000001",
  name: "Pix out",
  revision: 4,
  published_version: 2,
  rules: [{code: "blocked-group", expression: 'source.group == "blocked"', effect: "deny"}],
  limits: [],
  review_expires_in: 86_400,
  kept_metadata: {all: false, keys: []},
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-20T10:00:00Z",
};

const contexts = ["cards", "pix-out"].map((context) => ({
  context,
  policy_id: context === "pix-out" ? policy.id : "another",
  mode: "enforce",
  revision: 1,
  updated_at: "2026-12-20T10:00:00Z",
}));

const pending: Simulation = {
  id: "0199dddd-0000-7000-8000-000000000001",
  policy: {id: policy.id, revision: 4},
  context: "pix-out",
  mode: "enforce",
  from: "2026-11-20T10:00:00Z",
  to: "2026-12-20T10:00:00Z",
  status: "pending",
  evaluated: 0,
  requested_by: "user-1",
  created_at: "2026-12-20T10:00:00Z",
};

const changedId = "0199cccc-0000-7000-8000-000000000001";

const done: Simulation = {
  ...pending,
  status: "done",
  report: {
    decisions: 1200,
    changed: 1,
    without_data: 0,
    missing_metadata: [],
    assets: [
      {
        asset: "BRL",
        decisions: 1199,
        changed: 1,
        verdicts: [
          {from: "allow", to: "allow", count: 1198, amount: "9223372036854775807123"},
          {from: "allow", to: "deny", count: 1, amount: "150050"},
        ],
        largest: [
          {
            decision_id: changedId,
            decided_at: "2026-12-19T10:00:00Z",
            amount: "150050",
            from: "allow",
            to: "deny",
            findings: [{kind: "rule", code: "blocked-group", effect: "deny", reason: "matched"}],
          },
        ],
      },
      {
        asset: "USD",
        decisions: 1,
        changed: 0,
        verdicts: [{from: "allow", to: "allow", count: 1, amount: "700"}],
        largest: [],
      },
    ],
    findings: [{kind: "rule", code: "blocked-group", effect: "deny", reason: "matched", count: 1}],
  },
};

const reads = ["mamori.getPolicy", "mamori.listContexts", "mamori.listSimulations", "mamori.getSimulation"];
const writes = ["mamori.updatePolicyDraft", "mamori.createSimulation"];
const policyPage = `/control/policies/${policy.id}`;
const simulationPage = `${policyPage}/simulations/${pending.id}`;

interface Answers {
  ask?: (call: Call) => {status?: number; body?: unknown};
  read?: () => Simulation;
}

function answerMamori({ask, read = () => pending}: Answers) {
  const calls = stubFetch((call) => {
    if (call.method !== "GET") return call.path === `${base}/simulations` ? ask?.(call) : undefined;
    if (call.path === `${base}/policies/${policy.id}`) return {body: policy};
    if (call.path.startsWith(`${base}/contexts?`)) return {body: {data: contexts, page: {has_more: false}}};
    if (call.path === `${base}/simulations/${pending.id}`) return {body: read()};
    return undefined;
  });
  return {
    listWrites: () => calls.filter((call) => call.method !== "GET" && call.path.startsWith("/api/")),
    countReads: () => calls.filter((call) => call.path === `${base}/simulations/${pending.id}`).length,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

describe("asking for a simulation", () => {
  it("takes only the saved draft, on the context that uses the policy, and opens the simulation", async () => {
    const {listWrites} = answerMamori({ask: () => ({status: 202, body: pending})});
    const {router} = renderAt(policyPage, buildMe([...reads, ...writes]));
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/Description/), "mine");
    expect(screen.getByRole("button", {name: "Simulate"})).toBeDisabled();
    await user.click(screen.getByRole("button", {name: "Discard changes"}));
    await user.click(screen.getByRole("button", {name: "Simulate"}));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("pix-out")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", {name: "90 days"}));
    const askedAt = Date.now();
    await user.click(within(dialog).getByRole("button", {name: "Simulate"}));

    await waitFor(() => expect(router.state.location.pathname).toBe(simulationPage));
    expect(listWrites()).toHaveLength(1);
    const [{body}] = listWrites();
    expect(body).toEqual({
      policy_id: policy.id,
      revision: 4,
      context: "pix-out",
      mode: "enforce",
      from: expect.any(String),
    });
    const from = new Date(String(Object.entries(body ?? {}).find(([field]) => field === "from")?.[1])).getTime();
    expect(Math.abs(from - (askedAt - 90 * 86_400_000))).toBeLessThan(60_000);
  });

  it("says that another one is open, and comes back filled after the second factor", async () => {
    const refusals = [
      {status: 409, code: "MAMORI-0013"},
      {status: 401, code: "MADO-0001"},
    ];
    answerMamori({
      ask: () => {
        const {status, code} = refusals.shift() ?? {status: 500, code: "KUMI-0014"};
        return {status, body: {code, title: code, status}};
      },
    });
    const assign = vi.fn<(url: string) => void>();
    vi.stubGlobal("location", {origin: window.location.origin, pathname: policyPage, search: "", assign});
    renderAt(policyPage, buildMe([...reads, ...writes]));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Simulate"}));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("pix-out");
    await user.click(within(dialog).getByRole("button", {name: "Advisory"}));
    await user.click(within(dialog).getByRole("button", {name: "Simulate"}));
    expect(
      await within(dialog).findByText(/Another simulation of your organization is still open/),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", {name: "Simulate"}));
    await waitFor(() => expect(assign).toHaveBeenCalled());
    cleanup();

    renderAt(policyPage, buildMe([...reads, ...writes]));
    const again = await screen.findByRole("dialog");
    expect(within(again).getByRole("button", {name: "Advisory"})).toHaveAttribute("aria-pressed", "true");
    expect(within(again).getByText(/Nothing was sent yet/)).toBeInTheDocument();
  });
});

describe("a simulation", () => {
  it("reads itself again until it is done, and then shows each asset apart with its exact sums", async () => {
    vi.useFakeTimers({shouldAdvanceTime: true});
    let current: Simulation = {...pending, status: "running", evaluated: 3400};
    const {countReads} = answerMamori({read: () => current});
    renderAt(simulationPage, buildMe(reads));
    expect(await screen.findByText(/Gone through so far: 3,400/)).toBeInTheDocument();
    current = done;
    await vi.advanceTimersByTimeAsync(2_500);

    const brl = await screen.findByRole("table", {name: "Answers in BRL"});
    expect(within(brl).getByText("R$92,233,720,368,547,758,071.23")).toBeInTheDocument();
    expect(within(screen.getByRole("table", {name: "Answers in USD"})).getByText("$7.00")).toBeInTheDocument();
    const largest = screen.getByRole("table", {name: "Largest changes in BRL"});
    expect(within(largest).getByRole("link")).toHaveAttribute("href", `/control/decisions/${changedId}`);
    expect(screen.queryByText("This report is about an older draft")).not.toBeInTheDocument();

    const reported = countReads();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(countReads()).toBe(reported);
  });

  it("says when its draft is not the current one, and what to do when the period has no decisions", async () => {
    answerMamori({
      read: () => ({
        ...done,
        policy: {id: policy.id, revision: 3},
        report: {decisions: 0, changed: 0, without_data: 0, missing_metadata: [], assets: [], findings: []},
      }),
    });
    renderAt(simulationPage, buildMe(reads));
    expect(await screen.findByText("This report is about an older draft")).toBeInTheDocument();
    expect(screen.getByText(/put it in advisory mode for some weeks/)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("does not let a partial report pass for a complete one, even when nothing could be judged", async () => {
    answerMamori({
      read: () => ({
        ...done,
        report: {
          decisions: 0,
          changed: 0,
          without_data: 1306,
          missing_metadata: ["channel", "risk"],
          assets: [],
          findings: [],
        },
      }),
    });
    renderAt(simulationPage, buildMe(reads));
    expect(await screen.findByText("This report leaves 1306 decisions out")).toBeInTheDocument();
    expect(screen.getByText(/metadata that was not kept with them: channel, risk\./)).toBeInTheDocument();
    expect(screen.getByText("Left out, without data")).toBeInTheDocument();
    expect(screen.queryByText(/put it in advisory mode for some weeks/)).not.toBeInTheDocument();
  });
});
