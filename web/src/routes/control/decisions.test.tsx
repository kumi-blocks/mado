import {afterEach, describe, expect, it, vi} from "vitest";
import {screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch} from "@/test/render";
import type {DecisionDetail} from "./queries";

const base = "/api/mamori/mamori/v1/decisions";

const decision: DecisionDetail = {
  id: "0199cccc-0000-7000-8000-000000000001",
  context: "pix-out",
  operation: "pix",
  asset: "BRL",
  amount: "150050",
  confirmed_amount: "149900",
  status: "confirmed",
  attempt: 2,
  outcome: "allow",
  verdict: "deny",
  mode: "advisory",
  policy: {id: "policy-1", version: 3},
  findings: [{kind: "limit", code: "daily-total", effect: "deny", reason: "exceeded"}],
  client_id: "tenant.payments",
  idempotency_key: "order-77",
  late: true,
  created_at: "2026-12-20T10:00:00Z",
  decided_at: "2026-12-20T10:05:00Z",
  request: {source: {account: "acc-1"}, metadata: {risk: "high"}, dropped_metadata: ["document"]},
};

const reads = ["mamori.listDecisions", "mamori.getDecision"];

function answerMamori(detail: DecisionDetail = decision) {
  return stubFetch(({path}) => {
    if (path === `${base}/${decision.id}`) return {body: detail};
    if (path.startsWith(`${base}?`)) return {body: {data: [decision], page: {has_more: false}}};
    return undefined;
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the decisions", () => {
  it("filters by the context and by what the policy said, in the address", async () => {
    const calls = answerMamori();
    const {router} = renderAt("/control/decisions?verdict=deny", buildMe(reads));
    const table = await screen.findByRole("table", {name: "Decisions"});
    expect(await within(table).findByText("R$1,500.50")).toBeInTheDocument();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Context"), "pix-out{Enter}");
    await waitFor(() => expect(router.state.location.search).toEqual({context: "pix-out", verdict: "deny"}));
    await waitFor(() => expect(calls.at(-1)?.path).toContain("context=pix-out"));
    expect(calls.at(-1)?.path).toContain("verdict=deny");
  });

  it("tells what the policy said from what the app was told, and why", async () => {
    answerMamori();
    renderAt(`/control/decisions/${decision.id}`, buildMe(reads));
    expect(await screen.findByText("The policy would have denied it")).toBeInTheDocument();
    expect(screen.getByText("The app confirmed it late")).toBeInTheDocument();
    expect(screen.getByText(/This is attempt 2/)).toBeInTheDocument();
    expect(screen.getByText("R$1,499.00")).toBeInTheDocument();
    const why = screen.getByRole("table", {name: "Why"});
    expect(within(why).getByText("daily-total")).toBeInTheDocument();
    expect(within(why).getByText("The transaction did not fit in the limit")).toBeInTheDocument();
    expect(screen.getByText("acc-1")).toBeInTheDocument();
    expect(screen.getByText(/"risk": "high"/)).toBeInTheDocument();
    expect(screen.getByText("Sent and not kept, because no rule read them: document")).toBeInTheDocument();
  });

  it("does not say the app was told something when nobody asked before the transaction", async () => {
    const unguarded = {occurred_at: "2026-12-19T22:00:00Z", reason: "unavailable"} as const;
    answerMamori({...decision, attempt: 1, late: false, unguarded});
    renderAt(`/control/decisions/${decision.id}`, buildMe(reads));
    expect(await screen.findByText("This transaction went on without an answer")).toBeInTheDocument();
    expect(screen.getByText("Happened")).toBeInTheDocument();
    expect(screen.getByText("Reported")).toBeInTheDocument();
    expect(screen.queryByText("App was told")).not.toBeInTheDocument();
    expect(screen.queryByText("The policy would have denied it")).not.toBeInTheDocument();
  });

  it("says that the request is gone, and shows an asset it does not know in the minor unit", async () => {
    answerMamori({...decision, asset: "PTS", request: undefined});
    renderAt(`/control/decisions/${decision.id}`, buildMe(reads));
    expect(await screen.findByText(/the request of a decision is deleted after 90 days/)).toBeInTheDocument();
    expect(screen.getByRole("heading", {level: 1})).toHaveTextContent(/PTS.150,050/);
  });
});
