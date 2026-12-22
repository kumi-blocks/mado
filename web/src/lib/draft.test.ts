import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {renderHook} from "@testing-library/react";
import {logout, meQuery} from "@/api/session";
import {createQueryClient} from "@/queryClient";
import {buildMe, stubFetch} from "@/test/render";
import {clearDrafts, dropExpiredDrafts, saveDrafts, setDraftOwner, takeDraft, useKeepDraft} from "./draft";

const path = "/ops/plans";

function keepDraft(value: unknown) {
  const {unmount} = renderHook(() => useKeepDraft("form", value));
  saveDrafts(path);
  unmount();
}

beforeEach(() => {
  setDraftOwner("tenant-1", "user-1");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

describe("the drafts of a sign-in", () => {
  it("gives a draft back once to the person who typed it", () => {
    keepDraft({name: "Growth"});
    setDraftOwner("tenant-1", "user-1");
    expect(takeDraft(path, "form")).toEqual({name: "Growth"});
    expect(takeDraft(path, "form")).toBeUndefined();
  });

  it.each([
    ["another person of the organization", "tenant-1", "user-2"],
    ["the same subject in another organization", "tenant-2", "user-1"],
  ])("drops the draft when %s signs in", (_who, tenant, subject) => {
    keepDraft({name: "Growth"});
    setDraftOwner(tenant, subject);
    expect(window.sessionStorage).toHaveLength(0);
    setDraftOwner("tenant-1", "user-1");
    expect(takeDraft(path, "form")).toBeUndefined();
  });

  it("learns who is signed in from the console's session", async () => {
    keepDraft({name: "Growth"});
    stubFetch(() => ({
      body: buildMe([], {tenant_id: "tenant-1", user: {subject: "user-2", name: "B", email: "b@acme.test"}}),
    }));
    await createQueryClient().fetchQuery(meQuery);
    expect(window.sessionStorage).toHaveLength(0);
  });

  it("never stores a secret, at any depth", () => {
    keepDraft({
      key: "idempotency-1",
      password: "typed-secret",
      client_secret: "typed-secret",
      nested: [{apiKey: "typed-secret", private_key: "typed-secret", accessToken: "typed-secret", name: "kept"}],
    });
    expect(JSON.stringify(Object.entries(window.sessionStorage))).not.toContain("typed-secret");
    expect(takeDraft(path, "form")).toEqual({key: "idempotency-1", nested: [{name: "kept"}]});
  });

  it("forgets a draft after fifteen minutes", () => {
    vi.useFakeTimers();
    keepDraft({name: "Growth"});
    vi.advanceTimersByTime(14 * 60_000);
    dropExpiredDrafts();
    expect(window.sessionStorage).toHaveLength(1);
    vi.advanceTimersByTime(60_000);
    expect(takeDraft(path, "form")).toBeUndefined();
    keepDraft({name: "Growth"});
    vi.advanceTimersByTime(15 * 60_000);
    dropExpiredDrafts();
    expect(window.sessionStorage).toHaveLength(0);
  });

  it("clears every draft on sign-out and leaves the rest of the tab alone", async () => {
    window.sessionStorage.setItem("other", "1");
    keepDraft({name: "Growth"});
    stubFetch(() => ({status: 204}));
    await logout();
    expect(Object.keys(window.sessionStorage)).toEqual(["other"]);
    clearDrafts();
    expect(Object.keys(window.sessionStorage)).toEqual(["other"]);
  });
});
