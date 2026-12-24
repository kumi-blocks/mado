import {afterEach, describe, expect, it, vi} from "vitest";
import {cleanup, screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, type Call, renderAt, stubFetch} from "@/test/render";
import type {Policy, PolicyVersionSummary, Rule} from "./queries";

const base = "/api/mamori/mamori/v1/policies";
const policyId = "0199bbbb-0000-7000-8000-000000000001";

const newPayee: Rule = {
  code: "new-payee",
  asset: "BRL",
  expression: "amount > 500000",
  effect: "review",
};
const blocked: Rule = {code: "blocked-group", expression: 'source.group == "blocked"', effect: "deny"};

const policy: Policy = {
  id: policyId,
  name: "Pix out",
  revision: 4,
  published_version: 2,
  rules: [newPayee, blocked],
  limits: [],
  review_expires_in: 90_061,
  kept_metadata: {all: false, keys: ["channel", "risk"]},
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-20T10:00:00Z",
};

const versions: PolicyVersionSummary[] = [
  {version: 2, published_by: "user-1", published_at: "2026-12-20T10:00:00Z"},
  {version: 1, published_by: "user-1", published_at: "2026-12-10T10:00:00Z"},
];

const reads = ["mamori.listPolicies", "mamori.getPolicy", "mamori.listPolicyVersions", "mamori.getPolicyVersion"];
const everything = [
  ...reads,
  "mamori.createPolicy",
  "mamori.updatePolicyDraft",
  "mamori.publishPolicy",
  "mamori.revertPolicy",
];

interface Answer {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

function answerMamori(write: (call: Call) => Answer | undefined, readPolicy = () => policy) {
  const calls = stubFetch((call) => {
    if (call.method !== "GET") return write(call);
    if (call.path === `${base}/${policyId}`) return {body: readPolicy()};
    if (call.path.startsWith(`${base}/${policyId}/versions?`)) return {body: {data: versions, page: {has_more: false}}};
    if (call.path.startsWith(`${base}?`)) return {body: {data: [policy], page: {has_more: false}}};
    return undefined;
  });
  return {calls, listWrites: () => calls.filter((call) => call.method !== "GET" && call.path.startsWith("/api/"))};
}

const openPolicy = (operations: string[]) => renderAt(`/control/policies/${policyId}`, buildMe(operations));
const readRow = (name: string) => screen.findByRole("group", {name});

afterEach(() => {
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

describe("a policy", () => {
  it("starts from its name and opens on its draft", async () => {
    const {listWrites} = answerMamori(() => ({status: 201, body: {...policy, rules: []}}));
    const {router} = renderAt("/control/policies", buildMe(everything));
    const user = userEvent.setup();
    expect(await screen.findByRole("link", {name: "Pix out"})).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "Create policy"}));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name"), "Pix out");
    await user.click(within(dialog).getByRole("button", {name: "Create policy"}));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/control/policies/${policyId}`));
    expect(listWrites()[0].body).toEqual({name: "Pix out", rules: [], limits: []});
  });

  it("saves a limit typed with decimals in the minor unit, over the revision that was read", async () => {
    const {listWrites} = answerMamori(({body}) => ({body: Object.assign({}, policy, body, {revision: 5})}));
    openPolicy(everything);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Add limit"}));
    const limit = await readRow("Limit 1");
    await user.type(within(limit).getByLabelText("Code"), "night");
    await user.click(within(limit).getByRole("button", {name: "Deny"}));
    const row = await readRow("night");
    await user.type(within(row).getByLabelText("Asset"), "brl");
    await user.type(within(row).getByLabelText("Limit"), "1500.50");
    await user.click(within(row).getByRole("checkbox", {name: "Only at some hours"}));
    await user.type(within(row).getByLabelText("From"), "20:00");
    await user.type(within(row).getByLabelText("Until"), "06:00");
    expect(within(row).getByText("Crosses midnight, and counts on the day it opened")).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "Save draft"}));

    expect(await screen.findByText("Draft saved. Publish it to put it in force.")).toBeInTheDocument();
    expect(screen.getByText("Metadata kept with each decision")).toBeInTheDocument();
    expect(screen.getByText("channel, risk")).toBeInTheDocument();
    expect(listWrites()[0]).toMatchObject({
      method: "PUT",
      path: `${base}/${policyId}/draft`,
      body: {
        revision: 4,
        review_expires_in: 90_061,
        rules: [newPayee, blocked],
        limits: [
          {
            code: "night",
            measure: "amount",
            asset: "BRL",
            period: "day",
            per: "account",
            ceiling: "150050",
            on_exceed: "deny",
            window: {from: "20:00", to: "06:00"},
          },
        ],
      },
    });
  });

  it("sends nothing while a field is empty, and says which", async () => {
    const {listWrites} = answerMamori(() => undefined);
    openPolicy(everything);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Add rule"}));
    await user.click(screen.getByRole("button", {name: "Save draft"}));
    const rule = await readRow("Rule 3");
    expect(within(rule).getByText("Write the expression")).toBeInTheDocument();
    expect(screen.getByText("1 item to fix")).toBeInTheDocument();
    expect(listWrites()).toHaveLength(0);
  });

  it("shows what Mamori refused on the rule it is about", async () => {
    answerMamori(() => ({
      status: 422,
      body: {
        code: "MAMORI-0001",
        title: "Invalid policy",
        status: 422,
        errors: [
          {field: "body.rules[1].expression", code: "invalid_policy", message: "undeclared reference to 'balance'"},
        ],
      },
    }));
    openPolicy(everything);
    const user = userEvent.setup();
    const rule = await readRow("blocked-group");
    await user.type(within(rule).getByLabelText("Expression"), " && balance > 1");
    await user.click(screen.getByRole("button", {name: "Save draft"}));

    expect(await within(rule).findByText("undeclared reference to 'balance'")).toBeInTheDocument();
    expect(within(await readRow("new-payee")).queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("Some rules or limits are not valid.")).toBeInTheDocument();
  });

  it("keeps what was typed when someone else changed the draft, until the person loads the current one", async () => {
    let current = policy;
    answerMamori(
      () => {
        current = {...policy, revision: 5, rules: [{...newPayee, code: "from-someone-else"}]};
        return {status: 409, body: {code: "MAMORI-0003", title: "Changed since it was read", status: 409}};
      },
      () => current,
    );
    openPolicy(everything);
    const user = userEvent.setup();
    await user.type(within(await readRow("new-payee")).getByLabelText(/Description/), "mine");
    await user.click(screen.getByRole("button", {name: "Save draft"}));

    expect(await screen.findByText("Someone else changed this draft")).toBeInTheDocument();
    expect(screen.getByDisplayValue("mine")).toBeInTheDocument();
    expect(screen.getByRole("button", {name: "Save draft"})).toBeDisabled();
    await user.click(screen.getByRole("button", {name: "Discard mine and load the current draft"}));
    expect(await readRow("from-someone-else")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("mine")).not.toBeInTheDocument();
  });

  it("brings the typed draft back after the second factor, over the revision it started from", async () => {
    const session = {recent: false};
    const {listWrites} = answerMamori(({body}) =>
      session.recent
        ? {body: Object.assign({}, policy, body, {revision: 5})}
        : {status: 401, body: {code: "MADO-0001", title: "Second factor required", status: 401}},
    );
    const assign = vi.fn<(url: string) => void>();
    const pathname = `/control/policies/${policyId}`;
    vi.stubGlobal("location", {origin: window.location.origin, pathname, search: "", assign});
    openPolicy(everything);
    const user = userEvent.setup();
    await user.type(within(await readRow("new-payee")).getByLabelText(/Description/), "mine");
    await user.click(screen.getByRole("button", {name: "Save draft"}));
    await waitFor(() => expect(assign).toHaveBeenCalled());
    cleanup();

    session.recent = true;
    openPolicy(everything);
    expect(await screen.findByDisplayValue("mine")).toBeInTheDocument();
    expect(screen.getByText(/Nothing was sent yet/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "Save draft"}));
    await waitFor(() => expect(listWrites()).toHaveLength(2));
    expect(listWrites()[1].body).toMatchObject({
      revision: 4,
      rules: [{code: "new-payee", description: "mine"}, blocked],
    });
  });

  it("publishes the saved draft, and only when nothing is left to save", async () => {
    const {listWrites} = answerMamori(() => ({body: {...policy, ...versions[0], version: 3}}));
    openPolicy(everything);
    const user = userEvent.setup();
    await user.type(within(await readRow("new-payee")).getByLabelText(/Description/), "mine");
    expect(screen.getByRole("button", {name: "Publish"})).toBeDisabled();
    await user.click(screen.getByRole("button", {name: "Discard changes"}));
    await user.click(screen.getByRole("button", {name: "Publish"}));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", {name: "Publish"}));
    expect(await screen.findByText("Version 3 is in force")).toBeInTheDocument();
    expect(listWrites()[0]).toMatchObject({path: `${base}/${policyId}/publish`, body: {revision: 4}});
  });

  it("goes back to an earlier version, over the one in force that was read", async () => {
    const {listWrites} = answerMamori(() => ({body: {...policy, ...versions[0], version: 3, reverted_from: 1}}));
    openPolicy(everything);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", {name: "Versions"}));
    const table = await screen.findByRole("table", {name: "Versions"});
    const [button, ...others] = await within(table).findAllByRole("button", {name: "Go back to it"});
    expect(others).toHaveLength(0);
    await user.click(button);
    const dialog = await screen.findByRole("alertdialog", {name: "Go back to version 1?"});
    await user.click(within(dialog).getByRole("button", {name: "Go back to it"}));
    await waitFor(() => expect(listWrites()).toHaveLength(1));
    expect(listWrites()[0]).toMatchObject({
      path: `${base}/${policyId}/revert`,
      body: {version: 1, published_version: 2},
    });
  });

  it("shows the rules without an editor to who only reads", async () => {
    answerMamori(() => undefined);
    openPolicy(reads);
    const table = await screen.findByRole("table", {name: "Rules"});
    expect(within(table).getByText("amount > 500000")).toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Save draft"})).not.toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Publish"})).not.toBeInTheDocument();
  });
});
