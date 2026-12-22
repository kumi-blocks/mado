const DAY = 86_400_000;

export const now = new Date();

export function makeId(seed: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  const words: string[] = [];
  for (let round = 0; round < 4; round += 1) {
    for (const char of `${round}:${seed}`) {
      a = Math.imul(a ^ char.charCodeAt(0), 0x01000193) >>> 0;
      b = Math.imul(b ^ (a >>> 7), 0x85ebca6b) >>> 0;
    }
    words.push(((a ^ b) >>> 0).toString(16).padStart(8, "0"));
  }
  const hex = words.join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function daysAgo(days: number, hour = 10, minute = 0): string {
  const date = new Date(now.getTime() - days * DAY);
  date.setUTCHours(hour, minute, 0, 0);
  return date.toISOString();
}

export function minutesAgo(minutes: number): string {
  return new Date(now.getTime() - minutes * 60_000).toISOString();
}

export function daysAhead(days: number, hour = 10): string {
  return daysAgo(-days, hour);
}

export function dayOf(iso: string): string {
  return iso.slice(0, 10);
}

export const TIME_ZONE = "America/Sao_Paulo";

export const platform = {
  tenantId: "admin",
  name: "Kumi",
  domain: "kumi.example",
};

export const tenants = {
  orla: {id: makeId("tenant:orla"), name: "Orla Pay", domain: "orlapay.example", status: "active"},
  vereda: {id: makeId("tenant:vereda"), name: "Vereda Crédito", domain: "veredacredito.example", status: "active"},
  pacato: {id: makeId("tenant:pacato"), name: "Pacato Bank", domain: "pacatobank.example", status: "suspended"},
  nimbo: {id: makeId("tenant:nimbo"), name: "Nimbo Cash", domain: "nimbocash.example", status: "provisioning"},
  ferro: {
    id: makeId("tenant:ferro"),
    name: "Ferro & Prata Investimentos",
    domain: "ferroprata.example",
    status: "closing",
  },
} as const;

export interface Person {
  id: string;
  username: string;
  name: string;
  email: string;
  profile: string;
}

function person(key: string, name: string, domain: string, profile: string): Person {
  const username = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, ".");
  return {id: makeId(`user:${key}`), username, name, email: `${username}@${domain}`, profile};
}

export const operators = {
  helena: person("helena", "Helena Vasconcelos", platform.domain, "platform-admin"),
  bruno: person("bruno", "Bruno Takeda", platform.domain, "platform-operations"),
  iara: person("iara", "Iara Monteiro", platform.domain, "platform-support"),
  davi: person("davi", "Davi Lacerda", platform.domain, "platform-auditor"),
};

export const orlaPeople = {
  marina: person("marina", "Marina Duarte", tenants.orla.domain, "admin"),
  rafael: person("rafael", "Rafael Okabe", tenants.orla.domain, "finance-operator"),
  lucia: person("lucia", "Lúcia Ferraz", tenants.orla.domain, "finance-approver"),
  tiago: person("tiago", "Tiago Brandão", tenants.orla.domain, "developer"),
  camila: person("camila", "Camila Rezende", tenants.orla.domain, "support"),
  otavio: person("otavio", "Otávio Siqueira", tenants.orla.domain, "auditor"),
  beatriz: person("beatriz", "Beatriz Nogueira", tenants.orla.domain, "finance-operator"),
};

export const veredaPeople = {
  sofia: person("sofia", "Sofia Arruda", tenants.vereda.domain, "admin"),
};

export const orlaApps = {
  payments: {id: makeId("app:orla-payments"), name: "payments-api", displayName: "Payments API"},
  backoffice: {id: makeId("app:orla-backoffice"), name: "backoffice", displayName: "Backoffice worker"},
  reconciler: {id: makeId("app:orla-reconciler"), name: "reconciler", displayName: "Daily reconciler"},
};

export const ledgers = {
  main: {id: makeId("ledger:orla-main"), code: "orla-main", name: "Orla Pay main ledger"},
  cards: {id: makeId("ledger:orla-cards"), code: "orla-cards", name: "Card issuing"},
};

export const holders = {
  orla: {id: makeId("holder:orla"), name: "Orla Pay Instituição de Pagamento"},
  padaria: {id: makeId("holder:padaria"), name: "Padaria Grão Dourado"},
  oficina: {id: makeId("holder:oficina"), name: "Oficina Rota Sul"},
  estudio: {id: makeId("holder:estudio"), name: "Estúdio Maré Alta"},
  livia: {id: makeId("holder:livia"), name: "Lívia Prado"},
  gustavo: {id: makeId("holder:gustavo"), name: "Gustavo Arantes"},
  helio: {id: makeId("holder:helio"), name: "Hélio Bastos"},
};

export const accounts = {
  settlement: {id: makeId("account:settlement"), code: "orla.settlement", holder: holders.orla.id},
  fees: {id: makeId("account:fees"), code: "orla.fees", holder: holders.orla.id},
  float: {id: makeId("account:float"), code: "orla.float", holder: holders.orla.id},
  padaria: {id: makeId("account:padaria"), code: "merchant.padaria-grao-dourado", holder: holders.padaria.id},
  oficina: {id: makeId("account:oficina"), code: "merchant.oficina-rota-sul", holder: holders.oficina.id},
  estudio: {id: makeId("account:estudio"), code: "merchant.estudio-mare-alta", holder: holders.estudio.id},
  livia: {id: makeId("account:livia"), code: "wallet.livia-prado", holder: holders.livia.id},
  gustavo: {id: makeId("account:gustavo"), code: "wallet.gustavo-arantes", holder: holders.gustavo.id},
  helio: {id: makeId("account:helio"), code: "wallet.helio-bastos", holder: holders.helio.id},
};

export const assets = {
  brl: {code: "BRL", scale: 2},
  usd: {code: "USD", scale: 2},
  points: {code: "PTS", scale: 0},
};

export function transactionId(index: number): string {
  return makeId(`transaction:${index}`);
}

export function holdId(index: number): string {
  return makeId(`hold:${index}`);
}

export const subscriptions = {
  payments: {id: makeId("subscription:payments"), url: "https://hooks.orlapay.example/kumi/payments"},
  ledger: {id: makeId("subscription:ledger"), url: "https://hooks.orlapay.example/kumi/ledger"},
  risk: {id: makeId("subscription:risk"), url: "https://risk.orlapay.example/webhooks/kumi"},
  legacy: {id: makeId("subscription:legacy"), url: "https://legacy.orlapay.example/notify"},
};

export const plans = {
  starter: {id: makeId("plan:starter"), code: "starter", name: "Starter"},
  growth: {id: makeId("plan:growth"), code: "growth", name: "Growth"},
  enterprise: {id: makeId("plan:enterprise"), code: "enterprise", name: "Enterprise"},
};
