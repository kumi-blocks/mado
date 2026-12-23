import {afterEach, describe, expect, it, vi} from "vitest";
import {cleanup, screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, type Call, renderAt, stubFetch} from "@/test/render";
import type {DecisionDetail} from "./queries";

const base = "/api/mamori/mamori/v1";

const waiting: DecisionDetail = {
  id: "0199cccc-0000-7000-8000-000000000001",
  context: "pix-out",
  operation: "pix",
  asset: "BRL",
  amount: "150050",
  status: "in_review",
  attempt: 1,
  outcome: "review",
  verdict: "review",
  mode: "enforce",
  policy: {id: "policy-1", version: 3},
  findings: [{kind: "rule", code: "high-risk", effect: "review", reason: "matched"}],
  client_id: "tenant.payments",
  idempotency_key: "order-77",
  late: false,
  created_at: "2026-12-20T10:00:00Z",
  decided_at: "2026-12-20T10:00:00Z",
  expires_at: "2026-12-21T10:00:00Z",
  request: {source: {account: "acc-1"}},
};

const refused: DecisionDetail = {
  ...waiting,
  status: "denied",
  outcome: "deny",
  expires_at: undefined,
  review: {
    resolution: "refused",
    reason: "Not known",
    reviewed_by: "user-1",
    reviewed_at: "2026-12-20T11:00:00Z",
  },
};

const reads = ["mamori.listReviews", "mamori.listDecisions", "mamori.getDecision"];
const everything = [...reads, "mamori.approveReview", "mamori.refuseReview"];
const page = `/control/reviews/${waiting.id}`;

const refuseWith = (status: number, code: string) => ({status, body: {code, title: code, status}});

function answerMamori(write: (call: Call) => {status?: number; body?: unknown}, read: () => DecisionDetail) {
  const calls = stubFetch((call) => {
    if (call.path.startsWith(`${base}/reviews/`)) return write(call);
    if (call.path === `${base}/decisions/${waiting.id}`) return {body: read()};
    if (call.path.startsWith(`${base}/reviews?`)) return {body: {data: [waiting], page: {has_more: false}}};
    return undefined;
  });
  return () => calls.filter((call) => call.path.startsWith(`${base}/reviews/`));
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

describe("the reviews", () => {
  it("opens from the queue, and only reads without the scope to answer", async () => {
    answerMamori(
      () => ({}),
      () => waiting,
    );
    renderAt("/control/reviews", buildMe(reads));
    const table = await screen.findByRole("table", {name: "Reviews"});
    expect(await within(table).findByText("high-risk")).toBeInTheDocument();
    await userEvent.setup().click(within(table).getByRole("link"));
    expect(await screen.findByText(/Waiting for a person with the scope/)).toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Approve"})).not.toBeInTheDocument();
  });

  it("needs a reason, keeps the review open when a limit denies, and then takes the refusal", async () => {
    let current = waiting;
    const listAnswers = answerMamori(
      ({path}) => {
        if (path.endsWith("/approve")) return refuseWith(409, "MAMORI-0011");
        current = refused;
        return {body: refused};
      },
      () => current,
    );
    renderAt(page, buildMe(everything));
    const user = userEvent.setup();
    const reason = await screen.findByLabelText("Reason");
    await user.type(reason, "   ");
    await user.click(screen.getByRole("button", {name: "Approve"}));
    expect(screen.getByText("Write the reason")).toBeInTheDocument();
    expect(listAnswers()).toHaveLength(0);

    await user.type(reason, "Not known ");
    await user.click(screen.getByRole("button", {name: "Approve"}));
    expect(await screen.findByText(/no longer fits and cannot be approved now/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", {name: "Refuse"})).toBeEnabled());
    await user.click(screen.getByRole("button", {name: "Refuse"}));

    expect(await screen.findByText("Answered by")).toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Refuse"})).not.toBeInTheDocument();
    expect(screen.queryByText("The policy would have sent it to review")).not.toBeInTheDocument();
    expect(listAnswers().map(({path, body}) => [path, body])).toEqual([
      [`${base}/reviews/${waiting.id}/approve`, {attempt: 1, reason: "Not known"}],
      [`${base}/reviews/${waiting.id}/refuse`, {attempt: 1, reason: "Not known"}],
    ]);
  });

  it("answers a new attempt only after the person checked it", async () => {
    let current = waiting;
    const listAnswers = answerMamori(
      () => {
        current = {...waiting, attempt: 2};
        return refuseWith(409, "MAMORI-0008");
      },
      () => current,
    );
    renderAt(page, buildMe(everything));
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Reason"), "Confirmed by phone");
    await user.click(screen.getByRole("button", {name: "Approve"}));
    expect(await screen.findByText("The app asked again after you opened this")).toBeInTheDocument();
    expect(screen.getByRole("button", {name: "Approve"})).toBeDisabled();

    await user.click(screen.getByRole("button", {name: "I checked attempt 2"}));
    await user.click(screen.getByRole("button", {name: "Approve"}));
    await waitFor(() => expect(listAnswers()).toHaveLength(2));
    expect(listAnswers().map(({body}) => body)).toEqual([
      {attempt: 1, reason: "Confirmed by phone"},
      {attempt: 2, reason: "Confirmed by phone"},
    ]);
  });

  it("brings the reason back after the second factor, over the attempt that was read", async () => {
    let current = waiting;
    const listAnswers = answerMamori(
      () => refuseWith(401, "MADO-0001"),
      () => current,
    );
    const assign = vi.fn<(url: string) => void>();
    vi.stubGlobal("location", {origin: window.location.origin, pathname: page, search: "", assign});
    renderAt(page, buildMe(everything));
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Reason"), "Confirmed by phone");
    await user.click(screen.getByRole("button", {name: "Approve"}));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(expect.stringContaining("step_up=true")));
    cleanup();

    current = {...waiting, attempt: 2};
    renderAt(page, buildMe(everything));
    expect(await screen.findByDisplayValue("Confirmed by phone")).toBeInTheDocument();
    expect(screen.getByText("The app asked again after you opened this")).toBeInTheDocument();
    expect(screen.getByRole("button", {name: "Approve"})).toBeDisabled();
    expect(listAnswers()).toHaveLength(1);
  });
});
