import {describe, expect, it} from "vitest";
import {buildMe} from "@/test/render";
import {
  buildScopeTables,
  dropBaseline,
  listBaseline,
  listOfferedModules,
  previewPages,
  readScopeLabel,
  type ScopeEntry,
} from "./scopes";

function buildScope(name: string, marks: Partial<ScopeEntry> = {}): ScopeEntry {
  return {
    name,
    description: name,
    money: false,
    step_up: false,
    fresh_mfa: false,
    platform_only: false,
    separated: false,
    baseline: false,
    callers: null,
    label: {en: "", pt: ""},
    ...marks,
  };
}

const modules = [
  {
    module: "kura",
    block: "kura",
    scopes: [
      buildScope("kura:transactions:reverse", {money: true}),
      buildScope("kura:transactions:write", {money: true}),
      buildScope("kura:transactions:read", {label: {en: "Transactions", pt: "Transações"}}),
      buildScope("kura:ledgers:read", {label: {en: "Ledgers", pt: ""}}),
    ],
  },
  {module: "nagare", block: "nagare", scopes: [buildScope("nagare:events:read")]},
  {module: "kagi", block: "kagi", scopes: [buildScope("kagi:users:read")]},
];

const catalog = {
  operations: [
    {name: "kura.listLedgers", scope: "kura:ledgers:read", step_up: false, fresh_mfa: false},
    {name: "kagi.listUsers", scope: "kagi:users:read", step_up: false, fresh_mfa: false},
    {name: "nagare.listEvents", scope: "nagare:events:read", step_up: false, fresh_mfa: false},
  ],
};

const me = buildMe([], {
  products: [
    {name: "kura", installed: true, contracted: true, usage_blocked: false},
    {name: "nagare", installed: true, contracted: false, usage_blocked: false},
  ],
  scopes: ["kura:transactions:read", "kura:transactions:write", "kagi:users:read"],
});

describe("the profile editor's grid", () => {
  it("offers identity always and a product only once contracted", () => {
    expect(listOfferedModules(me, modules).map((m) => m.module)).toEqual(["kura", "kagi"]);
    expect(listOfferedModules({...me, area: "platform"}, modules)).toHaveLength(3);
  });

  it("offers an installed extension, on or off, and not one the installation does not run", () => {
    const nagare = {name: "nagare", installed: true, enabled: true, always_on: false};
    const offer = (extension: typeof nagare) =>
      listOfferedModules({...me, extensions: [extension]}, modules).map((m) => m.module);
    expect(offer(nagare)).toEqual(["kura", "nagare", "kagi"]);
    expect(offer({...nagare, enabled: false})).toEqual(["kura", "nagare", "kagi"]);
    expect(offer({...nagare, installed: false})).toEqual(["kura", "kagi"]);
  });

  it("groups each module by page and resource, read and write first, and blocks what the editor does not hold", () => {
    const [kura] = buildScopeTables(me, modules, "en");
    expect(kura.rows.map((row) => [row.page, row.resource])).toEqual([
      ["Ledgers", "ledgers"],
      ["Transactions", "transactions"],
    ]);
    const transactions = kura.rows[1];
    expect(transactions.cells.map((cell) => [cell.action, cell.blocked])).toEqual([
      ["read", null],
      ["write", null],
      ["reverse", "notHeld"],
    ]);
  });

  it("leaves out a scope that takes only apps, which no profile may give", () => {
    const mamori = {
      module: "mamori",
      block: "mamori",
      scopes: [
        buildScope("mamori:decisions:read", {callers: ["person", "app"]}),
        buildScope("mamori:decisions:write", {callers: ["app"]}),
      ],
    };
    const [table] = buildScopeTables({...me, products: [{...me.products![0], name: "mamori"}]}, [mamori], "en");
    expect(table.rows.flatMap((row) => row.cells.map((cell) => cell.scope.name))).toEqual(["mamori:decisions:read"]);
  });

  it("names each page in the UI's language, in English when Kagi has no Portuguese label", () => {
    const [kura] = buildScopeTables(me, modules, "pt-BR");
    expect(kura.rows.map((row) => row.page)).toEqual(["Ledgers", "Transações"]);
  });

  it("reads the label Kagi answers for a scope, or its resource while it has none", () => {
    const transactions = buildScope("kura:transactions:read", {label: {en: "Transactions", pt: "Transações"}});
    expect(readScopeLabel(transactions, "en")).toBe("Transactions");
    expect(readScopeLabel(transactions, "pt")).toBe("Transações");
    expect(readScopeLabel(buildScope("kura:ledgers:read", {label: {en: "Ledgers", pt: ""}}), "pt")).toBe("Ledgers");
    expect(readScopeLabel(buildScope("kura:ledger_accounts:read"), "en")).toBe("ledger_accounts");
  });

  it("previews the pages a profile opens", () => {
    expect(
      previewPages(buildMe([]), ["kagi:users:read", "kura:ledgers:read"], catalog).map((page) => page.key),
    ).toEqual(["ledgers", "team"]);
  });

  it("leaves the baseline every person holds out of what a profile sends", () => {
    const withBaseline = [
      ...modules,
      {module: "kanri", block: "kanri", scopes: [buildScope("kanri:tenant:read", {baseline: true})]},
    ];
    expect(listBaseline(withBaseline)).toEqual(["kanri:tenant:read"]);
    expect(dropBaseline(withBaseline, ["kanri:tenant:read", "kura:ledgers:read"])).toEqual(["kura:ledgers:read"]);
  });
});
