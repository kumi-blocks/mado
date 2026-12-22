import type {HttpHandler} from "msw";
import {kuraHttp} from "../http";
import {describeOwnLicense, listTenantLicenses} from "../data/licenses";
import {readPersona} from "../personas";
import {makeId} from "../seed";
import {kuraStore as store} from "../data/kura";
import {buildClose, buildCloseBalances, buildCloses, listCloseDays} from "../data/kura-closes";
import type {Account, FeePackage, Route} from "../data/kura-catalog";
import {
  buildFeeDrafts,
  buildRouteDrafts,
  buildRoutedDrafts,
  buildStatement,
  cancelHold,
  commitHold,
  type Draft,
  ensureBalance,
  findAccount,
  findFees,
  findRoute,
  findTransaction,
  type Hold,
  isFailure,
  type Leg,
  placeHold,
  postTransaction,
  readAvailable,
  readBalanceId,
  readPointAt,
  reverseTransaction,
  toBalance,
} from "../data/kura-store";

interface ListQuery {
  get(name: "limit" | "cursor"): string | null;
}

function readOffset(cursor: string | null): number {
  if (!cursor) return 0;
  try {
    const offset = Number(atob(cursor).replace("offset:", ""));
    return Number.isInteger(offset) && offset >= 0 ? offset : 0;
  } catch {
    return 0;
  }
}

function paginate<Item>(items: Item[], query: ListQuery) {
  const limit = Math.min(Math.max(Number(query.get("limit") ?? "50") || 50, 1), 200);
  const offset = readOffset(query.get("cursor"));
  const data = items.slice(offset, offset + limit);
  const more = offset + limit < items.length;
  return {data, page: more ? {has_more: true, next_cursor: btoa(`offset:${offset + limit}`)} : {has_more: false}};
}

function buildProblem<Code extends string, Status extends number>(
  status: Status,
  code: Code,
  title: string,
  detail?: string,
) {
  return {type: "about:blank", title, status, code, detail, trace_id: makeId(`kura:trace:${code}:${title}`)};
}

function notFound(what: string) {
  return buildProblem(404, "KUMI-0005", `${what} not found`);
}

function readNow(): string {
  return new Date().toISOString();
}

function newestFirst<Item extends {created_at: string}>(items: Item[]): Item[] {
  return [...items].toSorted((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
}

function toDrafts(legs: Leg[]): Draft[] {
  return legs.map((leg) => ({
    account_id: leg.account_id,
    asset: leg.asset,
    balance_key: leg.balance_key ?? "default",
    direction: leg.direction,
    amount: BigInt(leg.amount),
    kind: "principal",
  }));
}

function settleDue() {
  const at = readNow();
  for (const hold of store.holds) {
    if (hold.status === "pending" && hold.expires_at && hold.expires_at <= at) {
      cancelHold(store, hold, hold.expires_at, "expired");
    }
  }
  for (const scheduled of store.scheduled) {
    if (scheduled.status !== "scheduled" || scheduled.execute_at > at) continue;
    const routed = scheduled.route_code
      ? buildRoutedDrafts(
          store,
          {
            ledger_id: scheduled.ledger_id,
            route_code: scheduled.route_code,
            route_version: scheduled.route_version,
            amount: BigInt(scheduled.amount ?? "0"),
            accounts: scheduled.accounts ?? {},
            at,
          },
          true,
        )
      : {route: undefined, drafts: toDrafts(scheduled.legs ?? [])};
    const posted = isFailure(routed)
      ? routed
      : postTransaction(store, {
          ledger_id: scheduled.ledger_id,
          drafts: routed.drafts,
          at,
          description: scheduled.description,
          external_id: scheduled.external_id,
          group_id: scheduled.group_id,
          metadata: scheduled.metadata,
          route_code: scheduled.route_code,
          route_version: routed.route?.version,
          scheduled_transaction_id: scheduled.id,
        });
    scheduled.executed_at = at;
    scheduled.version += 1;
    if (isFailure(posted)) {
      scheduled.status = "failed";
      scheduled.failure = {code: posted.failure, detail: posted.detail};
    } else {
      scheduled.status = "posted";
      scheduled.transaction_id = posted.id;
    }
  }
}

function listLatestRoutes(ledgerId: string): Route[] {
  const latest = new Map<string, Route>();
  for (const route of store.routes) {
    if (route.ledger_id === ledgerId) latest.set(route.code, route);
  }
  return [...latest.values()].toSorted((a, b) => a.code.localeCompare(b.code));
}

function publishRoute(route: Route, changes: Partial<Route>): Route {
  const next: Route = {...route, ...changes, version: route.version + 1, created_at: readNow()};
  store.routes.push(next);
  return next;
}

function publishFees(base: FeePackage, changes: Partial<FeePackage>): FeePackage {
  const next: FeePackage = {...base, ...changes, version: base.version + 1, created_at: readNow()};
  store.fees.push(next);
  return next;
}

function hasPendingHold(accountId: string): boolean {
  return store.holds.some((hold) => hold.account_id === accountId && hold.status === "pending");
}

function hasMoney(account: Account): boolean {
  for (const balance of store.balances.values()) {
    if (balance.account_id === account.id && balance.posted !== 0n) return true;
  }
  return false;
}

const ledgerHandlers = [
  kuraHttp.get("/kura/v1/ledgers", ({query, response}) =>
    response(200).json(paginate(newestFirst(store.ledgers), query)),
  ),
  kuraHttp.post("/kura/v1/ledgers", async ({request, response}) => {
    const body = await request.json();
    const ledger = {
      id: crypto.randomUUID(),
      name: body.name,
      timezone: body.timezone ?? "America/Sao_Paulo",
      metadata: body.metadata,
      created_at: readNow(),
      version: 1,
    };
    store.ledgers.push(ledger);
    return response(201).json(ledger);
  }),
  kuraHttp.get("/kura/v1/ledgers/{ledger_id}", ({params, response}) => {
    const ledger = store.ledgers.find((candidate) => candidate.id === params.ledger_id);
    return ledger ? response(200).json(ledger) : response(404).json(notFound("Ledger"));
  }),
  kuraHttp.get("/kura/v1/ledgers/{ledger_id}/closes", ({params, query, response}) => {
    const closes = buildCloses(store, params.ledger_id, query.get("from") ?? undefined, query.get("to") ?? undefined);
    return response(200).json(paginate(closes, query));
  }),
  kuraHttp.get("/kura/v1/ledgers/{ledger_id}/closes/{day}", ({params, response}) => {
    if (!listCloseDays().includes(params.day) || !store.ledgers.some((ledger) => ledger.id === params.ledger_id)) {
      return response(404).json(notFound("Daily close"));
    }
    return response(200).json(buildClose(store, params.ledger_id, params.day));
  }),
  kuraHttp.get("/kura/v1/ledgers/{ledger_id}/closes/{day}/balances", ({params, query, response}) => {
    if (!listCloseDays().includes(params.day)) return response(404).json(notFound("Daily close"));
    const account = query.get("account_id");
    const asset = query.get("asset");
    const rows = buildCloseBalances(store, params.ledger_id, params.day).filter(
      (row) => (!account || row.account_id === account) && (!asset || row.asset === asset),
    );
    return response(200).json(paginate(rows, query));
  }),
];

const routeHandlers = [
  kuraHttp.get("/kura/v1/ledgers/{ledger_id}/routes", ({params, query, response}) =>
    response(200).json(paginate(listLatestRoutes(params.ledger_id), query)),
  ),
  kuraHttp.post("/kura/v1/ledgers/{ledger_id}/routes", async ({params, request, response}) => {
    const body = await request.json();
    if (findRoute(store, params.ledger_id, body.code)) {
      return response(409).json(buildProblem(409, "KUMI-0006", "A route with this code already exists"));
    }
    const route: Route = {
      id: crypto.randomUUID(),
      ledger_id: params.ledger_id,
      code: body.code,
      description: body.description,
      legs: body.legs,
      metadata: body.metadata,
      status: "active",
      created_at: readNow(),
      version: 1,
    };
    store.routes.push(route);
    return response(201).json(route);
  }),
  kuraHttp.get("/kura/v1/ledgers/{ledger_id}/routes/{route_code}", ({params, response}) => {
    const route = findRoute(store, params.ledger_id, params.route_code);
    return route ? response(200).json(route) : response(404).json(notFound("Route"));
  }),
  kuraHttp.put("/kura/v1/ledgers/{ledger_id}/routes/{route_code}", async ({params, request, response}) => {
    const route = findRoute(store, params.ledger_id, params.route_code);
    if (!route) return response(404).json(notFound("Route"));
    const body = await request.json();
    return response(200).json(
      publishRoute(route, {
        legs: body.legs,
        description: body.description,
        metadata: body.metadata ?? route.metadata,
        status: "active",
      }),
    );
  }),
  kuraHttp.delete("/kura/v1/ledgers/{ledger_id}/routes/{route_code}", ({params, response}) => {
    const route = findRoute(store, params.ledger_id, params.route_code);
    if (!route) return response(404).json(notFound("Route"));
    if (route.status === "inactive") return response(200).json(route);
    return response(200).json(publishRoute(route, {status: "inactive"}));
  }),
  kuraHttp.get("/kura/v1/ledgers/{ledger_id}/routes/{route_code}/versions/{route_version}", ({params, response}) => {
    const route = findRoute(store, params.ledger_id, params.route_code, Number(params.route_version));
    return route ? response(200).json(route) : response(404).json(notFound("Route version"));
  }),
  kuraHttp.get("/kura/v1/ledgers/{ledger_id}/routes/{route_code}/fees", ({params, response}) => {
    const fees = findFees(store, params.ledger_id, params.route_code);
    return fees ? response(200).json(fees) : response(404).json(notFound("Fee package"));
  }),
  kuraHttp.put("/kura/v1/ledgers/{ledger_id}/routes/{route_code}/fees", async ({params, request, response}) => {
    const route = findRoute(store, params.ledger_id, params.route_code);
    const body = await request.json();
    if (!route) return response(422).json(buildProblem(422, "KURA-0010", "Unknown route"));
    const current = findFees(store, params.ledger_id, params.route_code);
    const changes = {
      fees: body.fees,
      description: body.description,
      exemptions: body.exemptions ?? {},
      metadata: body.metadata,
      status: "active" as const,
    };
    if (current) return response(200).json(publishFees(current, changes));
    const created: FeePackage = {
      ...changes,
      id: crypto.randomUUID(),
      ledger_id: params.ledger_id,
      route_code: params.route_code,
      created_at: readNow(),
      version: 1,
    };
    store.fees.push(created);
    return response(201).json(created);
  }),
  kuraHttp.delete("/kura/v1/ledgers/{ledger_id}/routes/{route_code}/fees", ({params, response}) => {
    const current = findFees(store, params.ledger_id, params.route_code);
    if (!current) return response(404).json(notFound("Fee package"));
    if (current.status === "inactive") return response(200).json(current);
    return response(200).json(publishFees(current, {status: "inactive"}));
  }),
  kuraHttp.get("/kura/v1/ledgers/{ledger_id}/routes/{route_code}/fees/versions/{fee_version}", ({params, response}) => {
    const fees = findFees(store, params.ledger_id, params.route_code, Number(params.fee_version));
    return fees ? response(200).json(fees) : response(404).json(notFound("Fee package version"));
  }),
  kuraHttp.post(
    "/kura/v1/ledgers/{ledger_id}/routes/{route_code}/fees/simulation",
    async ({params, request, response}) => {
      const body = await request.json();
      const route = findRoute(store, params.ledger_id, params.route_code, body.route_version);
      if (!route) return response(422).json(buildProblem(422, "KURA-0010", "Unknown route"));
      const amount = BigInt(body.amount);
      const accounts = body.accounts ?? {};
      const principal = buildRouteDrafts(route, amount, accounts);
      if (isFailure(principal)) {
        return response(422).json(
          buildProblem(422, principal.failure, "Legs do not match the route", principal.detail),
        );
      }
      const fees = findFees(store, params.ledger_id, params.route_code);
      const legs = [...principal, ...buildFeeDrafts(store, fees, amount, accounts, readNow(), false)].filter(
        (draft) => draft.amount > 0n,
      );
      return response(200).json({
        ledger_id: params.ledger_id,
        route_code: route.code,
        route_version: route.version,
        fee_version: fees?.status === "active" ? fees.version : undefined,
        amount: body.amount,
        legs: legs.map((draft) => ({...draft, amount: draft.amount.toString()})),
      });
    },
  ),
];

const catalogHandlers = [
  kuraHttp.get("/kura/v1/assets", ({query, response}) => response(200).json(paginate(store.assets, query))),
  kuraHttp.post("/kura/v1/assets", async ({request, response}) => {
    const body = await request.json();
    if (store.assets.some((asset) => asset.code === body.code)) {
      return response(409).json(buildProblem(409, "KUMI-0006", "An asset with this code already exists"));
    }
    const asset = {
      id: crypto.randomUUID(),
      code: body.code,
      name: body.name,
      scale: body.scale,
      metadata: body.metadata,
      created_at: readNow(),
      version: 1,
    };
    store.assets.push(asset);
    return response(201).json(asset);
  }),
  kuraHttp.get("/kura/v1/assets/{asset}", ({params, response}) => {
    const asset = store.assets.find((candidate) => candidate.code === params.asset);
    return asset ? response(200).json(asset) : response(404).json(notFound("Asset"));
  }),
  kuraHttp.get("/kura/v1/holders", ({query, response}) => {
    const type = query.get("type");
    const status = query.get("status");
    const holders = newestFirst(store.holders).filter(
      (holder) => (!type || holder.type === type) && (!status || holder.status === status),
    );
    return response(200).json(paginate(holders, query));
  }),
  kuraHttp.post("/kura/v1/holders", async ({request, response}) => {
    const body = await request.json();
    if (store.holders.some((holder) => holder.document === body.document)) {
      return response(409).json(buildProblem(409, "KUMI-0006", "A holder with this document already exists"));
    }
    const holder = {
      id: crypto.randomUUID(),
      name: body.name,
      type: body.type,
      document: body.document,
      metadata: body.metadata,
      status: "active" as const,
      created_at: readNow(),
      version: 1,
    };
    store.holders.push(holder);
    return response(201).json(holder);
  }),
  kuraHttp.get("/kura/v1/holders/{holder_id}", ({params, response}) => {
    const holder = store.holders.find((candidate) => candidate.id === params.holder_id);
    return holder ? response(200).json(holder) : response(404).json(notFound("Holder"));
  }),
  kuraHttp.patch("/kura/v1/holders/{holder_id}", async ({params, request, response}) => {
    const holder = store.holders.find((candidate) => candidate.id === params.holder_id);
    if (!holder) return response(404).json(notFound("Holder"));
    const body = await request.json();
    holder.name = body.name ?? holder.name;
    holder.status = body.status ?? holder.status;
    holder.metadata = body.metadata ?? holder.metadata;
    holder.version += 1;
    return response(200).json(holder);
  }),
  kuraHttp.get("/kura/v1/holders/{holder_id}/accounts", ({params, query, response}) => {
    if (!store.holders.some((holder) => holder.id === params.holder_id)) {
      return response(404).json(notFound("Holder"));
    }
    const accounts = newestFirst(store.accounts).filter((account) => account.holder_id === params.holder_id);
    return response(200).json(paginate(accounts, query));
  }),
];

const accountHandlers = [
  kuraHttp.get("/kura/v1/accounts", ({query, response}) => {
    const ledger = query.get("ledger_id");
    const external = query.get("external_id");
    const alias = query.get("alias");
    const holder = query.get("holder_id");
    const accounts = newestFirst(store.accounts).filter(
      (account) =>
        (!ledger || account.ledger_id === ledger) &&
        (!external || account.external_id === external) &&
        (!alias || account.alias === alias) &&
        (!holder || account.holder_id === holder),
    );
    return response(200).json(paginate(accounts, query));
  }),
  kuraHttp.post("/kura/v1/accounts", async ({request, response}) => {
    const body = await request.json();
    if (!store.ledgers.some((ledger) => ledger.id === body.ledger_id)) {
      return response(422).json(buildProblem(422, "KURA-0014", "Unknown ledger"));
    }
    if (body.holder_id && !store.holders.some((holder) => holder.id === body.holder_id)) {
      return response(422).json(buildProblem(422, "KURA-0021", "Unknown holder"));
    }
    const taken = store.accounts.some(
      (account) =>
        (account.ledger_id === body.ledger_id && account.alias === body.alias) ||
        (body.external_id !== undefined && account.external_id === body.external_id),
    );
    if (taken) return response(409).json(buildProblem(409, "KUMI-0006", "The alias or external id is already in use"));
    const account: Account = {
      id: crypto.randomUUID(),
      ledger_id: body.ledger_id,
      alias: body.alias,
      name: body.name,
      holder_id: body.holder_id,
      external_id: body.external_id,
      metadata: body.metadata,
      normal_side: body.normal_side ?? "credit",
      allow_overdraft: body.allow_overdraft ?? false,
      status: "active",
      created_at: readNow(),
      version: 1,
    };
    store.accounts.push(account);
    return response(201).json(account);
  }),
  kuraHttp.get("/kura/v1/accounts/{account_id}", ({params, response}) => {
    const account = findAccount(store, params.account_id);
    return account ? response(200).json(account) : response(404).json(notFound("Account"));
  }),
  kuraHttp.patch("/kura/v1/accounts/{account_id}", async ({params, request, response}) => {
    const account = findAccount(store, params.account_id);
    if (!account) return response(404).json(notFound("Account"));
    const body = await request.json();
    if (body.status && account.status === "closed") {
      return response(409).json(buildProblem(409, "KURA-0015", "The account is closed"));
    }
    if (body.status === "closed" && (hasMoney(account) || hasPendingHold(account.id))) {
      return response(422).json(
        buildProblem(422, "KURA-0017", "The account still has money or pending holds", "Zero every balance first."),
      );
    }
    if (body.holder_id && !store.holders.some((holder) => holder.id === body.holder_id)) {
      return response(422).json(buildProblem(422, "KURA-0021", "Unknown holder"));
    }
    account.name = body.name ?? account.name;
    account.status = body.status ?? account.status;
    account.holder_id = body.holder_id ?? account.holder_id;
    account.metadata = body.metadata ?? account.metadata;
    account.version += 1;
    return response(200).json(account);
  }),
  kuraHttp.get("/kura/v1/accounts/{account_id}/balances", ({params, query, response}) => {
    if (!findAccount(store, params.account_id)) return response(404).json(notFound("Account"));
    const at = query.get("at");
    const balances = [...store.balances.values()]
      .filter((balance) => balance.account_id === params.account_id && balance.version > 0)
      .flatMap((balance) => {
        if (!at) return [toBalance(store, balance)];
        const point = readPointAt(balance, at);
        return point ? [toBalance(store, balance, point)] : [];
      })
      .toSorted((a, b) => a.asset.localeCompare(b.asset) || a.balance_key.localeCompare(b.balance_key));
    return response(200).json(paginate(balances, query));
  }),
  kuraHttp.get("/kura/v1/accounts/{account_id}/balances/{asset}", ({params, query, response}) => {
    const balance = store.balances.get(
      readBalanceId(params.account_id, params.asset, query.get("balance_key") ?? "default"),
    );
    if (!balance || balance.version === 0) return response(404).json(notFound("Balance"));
    const at = query.get("at");
    if (!at) return response(200).json(toBalance(store, balance));
    const point = readPointAt(balance, at);
    return point ? response(200).json(toBalance(store, balance, point)) : response(404).json(notFound("Balance"));
  }),
  kuraHttp.put("/kura/v1/accounts/{account_id}/balances/{asset}", async ({params, query, request, response}) => {
    const account = findAccount(store, params.account_id);
    if (!account) return response(404).json(notFound("Account"));
    if (!store.assets.some((asset) => asset.code === params.asset)) {
      return response(422).json(buildProblem(422, "KURA-0009", "Unknown asset"));
    }
    const body = await request.json();
    if (body.overdraft_limit !== undefined && !account.allow_overdraft) {
      return response(400).json(
        buildProblem(400, "KUMI-0001", "Invalid request", "The account does not allow overdraft."),
      );
    }
    const balance = ensureBalance(store, account.id, params.asset, query.get("balance_key") ?? "default");
    balance.overdraft_limit = body.overdraft_limit;
    balance.version += 1;
    balance.updated_at = readNow();
    return response(200).json(toBalance(store, balance));
  }),
  kuraHttp.get("/kura/v1/accounts/{account_id}/statement", ({params, query, response}) => {
    if (!findAccount(store, params.account_id)) return response(404).json(notFound("Account"));
    const asset = query.get("asset") ?? "";
    const from = query.get("from");
    const to = query.get("to");
    const rows = buildStatement(store, params.account_id, asset, query.get("balance_key") ?? "default").filter(
      (row) => (!from || row.created_at >= from) && (!to || row.created_at < to),
    );
    return response(200).json(paginate(rows, query));
  }),
];

const transactionHandlers = [
  kuraHttp.get("/kura/v1/transactions", ({query, response}) => {
    settleDue();
    const ledger = query.get("ledger_id");
    const external = query.get("external_id");
    const transactions = newestFirst(store.transactions).filter(
      (transaction) =>
        (!ledger || transaction.ledger_id === ledger) && (!external || transaction.external_id === external),
    );
    return response(200).json(paginate(transactions, query));
  }),
  kuraHttp.post("/kura/v1/transactions", async ({request, response}) => {
    const body = await request.json();
    if (!store.ledgers.some((ledger) => ledger.id === body.ledger_id)) {
      return response(422).json(buildProblem(422, "KURA-0014", "Unknown ledger"));
    }
    if (body.route_code && body.legs) {
      return response(400).json(
        buildProblem(400, "KUMI-0001", "Invalid request", "legs come from the route template; do not send them."),
      );
    }
    const at = readNow();
    const routed = body.route_code
      ? buildRoutedDrafts(
          store,
          {
            ledger_id: body.ledger_id,
            route_code: body.route_code,
            route_version: body.route_version,
            amount: BigInt(body.amount ?? "0"),
            accounts: body.accounts ?? {},
            at,
          },
          !body.noted,
        )
      : {route: undefined, drafts: toDrafts(body.legs ?? [])};
    if (isFailure(routed)) return response(422).json(buildProblem(422, routed.failure, "Route refused", routed.detail));
    const posted = postTransaction(store, {
      ledger_id: body.ledger_id,
      drafts: routed.drafts,
      at,
      noted: body.noted,
      description: body.description,
      external_id: body.external_id,
      group_id: body.group_id,
      metadata: body.metadata,
      route_code: body.route_code,
      route_version: routed.route?.version,
    });
    if (isFailure(posted)) {
      return response(422).json(buildProblem(422, posted.failure, "Transaction refused", posted.detail));
    }
    return response(201).json(posted);
  }),
  kuraHttp.get("/kura/v1/transactions/{transaction_id}", ({params, response}) => {
    const transaction = findTransaction(store, params.transaction_id);
    return transaction ? response(200).json(transaction) : response(404).json(notFound("Transaction"));
  }),
  kuraHttp.post("/kura/v1/transactions/{transaction_id}/reversal", async ({params, request, response}) => {
    const original = findTransaction(store, params.transaction_id);
    if (!original) return response(404).json(notFound("Transaction"));
    const body = await request.json();
    const reversal = reverseTransaction(store, original, {
      at: readNow(),
      legs: body.legs,
      description: body.description,
      external_id: body.external_id,
      metadata: body.metadata,
    });
    if (!isFailure(reversal)) return response(201).json(reversal);
    if (reversal.failure === "KURA-0006") {
      return response(409).json(buildProblem(409, reversal.failure, "Already reversed", reversal.detail));
    }
    return response(422).json(buildProblem(422, reversal.failure, "Reversal refused", reversal.detail));
  }),
];

function findHold(holdId: string): Hold | undefined {
  return store.holds.find((hold) => hold.id === holdId);
}

const holdHandlers = [
  kuraHttp.get("/kura/v1/holds", ({query, response}) => {
    settleDue();
    const account = query.get("account_id");
    const status = query.get("status");
    const external = query.get("external_id");
    const holds = newestFirst(store.holds).filter(
      (hold) =>
        (!account || hold.account_id === account) &&
        (!status || hold.status === status) &&
        (!external || hold.external_id === external),
    );
    return response(200).json(paginate(holds, query));
  }),
  kuraHttp.post("/kura/v1/holds", async ({request, response}) => {
    const body = await request.json();
    if (!store.ledgers.some((ledger) => ledger.id === body.ledger_id)) {
      return response(422).json(buildProblem(422, "KURA-0014", "Unknown ledger"));
    }
    const account = findAccount(store, body.account_id);
    if (!account || account.ledger_id !== body.ledger_id) {
      return response(422).json(buildProblem(422, "KURA-0008", "Unknown account"));
    }
    if (!store.assets.some((asset) => asset.code === body.asset)) {
      return response(422).json(buildProblem(422, "KURA-0009", "Unknown asset"));
    }
    if (account.status === "blocked") return response(422).json(buildProblem(422, "KURA-0002", "Account blocked"));
    if (account.status === "closed") return response(422).json(buildProblem(422, "KURA-0016", "Account closed"));
    const balanceKey = body.balance_key ?? "default";
    const amount = BigInt(body.amount);
    if (!account.allow_overdraft && readAvailable(store, account.id, body.asset, balanceKey) < amount) {
      return response(422).json(buildProblem(422, "KURA-0001", "Insufficient funds"));
    }
    const hold = placeHold(store, {
      id: crypto.randomUUID(),
      ledger_id: body.ledger_id,
      account_id: account.id,
      asset: body.asset,
      balance_key: balanceKey,
      amount: body.amount,
      committed_amount: "0",
      status: "pending",
      created_at: readNow(),
      expires_at: body.expires_at,
      description: body.description,
      external_id: body.external_id,
      metadata: body.metadata,
    });
    return response(201).json(hold);
  }),
  kuraHttp.get("/kura/v1/holds/{hold_id}", ({params, response}) => {
    settleDue();
    const hold = findHold(params.hold_id);
    return hold ? response(200).json(hold) : response(404).json(notFound("Hold"));
  }),
  kuraHttp.post("/kura/v1/holds/{hold_id}/cancel", ({params, response}) => {
    settleDue();
    const hold = findHold(params.hold_id);
    if (!hold) return response(404).json(notFound("Hold"));
    if (hold.status !== "pending") {
      return response(409).json(buildProblem(409, "KURA-0003", "The hold is not pending"));
    }
    cancelHold(store, hold, readNow(), "requested");
    return response(200).json(hold);
  }),
  kuraHttp.post("/kura/v1/holds/{hold_id}/commit", async ({params, request, response}) => {
    settleDue();
    const hold = findHold(params.hold_id);
    if (!hold) return response(404).json(notFound("Hold"));
    if (hold.status !== "pending") {
      return response(409).json(buildProblem(409, "KURA-0003", "The hold is not pending"));
    }
    const body = await request.json();
    const at = readNow();
    const amount = BigInt(body.amount ?? hold.amount);
    const counterpart = store.accounts.find(
      (account) =>
        account.ledger_id === hold.ledger_id &&
        account.normal_side === "debit" &&
        account.status === "active" &&
        account.id !== hold.account_id,
    );
    const routed = body.route_code
      ? buildRoutedDrafts(
          store,
          {
            ledger_id: hold.ledger_id,
            route_code: body.route_code,
            route_version: body.route_version,
            amount,
            accounts: body.accounts ?? {},
            at,
          },
          true,
        )
      : {
          route: undefined,
          drafts: body.legs?.length
            ? toDrafts(body.legs)
            : [
                {
                  account_id: hold.account_id,
                  asset: hold.asset,
                  balance_key: hold.balance_key,
                  direction: "debit" as const,
                  amount,
                  kind: "principal" as const,
                },
                {
                  account_id: counterpart?.id ?? "",
                  asset: hold.asset,
                  balance_key: "default",
                  direction: "credit" as const,
                  amount,
                  kind: "principal" as const,
                },
              ],
        };
    if (isFailure(routed)) return response(422).json(buildProblem(422, routed.failure, "Route refused", routed.detail));
    const transaction = commitHold(store, hold, routed.drafts, {
      at,
      description: body.description ?? hold.description,
      external_id: body.external_id,
      group_id: body.group_id,
      metadata: body.metadata,
      route_code: body.route_code,
      route_version: routed.route?.version,
    });
    if (isFailure(transaction)) {
      return response(422).json(buildProblem(422, transaction.failure, "Commit refused", transaction.detail));
    }
    return response(200).json({hold, transaction});
  }),
];

const scheduledHandlers = [
  kuraHttp.get("/kura/v1/scheduled-transactions", ({query, response}) => {
    settleDue();
    const ledger = query.get("ledger_id");
    const status = query.get("status");
    const external = query.get("external_id");
    const rows = [...store.scheduled]
      .toSorted((a, b) => (a.execute_at < b.execute_at ? 1 : -1))
      .filter(
        (row) =>
          (!ledger || row.ledger_id === ledger) &&
          (!status || row.status === status) &&
          (!external || row.external_id === external),
      );
    return response(200).json(paginate(rows, query));
  }),
  kuraHttp.post("/kura/v1/scheduled-transactions", async ({request, response}) => {
    const body = await request.json();
    if (!store.ledgers.some((ledger) => ledger.id === body.ledger_id)) {
      return response(422).json(buildProblem(422, "KURA-0014", "Unknown ledger"));
    }
    if (body.route_code && !findRoute(store, body.ledger_id, body.route_code)) {
      return response(422).json(buildProblem(422, "KURA-0010", "Unknown route"));
    }
    const scheduled = {
      id: crypto.randomUUID(),
      ledger_id: body.ledger_id,
      legs: body.legs,
      route_code: body.route_code,
      route_version: body.route_version,
      amount: body.amount,
      accounts: body.accounts,
      description: body.description,
      external_id: body.external_id,
      group_id: body.group_id,
      metadata: body.metadata,
      execute_at: body.execute_at,
      created_at: readNow(),
      status: "scheduled" as const,
      version: 1,
    };
    store.scheduled.push(scheduled);
    return response(201).json(scheduled);
  }),
  kuraHttp.get("/kura/v1/scheduled-transactions/{scheduled_transaction_id}", ({params, response}) => {
    settleDue();
    const scheduled = store.scheduled.find((row) => row.id === params.scheduled_transaction_id);
    return scheduled ? response(200).json(scheduled) : response(404).json(notFound("Scheduled transaction"));
  }),
  kuraHttp.post("/kura/v1/scheduled-transactions/{scheduled_transaction_id}/cancel", ({params, response}) => {
    settleDue();
    const scheduled = store.scheduled.find((row) => row.id === params.scheduled_transaction_id);
    if (!scheduled) return response(404).json(notFound("Scheduled transaction"));
    if (scheduled.status !== "scheduled") {
      return response(409).json(buildProblem(409, "KURA-0024", "The scheduled transaction can no longer be canceled"));
    }
    scheduled.status = "canceled";
    scheduled.canceled_at = readNow();
    scheduled.version += 1;
    return response(200).json(scheduled);
  }),
];

const licenseHandlers = [
  kuraHttp.get("/kura/v1/license", ({response}) => {
    const {tenantId} = readPersona();
    const license = listTenantLicenses(tenantId)[0];
    if (!license) return response(404).json(buildProblem(404, "KUMI-0005", "No license is installed"));
    const {id, products, not_before, expires_at, state} = describeOwnLicense(license);
    return response(200).json({
      license_id: id,
      products: products ?? [],
      not_before,
      expires_at,
      days_remaining: Math.floor((new Date(expires_at).getTime() - Date.now()) / 86_400_000),
      state: state === "expiring" || state === "expired" ? state : "active",
      registry_matches: true,
    });
  }),
];

export const kuraHandlers: HttpHandler[] = [
  ...licenseHandlers,
  ...ledgerHandlers,
  ...routeHandlers,
  ...catalogHandlers,
  ...accountHandlers,
  ...transactionHandlers,
  ...holdHandlers,
  ...scheduledHandlers,
];
