import type {components} from "@/api/schema/kura";
import {
  accounts as seedAccounts,
  daysAgo,
  holders as seedHolders,
  ledgers as seedLedgers,
  makeId,
  TIME_ZONE,
} from "../seed";

type Schemas = components["schemas"];
export type Ledger = Schemas["Ledger"];
export type Asset = Schemas["Asset"];
export type Holder = Schemas["Holder"];
export type Account = Schemas["Account"];
export type Route = Schemas["Route"];
export type RouteLeg = Schemas["RouteLeg"];
export type FeePackage = Schemas["FeePackage"];
export type Fee = Schemas["Fee"];

export const extraAccounts = {
  equity: {id: makeId("kura:account:equity"), code: "orla.equity"},
  loyalty: {id: makeId("kura:account:loyalty"), code: "orla.loyalty"},
  fx: {id: makeId("kura:account:fx-desk"), code: "orla.fx-desk"},
  padariaReserve: {id: makeId("kura:account:padaria-reserve"), code: "merchant.padaria-grao-dourado.reserva"},
  oficinaLegacy: {id: makeId("kura:account:oficina-legacy"), code: "merchant.oficina-rota-sul.legado"},
  issuer: {id: makeId("kura:account:cards-issuer"), code: "cards.issuer-settlement"},
  interchange: {id: makeId("kura:account:cards-interchange"), code: "cards.interchange"},
  cardLivia: {id: makeId("kura:account:card-livia"), code: "cards.livia-prado"},
  cardGustavo: {id: makeId("kura:account:card-gustavo"), code: "cards.gustavo-arantes"},
};

export function buildLedgers(): Ledger[] {
  return [
    {
      id: seedLedgers.main.id,
      name: seedLedgers.main.name,
      timezone: TIME_ZONE,
      created_at: daysAgo(420, 13, 12),
      metadata: {code: seedLedgers.main.code, owner: "finance-operations", cost_center: "CC-1100"},
      version: 3,
    },
    {
      id: seedLedgers.cards.id,
      name: seedLedgers.cards.name,
      timezone: TIME_ZONE,
      created_at: daysAgo(180, 14, 40),
      metadata: {code: seedLedgers.cards.code, owner: "card-issuing", program: "orla-prepaid"},
      version: 1,
    },
  ];
}

export function buildAssets(): Asset[] {
  return [
    {
      id: makeId("kura:asset:BRL"),
      code: "BRL",
      name: "Real brasileiro",
      scale: 2,
      created_at: daysAgo(420, 13, 5),
      metadata: {symbol: "R$", iso_4217: "986"},
      version: 1,
    },
    {
      id: makeId("kura:asset:USD"),
      code: "USD",
      name: "Dólar americano",
      scale: 2,
      created_at: daysAgo(300, 15, 20),
      metadata: {symbol: "US$", iso_4217: "840"},
      version: 1,
    },
    {
      id: makeId("kura:asset:PTS"),
      code: "PTS",
      name: "Pontos Orla",
      scale: 0,
      created_at: daysAgo(240, 16, 0),
      metadata: {program: "orla-rewards", expires_after_days: "365"},
      version: 2,
    },
  ];
}

export function buildHolders(): Holder[] {
  return [
    {
      id: seedHolders.orla.id,
      name: seedHolders.orla.name,
      type: "company",
      document: "00000001000100",
      status: "active",
      created_at: daysAgo(420, 13, 8),
      metadata: {segment: "payment-institution", relationship: "self"},
      version: 1,
    },
    {
      id: seedHolders.padaria.id,
      name: seedHolders.padaria.name,
      type: "company",
      document: "00000002000100",
      status: "active",
      created_at: daysAgo(310, 11, 30),
      metadata: {segment: "food-service", mcc: "5462", plan: "growth", city: "Curitiba"},
      version: 2,
    },
    {
      id: seedHolders.oficina.id,
      name: seedHolders.oficina.name,
      type: "company",
      document: "00000003000100",
      status: "active",
      created_at: daysAgo(260, 17, 45),
      metadata: {segment: "automotive", mcc: "7538", plan: "starter", city: "Porto Alegre"},
      version: 1,
    },
    {
      id: seedHolders.estudio.id,
      name: seedHolders.estudio.name,
      type: "company",
      document: "00000004000100",
      status: "active",
      created_at: daysAgo(150, 12, 10),
      metadata: {segment: "wellness", mcc: "7997", plan: "growth", city: "Florianópolis"},
      version: 1,
    },
    {
      id: seedHolders.livia.id,
      name: seedHolders.livia.name,
      type: "individual",
      document: "00000000108",
      status: "active",
      created_at: daysAgo(205, 20, 3),
      metadata: {kyc_level: "full", onboarding: "app"},
      version: 1,
    },
    {
      id: seedHolders.gustavo.id,
      name: seedHolders.gustavo.name,
      type: "individual",
      document: "00000000205",
      status: "active",
      created_at: daysAgo(190, 22, 41),
      metadata: {kyc_level: "full", onboarding: "app"},
      version: 3,
    },
    {
      id: seedHolders.helio.id,
      name: seedHolders.helio.name,
      type: "individual",
      document: "00000000302",
      status: "inactive",
      created_at: daysAgo(170, 19, 15),
      metadata: {kyc_level: "basic", onboarding: "partner", inactive_reason: "kyc-review"},
      version: 4,
    },
  ];
}

interface AccountSeed {
  id: string;
  code: string;
  holder?: string;
}

function buildAccount(
  seed: AccountSeed,
  ledgerId: string,
  name: string,
  normalSide: Account["normal_side"],
  createdDaysAgo: number,
  extra: Partial<Pick<Account, "allow_overdraft" | "status" | "external_id" | "metadata" | "version">> = {},
): Account {
  return {
    id: seed.id,
    ledger_id: ledgerId,
    alias: seed.code,
    name,
    holder_id: seed.holder,
    normal_side: normalSide,
    allow_overdraft: extra.allow_overdraft ?? false,
    status: extra.status ?? "active",
    external_id: extra.external_id,
    metadata: extra.metadata,
    created_at: daysAgo(createdDaysAgo, 14, 0),
    version: extra.version ?? 1,
  };
}

export function buildAccounts(): Account[] {
  const main = seedLedgers.main.id;
  const cards = seedLedgers.cards.id;
  const orla = seedHolders.orla.id;
  return [
    buildAccount(seedAccounts.settlement, main, "Conta de liquidação (reservas)", "debit", 420, {
      metadata: {category: "asset", gl_account: "1.1.01.001"},
    }),
    buildAccount(seedAccounts.fees, main, "Receita de tarifas", "credit", 420, {
      metadata: {category: "revenue", gl_account: "7.1.01.010"},
    }),
    buildAccount(seedAccounts.float, main, "Recebíveis de cartão em trânsito", "debit", 400, {
      metadata: {category: "asset", gl_account: "1.1.03.020"},
    }),
    buildAccount({...extraAccounts.equity, holder: orla}, main, "Capital integralizado", "credit", 420, {
      metadata: {category: "equity", gl_account: "6.1.01.001"},
    }),
    buildAccount({...extraAccounts.loyalty, holder: orla}, main, "Pontos emitidos", "debit", 240, {
      metadata: {category: "liability", program: "orla-rewards"},
    }),
    buildAccount({...extraAccounts.fx, holder: orla}, main, "Mesa de câmbio", "credit", 300, {
      allow_overdraft: true,
      metadata: {category: "treasury", desk: "fx-retail"},
      version: 2,
    }),
    buildAccount(seedAccounts.padaria, main, "Padaria Grão Dourado — conta de recebimento", "credit", 310, {
      external_id: "mrc-000184",
      metadata: {settlement_cycle: "D+1", plan: "growth"},
    }),
    buildAccount(
      {...extraAccounts.padariaReserve, holder: seedHolders.padaria.id},
      main,
      "Padaria Grão Dourado — reserva de contestação",
      "credit",
      300,
      {external_id: "mrc-000184-rsv", metadata: {purpose: "chargeback-reserve", retention: "5%"}},
    ),
    buildAccount(seedAccounts.oficina, main, "Oficina Rota Sul — conta de recebimento", "credit", 260, {
      external_id: "mrc-000233",
      metadata: {settlement_cycle: "D+2", plan: "starter"},
    }),
    buildAccount(
      {...extraAccounts.oficinaLegacy, holder: seedHolders.oficina.id},
      main,
      "Oficina Rota Sul — conta antiga",
      "credit",
      255,
      {status: "closed", external_id: "mrc-000233-old", metadata: {closed_reason: "migrated"}, version: 3},
    ),
    buildAccount(seedAccounts.estudio, main, "Estúdio Maré Alta — conta de recebimento", "credit", 150, {
      external_id: "mrc-000391",
      metadata: {settlement_cycle: "D+1", plan: "growth"},
    }),
    buildAccount(seedAccounts.livia, main, "Carteira Lívia Prado", "credit", 205, {
      external_id: "wlt-108771",
      metadata: {product: "digital-wallet", tier: "plus"},
    }),
    buildAccount(seedAccounts.gustavo, main, "Carteira Gustavo Arantes", "credit", 190, {
      allow_overdraft: true,
      external_id: "wlt-109022",
      metadata: {product: "digital-wallet", tier: "premium", overdraft_product: "limite-pix"},
      version: 2,
    }),
    buildAccount(seedAccounts.helio, main, "Carteira Hélio Bastos", "credit", 170, {
      status: "blocked",
      external_id: "wlt-109340",
      metadata: {product: "digital-wallet", tier: "basic", blocked_reason: "kyc-review"},
      version: 2,
    }),
    buildAccount({...extraAccounts.issuer, holder: orla}, cards, "Liquidação com a bandeira", "debit", 180, {
      metadata: {category: "asset", network: "orla-card-network"},
    }),
    buildAccount({...extraAccounts.interchange, holder: orla}, cards, "Receita de intercâmbio", "credit", 180, {
      metadata: {category: "revenue"},
    }),
    buildAccount(
      {...extraAccounts.cardLivia, holder: seedHolders.livia.id},
      cards,
      "Cartão pré-pago Lívia Prado",
      "credit",
      160,
      {external_id: "card-acc-5521", metadata: {card_last4: "4417", product: "prepaid"}},
    ),
    buildAccount(
      {...extraAccounts.cardGustavo, holder: seedHolders.gustavo.id},
      cards,
      "Cartão pré-pago Gustavo Arantes",
      "credit",
      150,
      {external_id: "card-acc-5534", metadata: {card_last4: "9082", product: "prepaid"}},
    ),
  ];
}

function amountLeg(
  name: string,
  direction: RouteLeg["direction"],
  asset: string,
  target: {account_id: string} | {account_param: string},
): RouteLeg {
  return {name, direction, asset, ...target, amount: {source: "amount"}};
}

function shareLeg(
  name: string,
  direction: RouteLeg["direction"],
  asset: string,
  accountId: string,
  basisPoints: number,
): RouteLeg {
  return {name, direction, asset, account_id: accountId, amount: {source: "share", basis_points: basisPoints}};
}

interface RouteSeed {
  ledgerId: string;
  code: string;
  versions: {daysAgo: number; description: string; legs: RouteLeg[]; status?: Route["status"]}[];
  metadata?: Record<string, string>;
}

function expandRoute(seed: RouteSeed): Route[] {
  const id = makeId(`kura:route:${seed.ledgerId}:${seed.code}`);
  return seed.versions.map((version, index) => ({
    id,
    ledger_id: seed.ledgerId,
    code: seed.code,
    description: version.description,
    legs: version.legs,
    metadata: seed.metadata,
    status: version.status ?? "active",
    created_at: daysAgo(version.daysAgo, 15, 30),
    version: index + 1,
  }));
}

export function buildRoutes(): Route[] {
  const main = seedLedgers.main.id;
  const cards = seedLedgers.cards.id;
  const pixLegs = [
    amountLeg("Pagador", "debit", "BRL", {account_param: "source"}),
    amountLeg("Recebedor", "credit", "BRL", {account_param: "destination"}),
  ];
  const settlementLegs = [
    amountLeg("Recebíveis da bandeira", "debit", "BRL", {account_id: seedAccounts.float.id}),
    amountLeg("Lojista", "credit", "BRL", {account_param: "merchant"}),
  ];
  const seeds: RouteSeed[] = [
    {
      ledgerId: main,
      code: "pix.transfer",
      metadata: {product: "pix", owner: "payments"},
      versions: [
        {daysAgo: 300, description: "Transferência PIX entre contas Orla", legs: pixLegs},
        {daysAgo: 120, description: "Transferência PIX entre contas Orla (pagador e recebedor)", legs: pixLegs},
      ],
    },
    {
      ledgerId: main,
      code: "pix.cash-in",
      metadata: {product: "pix", owner: "payments"},
      versions: [
        {
          daysAgo: 300,
          description: "PIX recebido de outra instituição",
          legs: [
            amountLeg("Reservas", "debit", "BRL", {account_id: seedAccounts.settlement.id}),
            amountLeg("Conta creditada", "credit", "BRL", {account_param: "destination"}),
          ],
        },
      ],
    },
    {
      ledgerId: main,
      code: "card.settlement",
      metadata: {product: "acquiring", owner: "card-ops"},
      versions: [
        {daysAgo: 280, description: "Liquidação de vendas no cartão", legs: settlementLegs},
        {daysAgo: 95, description: "Liquidação de vendas no cartão (D+1)", legs: settlementLegs},
        {daysAgo: 20, description: "Liquidação de vendas no cartão, agenda D+1 e D+2", legs: settlementLegs},
      ],
    },
    {
      ledgerId: main,
      code: "card.scheme-funding",
      metadata: {product: "acquiring", owner: "treasury"},
      versions: [
        {
          daysAgo: 280,
          description: "Repasse da bandeira para as reservas",
          legs: [
            amountLeg("Reservas", "debit", "BRL", {account_id: seedAccounts.settlement.id}),
            amountLeg("Recebíveis da bandeira", "credit", "BRL", {account_id: seedAccounts.float.id}),
          ],
        },
      ],
    },
    {
      ledgerId: main,
      code: "merchant.payout",
      metadata: {product: "acquiring", owner: "treasury"},
      versions: [
        {
          daysAgo: 250,
          description: "Saque do lojista para conta externa",
          legs: [
            amountLeg("Lojista", "debit", "BRL", {account_param: "merchant"}),
            amountLeg("Reservas", "credit", "BRL", {account_id: seedAccounts.settlement.id}),
          ],
        },
      ],
    },
    {
      ledgerId: main,
      code: "fee.charge",
      metadata: {product: "billing", owner: "finance-operations"},
      versions: [
        {
          daysAgo: 250,
          description: "Cobrança de tarifa avulsa ou mensalidade",
          legs: [
            amountLeg("Pagador", "debit", "BRL", {account_param: "payer"}),
            amountLeg("Receita de tarifas", "credit", "BRL", {account_id: seedAccounts.fees.id}),
          ],
        },
      ],
    },
    {
      ledgerId: main,
      code: "loyalty.cashback",
      metadata: {product: "rewards", owner: "growth"},
      versions: [
        {
          daysAgo: 240,
          description: "Crédito de pontos de cashback",
          legs: [
            amountLeg("Pontos emitidos", "debit", "PTS", {account_id: extraAccounts.loyalty.id}),
            amountLeg("Participante", "credit", "PTS", {account_param: "member"}),
          ],
        },
      ],
    },
    {
      ledgerId: main,
      code: "boleto.cash-in",
      metadata: {product: "boleto", owner: "payments"},
      versions: [
        {
          daysAgo: 400,
          description: "Liquidação de boleto recebido",
          legs: [
            amountLeg("Reservas", "debit", "BRL", {account_id: seedAccounts.settlement.id}),
            amountLeg("Conta creditada", "credit", "BRL", {account_param: "destination"}),
          ],
        },
        {
          daysAgo: 90,
          description: "Liquidação de boleto recebido (descontinuado)",
          status: "inactive",
          legs: [
            amountLeg("Reservas", "debit", "BRL", {account_id: seedAccounts.settlement.id}),
            amountLeg("Conta creditada", "credit", "BRL", {account_param: "destination"}),
          ],
        },
      ],
    },
    {
      ledgerId: cards,
      code: "card.topup",
      metadata: {product: "prepaid", owner: "card-issuing"},
      versions: [
        {
          daysAgo: 170,
          description: "Recarga do cartão pré-pago",
          legs: [
            amountLeg("Liquidação", "debit", "BRL", {account_id: extraAccounts.issuer.id}),
            amountLeg("Cartão", "credit", "BRL", {account_param: "card"}),
          ],
        },
      ],
    },
    {
      ledgerId: cards,
      code: "card.purchase",
      metadata: {product: "prepaid", owner: "card-issuing"},
      versions: [
        {
          daysAgo: 170,
          description: "Compra no cartão pré-pago",
          legs: [
            amountLeg("Cartão", "debit", "BRL", {account_param: "card"}),
            shareLeg("Liquidação", "credit", "BRL", extraAccounts.issuer.id, 9850),
            shareLeg("Intercâmbio", "credit", "BRL", extraAccounts.interchange.id, 150),
          ],
        },
      ],
    },
  ];
  return seeds.flatMap(expandRoute);
}

function buildFeeVersions(
  ledgerId: string,
  routeCode: string,
  versions: {daysAgo: number; description: string; fees: Fee[]; exemptions: FeePackage["exemptions"]}[],
): FeePackage[] {
  const id = makeId(`kura:fees:${ledgerId}:${routeCode}`);
  return versions.map((version, index) => ({
    id,
    ledger_id: ledgerId,
    route_code: routeCode,
    description: version.description,
    exemptions: version.exemptions,
    fees: version.fees,
    status: "active",
    created_at: daysAgo(version.daysAgo, 16, 0),
    metadata: {approved_by: "finance-approver", ticket: `FIN-${2000 + index * 37 + routeCode.length}`},
    version: index + 1,
  }));
}

export function buildFeePackages(): FeePackage[] {
  const main = seedLedgers.main.id;
  const feesAccount = {account_id: seedAccounts.fees.id};
  const individuals = [seedHolders.livia.id, seedHolders.gustavo.id, seedHolders.helio.id];
  return [
    ...buildFeeVersions(main, "pix.transfer", [
      {
        daysAgo: 200,
        description: "Tarifa de recebimento PIX para lojistas",
        exemptions: {holder_ids: individuals},
        fees: [
          {
            name: "Tarifa PIX recebimento",
            asset: "BRL",
            debit: {account_param: "destination"},
            credit: feesAccount,
            tiers: [{from_amount: "0", basis_points: 39}],
            minimum: "10",
          },
        ],
      },
      {
        daysAgo: 45,
        description: "Tarifa de recebimento PIX para lojistas, com teto",
        exemptions: {holder_ids: individuals},
        fees: [
          {
            name: "Tarifa PIX recebimento",
            asset: "BRL",
            debit: {account_param: "destination"},
            credit: feesAccount,
            tiers: [
              {from_amount: "0", basis_points: 49},
              {from_amount: "100000", basis_points: 39},
            ],
            minimum: "10",
            maximum: "990",
          },
        ],
      },
    ]),
    ...buildFeeVersions(main, "card.settlement", [
      {
        daysAgo: 280,
        description: "MDR das vendas no cartão",
        exemptions: {},
        fees: [
          {
            name: "MDR crédito à vista",
            asset: "BRL",
            debit: {account_param: "merchant"},
            credit: feesAccount,
            tiers: [
              {from_amount: "0", basis_points: 239},
              {from_amount: "1000000", basis_points: 199},
            ],
          },
        ],
      },
    ]),
    ...buildFeeVersions(main, "merchant.payout", [
      {
        daysAgo: 250,
        description: "Tarifa de saque para conta externa",
        exemptions: {free_per_month: 1},
        fees: [
          {
            name: "Tarifa de saque",
            asset: "BRL",
            debit: {account_param: "merchant"},
            credit: feesAccount,
            tiers: [{from_amount: "0", fixed: "350"}],
          },
        ],
      },
    ]),
  ];
}
