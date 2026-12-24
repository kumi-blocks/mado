import {afterEach, describe, expect, it, vi} from "vitest";
import {screen, waitFor} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch} from "@/test/render";

const entry = {
  id: "e-1",
  chain: "change",
  kind: "change",
  source: "kagi",
  event_id: "ev-1",
  action: "kagi.user.created",
  target: {type: "user", id: "u-9"},
  actor: {type: "user", id: "u-1", label: "Test Admin"},
  result: "success",
  occurred_at: "2026-12-17T10:00:00Z",
  recorded_at: "2026-12-17T10:00:01Z",
  details: {email: "new@example.com"},
  integrity: {seq: 7, prev_hash: "a", record_hash: "b", data_hash: "c"},
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the audit trail", () => {
  it("filters the entries by kind and actor", async () => {
    const calls = stubFetch(({path}) => {
      if (path.startsWith("/api/kiroku/kiroku/v1/entries?")) return {body: {data: [entry], page: {has_more: false}}};
      return undefined;
    });
    renderAt(`/audit`, buildMe(["kiroku.listEntries"]));
    const user = userEvent.setup();
    expect(await screen.findByText("Person added")).toBeInTheDocument();
    expect(screen.getAllByText("Test Admin").length).toBeGreaterThan(0);
    await user.click(screen.getByLabelText("Kind"));
    await user.click(await screen.findByRole("option", {name: "Change"}));
    await user.type(screen.getByLabelText("Actor"), "u-1");
    await user.click(screen.getByRole("button", {name: "Apply filters"}));
    await waitFor(() => expect(calls.some((c) => c.path.includes("kind=change"))).toBe(true));
    const filtered = new URL(calls.at(-1)?.path ?? "", "http://console").searchParams;
    expect(filtered.get("kind")).toBe("change");
    expect(filtered.get("actor")).toBe("u-1");
  });

  it("shows an operator of Kumi by the ID alone, and never asks Kagi who it is", async () => {
    const act = {
      ...entry,
      source: "kanri",
      action: "kanri.tenant.suspended",
      actor: {type: "user", id: "op-1"},
      details: {operator: {id: "op-1", role: "kumi_operator", mfa: true}},
    };
    const calls = stubFetch(({path}) =>
      path.startsWith("/api/kiroku/kiroku/v1/entries?") ? {body: {data: [act], page: {has_more: false}}} : undefined,
    );
    renderAt(`/audit`, buildMe(["kiroku.listEntries", "kagi.getUser"]));
    expect(await screen.findByText("Kumi operator")).toBeInTheDocument();
    expect(screen.getByText("op-1")).toBeInTheDocument();
    expect(calls.some((c) => c.path.includes("/v1/users/"))).toBe(false);
  });

  it("clears the filters it applied", async () => {
    const calls = stubFetch(({path}) =>
      path.startsWith("/api/kiroku/kiroku/v1/entries?") ? {body: {data: [], page: {has_more: false}}} : undefined,
    );
    renderAt(`/audit`, buildMe(["kiroku.listEntries"]));
    const user = userEvent.setup();
    expect(await screen.findByText("No entries yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Clear filters"})).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Action"), "kagi.user.created");
    await user.click(screen.getByRole("button", {name: "Apply filters"}));
    expect(await screen.findByText("No entries match these filters")).toBeInTheDocument();
    expect(calls.at(-1)?.path).toContain("action=kagi.user.created");

    const [clear] = screen.getAllByRole("button", {name: "Clear filters"});
    await user.click(clear);
    expect(await screen.findByText("No entries yet")).toBeInTheDocument();
    expect(screen.getByLabelText("Action")).toHaveValue("");
    expect(calls.at(-1)?.path).not.toContain("action=");
  });

  it("filters by the sources of the tenant, also one the console has no words for", async () => {
    const calls = stubFetch(({path}) =>
      path.startsWith("/api/kiroku/") ? {body: {data: [entry], page: {has_more: false}}} : undefined,
    );
    const product = {installed: true, contracted: true, usage_blocked: false};
    renderAt(
      `/audit`,
      buildMe(["kiroku.listEntries"], {
        products: [
          {...product, name: "kura"},
          {...product, name: "kawase"},
        ],
      }),
    );
    const user = userEvent.setup();
    await user.click(await screen.findByLabelText("Source"));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "All",
      "Ledger",
      "kawase",
      "Identity",
      "Control plane",
      "Audit",
    ]);
    await user.click(screen.getByRole("option", {name: "kawase"}));
    await user.click(screen.getByRole("button", {name: "Apply filters"}));
    await waitFor(() => expect(calls.some((c) => c.path.includes("source=kawase"))).toBe(true));
  });

  it("names an action without words by its code and pages past the loaded entries", async () => {
    const page = Array.from({length: 25}, (_entry, i) => ({...entry, id: `e-${i}`, action: "kagi.user.created"}));
    const unknown = {...entry, id: "e-99", action: "kagi.signin.challenged"};
    const calls = stubFetch(({path}) => {
      if (!path.startsWith("/api/kiroku/kiroku/v1/entries?")) return undefined;
      if (path.includes("cursor=c-2")) return {body: {data: [unknown], page: {has_more: false}}};
      return {body: {data: page, page: {has_more: true, next_cursor: "c-2"}}};
    });
    renderAt(`/audit`, buildMe(["kiroku.listEntries"]));
    const user = userEvent.setup();
    expect((await screen.findAllByText("Person added")).length).toBe(25);
    await user.click(screen.getByRole("button", {name: "Next page"}));
    const code = await screen.findByText("kagi.signin.challenged");
    expect(code.tagName).toBe("CODE");
    expect(code.closest("a")).toHaveAttribute("href", "/audit/entries/e-99");
    expect(calls.some((c) => c.path.includes("cursor=c-2"))).toBe(true);
  });

  it("verifies an entry against its chain", async () => {
    stubFetch(({path}) => {
      if (path === "/api/kiroku/kiroku/v1/entries/e-1") return {body: entry};
      if (path === "/api/kiroku/kiroku/v1/entries/e-1/verify") {
        return {body: {ok: true, entry_id: "e-1", chain: "change", seq: 7, anchor: "genesis"}};
      }
      return undefined;
    });
    renderAt(`/audit/entries/e-1`, buildMe(["kiroku.getEntry", "kiroku.verifyEntry"]));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Verify entry"}));
    expect(
      await screen.findByText("The entry and every link back to the start of the chain check out."),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", {level: 1, name: "Person added"})).toBeInTheDocument();
    expect(screen.getByText("Success")).toBeInTheDocument();
    expect(screen.getByText("user:u-9")).toBeInTheDocument();
  });
});
