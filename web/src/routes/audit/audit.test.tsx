import {afterEach, describe, expect, it, vi} from "vitest";
import {screen, waitFor} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch, TENANT} from "@/test/render";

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
    renderAt(`/t/${TENANT}/audit`, buildMe(["kiroku.listEntries"]));
    const user = userEvent.setup();
    expect(await screen.findByText("Person added")).toBeInTheDocument();
    expect(screen.getAllByText("Test Admin").length).toBeGreaterThan(0);
    await user.click(screen.getByLabelText("Kind"));
    await user.click(await screen.findByRole("option", {name: "Change"}));
    await user.type(screen.getByLabelText("Actor"), "u-1");
    await user.click(screen.getByRole("button", {name: "Filter"}));
    await waitFor(() => expect(calls.some((c) => c.path.includes("kind=change"))).toBe(true));
    const filtered = new URL(calls.at(-1)?.path ?? "", "http://console").searchParams;
    expect(filtered.get("kind")).toBe("change");
    expect(filtered.get("actor")).toBe("u-1");
  });

  it("verifies an entry against its chain", async () => {
    stubFetch(({path}) => {
      if (path === "/api/kiroku/kiroku/v1/entries/e-1") return {body: entry};
      if (path === "/api/kiroku/kiroku/v1/entries/e-1/verify") {
        return {body: {ok: true, entry_id: "e-1", chain: "change", seq: 7, anchor: "genesis"}};
      }
      return undefined;
    });
    renderAt(`/t/${TENANT}/audit/entries/e-1`, buildMe(["kiroku.getEntry", "kiroku.verifyEntry"]));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Verify"}));
    expect(
      await screen.findByText("The entry and every link back to the start of the chain check out."),
    ).toBeInTheDocument();
  });
});
