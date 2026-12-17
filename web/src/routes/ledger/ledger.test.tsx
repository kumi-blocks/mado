import {afterEach, describe, expect, it, vi} from "vitest";
import {screen} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch, TENANT} from "@/test/render";

const ledger = {id: "l-1", name: "Main", timezone: "UTC", created_at: "2026-12-01T10:00:00Z", version: 1};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the ledger", () => {
  it("lists the transactions of a ledger and offers to post one", async () => {
    stubFetch(({path}) => {
      if (path === "/api/kura/kura/v1/ledgers/l-1") return {body: ledger};
      if (path.startsWith("/api/kura/kura/v1/transactions")) {
        return {
          body: {
            data: [
              {
                id: "t-1",
                ledger_id: "l-1",
                type: "posting",
                description: "Top up",
                entries: [],
                created_at: "2026-12-01T10:00:00Z",
                version: 1,
              },
            ],
            page: {has_more: false},
          },
        };
      }
      if (path.startsWith("/api/kura/kura/v1/accounts")) return {body: {data: [], page: {has_more: false}}};
      return undefined;
    });
    renderAt(`/t/${TENANT}/ledger/l-1`, buildMe(["kura.getLedger", "kura.listTransactions", "kura.createTransaction"]));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", {name: "Transactions"}));
    expect(await screen.findByText("Top up")).toBeInTheDocument();
    expect(screen.getByRole("button", {name: "New transaction"})).toBeInTheDocument();
  });

  it("sends a session without a second factor to the step-up before posting", async () => {
    const assign = vi.fn<(url: string) => void>();
    stubFetch(({path}) => {
      if (path === "/api/kura/kura/v1/ledgers/l-1") return {body: ledger};
      if (path.startsWith("/api/kura/kura/v1/")) return {body: {data: [], page: {has_more: false}}};
      return undefined;
    });
    renderAt(`/t/${TENANT}/ledger/l-1`, buildMe(["kura.getLedger", "kura.listTransactions"], {mfa: false}));
    vi.stubGlobal("location", {
      origin: window.location.origin,
      pathname: `/t/${TENANT}/ledger/l-1`,
      search: "",
      assign,
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", {name: "Transactions"}));
    expect(screen.queryByRole("button", {name: "New transaction"})).not.toBeInTheDocument();
    await user.click(await screen.findByRole("button", {name: "Sign in with a second factor to post"}));
    expect(assign).toHaveBeenCalledWith(`/bff/login?step_up=1&return_to=%2Ft%2F${TENANT}%2Fledger%2Fl-1`);
  });
});
