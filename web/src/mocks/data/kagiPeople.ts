import type {components} from "@/api/schema/kagi";
import {daysAgo, daysAhead, makeId, operators, orlaPeople, platform, type Person, tenants} from "../seed";

export type User = components["schemas"]["UserBody"];
export type FederatedIdentity = components["schemas"]["FederatedIdentityBody"];

interface Traits {
  createdDaysAgo: number;
  profiles?: string[];
  scopes?: string[];
  mfa?: boolean;
  disabled?: boolean;
  locked?: boolean;
  federated?: boolean;
  breakGlass?: boolean;
  invitedDaysAgo?: number;
}

function slugName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, ".");
}

function makePerson(key: string, name: string, domain: string): Person {
  const username = slugName(name);
  return {id: makeId(`user:${key}`), username, name, email: `${username}@${domain}`, profile: ""};
}

function buildUser(person: Person, traits: Traits): User {
  const invited = traits.invitedDaysAgo !== undefined;
  const user: User = {
    user_id: person.id,
    username: person.username,
    display_name: person.name,
    email: person.email,
    created_at: daysAgo(traits.createdDaysAgo, 9 + (traits.createdDaysAgo % 8), (traits.createdDaysAgo * 7) % 60),
    enabled: !traits.disabled,
    locked: traits.locked ?? false,
    federated: traits.federated ?? false,
    break_glass: traits.breakGlass ?? false,
    mfa_enrolled: invited ? false : (traits.mfa ?? true),
    profiles: traits.profiles ?? [person.profile],
    scopes: traits.scopes ?? [],
    effective_scopes: [],
  };
  if (traits.invitedDaysAgo !== undefined) user.temporary_password_expires_at = daysAhead(7 - traits.invitedDaysAgo);
  return user;
}

const orla = tenants.orla.domain;

const orlaExtra = {
  felipe: makePerson("orla:felipe", "Felipe Arruda", orla),
  renata: makePerson("orla:renata", "Renata Coutinho", orla),
  gabriel: makePerson("orla:gabriel", "Gabriel Paiva", orla),
  sofia: makePerson("orla:sofia", "Sofia Albuquerque", orla),
  henrique: makePerson("orla:henrique", "Henrique Matos", orla),
  larissa: makePerson("orla:larissa", "Larissa Fontes", orla),
  eduardo: makePerson("orla:eduardo", "Eduardo Quintela", orla),
  juliana: makePerson("orla:juliana", "Juliana Prates", orla),
  andre: makePerson("orla:andre", "André Valadares", orla),
  paula: makePerson("orla:paula", "Paula Teixeira", orla),
  vinicius: makePerson("orla:vinicius", "Vinícius Amaral", orla),
  isabela: makePerson("orla:isabela", "Isabela Moura", orla),
  fernando: makePerson("orla:fernando", "Fernando Leme", orla),
  natalia: makePerson("orla:natalia", "Natália Bezerra", orla),
  rodrigo: makePerson("orla:rodrigo", "Rodrigo Sampaio", orla),
  carolina: makePerson("orla:carolina", "Carolina Viana", orla),
  mateus: makePerson("orla:mateus", "Mateus Guedes", orla),
  aline: makePerson("orla:aline", "Aline Pires", orla),
};

export const federatedOrlaIds = new Set([
  orlaPeople.tiago.id,
  orlaExtra.gabriel.id,
  orlaExtra.sofia.id,
  orlaExtra.paula.id,
  orlaExtra.natalia.id,
  orlaExtra.aline.id,
  orlaExtra.carolina.id,
]);

export function buildOrlaUsers(): User[] {
  return [
    buildUser(orlaPeople.marina, {createdDaysAgo: 214, profiles: ["tenant-admin"], breakGlass: true}),
    buildUser(orlaPeople.rafael, {createdDaysAgo: 206}),
    buildUser(orlaPeople.lucia, {createdDaysAgo: 205}),
    buildUser(orlaPeople.tiago, {createdDaysAgo: 201, federated: federatedOrlaIds.has(orlaPeople.tiago.id)}),
    buildUser(orlaPeople.camila, {createdDaysAgo: 188}),
    buildUser(orlaPeople.otavio, {createdDaysAgo: 175}),
    buildUser(orlaPeople.beatriz, {createdDaysAgo: 160}),
    buildUser(orlaExtra.felipe, {createdDaysAgo: 152, profiles: ["finance-operator"]}),
    buildUser(orlaExtra.renata, {createdDaysAgo: 149, profiles: ["finance-approver"]}),
    buildUser(orlaExtra.gabriel, {createdDaysAgo: 141, profiles: ["developer"], federated: true}),
    buildUser(orlaExtra.sofia, {createdDaysAgo: 133, profiles: ["developer"], federated: true}),
    buildUser(orlaExtra.henrique, {createdDaysAgo: 127, profiles: ["support"]}),
    buildUser(orlaExtra.larissa, {createdDaysAgo: 3, profiles: ["support"], invitedDaysAgo: 3}),
    buildUser(orlaExtra.eduardo, {createdDaysAgo: 118, profiles: ["viewer"], mfa: false}),
    buildUser(orlaExtra.juliana, {createdDaysAgo: 112, profiles: ["finance-operator"], disabled: true}),
    buildUser(orlaExtra.andre, {
      createdDaysAgo: 97,
      profiles: ["developer"],
      scopes: ["nagare:deliveries:write", "kura:routes:write"],
    }),
    buildUser(orlaExtra.paula, {createdDaysAgo: 88, profiles: ["support"], federated: true}),
    buildUser(orlaExtra.vinicius, {createdDaysAgo: 71, profiles: ["finance-operator"], mfa: false}),
    buildUser(orlaExtra.isabela, {createdDaysAgo: 1, profiles: ["auditor"], invitedDaysAgo: 1}),
    buildUser(orlaExtra.fernando, {createdDaysAgo: 64, profiles: ["tenant-admin"], breakGlass: true}),
    buildUser(orlaExtra.natalia, {createdDaysAgo: 52, profiles: ["finance-approver"], federated: true}),
    buildUser(orlaExtra.rodrigo, {createdDaysAgo: 46, profiles: ["viewer"], disabled: true, mfa: false}),
    buildUser(orlaExtra.carolina, {createdDaysAgo: 2, profiles: ["developer"], federated: true, mfa: false}),
    buildUser(orlaExtra.mateus, {createdDaysAgo: 33, profiles: ["support"], locked: true}),
    buildUser(orlaExtra.aline, {createdDaysAgo: 19, profiles: ["finance-operator"], federated: true}),
  ];
}

const kumi = platform.domain;

const platformExtra = {
  rafaela: makePerson("kumi:rafaela", "Rafaela Antunes", kumi),
  caio: makePerson("kumi:caio", "Caio Furtado", kumi),
  joana: makePerson("kumi:joana", "Joana Bittencourt", kumi),
  murilo: makePerson("kumi:murilo", "Murilo Castanho", kumi),
};

export function buildPlatformUsers(): User[] {
  return [
    buildUser(operators.helena, {createdDaysAgo: 402, breakGlass: true}),
    buildUser(operators.bruno, {createdDaysAgo: 388}),
    buildUser(operators.iara, {createdDaysAgo: 301}),
    buildUser(operators.davi, {createdDaysAgo: 254}),
    buildUser(platformExtra.rafaela, {createdDaysAgo: 140, profiles: ["platform-operations"]}),
    buildUser(platformExtra.murilo, {createdDaysAgo: 96, profiles: ["platform-viewer"], mfa: false}),
    buildUser(platformExtra.joana, {createdDaysAgo: 230, profiles: ["platform-auditor"], disabled: true}),
    buildUser(platformExtra.caio, {createdDaysAgo: 2, profiles: ["platform-support"], invitedDaysAgo: 2}),
  ];
}

export const orlaWorkspace = {name: "orla-workspace", issuer: "https://id.orlapay.example"};

export function buildFederatedIdentity(user: User): FederatedIdentity {
  const linkedDaysAgo = Math.max(0, Math.floor((Date.now() - Date.parse(user.created_at)) / 86_400_000) - 1);
  const email = user.email ?? `${user.username}@${orla}`;
  return {
    provider: orlaWorkspace.name,
    issuer: orlaWorkspace.issuer,
    subject: makeId(`oidc-subject:${user.user_id}`).replaceAll("-", "").slice(0, 24),
    email_at_link: email,
    last_email: email,
    linked_at: daysAgo(linkedDaysAgo, 12, 4),
    last_seen_at: daysAgo(user.mfa_enrolled ? linkedDaysAgo % 6 : 0, 11, 37),
  };
}
