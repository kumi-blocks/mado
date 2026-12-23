import {afterEach, describe, expect, it, vi} from "vitest";
import {cleanup, screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch} from "@/test/render";
import type {Context, PolicySummary} from "./queries";

const base = "/api/mamori/mamori/v1";

function buildPolicy(id: string, name: string, version?: number): PolicySummary {
  return {
    id,
    name,
    revision: 1,
    published_version: version,
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
  };
}

const pixOut: Context = {
  context: "pix-out",
  policy_id: "policy-1",
  mode: "advisory",
  revision: 7,
  updated_at: "2026-12-20T10:00:00Z",
};

const reads = ["mamori.listContexts", "mamori.listPolicies", "mamori.getPolicy"];
const session = {recent: true};

function answerMamori(answer: () => {status?: number; body: unknown}) {
  const calls = stubFetch(({method, path}) => {
    if (method === "PUT") return answer();
    if (path.startsWith(`${base}/contexts?`)) return {body: {data: [pixOut], page: {has_more: false}}};
    if (path.startsWith(`${base}/policies?`)) {
      return path.includes("cursor=second")
        ? {body: {data: [buildPolicy("policy-2", "Cards", 3)], page: {has_more: false}}}
        : {
            body: {
              data: [buildPolicy("policy-1", "Pix", 2), buildPolicy("policy-3", "Still a draft")],
              page: {has_more: true, next_cursor: "second"},
            },
          };
    }
    return undefined;
  });
  return () => calls.filter((call) => call.method === "PUT");
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
  session.recent = true;
});

describe("the contexts", () => {
  it("adds one with a published policy, read past the first page", async () => {
    const listWrites = answerMamori(() => ({body: {...pixOut, context: "cards", mode: "advisory"}}));
    renderAt("/control/contexts", buildMe([...reads, "mamori.putContext"]));
    const user = userEvent.setup();
    expect(await screen.findByRole("link", {name: "Pix"})).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "Add context"}));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Context"), "cards");
    await user.click(within(dialog).getByLabelText("Policy"));
    expect(await screen.findByRole("option", {name: /Pix/})).toBeInTheDocument();
    expect(screen.queryByRole("option", {name: /Still a draft/})).not.toBeInTheDocument();
    await user.click(screen.getByRole("option", {name: /Cards/}));
    await user.click(within(dialog).getByRole("button", {name: "Add context"}));
    await waitFor(() => expect(listWrites()).toHaveLength(1));
    expect(listWrites()[0]).toMatchObject({
      path: `${base}/contexts/cards`,
      body: {policy_id: "policy-2", mode: "advisory", revision: 0},
    });
  });

  it("asks for the second factor to enforce, and comes back with the choice made", async () => {
    session.recent = false;
    const listWrites = answerMamori(() =>
      session.recent
        ? {body: {...pixOut, mode: "enforce", revision: 8}}
        : {status: 401, body: {code: "MADO-0001", title: "Second factor required", status: 401}},
    );
    const assign = vi.fn<(url: string) => void>();
    vi.stubGlobal("location", {origin: window.location.origin, pathname: "/control/contexts", search: "", assign});
    const me = buildMe([...reads, "mamori.putContext"]);
    renderAt("/control/contexts", me);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Change pix-out"}));
    const dialog = await screen.findByRole("dialog", {name: "Change pix-out"});
    expect(within(dialog).getByText(/told to stop what the policy denies/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", {name: "Enforce"}));
    await user.click(within(dialog).getByRole("button", {name: "Save"}));
    await waitFor(() => expect(assign).toHaveBeenCalled());
    cleanup();

    session.recent = true;
    renderAt("/control/contexts", me);
    const back = await screen.findByRole("dialog", {name: "Change pix-out"});
    expect(within(back).getByRole("button", {name: "Enforce"})).toHaveAttribute("aria-pressed", "true");
    expect(within(back).getByText(/Nothing was sent yet/)).toBeInTheDocument();
    await user.click(within(back).getByRole("button", {name: "Save"}));
    expect(await screen.findByText("pix-out now enforces its policy")).toBeInTheDocument();
    expect(listWrites()[1].body).toEqual({policy_id: "policy-1", mode: "enforce", revision: 7});
  });

  it("keeps the dialog open when someone else changed the context", async () => {
    answerMamori(() => ({
      status: 409,
      body: {code: "MAMORI-0003", title: "Changed since it was read", status: 409},
    }));
    renderAt("/control/contexts", buildMe([...reads, "mamori.putContext"]));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Change pix-out"}));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", {name: "Off"}));
    await user.click(within(dialog).getByRole("button", {name: "Save"}));
    expect(await within(dialog).findByText(/Someone else changed this after you opened it/)).toBeInTheDocument();
  });

  it("offers no change to who only reads", async () => {
    answerMamori(() => ({body: {}}));
    renderAt("/control/contexts", buildMe(reads));
    expect(await screen.findByText("pix-out")).toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Change pix-out"})).not.toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Add context"})).not.toBeInTheDocument();
  });
});
