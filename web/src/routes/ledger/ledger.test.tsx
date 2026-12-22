import {afterEach, describe, expect, it, vi} from "vitest";
import {screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch} from "@/test/render";

const ledger = {id: "l-1", name: "Main", timezone: "UTC", created_at: "2026-12-01T10:00:00Z", version: 1};

function readNames() {
  return within(screen.getByRole("table", {name: "Ledgers"}))
    .getAllByRole("link")
    .map((link) => link.textContent);
}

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
    renderAt(`/ledger/l-1`, buildMe(["kura.getLedger", "kura.listTransactions", "kura.createTransaction"]));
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
    renderAt(`/ledger/l-1`, buildMe(["kura.getLedger", "kura.listTransactions"], {mfa: false}));
    vi.stubGlobal("location", {
      origin: window.location.origin,
      pathname: `/ledger/l-1`,
      search: "",
      assign,
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", {name: "Transactions"}));
    expect(screen.queryByRole("button", {name: "New transaction"})).not.toBeInTheDocument();
    await user.click(await screen.findByRole("button", {name: "Sign in with a second factor to post"}));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/sign-in?return_to=%2Fledger%2Fl-1&step_up=true"));
  });

  it("sorts the ledgers by name and opens one from its name", async () => {
    const archive = {...ledger, id: "l-2", name: "Archive", created_at: "2026-11-01T10:00:00Z"};
    stubFetch(({path}) => {
      if (path.startsWith("/api/kura/kura/v1/ledgers?"))
        return {body: {data: [ledger, archive], page: {has_more: false}}};
      return undefined;
    });
    renderAt(`/ledger`, buildMe(["kura.listLedgers"]));
    const user = userEvent.setup();
    await screen.findByRole("link", {name: "Main"});
    expect(readNames()).toEqual(["Main", "Archive"]);
    await user.click(screen.getByRole("button", {name: "Name"}));
    expect(readNames()).toEqual(["Archive", "Main"]);
    await user.click(screen.getByRole("button", {name: "Name"}));
    expect(readNames()).toEqual(["Main", "Archive"]);
    expect(screen.getByRole("columnheader", {name: "Name"})).toHaveAttribute("aria-sort", "descending");

    await user.type(screen.getByRole("searchbox", {name: "Search ledgers"}), "arch");
    expect(readNames()).toEqual(["Archive"]);
    expect(screen.queryByRole("button", {name: "Create ledger"})).not.toBeInTheDocument();
  });

  it("says what a ledger is when there is none, and keeps a refused create inside the dialog", async () => {
    const calls = stubFetch(({method, path}) => {
      if (method === "GET" && path.startsWith("/api/kura/kura/v1/ledgers?"))
        return {body: {data: [], page: {has_more: false}}};
      if (method === "POST" && path === "/api/kura/kura/v1/ledgers") {
        return {
          status: 409,
          body: {code: "KURA-9999", title: "Conflict", status: 409, detail: "A ledger named Main already exists."},
        };
      }
      return undefined;
    });
    renderAt(`/ledger`, buildMe(["kura.listLedgers", "kura.createLedger"]));
    const user = userEvent.setup();
    expect(await screen.findByText("No ledgers yet")).toBeInTheDocument();
    const actions = screen.getAllByRole("button", {name: "Create ledger"});
    expect(actions).toHaveLength(2);
    await user.click(actions[1]);
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", {name: "Create ledger"}));
    expect(await within(dialog).findByText("Required")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);

    await user.type(within(dialog).getByLabelText("Name"), "Main");
    await user.click(within(dialog).getByRole("button", {name: "Create ledger"}));
    expect(await within(dialog).findByText("A ledger named Main already exists.")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")?.headers.get("Idempotency-Key")).toBeTruthy();

    await user.click(within(dialog).getByRole("button", {name: "Cancel"}));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await user.click(screen.getAllByRole("button", {name: "Create ledger"})[0]);
    const reopened = await screen.findByRole("dialog");
    expect(within(reopened).queryByText("A ledger named Main already exists.")).not.toBeInTheDocument();
  });

  it("names every leg that is missing an account, an asset or an amount before posting", async () => {
    const calls = stubFetch(({path}) => {
      if (path === "/api/kura/kura/v1/ledgers/l-1") return {body: ledger};
      if (path.startsWith("/api/kura/kura/v1/")) return {body: {data: [], page: {has_more: false}}};
      return undefined;
    });
    renderAt(`/ledger/l-1`, buildMe(["kura.getLedger", "kura.listTransactions", "kura.createTransaction"]));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", {name: "Transactions"}));
    expect(await screen.findByText("No transactions yet")).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "New transaction"}));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", {name: "New transaction"}));
    expect(within(dialog).getAllByText("Pick an account", {selector: "[role=alert]"})).toHaveLength(2);
    expect(within(dialog).getAllByText("Pick an asset", {selector: "[role=alert]"})).toHaveLength(2);
    expect(within(dialog).getAllByText("Type an amount above zero that the asset can hold")).toHaveLength(2);
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("shows what a transaction moved, with account names and amounts in the asset's decimals", async () => {
    stubFetch(({path}) => {
      if (path === "/api/kura/kura/v1/transactions/t-1") {
        return {
          body: {
            id: "t-1",
            ledger_id: "l-1",
            type: "posting",
            description: "Top up",
            entries: [
              {
                id: "e-1",
                account_id: "a-1",
                asset: "BRL",
                direction: "debit",
                amount: "1050",
                balance_key: "default",
                kind: "principal",
                balance_after: "1050",
              },
              {
                id: "e-2",
                account_id: "a-2",
                asset: "BRL",
                direction: "credit",
                amount: "1050",
                balance_key: "default",
                kind: "principal",
              },
            ],
            created_at: "2026-12-01T10:00:00Z",
            version: 1,
          },
        };
      }
      if (path === "/api/kura/kura/v1/ledgers/l-1") return {body: ledger};
      if (path.startsWith("/api/kura/kura/v1/accounts?")) {
        return {
          body: {
            data: [
              {
                id: "a-1",
                ledger_id: "l-1",
                name: "Cash",
                alias: "@cash",
                normal_side: "debit",
                status: "active",
                allow_overdraft: false,
                created_at: "",
                version: 1,
              },
            ],
            page: {has_more: false},
          },
        };
      }
      if (path.startsWith("/api/kura/kura/v1/assets?")) {
        return {
          body: {
            data: [{id: "as-1", code: "BRL", name: "Real", scale: 2, created_at: "", version: 1}],
            page: {has_more: false},
          },
        };
      }
      return undefined;
    });
    renderAt(
      `/ledger/transactions/t-1`,
      buildMe(["kura.getTransaction", "kura.getLedger", "kura.listAccounts", "kura.listAssets"]),
    );
    expect(await screen.findByRole("heading", {level: 1, name: "Top up"})).toBeInTheDocument();
    expect(await screen.findAllByRole("link", {name: "Main"})).toHaveLength(2);
    const entries = screen.getByRole("table", {name: "Entries"});
    expect(await within(entries).findByText("Cash")).toBeInTheDocument();
    expect(within(entries).getByText("a-2")).toBeInTheDocument();
    expect(within(entries).getAllByText("R$10.50")).toHaveLength(3);
    expect(screen.queryByRole("button", {name: "Reverse transaction"})).not.toBeInTheDocument();
  });
});
