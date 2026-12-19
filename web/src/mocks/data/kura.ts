import {
  accounts as seedAccounts,
  daysAgo,
  daysAhead,
  holdId,
  ledgers,
  makeId,
  minutesAgo,
  now,
  transactionId,
} from "../seed";
import {extraAccounts} from "./kura-catalog";
import {
  buildRouteDrafts,
  buildRoutedDrafts,
  cancelHold,
  commitHold,
  createStore,
  type Draft,
  ensureBalance,
  findAccount,
  findRoute,
  type Hold,
  isFailure,
  type KuraStore,
  placeHold,
  postTransaction,
  readAvailable,
  reverseTransaction,
  type ScheduledTransaction,
  type Transaction,
} from "./kura-store";

const HOUR = 3_600_000;
const OFFSET = 3 * HOUR;

export function readLocalDay(iso: string): string {
  return new Date(Date.parse(iso) - OFFSET).toISOString().slice(0, 10);
}

function createRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const merchants = [
  {id: seedAccounts.padaria.id, weight: 0.5, label: "Padaria Grão Dourado"},
  {id: seedAccounts.oficina.id, weight: 0.25, label: "Oficina Rota Sul"},
  {id: seedAccounts.estudio.id, weight: 0.25, label: "Estúdio Maré Alta"},
];

const people = [
  {id: seedAccounts.livia.id, label: "Lívia Prado"},
  {id: seedAccounts.gustavo.id, label: "Gustavo Arantes"},
  {id: seedAccounts.helio.id, label: "Hélio Bastos"},
];

const cardholders = [
  {id: extraAccounts.cardLivia.id, label: "Lívia Prado"},
  {id: extraAccounts.cardGustavo.id, label: "Gustavo Arantes"},
];

const shops = [
  {name: "Mercado Bom Vizinho", mcc: "5411"},
  {name: "Posto Serra Azul", mcc: "5541"},
  {name: "Farmácia Vida Plena", mcc: "5912"},
  {name: "Livraria Página Nova", mcc: "5942"},
  {name: "Restaurante Fogo Brando", mcc: "5812"},
  {name: "Hotel Vila Cedro", mcc: "7011"},
  {name: "Cinema Lanterna", mcc: "7832"},
];

const months = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

interface Event {
  at: string;
  order: number;
  run: () => void;
}

class History {
  readonly store: KuraStore = createStore();
  private readonly random = createRandom(20_261_219);
  private readonly events: Event[] = [];
  private counter = 0;
  private order = 0;

  pick<Item>(items: Item[]): Item {
    return items[Math.floor(this.random() * items.length)];
  }

  fraction(): number {
    return this.random();
  }

  chance(probability: number): boolean {
    return this.random() < probability;
  }

  amount(min: number, max: number, step = 10): bigint {
    const value = min + this.random() * (max - min);
    return BigInt(Math.max(step, Math.round(value / step) * step));
  }

  hex(length: number): string {
    let value = "";
    while (value.length < length) value += Math.floor(this.random() * 16).toString(16);
    return value;
  }

  timeOn(day: number): string {
    if (day === 0) return minutesAgo(10 + Math.floor(this.random() * 480));
    return daysAgo(day, 11 + Math.floor(this.random() * 12), Math.floor(this.random() * 60));
  }

  at(at: string, run: () => void) {
    if (at > now.toISOString()) return;
    this.order += 1;
    this.events.push({at, order: this.order, run});
  }

  run() {
    this.events.sort((a, b) => (a.at === b.at ? a.order - b.order : a.at < b.at ? -1 : 1));
    for (const event of this.events) event.run();
  }

  nextId(): string {
    return transactionId(this.counter + 1);
  }

  accept(posted: Transaction | {failure: string}): Transaction | undefined {
    if ("failure" in posted) return undefined;
    this.counter += 1;
    return posted;
  }

  route(
    ledgerId: string,
    code: string,
    amount: bigint,
    params: Record<string, string>,
    at: string,
    extra: {description: string; external_id?: string; group_id?: string; metadata?: Record<string, string>},
  ): Transaction | undefined {
    const routed = buildRoutedDrafts(
      this.store,
      {ledger_id: ledgerId, route_code: code, amount, accounts: params, at},
      true,
      true,
    );
    if (isFailure(routed)) return undefined;
    return this.accept(
      postTransaction(this.store, {
        ...extra,
        id: this.nextId(),
        ledger_id: ledgerId,
        drafts: routed.drafts,
        at,
        route_code: code,
        route_version: routed.route.version,
      }),
    );
  }

  legs(
    ledgerId: string,
    drafts: Draft[],
    at: string,
    extra: {description: string; external_id?: string; group_id?: string; metadata?: Record<string, string>},
  ): Transaction | undefined {
    return this.accept(postTransaction(this.store, {...extra, id: this.nextId(), ledger_id: ledgerId, drafts, at}));
  }

  reverse(original: Transaction, at: string, description: string, reason: string, legs?: Draft[]) {
    return this.accept(
      reverseTransaction(this.store, original, {
        id: this.nextId(),
        at,
        description,
        metadata: {reason, requested_by: "support"},
        legs: legs?.map((leg) => ({...leg, amount: leg.amount.toString()})),
      }),
    );
  }
}

function buildLeg(
  accountId: string,
  asset: string,
  direction: Draft["direction"],
  amount: bigint,
  kind: Draft["kind"] = "principal",
): Draft {
  return {account_id: accountId, asset, balance_key: "default", direction, amount, kind};
}

function addDailyActivity(history: History, day: number) {
  const main = ledgers.main.id;
  const date = new Date(Date.parse(daysAgo(day, 15)) - OFFSET);
  const weekday = date.getUTCDay();
  const businessDay = weekday !== 0 && weekday !== 6;
  const activePeople = people.filter((person) => person.id !== seedAccounts.helio.id || day > 21);

  if (history.chance(0.3)) {
    const person = history.pick(activePeople);
    const at = history.timeOn(day);
    const e2e = `E${history.hex(8).toUpperCase()}${at.slice(0, 10).replaceAll("-", "")}${history.hex(11)}`;
    history.at(at, () =>
      history.route(main, "pix.cash-in", history.amount(15_000, 350_000), {destination: person.id}, at, {
        description: "PIX recebido de outra instituição",
        external_id: e2e,
        metadata: {channel: "pix", end_to_end_id: e2e, origin_ispb: "99999999"},
      }),
    );
  }
  if (history.chance(0.1)) {
    const merchant = history.pick(merchants);
    const at = history.timeOn(day);
    const e2e = `E${history.hex(8).toUpperCase()}${at.slice(0, 10).replaceAll("-", "")}${history.hex(11)}`;
    history.at(at, () =>
      history.route(main, "pix.cash-in", history.amount(40_000, 420_000), {destination: merchant.id}, at, {
        description: `PIX recebido de cliente externo — ${merchant.label}`,
        external_id: e2e,
        metadata: {channel: "pix", end_to_end_id: e2e, origin_ispb: "99999998"},
      }),
    );
  }
  const transfers = (history.chance(0.5) ? 1 : 0) + (history.chance(0.2) ? 1 : 0);
  for (let index = 0; index < transfers; index += 1) {
    const payer = history.pick(activePeople);
    const toMerchant = history.chance(0.75);
    const payee = toMerchant
      ? history.pick(merchants)
      : history.pick(people.filter((person) => person.id !== payer.id && person.id !== seedAccounts.helio.id));
    const amount = toMerchant ? history.amount(1_890, 48_000) : history.amount(5_000, 120_000, 500);
    const at = history.timeOn(day);
    const group = makeId(`kura:group:pix:${day}:${index}`);
    const e2e = `E${history.hex(8).toUpperCase()}${at.slice(0, 10).replaceAll("-", "")}${history.hex(11)}`;
    const cashback = toMerchant && history.chance(0.3);
    history.at(at, () => {
      const posted = history.route(main, "pix.transfer", amount, {source: payer.id, destination: payee.id}, at, {
        description: toMerchant ? `Pagamento PIX — ${payee.label}` : `PIX para ${payee.label}`,
        external_id: e2e,
        group_id: group,
        metadata: {channel: "pix", end_to_end_id: e2e, initiated_by: "app"},
      });
      if (posted && cashback) {
        const later = new Date(Date.parse(at) + 2 * 60_000).toISOString();
        history.route(main, "loyalty.cashback", amount / 100n, {member: payer.id}, later, {
          description: `Cashback em pontos — ${payee.label}`,
          group_id: group,
          metadata: {campaign: "pix-cashback-1pct", source_transaction: posted.id},
        });
      }
    });
  }
  if (businessDay && history.chance(0.4)) {
    const roll = history.chance(0.5) ? merchants[0] : history.pick(merchants.slice(1));
    const at = daysAgo(day, 9, 30 + Math.floor(history.chance(0.5) ? 5 : 15));
    const gross = history.amount(120_000, 1_800_000);
    const batch = `B-${readLocalDay(at).replaceAll("-", "")}-${history.hex(4).toUpperCase()}`;
    history.at(at, () =>
      history.route(main, "card.settlement", gross, {merchant: roll.id}, at, {
        description: `Liquidação de vendas no cartão — ${roll.label}`,
        external_id: `settle-${batch.toLowerCase()}`,
        metadata: {batch, sales_count: String(8 + Math.floor(Number(gross) / 9_000)), cycle: "D+1"},
      }),
    );
  }
  if (day % 7 === 3) {
    const at = daysAgo(day, 18, 5);
    history.at(at, () => {
      const amount = readAvailable(history.store, seedAccounts.float.id, "BRL");
      if (amount > 0n) {
        history.route(main, "card.scheme-funding", amount, {}, at, {
          description: "Repasse semanal da bandeira",
          external_id: `funding-${readLocalDay(at)}`,
          metadata: {network: "orla-card-network", wire_reference: `WR${history.hex(10).toUpperCase()}`},
        });
      }
    });
  }
  merchants.forEach((merchant, index) => {
    if (day % 9 !== index * 3) return;
    const at = daysAgo(day, 17, 10 + index * 7);
    history.at(at, () => {
      const available = readAvailable(history.store, merchant.id, "BRL") - 1_000n;
      const amount = ((available * 8n) / 10n / 10_000n) * 10_000n;
      if (amount <= 0n) return;
      history.route(main, "merchant.payout", amount, {merchant: merchant.id}, at, {
        description: `Saque para conta externa — ${merchant.label}`,
        external_id: `payout-${readLocalDay(at)}-${index + 1}`,
        metadata: {destination_bank: "999", destination_branch: "0001", method: "ted"},
      });
    });
  });
  if (day % 7 === 5) {
    const at = daysAgo(day, 21, 0);
    history.at(at, () => {
      const amount = (readAvailable(history.store, seedAccounts.padaria.id, "BRL") * 5n) / 100n;
      if (amount <= 0n) return;
      history.legs(
        main,
        [
          buildLeg(seedAccounts.padaria.id, "BRL", "debit", amount),
          buildLeg(extraAccounts.padariaReserve.id, "BRL", "credit", amount),
        ],
        at,
        {description: "Retenção semanal da reserva de contestação", metadata: {policy: "rolling-reserve-5pct"}},
      );
    });
  }
  if (readLocalDay(daysAgo(day, 15)).endsWith("-01")) {
    const local = readLocalDay(daysAgo(day, 15));
    const month = months[Number(local.slice(5, 7)) - 1];
    const plans: [string, bigint, string][] = [
      [seedAccounts.padaria.id, 18_990n, "Growth"],
      [seedAccounts.estudio.id, 18_990n, "Growth"],
      [seedAccounts.oficina.id, 8_990n, "Starter"],
    ];
    plans.forEach(([accountId, amount, plan], index) => {
      const at = daysAgo(day, 8, 10 + index);
      history.at(at, () =>
        history.route(main, "fee.charge", amount, {payer: accountId}, at, {
          description: `Mensalidade plano ${plan} — ${month}/${local.slice(0, 4)}`,
          external_id: `invoice-${local.slice(0, 7)}-${index + 1}`,
          metadata: {billing_period: local.slice(0, 7), plan: plan.toLowerCase()},
        }),
      );
    });
  }
  if (day === 41 || day === 23 || day === 8) {
    const at = daysAgo(day, 14, 20);
    const usd = history.amount(20_000, 80_000, 100);
    const rate = 5.42 + history.fraction() * 0.19;
    const brl = BigInt(Math.round(Number(usd) * rate));
    history.at(at, () =>
      history.legs(
        main,
        [
          buildLeg(seedAccounts.gustavo.id, "BRL", "debit", brl),
          buildLeg(extraAccounts.fx.id, "BRL", "credit", brl),
          buildLeg(extraAccounts.fx.id, "USD", "debit", usd),
          buildLeg(seedAccounts.gustavo.id, "USD", "credit", usd),
        ],
        at,
        {
          description: "Compra de dólares — conta global",
          external_id: `fx-${readLocalDay(at)}`,
          metadata: {rate: rate.toFixed(4), pair: "USD/BRL", spread_bps: "120"},
        },
      ),
    );
  }
  addCardActivity(history, day);
  if (day > 1 && day < 50 && history.chance(0.14)) {
    const at = history.timeOn(day);
    history.at(at, () => {
      const since = new Date(Date.parse(at) - 6 * 24 * HOUR).toISOString();
      const candidates = history.store.transactions.filter(
        (transaction) =>
          transaction.created_at >= since &&
          !transaction.reversed_by &&
          (transaction.route_code === "pix.transfer" || transaction.route_code === "card.purchase"),
      );
      if (candidates.length === 0) return;
      const original = history.pick(candidates);
      history.reverse(original, at, `Estorno — ${original.description ?? "transação"}`, "customer-request");
    });
  }
}

function addCardActivity(history: History, day: number) {
  const cards = ledgers.cards.id;
  cardholders.forEach((holder, index) => {
    if (day % 9 === index * 4 || day === 59) {
      const at = daysAgo(day, 12, 15 + index);
      const amount = day === 59 ? 120_000n : history.amount(30_000, 120_000, 1_000);
      history.at(at, () =>
        history.route(cards, "card.topup", amount, {card: holder.id}, at, {
          description: `Recarga do cartão — ${holder.label}`,
          external_id: `topup-${history.hex(10)}`,
          metadata: {funding_source: "orla-wallet"},
        }),
      );
    }
  });
  if (history.chance(0.24)) {
    const holder = history.pick(cardholders);
    const shop = history.pick(shops);
    const at = history.timeOn(day);
    history.at(at, () =>
      history.route(cards, "card.purchase", history.amount(1_290, 32_000), {card: holder.id}, at, {
        description: `Compra — ${shop.name}`,
        external_id: `auth-${history.hex(12)}`,
        metadata: {merchant_name: shop.name, mcc: shop.mcc, entry_mode: history.chance(0.6) ? "contactless" : "chip"},
      }),
    );
  }
}

interface HoldPlan {
  index: number;
  account: string;
  ledger: string;
  amount: bigint;
  createdAt: string;
  shop: {name: string; mcc: string};
  expiresAt?: string;
  outcome: "pending" | "committed" | "requested" | "expired";
  settleAt?: string;
  commitAmount?: bigint;
  description?: string;
}

function addHolds(history: History) {
  const cards = ledgers.cards.id;
  const plans: HoldPlan[] = [
    {
      index: 1,
      account: extraAccounts.cardLivia.id,
      ledger: cards,
      amount: 25_000n,
      createdAt: daysAgo(10, 13, 40),
      shop: shops[1],
      outcome: "committed",
      settleAt: daysAgo(10, 14, 5),
      commitAmount: 18_742n,
    },
    {
      index: 2,
      account: extraAccounts.cardGustavo.id,
      ledger: cards,
      amount: 60_000n,
      createdAt: daysAgo(9, 22, 10),
      shop: shops[5],
      expiresAt: daysAgo(2, 22, 10),
      outcome: "committed",
      settleAt: daysAgo(7, 15, 0),
      commitAmount: 54_890n,
    },
    {
      index: 3,
      account: extraAccounts.cardLivia.id,
      ledger: cards,
      amount: 8_450n,
      createdAt: daysAgo(5, 19, 32),
      shop: shops[4],
      outcome: "committed",
      settleAt: daysAgo(4, 11, 0),
      commitAmount: 9_295n,
    },
    {
      index: 4,
      account: extraAccounts.cardGustavo.id,
      ledger: cards,
      amount: 15_000n,
      createdAt: daysAgo(3, 16, 20),
      shop: shops[0],
      outcome: "committed",
      settleAt: daysAgo(2, 10, 30),
      commitAmount: 13_418n,
    },
    {
      index: 5,
      account: extraAccounts.cardLivia.id,
      ledger: cards,
      amount: 12_900n,
      createdAt: daysAgo(12, 20, 0),
      shop: shops[6],
      outcome: "requested",
      settleAt: daysAgo(12, 23, 0),
    },
    {
      index: 6,
      account: extraAccounts.cardGustavo.id,
      ledger: cards,
      amount: 30_000n,
      createdAt: daysAgo(6, 14, 45),
      shop: shops[1],
      outcome: "requested",
      settleAt: daysAgo(6, 15, 2),
    },
    {
      index: 7,
      account: extraAccounts.cardLivia.id,
      ledger: cards,
      amount: 45_000n,
      createdAt: daysAgo(21, 18, 0),
      shop: shops[5],
      expiresAt: daysAgo(14, 18, 0),
      outcome: "expired",
    },
    {
      index: 8,
      account: extraAccounts.cardGustavo.id,
      ledger: cards,
      amount: 9_990n,
      createdAt: daysAgo(16, 12, 0),
      shop: shops[3],
      expiresAt: daysAgo(9, 12, 0),
      outcome: "expired",
    },
    {
      index: 9,
      account: extraAccounts.cardLivia.id,
      ledger: cards,
      amount: 20_000n,
      createdAt: daysAgo(2, 17, 25),
      shop: shops[1],
      expiresAt: daysAhead(5, 17),
      outcome: "pending",
    },
    {
      index: 10,
      account: extraAccounts.cardGustavo.id,
      ledger: cards,
      amount: 85_000n,
      createdAt: daysAgo(1, 21, 5),
      shop: shops[5],
      expiresAt: daysAhead(6, 21),
      outcome: "pending",
    },
    {
      index: 11,
      account: extraAccounts.cardLivia.id,
      ledger: cards,
      amount: 4_790n,
      createdAt: minutesAgo(42),
      shop: shops[2],
      expiresAt: daysAhead(7, 12),
      outcome: "pending",
    },
    {
      index: 12,
      account: seedAccounts.padaria.id,
      ledger: ledgers.main.id,
      amount: 120_000n,
      createdAt: daysAgo(6, 16, 0),
      shop: {name: "Padaria Grão Dourado", mcc: "5462"},
      outcome: "pending",
      description: "Bloqueio cautelar — contestação em análise",
    },
  ];
  for (const plan of plans) {
    const id = holdId(plan.index);
    history.at(plan.createdAt, () => {
      const isCard = plan.ledger === ledgers.cards.id;
      const hold: Omit<Hold, "balance_version" | "version"> = {
        id,
        ledger_id: plan.ledger,
        account_id: plan.account,
        asset: "BRL",
        balance_key: "default",
        amount: plan.amount.toString(),
        committed_amount: "0",
        status: "pending",
        created_at: plan.createdAt,
        expires_at: plan.expiresAt,
        description: plan.description ?? `Pré-autorização — ${plan.shop.name}`,
        external_id: isCard ? `auth-${history.hex(12)}` : `dispute-${history.hex(8)}`,
        metadata: isCard
          ? {merchant_name: plan.shop.name, mcc: plan.shop.mcc, channel: plan.index % 2 === 0 ? "ecommerce" : "pos"}
          : {case_id: `CB-${history.hex(6).toUpperCase()}`, reason: "chargeback-dispute"},
      };
      const available = readAvailable(history.store, plan.account, "BRL");
      const amount = isCard ? plan.amount : (available / 3n / 1_000n) * 1_000n;
      if (available < amount || amount <= 0n) return;
      placeHold(history.store, {...hold, amount: amount.toString()});
    });
    const settleAt = plan.outcome === "expired" ? plan.expiresAt : plan.settleAt;
    if (!settleAt) continue;
    history.at(settleAt, () => {
      const hold = history.store.holds.find((candidate) => candidate.id === id);
      if (!hold || hold.status !== "pending") return;
      if (plan.outcome === "requested" || plan.outcome === "expired") {
        cancelHold(history.store, hold, settleAt, plan.outcome);
        return;
      }
      const route = findRoute(history.store, hold.ledger_id, "card.purchase");
      if (!route) return;
      const drafts = buildRouteDrafts(route, plan.commitAmount ?? plan.amount, {card: hold.account_id});
      if (isFailure(drafts)) return;
      history.accept(
        commitHold(history.store, hold, drafts, {
          id: history.nextId(),
          at: settleAt,
          description: `Compra — ${plan.shop.name}`,
          route_code: route.code,
          route_version: route.version,
          external_id: hold.external_id,
          metadata: {merchant_name: plan.shop.name, mcc: plan.shop.mcc, capture: "final"},
        }),
      );
    });
  }
}

function addPartialChargeback(history: History) {
  const at = daysAgo(15, 16, 40);
  history.at(at, () => {
    const original = history.store.transactions
      .filter((transaction) => transaction.route_code === "card.settlement" && transaction.created_at < at)
      .at(-1);
    if (!original) return;
    const merchant = original.entries.find((entry) => entry.direction === "credit" && entry.kind === "principal");
    const float = original.entries.find((entry) => entry.direction === "debit" && entry.kind === "principal");
    if (!merchant || !float) return;
    const amount = BigInt(merchant.amount) / 10n;
    history.reverse(original, at, "Contestação parcial — chargeback de venda", "chargeback", [
      buildLeg(float.account_id, "BRL", "debit", amount),
      buildLeg(merchant.account_id, "BRL", "credit", amount),
    ]);
  });
}

function scheduledId(index: number): string {
  return makeId(`kura:scheduled:${index}`);
}

function addScheduled(history: History) {
  const main = ledgers.main.id;
  const executeAt = daysAgo(7, 12, 0);
  const posted: ScheduledTransaction = {
    id: scheduledId(4),
    ledger_id: main,
    route_code: "fee.charge",
    amount: "4990",
    accounts: {payer: seedAccounts.oficina.id},
    description: "Tarifa de manutenção de maquininha — Oficina Rota Sul",
    external_id: "sched-fee-oficina-pos-q4",
    execute_at: executeAt,
    created_at: daysAgo(9, 18, 30),
    status: "scheduled",
    metadata: {recurrence: "quarterly", requested_by: "billing"},
    version: 1,
  };
  history.store.scheduled.push(posted);
  history.at(executeAt, () => {
    const transaction = history.route(main, "fee.charge", 4_990n, {payer: seedAccounts.oficina.id}, executeAt, {
      description: posted.description ?? "",
      external_id: posted.external_id,
      metadata: posted.metadata,
    });
    if (!transaction) {
      posted.status = "failed";
      posted.failure = {code: "KURA-0001", detail: "Saldo insuficiente na data de execução."};
      posted.version = 2;
      return;
    }
    transaction.scheduled_transaction_id = posted.id;
    posted.status = "posted";
    posted.executed_at = executeAt;
    posted.transaction_id = transaction.id;
    posted.route_version = transaction.route_version;
    posted.version = 2;
  });
}

function addPendingScheduled(store: KuraStore) {
  const main = ledgers.main.id;
  const nextMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 11, 0, 0));
  store.scheduled.push(
    {
      id: scheduledId(1),
      ledger_id: main,
      route_code: "merchant.payout",
      amount: "450000",
      accounts: {merchant: seedAccounts.padaria.id},
      description: "Saque programado — Padaria Grão Dourado",
      external_id: "sched-payout-padaria-next",
      execute_at: daysAhead(1, 12),
      created_at: daysAgo(2, 19, 12),
      status: "scheduled",
      metadata: {recurrence: "weekly", requested_by: "merchant-portal"},
      version: 1,
    },
    {
      id: scheduledId(2),
      ledger_id: main,
      route_code: "fee.charge",
      amount: "18990",
      accounts: {payer: seedAccounts.estudio.id},
      description: "Mensalidade plano Growth — Estúdio Maré Alta",
      external_id: `invoice-${nextMonth.toISOString().slice(0, 7)}-2`,
      execute_at: nextMonth.toISOString(),
      created_at: daysAgo(1, 9, 0),
      status: "scheduled",
      metadata: {billing_period: nextMonth.toISOString().slice(0, 7), plan: "growth"},
      version: 1,
    },
    {
      id: scheduledId(3),
      ledger_id: main,
      legs: [
        {account_id: seedAccounts.livia.id, asset: "BRL", direction: "debit", amount: "35000", balance_key: "default"},
        {
          account_id: seedAccounts.gustavo.id,
          asset: "BRL",
          direction: "credit",
          amount: "35000",
          balance_key: "default",
        },
      ],
      description: "PIX agendado — aluguel compartilhado",
      external_id: "sched-pix-livia-0412",
      execute_at: daysAhead(3, 13),
      created_at: daysAgo(4, 20, 45),
      status: "scheduled",
      metadata: {channel: "pix", initiated_by: "app"},
      version: 1,
    },
    {
      id: scheduledId(5),
      ledger_id: main,
      route_code: "merchant.payout",
      amount: "8000000",
      accounts: {merchant: seedAccounts.oficina.id},
      description: "Saque programado — Oficina Rota Sul",
      external_id: "sched-payout-oficina-w50",
      execute_at: daysAgo(4, 12, 0),
      executed_at: daysAgo(4, 12, 0),
      created_at: daysAgo(6, 10, 15),
      status: "failed",
      failure: {code: "KURA-0001", detail: "Saldo disponível insuficiente em merchant.oficina-rota-sul na execução."},
      metadata: {recurrence: "once", requested_by: "merchant-portal"},
      version: 2,
    },
    {
      id: scheduledId(6),
      ledger_id: main,
      route_code: "merchant.payout",
      amount: "150000",
      accounts: {merchant: seedAccounts.padaria.id},
      description: "Saque programado — Padaria Grão Dourado (cancelado)",
      external_id: "sched-payout-padaria-w48",
      execute_at: daysAgo(11, 12, 0),
      created_at: daysAgo(14, 17, 0),
      canceled_at: daysAgo(12, 9, 40),
      status: "canceled",
      metadata: {recurrence: "once", requested_by: "merchant-portal", cancel_reason: "duplicated"},
      version: 2,
    },
  );
}

function buildHistory(): KuraStore {
  const history = new History();
  const {store} = history;
  const helio = findAccount(store, seedAccounts.helio.id);
  if (helio) helio.status = "active";
  ensureBalance(store, extraAccounts.fx.id, "USD", "default").overdraft_limit = "5000000";
  ensureBalance(store, extraAccounts.fx.id, "BRL", "default").overdraft_limit = "0";
  ensureBalance(store, seedAccounts.gustavo.id, "BRL", "default").overdraft_limit = "50000";
  const opening = daysAgo(60, 11, 0);
  history.at(opening, () =>
    history.legs(
      ledgers.main.id,
      [
        buildLeg(seedAccounts.settlement.id, "BRL", "debit", 250_000_000n),
        buildLeg(extraAccounts.equity.id, "BRL", "credit", 250_000_000n),
      ],
      opening,
      {
        description: "Aporte de capital — integralização",
        external_id: "capital-2026-q4",
        metadata: {board_minute: "ATA-2026-10"},
      },
    ),
  );
  for (let day = 60; day >= 0; day -= 1) addDailyActivity(history, day);
  addHolds(history);
  addPartialChargeback(history);
  addScheduled(history);
  history.run();
  addPendingScheduled(store);
  store.scheduled.sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  if (helio) helio.status = "blocked";
  return store;
}

export const kuraStore: KuraStore = buildHistory();
