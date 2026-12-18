import {afterEach, describe, expect, it, vi} from "vitest";
import {screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch} from "@/test/render";
import {buildCommitLegs} from "./HoldPage";
import {checkFees, type FeeDraft} from "./FeeEditor";
import {formatDocument} from "./HoldersPage";
import type {Account, Hold} from "./queries";

const empty = {data: [], page: {has_more: false}};
const brl = {id: "as-1", code: "BRL", scale: 2, name: "Real", created_at: "", version: 1};
const ledger = {id: "l-1", name: "Main", timezone: "UTC", created_at: "2026-12-01T10:00:00Z", version: 1};

const account: Account = {
  id: "a-1",
  ledger_id: "l-1",
  name: "Wallet",
  alias: "@wallet",
  normal_side: "credit",
  allow_overdraft: true,
  status: "active",
  created_at: "2026-12-01T10:00:00Z",
  version: 1,
};

const hold: Hold = {
  id: "h-1",
  ledger_id: "l-1",
  account_id: "a-1",
  asset: "BRL",
  amount: "5000",
  committed_amount: "0",
  balance_key: "default",
  balance_version: 1,
  status: "pending",
  description: "Card authorization",
  created_at: "2026-12-01T10:00:00Z",
  version: 1,
};

const problem = (status: number, detail: string) => ({
  status,
  body: {code: "KUMI-0005", title: "Not found", status, detail},
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the holders", () => {
  it("creates a holder after checking the CPF and opens it", async () => {
    const holder = {
      id: "ho-1",
      name: "Ana Souza",
      document: "12345678901",
      type: "individual",
      status: "active",
      created_at: "2026-12-01T10:00:00Z",
      version: 1,
    };
    const calls = stubFetch(({method, path}) => {
      if (method === "GET" && path.startsWith("/api/kura/kura/v1/holders?")) return {body: empty};
      if (method === "POST" && path === "/api/kura/kura/v1/holders") return {status: 201, body: holder};
      if (path === "/api/kura/kura/v1/holders/ho-1") return {body: holder};
      if (path.startsWith("/api/kura/kura/v1/holders/ho-1/accounts")) return {body: empty};
      return undefined;
    });
    renderAt(
      "/ledger/holders",
      buildMe(["kura.listHolders", "kura.createHolder", "kura.getHolder", "kura.listHolderAccounts"]),
    );
    expect(await screen.findByText("No holders yet")).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getAllByRole("button", {name: "Create holder"})[0]);
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name"), "Ana Souza");
    await user.type(within(dialog).getByLabelText("Document"), "123.456");
    await user.click(within(dialog).getByRole("button", {name: "Create holder"}));
    expect(await within(dialog).findByText("Type the 11 digits of a CPF")).toBeInTheDocument();
    await user.clear(within(dialog).getByLabelText("Document"));
    await user.type(within(dialog).getByLabelText("Document"), "123.456.789-01");
    await user.click(within(dialog).getByRole("button", {name: "Create holder"}));

    expect(await screen.findByRole("heading", {level: 1, name: "Ana Souza"})).toBeInTheDocument();
    expect(await screen.findByText("No accounts yet")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      name: "Ana Souza",
      type: "individual",
      document: "123.456.789-01",
    });
  });

  it("shows a holder that failed to load", async () => {
    stubFetch(({path}) => (path === "/api/kura/kura/v1/holders/ho-9" ? problem(403, "No holder ho-9.") : undefined));
    renderAt("/ledger/holders/ho-9", buildMe(["kura.getHolder"]));
    expect(await screen.findByText("No holder ho-9.")).toBeInTheDocument();
  });

  it("formats a CPF and a CNPJ", () => {
    expect(formatDocument("12345678901", "individual")).toBe("123.456.789-01");
    expect(formatDocument("12345678000199", "company")).toBe("12.345.678/0001-99");
  });
});

describe("the holds", () => {
  it("lists the holds and says when there is none", async () => {
    stubFetch(({path}) => {
      if (path.startsWith("/api/kura/kura/v1/holds?")) return {body: empty};
      if (path.startsWith("/api/kura/kura/v1/assets")) return {body: {data: [brl], page: {has_more: false}}};
      return undefined;
    });
    renderAt("/ledger/holds", buildMe(["kura.listHolds"]));
    expect(await screen.findByText("No holds")).toBeInTheDocument();
  });

  it("commits a pending hold into a transaction to the counterpart", async () => {
    const shop = {...account, id: "a-2", name: "Shop", alias: "@shop"};
    const calls = stubFetch(({method, path}) => {
      if (path === "/api/kura/kura/v1/holds/h-1") return {body: hold};
      if (path === "/api/kura/kura/v1/accounts/a-1") return {body: account};
      if (path.startsWith("/api/kura/kura/v1/assets")) return {body: {data: [brl], page: {has_more: false}}};
      if (path.startsWith("/api/kura/kura/v1/accounts?"))
        return {body: {data: [account, shop], page: {has_more: false}}};
      if (method === "POST" && path === "/api/kura/kura/v1/holds/h-1/commit") {
        return {
          body: {
            hold: {...hold, status: "committed", committed_amount: "3000", transaction_id: "t-9"},
            transaction: {id: "t-9", ledger_id: "l-1", type: "hold_commit", entries: [], created_at: "", version: 1},
          },
        };
      }
      if (path === "/api/kura/kura/v1/transactions/t-9") {
        return {body: {id: "t-9", ledger_id: "l-1", type: "hold_commit", entries: [], created_at: "", version: 1}};
      }
      return undefined;
    });
    renderAt(
      "/ledger/holds/h-1",
      buildMe(["kura.getHold", "kura.getAccount", "kura.commitHold", "kura.cancelHold", "kura.getTransaction"]),
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Commit hold"}));
    const dialog = await screen.findByRole("dialog");
    const amount = within(dialog).getByLabelText("Amount to commit");
    expect(amount).toHaveValue("50.00");
    await user.clear(amount);
    await user.type(amount, "60");
    await user.click(within(dialog).getByRole("button", {name: "Commit hold"}));
    expect(await within(dialog).findByText(/up to 50.00 BRL/)).toBeInTheDocument();
    await user.clear(amount);
    await user.type(amount, "30");
    await user.click(within(dialog).getByLabelText("Counterpart account"));
    await user.click(await screen.findByRole("option", {name: "Shop (@shop)"}));
    await user.click(within(dialog).getByRole("button", {name: "Commit hold"}));

    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/commit"))).toBe(true));
    const commit = calls.find((c) => c.path.endsWith("/commit"));
    expect(commit?.body).toEqual({
      legs: [
        {account_id: "a-1", asset: "BRL", balance_key: "default", direction: "debit", amount: "3000"},
        {account_id: "a-2", asset: "BRL", direction: "credit", amount: "3000"},
      ],
      description: "Card authorization",
    });
    expect(commit?.headers.get("Idempotency-Key")).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("offers the step-up instead of the commit to a session without a second factor", async () => {
    stubFetch(({path}) => {
      if (path === "/api/kura/kura/v1/holds/h-1") return {body: hold};
      if (path.startsWith("/api/kura/kura/v1/")) return {body: empty};
      return undefined;
    });
    renderAt("/ledger/holds/h-1", buildMe(["kura.getHold"], {mfa: false}));
    expect(await screen.findByRole("button", {name: "Sign in with a second factor to move money"})).toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Commit hold"})).not.toBeInTheDocument();
  });

  it("moves the committed amount off the held balance in the direction that lowers it", () => {
    const legs = buildCommitLegs(hold, {...account, normal_side: "debit"}, "a-2", "10");
    expect(legs.map((leg) => leg.direction)).toEqual(["credit", "debit"]);
  });
});

describe("the account", () => {
  const balance = {
    account_id: "a-1",
    asset: "BRL",
    balance_key: "default",
    posted: "10000",
    on_hold: "0",
    available: "10000",
    updated_at: "2026-12-01T10:00:00Z",
    version: 3,
  };

  it("sets the overdraft limit of a balance and places a hold", async () => {
    const calls = stubFetch(({method, path}) => {
      if (path === "/api/kura/kura/v1/accounts/a-1") return {body: account};
      if (path.startsWith("/api/kura/kura/v1/accounts/a-1/balances?")) return {body: {data: [balance]}};
      if (path.startsWith("/api/kura/kura/v1/assets")) return {body: {data: [brl], page: {has_more: false}}};
      if (path.startsWith("/api/kura/kura/v1/holds?")) return {body: empty};
      if (path.startsWith("/api/kura/kura/v1/accounts/a-1/statement")) return {body: empty};
      if (method === "PUT" && path.startsWith("/api/kura/kura/v1/accounts/a-1/balances/BRL")) {
        return {body: {...balance, overdraft_limit: "20000"}};
      }
      if (method === "POST" && path === "/api/kura/kura/v1/holds") return {status: 201, body: hold};
      if (path === "/api/kura/kura/v1/holds/h-1") return {body: hold};
      return undefined;
    });
    renderAt(
      "/ledger/accounts/a-1",
      buildMe([
        "kura.getAccount",
        "kura.listBalances",
        "kura.setOverdraftLimit",
        "kura.listHolds",
        "kura.createHold",
        "kura.getHold",
      ]),
    );
    const user = userEvent.setup();
    expect(await screen.findByText("No limit")).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "Set limit"}));
    let dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Overdraft limit/), "200");
    await user.click(within(dialog).getByRole("button", {name: "Save"}));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    const put = calls.find((c) => c.method === "PUT");
    expect(put?.path).toBe("/api/kura/kura/v1/accounts/a-1/balances/BRL?balance_key=default");
    expect(put?.body).toEqual({overdraft_limit: "20000"});

    await user.click((await screen.findAllByRole("button", {name: "Place hold"}))[0]);
    dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Amount"), "50");
    await user.click(within(dialog).getByRole("button", {name: "Place hold"}));
    expect(await screen.findByRole("heading", {level: 1, name: "Card authorization"})).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      ledger_id: "l-1",
      account_id: "a-1",
      asset: "BRL",
      amount: "5000",
      balance_key: "default",
    });
  });

  it("reads a balance at an instant and says when it had not moved yet", async () => {
    const calls = stubFetch(({path}) => {
      if (path === "/api/kura/kura/v1/accounts/a-1") return {body: {...account, allow_overdraft: false}};
      if (path.startsWith("/api/kura/kura/v1/accounts/a-1/balances?")) return {body: {data: [balance]}};
      if (path.startsWith("/api/kura/kura/v1/assets")) return {body: {data: [brl], page: {has_more: false}}};
      if (path.startsWith("/api/kura/kura/v1/accounts/a-1/balances/BRL")) return problem(404, "No balance.");
      return undefined;
    });
    renderAt("/ledger/accounts/a-1", buildMe(["kura.getAccount", "kura.listBalances", "kura.getBalance"]));
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Instant"), "2026-11-01T09:30");
    await user.click(screen.getByRole("button", {name: "Read balance"}));
    expect(await screen.findByText("The balance had not moved yet at that instant.")).toBeInTheDocument();
    const read = calls.find((c) => c.path.startsWith("/api/kura/kura/v1/accounts/a-1/balances/BRL"));
    expect(read?.path).toContain("at=");
    expect(screen.queryByRole("button", {name: "Set limit"})).not.toBeInTheDocument();
  });
});

function stubLedger(extra: (method: string, path: string) => {status?: number; body?: unknown} | undefined) {
  return stubFetch(({method, path}) => {
    const answer = extra(method, path);
    if (answer) return answer;
    if (path === "/api/kura/kura/v1/ledgers/l-1") return {body: ledger};
    if (path.startsWith("/api/kura/kura/v1/assets")) return {body: {data: [brl], page: {has_more: false}}};
    if (path.startsWith("/api/kura/kura/v1/accounts?")) return {body: {data: [account], page: {has_more: false}}};
    if (path.startsWith("/api/kura/kura/v1/")) return {body: empty};
    return undefined;
  });
}
describe("the routes", () => {
  const route = {
    id: "r-1",
    ledger_id: "l-1",
    code: "pix-out",
    status: "active",
    version: 1,
    created_at: "2026-12-01T10:00:00Z",
    legs: [
      {name: "payer", direction: "debit", account_param: "payer", asset: "BRL", amount: {source: "amount"}},
      {name: "bank", direction: "credit", account_id: "a-1", asset: "BRL", amount: {source: "amount"}},
    ],
  };

  it("creates a route with a parameter leg from the ledger's tab", async () => {
    const calls = stubLedger((method, path) => {
      if (method === "POST" && path === "/api/kura/kura/v1/ledgers/l-1/routes") return {status: 201, body: route};
      if (path === "/api/kura/kura/v1/ledgers/l-1/routes/pix-out") return {body: route};
      if (path === "/api/kura/kura/v1/ledgers/l-1/routes/pix-out/fees") return problem(404, "No fee package.");
      return undefined;
    });
    renderAt(
      "/ledger/l-1",
      buildMe(["kura.getLedger", "kura.listRoutes", "kura.createRoute", "kura.getRoute", "kura.getFeePackage"]),
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", {name: "Routes"}));
    expect(await screen.findByText("No routes yet")).toBeInTheDocument();
    await user.click(screen.getAllByRole("button", {name: "Create route"})[0]);
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Code"), "pix-out");
    await user.type(within(dialog).getByLabelText("Leg name", {selector: "#route-leg-0-name"}), "payer");
    await user.click(within(dialog).getByLabelText("Account", {selector: "#route-leg-0-mode"}));
    await user.click(await screen.findByRole("option", {name: "Parameter"}));
    await user.type(within(dialog).getByLabelText("Parameter name"), "payer");
    await user.click(within(dialog).getByLabelText("Asset", {selector: "#route-leg-0-asset"}));
    await user.click(await screen.findByRole("option", {name: "BRL"}));
    await user.click(within(dialog).getByRole("button", {name: "Create route"}));
    expect(await within(dialog).findAllByText(/Use lower case letters, digits and underscores/)).not.toHaveLength(0);

    await user.type(within(dialog).getByLabelText("Leg name", {selector: "#route-leg-1-name"}), "bank");
    await user.click(within(dialog).getByLabelText("Account", {selector: "#route-leg-1-account"}));
    await user.click(await screen.findByRole("option", {name: "Wallet (@wallet)"}));
    await user.click(within(dialog).getByLabelText("Asset", {selector: "#route-leg-1-asset"}));
    await user.click(await screen.findByRole("option", {name: "BRL"}));
    await user.click(within(dialog).getByRole("button", {name: "Create route"}));

    expect(await screen.findByText("No fee package")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      code: "pix-out",
      legs: [
        {name: "payer", direction: "debit", asset: "BRL", amount: {source: "amount"}, account_param: "payer"},
        {name: "bank", direction: "credit", asset: "BRL", amount: {source: "amount"}, account_id: "a-1"},
      ],
    });
  });

  it("shows a route that failed to load", async () => {
    stubLedger((_, path) =>
      path === "/api/kura/kura/v1/ledgers/l-1/routes/nope" ? problem(403, "No route nope.") : undefined,
    );
    renderAt("/ledger/l-1/routes/nope", buildMe(["kura.getRoute"]));
    expect(await screen.findByText("No route nope.")).toBeInTheDocument();
  });

  it("checks the tiers of a fee before saving", () => {
    const draft: FeeDraft = {
      id: 1,
      name: "pix_fee",
      asset: "BRL",
      debit: {mode: "param", accountId: "", param: "payer", balanceKey: ""},
      credit: {mode: "account", accountId: "a-1", param: "", balanceKey: ""},
      tiers: [
        {id: 2, from: "0", basisPoints: "150", fixed: ""},
        {id: 3, from: "0", basisPoints: "20000", fixed: ""},
      ],
      minimum: "5",
      maximum: "1",
    };
    const {invalid, fees} = checkFees([draft], [brl]);
    expect([...invalid].toSorted()).toEqual(["1.maximum", "3.basisPoints", "3.from"]);
    expect(fees[0].tiers[0]).toEqual({from_amount: "0", basis_points: 150, fixed: undefined});
  });

  it("saves a fee package with a tier", async () => {
    const calls = stubLedger((method, path) => {
      if (path === "/api/kura/kura/v1/ledgers/l-1/routes/pix-out") return {body: route};
      if (method === "GET" && path === "/api/kura/kura/v1/ledgers/l-1/routes/pix-out/fees") {
        return problem(404, "No fee package.");
      }
      if (method === "PUT" && path === "/api/kura/kura/v1/ledgers/l-1/routes/pix-out/fees") {
        return {
          body: {
            id: "f-1",
            ledger_id: "l-1",
            route_code: "pix-out",
            status: "active",
            version: 1,
            created_at: "",
            exemptions: {},
            fees: [
              {
                name: "pix_fee",
                asset: "BRL",
                debit: {account_param: "payer"},
                credit: {account_id: "a-1"},
                tiers: [{from_amount: "0", basis_points: 100}],
              },
            ],
          },
        };
      }
      return undefined;
    });
    renderAt("/ledger/l-1/routes/pix-out", buildMe(["kura.getRoute", "kura.getFeePackage", "kura.putFeePackage"]));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Set fees"}));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Fee"), "pix_fee");
    await user.click(within(dialog).getByLabelText("Charged to"));
    await user.click(await screen.findByRole("option", {name: "Parameter"}));
    await user.type(within(dialog).getByLabelText("Parameter name"), "payer");
    await user.click(within(dialog).getByLabelText("Account", {selector: "#fee-0-credit-account"}));
    await user.click(await screen.findByRole("option", {name: "Wallet (@wallet)"}));
    await user.type(within(dialog).getByLabelText("Basis points"), "100");
    await user.click(within(dialog).getByRole("button", {name: "Save fee package"}));

    expect(await screen.findByText("Fee package version 1 saved")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
      fees: [
        {
          name: "pix_fee",
          asset: "BRL",
          debit: {account_param: "payer"},
          credit: {account_id: "a-1"},
          tiers: [{from_amount: "0", basis_points: 100}],
        },
      ],
      exemptions: {},
    });
  });
});

describe("the scheduled transactions and daily closes", () => {
  it("cancels a scheduled transaction that is still waiting", async () => {
    const scheduled = {
      id: "s-1",
      ledger_id: "l-1",
      status: "scheduled",
      execute_at: "2027-01-05T09:00:00Z",
      created_at: "2026-12-01T10:00:00Z",
      description: "Rent",
      legs: [{account_id: "a-1", asset: "BRL", direction: "debit", amount: "100000"}],
      version: 1,
    };
    const calls = stubFetch(({method, path}) => {
      if (path === "/api/kura/kura/v1/scheduled-transactions/s-1") return {body: scheduled};
      if (method === "POST" && path === "/api/kura/kura/v1/scheduled-transactions/s-1/cancel") {
        return {body: {...scheduled, status: "canceled", canceled_at: "2026-12-02T10:00:00Z"}};
      }
      if (path.startsWith("/api/kura/kura/v1/assets")) return {body: {data: [brl], page: {has_more: false}}};
      if (path.startsWith("/api/kura/kura/v1/accounts?")) return {body: {data: [account], page: {has_more: false}}};
      return undefined;
    });
    renderAt("/ledger/scheduled/s-1", buildMe(["kura.getScheduledTransaction", "kura.cancelScheduledTransaction"]));
    const user = userEvent.setup();
    expect(await screen.findByRole("heading", {level: 1, name: "Rent"})).toBeInTheDocument();
    expect(await screen.findByText("Wallet")).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "Cancel schedule"}));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", {name: "Cancel schedule"}));
    expect(await screen.findByText("Scheduled transaction canceled")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(true);
  });

  it("shows the checks a daily close failed", async () => {
    const close = {
      ledger_id: "l-1",
      day: "2026-12-01",
      status: "unbalanced",
      timezone: "UTC",
      starts_at: "2026-12-01T00:00:00Z",
      ends_at: "2026-12-02T00:00:00Z",
      closed_at: "2026-12-02T00:05:00Z",
      transactions_count: 3,
      operations_count: 6,
      balances_count: 2,
      assets: [{asset: "BRL", debits: "500", credits: "400", noted_debits: "0", noted_credits: "0", entries_count: 6}],
      discrepancies: [{check: "zero_sum", asset: "BRL", expected: "0", actual: "100"}],
    };
    stubFetch(({path}) => {
      if (path === "/api/kura/kura/v1/ledgers/l-1/closes/2026-12-01") return {body: close};
      if (path.startsWith("/api/kura/kura/v1/assets")) return {body: {data: [brl], page: {has_more: false}}};
      if (path.startsWith("/api/kura/kura/v1/")) return {body: empty};
      return undefined;
    });
    renderAt("/ledger/l-1/closes/2026-12-01", buildMe(["kura.getDailyClose", "kura.listDailyCloseBalances"]));
    expect(await screen.findByText("1 check failed")).toBeInTheDocument();
    expect(screen.getByText(/expected 0, found 100/)).toBeInTheDocument();
    expect(await screen.findByText("No balance moved that day")).toBeInTheDocument();
  });

  it("refuses to schedule a transaction for an instant gone by", async () => {
    stubFetch(({path}) => {
      if (path === "/api/kura/kura/v1/ledgers/l-1") return {body: ledger};
      if (path.startsWith("/api/kura/kura/v1/")) return {body: empty};
      return undefined;
    });
    renderAt(
      "/ledger/l-1",
      buildMe(["kura.getLedger", "kura.listScheduledTransactions", "kura.createScheduledTransaction"]),
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", {name: "Scheduled"}));
    expect(await screen.findByText("Nothing scheduled")).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "Schedule transaction"}));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Posts at"), "2020-01-01T10:00");
    await user.click(within(dialog).getByRole("button", {name: "Schedule transaction"}));
    expect(await within(dialog).findByText("Pick an instant still to come")).toBeInTheDocument();
  });
});

describe("the reversal", () => {
  it("offers the step-up instead of the reversal to a session without a second factor", async () => {
    stubFetch(({path}) => {
      if (path === "/api/kura/kura/v1/transactions/t-1") {
        return {body: {id: "t-1", ledger_id: "l-1", type: "posting", entries: [], created_at: "", version: 1}};
      }
      if (path.startsWith("/api/kura/kura/v1/")) return {body: empty};
      return undefined;
    });
    renderAt("/ledger/transactions/t-1", buildMe(["kura.getTransaction"], {mfa: false}));
    expect(await screen.findByRole("button", {name: "Sign in with a second factor to reverse"})).toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Reverse"})).not.toBeInTheDocument();
  });
});
