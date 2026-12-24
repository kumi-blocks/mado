import {HttpResponse, type HttpHandler} from "msw";
import type {components} from "@/api/schema/kagi";
import {kagiHttp} from "../http";
import {readPersona} from "../personas";
import {daysAgo, daysAhead, makeId, platform} from "../seed";
import {
  type App,
  buildApp,
  buildOrlaApps,
  buildOrlaProfiles,
  buildPlatformApps,
  buildPlatformProfiles,
  listAudiences,
  systemProfiles,
  type TenantProfile,
} from "../data/kagiAccess";
import {
  buildFederatedIdentity,
  buildOrlaUsers,
  buildPlatformUsers,
  type FederatedIdentity,
  type User,
} from "../data/kagiPeople";
import {
  type AuditEntry,
  buildAudit,
  buildKid,
  buildInvitations,
  buildOperatorAccess,
  buildRecoveries,
  buildSigningKeys,
  type Invitation,
  OPERATOR_PROFILES,
  type TenantInvitations,
  type TenantRecovery,
} from "../data/kagiPlatform";
import {baselineScopes, scopeModules} from "../data/kagiScopes";
import {
  buildDomain,
  buildOrlaSettings,
  buildPlatformSettings,
  buildProviderEndpoints,
  providerTypes,
  redirectURI,
  type StoredLogo,
  type TenantSettings,
} from "../data/kagiSettings";

type Schemas = components["schemas"];
type LogoVariant = "light" | "dark";

interface TenantStore {
  users: User[];
  identities: Map<string, FederatedIdentity[]>;
  profiles: TenantProfile[];
  apps: App[];
  settings: TenantSettings;
}

const stores = new Map<string, TenantStore>();

function buildStore(tenantId: string): TenantStore {
  const isPlatform = tenantId === platform.tenantId;
  const users = isPlatform ? buildPlatformUsers() : buildOrlaUsers();
  const identities = new Map(users.filter((u) => u.federated).map((u) => [u.user_id, [buildFederatedIdentity(u)]]));
  return {
    users,
    identities,
    profiles: isPlatform ? buildPlatformProfiles() : buildOrlaProfiles(),
    apps: isPlatform ? buildPlatformApps() : buildOrlaApps(),
    settings: isPlatform ? buildPlatformSettings() : buildOrlaSettings(),
  };
}

function readStore(): TenantStore {
  const {tenantId} = readPersona();
  const found = stores.get(tenantId);
  if (found) return found;
  const store = buildStore(tenantId);
  stores.set(tenantId, store);
  return store;
}

const signingKeys = buildSigningKeys();
const audit: AuditEntry[] = buildAudit(signingKeys);
const invitations = buildInvitations();
const operatorAccess = buildOperatorAccess();
const recoveries = buildRecoveries();

function isPlatformSession(): boolean {
  return readPersona().area === "platform";
}

function buildProblem<C extends string>(status: number, code: C, title: string, detail?: string) {
  const problem = {type: "about:blank", title, status, code, trace_id: makeId(`trace:${code}:${Date.now()}`)};
  return detail ? {...problem, detail} : problem;
}

function notFound(what: string) {
  return buildProblem(404, "KUMI-0005", "Not found", `No ${what} with this id in the tenant.`);
}

function refusePlatformOnly() {
  return buildProblem(403, "KUMI-0003", "Forbidden", "Only the platform tenant's operators may call this.");
}

function readPage<T>(items: T[], url: string): {data: T[]; page: Schemas["Info"]} {
  const params = new URL(url).searchParams;
  const limit = Math.max(1, Math.min(200, Number(params.get("limit")) || 50));
  const start = Math.max(0, Number(params.get("cursor")) || 0);
  const data = items.slice(start, start + limit);
  const hasMore = start + limit < items.length;
  return {data, page: hasMore ? {has_more: true, next_cursor: String(start + limit)} : {has_more: false}};
}

function listGrantable(scopes: string[] | null | undefined): string[] {
  const baseline = new Set(baselineScopes);
  return [...new Set(scopes ?? [])].filter((scope) => !baseline.has(scope)).toSorted();
}

function presentUser(store: TenantStore, user: User): User {
  const byName = new Map(store.profiles.map((p) => [p.name, p]));
  const scopes = new Set([...baselineScopes, ...(user.scopes ?? [])]);
  for (const name of user.profiles ?? []) for (const scope of byName.get(name)?.scopes ?? []) scopes.add(scope);
  return {...user, effective_scopes: [...scopes].toSorted()};
}

function presentProfile(store: TenantStore, profile: TenantProfile): TenantProfile {
  const count = store.users.filter((u) => (u.profiles ?? []).includes(profile.name)).length;
  return {...profile, users_count: count};
}

function findUser(store: TenantStore, userId: string): User | undefined {
  return store.users.find((u) => u.user_id === userId);
}

function replaceUser(store: TenantStore, next: User): User {
  store.users = store.users.map((u) => (u.user_id === next.user_id ? next : u));
  return presentUser(store, next);
}

function isLastActiveAdmin(store: TenantStore, user: User): boolean {
  const admin = isPlatformSession() ? "platform-admin" : "tenant-admin";
  if (!(user.profiles ?? []).includes(admin) || !user.enabled) return false;
  return store.users.filter((u) => u.enabled && (u.profiles ?? []).includes(admin)).length === 1;
}

function readSignInPolicy(store: TenantStore): Schemas["SignInPolicyOutputBody"] {
  const breakGlass = store.users.filter((u) => u.break_glass).map((u) => u.user_id);
  const toClear = store.users.filter((u) => u.enabled && !u.federated && !u.break_glass).length;
  return {sso: store.settings.sso, break_glass: breakGlass, passwords_to_clear: toClear};
}

function readBranding(settings: TenantSettings): Schemas["BrandingBody"] {
  const body: Schemas["BrandingBody"] = {...settings.branding, logo_upload: settings.logo_upload};
  if (settings.logos.light) body.logo = settings.logos.light.meta;
  if (settings.logos.dark) body.logo_dark = settings.logos.dark.meta;
  return body;
}

export function readSessionBrand(): {display_name?: string; logo_url?: string; logo_dark_url?: string} {
  const {settings} = readStore();
  const brand: {display_name?: string; logo_url?: string; logo_dark_url?: string} = {};
  if (settings.branding.display_name) brand.display_name = settings.branding.display_name;
  if (settings.logos.light) brand.logo_url = buildLogoUrl("light", settings.logos.light.meta.version);
  if (settings.logos.dark) brand.logo_dark_url = buildLogoUrl("dark", settings.logos.dark.meta.version);
  return brand;
}

function buildLogoUrl(variant: LogoVariant, version: string): string {
  return `/api/kagi/v1/branding/logo/${variant}?v=${encodeURIComponent(version)}`;
}

async function drawLogo(variant: LogoVariant, settings: TenantSettings, logo: StoredLogo): Promise<Blob | null> {
  if (typeof OffscreenCanvas === "undefined") return null;
  const {width, height} = logo.meta;
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  if (!context) return null;
  const accent = settings.branding.primary_color ?? "#0F766E";
  const size = height * 0.72;
  const top = (height - size) / 2;
  context.fillStyle = accent;
  context.beginPath();
  context.roundRect(top, top, size, size, size * 0.24);
  context.fill();
  context.strokeStyle = "#FFFFFF";
  context.lineWidth = size * 0.09;
  context.lineCap = "round";
  context.beginPath();
  context.arc(top + size / 2, top + size / 2, size * 0.24, 0, Math.PI * 2);
  context.stroke();
  context.beginPath();
  context.moveTo(top + size * 0.2, top + size * 0.82);
  context.quadraticCurveTo(top + size * 0.5, top + size * 0.68, top + size * 0.8, top + size * 0.82);
  context.stroke();
  context.fillStyle = variant === "dark" ? "#F4F7F6" : "#0B1F1C";
  context.font = `600 ${Math.round(height * 0.42)}px ui-sans-serif, system-ui, sans-serif`;
  context.textBaseline = "middle";
  context.fillText(settings.branding.display_name ?? "", top * 2 + size, height / 2 + height * 0.02);
  return canvas.convertToBlob({type: "image/png"});
}

async function readImageSize(blob: Blob): Promise<{width: number; height: number}> {
  try {
    const bitmap = await createImageBitmap(blob);
    const size = {width: bitmap.width, height: bitmap.height};
    bitmap.close();
    return size;
  } catch {
    return {width: 480, height: 128};
  }
}

function buildEmailProvider(input: Schemas["SaveEmailProviderInputBody"]): Schemas["EmailProviderBody"] {
  const {password: _password, ...rest} = input;
  return {...rest, updated_at: new Date().toISOString()};
}

function buildSmsProvider(input: Schemas["SaveSMSProviderInputBody"]): Schemas["SmsProviderBody"] {
  const {auth_header_value: _value, ...rest} = input;
  return {...rest, updated_at: new Date().toISOString()};
}

function buildProvider(input: Schemas["ProviderRequest"], createdAt: string): Schemas["ProviderBody"] {
  const {client_secret: _secret, ...rest} = input;
  return buildProviderEndpoints({...rest, redirect_uri: redirectURI, created_at: createdAt});
}

function makeSecret(seed: string): string {
  const digits = `${makeId(`secret:${seed}`)}${makeId(`secret2:${seed}`)}`.replaceAll("-", "");
  return `ks_${digits.slice(0, 48)}`;
}

function recordAudit(action: string, target: Schemas["AuditEntryBodyTargetStruct"]) {
  audit.unshift({
    id: makeId(`audit:live:${Date.now()}:${audit.length}`),
    action,
    created_at: new Date().toISOString(),
    result: "success",
    actor: {subject: readPersona().person.id},
    origin: {channel: "api", ip: "198.51.100.24"},
    target,
  });
}

function readInvitations(tenantId: string): TenantInvitations {
  const found = invitations.get(tenantId);
  if (found) return found;
  const none: TenantInvitations = {list: []};
  invitations.set(tenantId, none);
  return none;
}

function readRecovery(tenantId: string): TenantRecovery {
  const found = recoveries.get(tenantId);
  if (found) return found;
  const none: TenantRecovery = {};
  recoveries.set(tenantId, none);
  return none;
}

function isUnderWay({recovery}: TenantRecovery): boolean {
  return recovery?.status === "waiting" || recovery?.status === "usable";
}

function endRecovery(state: TenantRecovery) {
  if (state.recovery && isUnderWay(state)) {
    state.recovery = {...state.recovery, status: "cancelled", cancelled_at: new Date().toISOString()};
    recordAudit("kagi.recovery.cancelled", {type: "tenant", id: readPersona().tenantId});
  }
}

function refuseConfirmation() {
  return buildProblem(409, "KAGI-0051", "Another operator confirms it, within 24 hours");
}

function listOperators(): Schemas["OperatorBody"][] {
  return readStore()
    .users.filter((user) => (user.profiles ?? []).some((profile) => OPERATOR_PROFILES.has(profile)))
    .map((user) => {
      const access = operatorAccess.get(user.user_id);
      const confirmed = Boolean(access?.confirmedBy);
      const body: Schemas["OperatorBody"] = {
        user_id: user.user_id,
        username: user.username,
        display_name: user.display_name,
        email: user.email,
        enabled: user.enabled,
        mfa_enrolled: user.mfa_enrolled,
        status: "unconfirmed",
        active: confirmed,
        confirmed_alone: false,
        missing_scopes: [],
      };
      if (access?.request) return {...body, status: "awaiting_confirmation", request: access.request};
      if (!access || !confirmed) return body;
      return {
        ...body,
        status: "confirmed",
        confirmed_by: access.confirmedBy,
        confirmed_at: daysAgo(access.confirmedDaysAgo ?? 0, 15, 10),
      };
    });
}

function closeInvitation(invitation: Invitation) {
  invitation.status = "cancelled";
  invitation.cancelled_at = new Date().toISOString();
}

function refuseEntered() {
  return buildProblem(409, "KAGI-0047", "Someone already entered the tenant");
}

function refuseClosedInvitation() {
  return buildProblem(409, "KAGI-0013", "The invitation was already accepted or cancelled");
}

const userHandlers = [
  kagiHttp.get("/v1/users", ({request, response}) => {
    const store = readStore();
    const users = store.users.map((u) => presentUser(store, u));
    return response(200).json(readPage(users, request.url));
  }),
  kagiHttp.post("/v1/users", async ({request, response}) => {
    const store = readStore();
    const body = await request.json();
    const username = body.username.trim().toLowerCase();
    const email = body.email.trim().toLowerCase();
    if (store.users.some((u) => u.username === username)) {
      return response(409).json(buildProblem(409, "KUMI-0006", "Conflict", "The username is taken."));
    }
    if (store.users.some((u) => u.email === email)) {
      return response(409).json(buildProblem(409, "KAGI-0020", "The email is not available"));
    }
    const user: User = {
      user_id: makeId(`user:new:${username}:${Date.now()}`),
      username,
      email,
      display_name: body.display_name?.trim() || username,
      created_at: new Date().toISOString(),
      enabled: true,
      locked: false,
      federated: false,
      break_glass: false,
      mfa_enrolled: false,
      profiles: [...new Set(body.profiles ?? [])],
      scopes: listGrantable(body.scopes),
      effective_scopes: [],
    };
    if (body.initial_credential !== "sso") user.temporary_password_expires_at = daysAhead(7);
    store.users.push(user);
    return response(201).json(presentUser(store, user));
  }),
  kagiHttp.get("/v1/users/{user_id}", ({params, response}) => {
    const store = readStore();
    const user = findUser(store, params.user_id);
    if (!user) return response(404).json(notFound("person"));
    return response(200).json(presentUser(store, user));
  }),
  kagiHttp.put("/v1/users/{user_id}/access", async ({params, request, response}) => {
    const store = readStore();
    const user = findUser(store, params.user_id);
    if (!user) return response(404).json(notFound("person"));
    const body = await request.json();
    const profiles = [...new Set(body.profiles ?? [])];
    const admin = isPlatformSession() ? "platform-admin" : "tenant-admin";
    if (isLastActiveAdmin(store, user) && !profiles.includes(admin)) {
      return response(409).json(buildProblem(409, "KAGI-0021", "The last active tenant-admin keeps the profile"));
    }
    return response(200).json(replaceUser(store, {...user, profiles, scopes: listGrantable(body.scopes)}));
  }),
  kagiHttp.put("/v1/users/{user_id}/break-glass", async ({params, request, response}) => {
    const store = readStore();
    const user = findUser(store, params.user_id);
    if (!user) return response(404).json(notFound("person"));
    const {break_glass: mark} = await request.json();
    const others = store.users.filter((u) => u.break_glass && u.enabled && u.user_id !== user.user_id);
    if (!mark && store.settings.sso === "required" && others.length === 0) {
      return response(409).json(
        buildProblem(409, "KAGI-0046", "The person is the last emergency access of a tenant that requires SSO"),
      );
    }
    return response(200).json(replaceUser(store, {...user, break_glass: mark}));
  }),
  kagiHttp.post("/v1/users/{user_id}/disable", ({params, response}) => {
    const store = readStore();
    const user = findUser(store, params.user_id);
    if (!user) return response(404).json(notFound("person"));
    if (isLastActiveAdmin(store, user)) {
      return response(409).json(buildProblem(409, "KAGI-0021", "The last active tenant-admin keeps the profile"));
    }
    return response(200).json(replaceUser(store, {...user, enabled: false}));
  }),
  kagiHttp.post("/v1/users/{user_id}/enable", ({params, response}) => {
    const store = readStore();
    const user = findUser(store, params.user_id);
    if (!user) return response(404).json(notFound("person"));
    return response(200).json(replaceUser(store, {...user, enabled: true}));
  }),
  kagiHttp.post("/v1/users/{user_id}/unlock", ({params, response}) => {
    const store = readStore();
    const user = findUser(store, params.user_id);
    if (!user) return response(404).json(notFound("person"));
    return response(200).json(replaceUser(store, {...user, locked: false}));
  }),
  kagiHttp.post("/v1/users/{user_id}/mfa/reset", ({params, response}) => {
    const store = readStore();
    const user = findUser(store, params.user_id);
    if (!user) return response(404).json(notFound("person"));
    return response(200).json(replaceUser(store, {...user, mfa_enrolled: false}));
  }),
  kagiHttp.get("/v1/users/{user_id}/federated-identities", ({params, response}) => {
    const store = readStore();
    if (!findUser(store, params.user_id)) return response(404).json(notFound("person"));
    return response(200).json({items: store.identities.get(params.user_id) ?? []});
  }),
  kagiHttp.delete("/v1/users/{user_id}/federated-identities/{provider_name}", ({params, response}) => {
    const store = readStore();
    const user = findUser(store, params.user_id);
    const items = store.identities.get(params.user_id) ?? [];
    if (!user || !items.some((item) => item.provider === params.provider_name)) {
      return response(404).json(notFound("linked identity"));
    }
    const left = items.filter((item) => item.provider !== params.provider_name);
    store.identities.set(params.user_id, left);
    replaceUser(store, {...user, federated: left.length > 0});
    return response(204).empty();
  }),
];

const accessHandlers = [
  kagiHttp.get("/v1/scopes", ({response}) => {
    const operator = isPlatformSession();
    const modules = scopeModules.map((module) => ({
      ...module,
      scopes: (module.scopes ?? []).filter((scope) => operator || !scope.platform_only),
    }));
    const profiles = systemProfiles.filter((profile) => operator || !profile.platform_only);
    return response(200).json({modules: modules.filter((m) => (m.scopes ?? []).length > 0), profiles});
  }),
  kagiHttp.get("/v1/profiles", ({response}) => {
    const store = readStore();
    return response(200).json({data: store.profiles.map((p) => presentProfile(store, p))});
  }),
  kagiHttp.post("/v1/profiles", async ({request, response}) => {
    const store = readStore();
    const body = await request.json();
    const name = body.name.trim();
    if (store.profiles.some((p) => p.name === name)) {
      return response(409).json(buildProblem(409, "KUMI-0006", "Conflict", "A profile with this name exists."));
    }
    const now = new Date().toISOString();
    const profile: TenantProfile = {
      name,
      description: body.description?.trim() ?? "",
      kind: "custom",
      platform_only: false,
      recompute_pending: false,
      scopes: listGrantable(body.scopes),
      created_at: now,
      updated_at: now,
      users_count: 0,
    };
    store.profiles.push(profile);
    return response(201).json(profile);
  }),
  kagiHttp.get("/v1/profiles/{profile_name}", ({params, response}) => {
    const store = readStore();
    const profile = store.profiles.find((p) => p.name === params.profile_name);
    if (!profile) return response(404).json(notFound("profile"));
    return response(200).json(presentProfile(store, profile));
  }),
  kagiHttp.put("/v1/profiles/{profile_name}", async ({params, request, response}) => {
    const store = readStore();
    const profile = store.profiles.find((p) => p.name === params.profile_name);
    if (!profile) return response(404).json(notFound("profile"));
    if (profile.kind === "system") {
      return response(409).json(buildProblem(409, "KUMI-0006", "Conflict", "A system profile does not change."));
    }
    const body = await request.json();
    const next: TenantProfile = {
      ...profile,
      description: body.description?.trim() ?? profile.description,
      scopes: listGrantable(body.scopes),
      updated_at: new Date().toISOString(),
    };
    store.profiles = store.profiles.map((p) => (p.name === profile.name ? next : p));
    return response(200).json(presentProfile(store, next));
  }),
  kagiHttp.delete("/v1/profiles/{profile_name}", ({params, response}) => {
    const store = readStore();
    const profile = store.profiles.find((p) => p.name === params.profile_name);
    if (!profile) return response(404).json(notFound("profile"));
    if (profile.kind === "system") {
      return response(409).json(buildProblem(409, "KUMI-0006", "Conflict", "A system profile stays."));
    }
    const {users_count: count} = presentProfile(store, profile);
    if (count > 0) {
      const inUse = {...buildProblem(409, "KAGI-0022", "People have the profile"), users_count: count};
      return response(409).json(inUse);
    }
    store.profiles = store.profiles.filter((p) => p.name !== profile.name);
    return response(204).empty();
  }),
  kagiHttp.get("/v1/apps", ({request, response}) => response(200).json(readPage(readStore().apps, request.url))),
  kagiHttp.post("/v1/apps", async ({request, response}) => {
    const store = readStore();
    const body = await request.json();
    const appId = makeId(`app:new:${body.name}:${Date.now()}`);
    const app = buildApp(
      readPersona().tenantId,
      appId,
      body.name.trim(),
      listGrantable(body.scopes),
      new Date().toISOString(),
    );
    store.apps.push(app);
    return response(201).json({...app, client_secret: makeSecret(appId)});
  }),
  kagiHttp.post("/v1/apps/{app_id}/secret/rotate", async ({params, request, response}) => {
    const store = readStore();
    const app = store.apps.find((a) => a.app_id === params.app_id);
    if (!app) return response(404).json(notFound("app"));
    const body = await request.json();
    const overlap = body?.overlap_seconds ?? 86_400;
    const next: App = {
      ...app,
      previous_secret_expires_at: overlap > 0 ? new Date(Date.now() + overlap * 1_000).toISOString() : undefined,
    };
    store.apps = store.apps.map((a) => (a.app_id === app.app_id ? next : a));
    recordAudit("kagi.app.secret_rotated", {type: "app", id: app.app_id});
    return response(200).json({...next, client_secret: makeSecret(`${app.app_id}:${Date.now()}`)});
  }),
  kagiHttp.delete("/v1/apps/{app_id}/secret/previous", ({params, response}) => {
    const store = readStore();
    const app = store.apps.find((a) => a.app_id === params.app_id);
    if (!app) return response(404).json(notFound("app"));
    const next: App = {...app, previous_secret_expires_at: undefined};
    store.apps = store.apps.map((a) => (a.app_id === app.app_id ? next : a));
    recordAudit("kagi.app.previous_secret_ended", {type: "app", id: app.app_id});
    return response(204).empty();
  }),
  kagiHttp.get("/v1/apps/{app_id}", ({params, response}) => {
    const app = readStore().apps.find((a) => a.app_id === params.app_id);
    if (!app) return response(404).json(notFound("app"));
    return response(200).json(app);
  }),
  kagiHttp.put("/v1/apps/{app_id}/scopes", async ({params, request, response}) => {
    const store = readStore();
    const app = store.apps.find((a) => a.app_id === params.app_id);
    if (!app) return response(404).json(notFound("app"));
    const scopes = listGrantable((await request.json()).scopes);
    const next: App = {...app, scopes, audiences: listAudiences(scopes)};
    store.apps = store.apps.map((a) => (a.app_id === app.app_id ? next : a));
    return response(200).json(next);
  }),
  kagiHttp.delete("/v1/apps/{app_id}", ({params, response}) => {
    const store = readStore();
    if (!store.apps.some((a) => a.app_id === params.app_id)) return response(404).json(notFound("app"));
    store.apps = store.apps.filter((a) => a.app_id !== params.app_id);
    return response(204).empty();
  }),
];

const brandingHandlers = [
  kagiHttp.get("/v1/branding", ({response}) => response(200).json(readBranding(readStore().settings))),
  kagiHttp.put("/v1/branding", async ({request, response}) => {
    const {settings} = readStore();
    const body = await request.json();
    settings.branding = Object.fromEntries(
      Object.entries(body).filter(([, value]) => value !== undefined && value !== ""),
    );
    return response(200).json(readBranding(settings));
  }),
  kagiHttp.get("/v1/branding/logo/{variant}", async ({params, response}) => {
    const {settings} = readStore();
    const logo = settings.logos[params.variant];
    if (!logo) return response(404).json(notFound("logo"));
    const image = logo.image ?? (await drawLogo(params.variant, settings, logo));
    if (!image) return response(404).json(notFound("logo"));
    logo.image = image;
    return response.untyped(
      new HttpResponse(image, {headers: {"Content-Type": image.type || "image/png", "Cache-Control": "no-store"}}),
    );
  }),
  kagiHttp.put("/v1/branding/logo/{variant}", async ({params, request, response}) => {
    const {settings} = readStore();
    if (!settings.logo_upload) {
      return response(409).json(buildProblem(409, "KAGI-0027", "Logo upload is off"));
    }
    const image = await request.blob();
    const size = await readImageSize(image);
    settings.logos[params.variant] = {
      meta: {content_type: "image/png", ...size, version: makeId(`logo:${Date.now()}`).slice(0, 12)},
      image,
    };
    return response(200).json(readBranding(settings));
  }),
  kagiHttp.delete("/v1/branding/logo/{variant}", ({params, response}) => {
    const {settings} = readStore();
    if (!settings.logo_upload) {
      return response(409).json(buildProblem(409, "KAGI-0027", "Logo upload is off"));
    }
    if (!settings.logos[params.variant]) return response(404).json(notFound("logo"));
    delete settings.logos[params.variant];
    return response(204).empty();
  }),
];

const connectionHandlers = [
  kagiHttp.get("/v1/connections", ({response}) => response(200).json({data: readStore().settings.connections})),
  kagiHttp.put("/v1/connections/{service}", ({params, response}) => {
    const connection = readStore().settings.connections.find((c) => c.service === params.service);
    if (!connection) return response(404).json(notFound("connection"));
    if (connection.status === "available") {
      connection.status = "active";
      connection.client_id = `${readPersona().tenantId}.${connection.service}-connection`;
      connection.created_at = new Date().toISOString();
    }
    return response(200).json(connection);
  }),
  kagiHttp.delete("/v1/connections/{service}", ({params, response}) => {
    const connection = readStore().settings.connections.find((c) => c.service === params.service);
    if (!connection) return response(404).json(notFound("connection"));
    connection.status = "available";
    delete connection.client_id;
    delete connection.created_at;
    return response(204).empty();
  }),
];

const identityHandlers = [
  kagiHttp.get("/v1/identity-domains", ({response}) => response(200).json({data: readStore().settings.domains})),
  kagiHttp.post("/v1/identity-domains", async ({request, response}) => {
    const {settings} = readStore();
    const domain = (await request.json()).domain.trim().toLowerCase();
    if (settings.domains.some((d) => d.domain === domain)) {
      return response(409).json(buildProblem(409, "KUMI-0006", "Conflict", "The tenant already claimed the domain."));
    }
    const claimed = buildDomain(domain, new Date().toISOString());
    settings.domains.push(claimed);
    return response(201).json(claimed);
  }),
  kagiHttp.delete("/v1/identity-domains/{domain}", ({params, response}) => {
    const {settings} = readStore();
    if (!settings.domains.some((d) => d.domain === params.domain)) return response(404).json(notFound("domain"));
    settings.domains = settings.domains.filter((d) => d.domain !== params.domain);
    return response(204).empty();
  }),
  kagiHttp.post("/v1/identity-domains/{domain}/verify", ({params, response}) => {
    const {settings} = readStore();
    const domain = settings.domains.find((d) => d.domain === params.domain);
    if (!domain) return response(404).json(notFound("domain"));
    const now = new Date().toISOString();
    const verified: Schemas["DomainBody"] = {...domain, status: "verified", last_checked_at: now};
    if (!verified.verified_at) verified.verified_at = now;
    settings.domains = settings.domains.map((d) => (d.domain === domain.domain ? verified : d));
    return response(200).json(verified);
  }),
  kagiHttp.get("/v1/identity-provider-types", ({response}) => response(200).json(providerTypes)),
  kagiHttp.get("/v1/identity-providers", ({request, response}) =>
    response(200).json(readPage(readStore().settings.providers, request.url)),
  ),
  kagiHttp.post("/v1/identity-providers", async ({request, response}) => {
    const {settings} = readStore();
    const body = await request.json();
    if (settings.providers.some((p) => p.name === body.name)) {
      return response(409).json(buildProblem(409, "KUMI-0006", "Conflict", "A provider with this name exists."));
    }
    const provider = buildProvider(body, new Date().toISOString());
    settings.providers.push(provider);
    return response(201).json(provider);
  }),
  kagiHttp.get("/v1/identity-providers/{provider_name}", ({params, response}) => {
    const provider = readStore().settings.providers.find((p) => p.name === params.provider_name);
    if (!provider) return response(404).json(notFound("identity provider"));
    return response(200).json(provider);
  }),
  kagiHttp.put("/v1/identity-providers/{provider_name}", async ({params, request, response}) => {
    const {settings} = readStore();
    const current = settings.providers.find((p) => p.name === params.provider_name);
    if (!current) return response(404).json(notFound("identity provider"));
    const next = buildProvider({...(await request.json()), name: current.name}, current.created_at);
    settings.providers = settings.providers.map((p) => (p.name === current.name ? next : p));
    return response(200).json(next);
  }),
  kagiHttp.delete("/v1/identity-providers/{provider_name}", ({params, response}) => {
    const {settings} = readStore();
    if (!settings.providers.some((p) => p.name === params.provider_name)) {
      return response(404).json(notFound("identity provider"));
    }
    settings.providers = settings.providers.filter((p) => p.name !== params.provider_name);
    return response(204).empty();
  }),
  kagiHttp.get("/v1/sign-in-policy", ({response}) => response(200).json(readSignInPolicy(readStore()))),
  kagiHttp.put("/v1/sign-in-policy", async ({request, response}) => {
    const store = readStore();
    const {sso} = await request.json();
    const verified = store.settings.domains.some((d) => d.status === "verified");
    if (sso === "required" && (store.settings.providers.length === 0 || !verified)) {
      return response(409).json(
        buildProblem(409, "KAGI-0045", "SSO cannot be required", "Add a provider and verify a domain first."),
      );
    }
    store.settings.sso = sso;
    return response(200).json(readSignInPolicy(store));
  }),
];

const policyHandlers = [
  kagiHttp.get("/v1/mfa-policy", ({response}) => response(200).json(readStore().settings.mfa)),
  kagiHttp.put("/v1/mfa-policy", async ({request, response}) => {
    const {settings} = readStore();
    const body = await request.json();
    if (isPlatformSession() && body.mfa === "optional") {
      return response(409).json(buildProblem(409, "KAGI-0023", "The platform tenant keeps the second factor"));
    }
    settings.mfa = {mfa: body.mfa};
    return response(200).json(settings.mfa);
  }),
  kagiHttp.get("/v1/password-policy", ({response}) => response(200).json(readStore().settings.password)),
  kagiHttp.put("/v1/password-policy", async ({request, response}) => {
    const {settings} = readStore();
    settings.password = await request.json();
    return response(200).json(settings.password);
  }),
  kagiHttp.get("/v1/password-recovery", ({response}) => response(200).json(readStore().settings.recovery)),
  kagiHttp.put("/v1/password-recovery", async ({request, response}) => {
    const {settings} = readStore();
    const body = await request.json();
    if (body.enabled && !settings.email) {
      return response(409).json(buildProblem(409, "KAGI-0006", "Recovery needs an email provider"));
    }
    settings.recovery = {enabled: body.enabled};
    return response(200).json(settings.recovery);
  }),
  kagiHttp.get("/v1/ip-allowlist", ({response}) => response(200).json({entries: readStore().settings.allowlist})),
  kagiHttp.put("/v1/ip-allowlist", async ({request, response}) => {
    const {settings} = readStore();
    settings.allowlist = (await request.json()).entries ?? [];
    return response(200).json({entries: settings.allowlist});
  }),
  kagiHttp.get("/v1/system-settings", ({response}) => response(200).json(readStore().settings.system)),
  kagiHttp.put("/v1/system-settings", async ({request, response}) => {
    const {settings} = readStore();
    settings.system = {time_zone: (await request.json()).time_zone};
    return response(200).json(settings.system);
  }),
];

const messagingHandlers = [
  kagiHttp.get("/v1/messaging/email", ({response}) => {
    const {email} = readStore().settings;
    if (!email) return response(404).json(notFound("email provider"));
    return response(200).json(email);
  }),
  kagiHttp.put("/v1/messaging/email", async ({request, response}) => {
    const {settings} = readStore();
    settings.email = buildEmailProvider(await request.json());
    return response(200).json(settings.email);
  }),
  kagiHttp.delete("/v1/messaging/email", ({response}) => {
    const {settings} = readStore();
    if (!settings.email) return response(404).json(notFound("email provider"));
    settings.email = null;
    return response(204).empty();
  }),
  kagiHttp.post("/v1/messaging/email/test", ({response}) => {
    if (!readStore().settings.email) return response(404).json(notFound("email provider"));
    return response(204).empty();
  }),
  kagiHttp.get("/v1/messaging/sms", ({response}) => {
    const {sms} = readStore().settings;
    if (!sms) return response(404).json(notFound("SMS provider"));
    return response(200).json(sms);
  }),
  kagiHttp.put("/v1/messaging/sms", async ({request, response}) => {
    const {settings} = readStore();
    settings.sms = buildSmsProvider(await request.json());
    return response(200).json(settings.sms);
  }),
  kagiHttp.delete("/v1/messaging/sms", ({response}) => {
    const {settings} = readStore();
    if (!settings.sms) return response(404).json(notFound("SMS provider"));
    settings.sms = null;
    return response(204).empty();
  }),
  kagiHttp.post("/v1/messaging/sms/test", ({response}) => {
    if (!readStore().settings.sms) return response(404).json(notFound("SMS provider"));
    return response(204).empty();
  }),
];

const platformHandlers = [
  kagiHttp.get("/v1/audit", ({request, response}) => {
    if (!isPlatformSession()) return response(403).json(refusePlatformOnly());
    return response(200).json(readPage(audit, request.url));
  }),
  kagiHttp.get("/v1/keys", ({response}) => {
    if (!isPlatformSession()) return response(403).json(refusePlatformOnly());
    return response(200).json({data: signingKeys});
  }),
  kagiHttp.post("/v1/keys/rotate", ({response}) => {
    if (!isPlatformSession()) return response(403).json(refusePlatformOnly());
    if (signingKeys.some((key) => key.status === "pending")) {
      return response(409).json(
        buildProblem(409, "KAGI-0007", "A rotation is under way", "The next key publishes before it signs."),
      );
    }
    const now = new Date().toISOString();
    const kid = buildKid(now);
    signingKeys.unshift({kid, status: "pending", published_at: now});
    recordAudit("kagi.signing_key.rotation_requested", {type: "signing_key", id: kid});
    return response(202).json({kid});
  }),
  kagiHttp.get("/v1/tenants/{tenant_id}/invitations", ({params, request, response}) => {
    if (!isPlatformSession()) return response(403).json(refusePlatformOnly());
    const {enteredAt, list} = readInvitations(params.tenant_id);
    const newest = list.toSorted((a, b) => b.requested_at.localeCompare(a.requested_at));
    return response(200).json({...readPage(newest, request.url), entered_at: enteredAt});
  }),
  kagiHttp.post("/v1/tenants/{tenant_id}/invitations", async ({params, request, response}) => {
    if (!isPlatformSession()) return response(403).json(refusePlatformOnly());
    const {enteredAt, list} = readInvitations(params.tenant_id);
    if (enteredAt) return response(409).json(refuseEntered());
    const body = await request.json();
    const username = body.username.trim().toLowerCase();
    for (const former of list) {
      if (former.status !== "cancelled") closeInvitation(former);
    }
    const invitation: Invitation = {
      id: makeId(`user:invitation:${params.tenant_id}:${username}:${Date.now()}`),
      username,
      email: body.email.trim().toLowerCase(),
      display_name: body.display_name?.trim() || username,
      status: "awaiting_confirmation",
      requested_at: new Date().toISOString(),
      requested_by: readPersona().person.id,
      expires_at: daysAhead(1),
    };
    list.push(invitation);
    recordAudit("kagi.invitation.requested", {type: "user", id: invitation.id});
    return response(201).json(invitation);
  }),
  kagiHttp.post("/v1/tenants/{tenant_id}/invitations/{invitation_id}/confirm", ({params, response}) => {
    if (!isPlatformSession()) return response(403).json(refusePlatformOnly());
    const invitation = readInvitations(params.tenant_id).list.find((i) => i.id === params.invitation_id);
    if (!invitation) return response(404).json(notFound("invitation"));
    const me = readPersona().person.id;
    if (invitation.status !== "awaiting_confirmation" || invitation.requested_by === me) {
      return response(409).json(refuseConfirmation());
    }
    invitation.status = "pending";
    invitation.sent_at = new Date().toISOString();
    invitation.sent_by = me;
    invitation.expires_at = daysAhead(3);
    recordAudit("kagi.invitation.sent", {type: "user", id: invitation.id});
    return response(200).json(invitation);
  }),
  kagiHttp.get("/v1/operators", ({response}) => {
    if (!isPlatformSession()) return response(403).json(refusePlatformOnly());
    return response(200).json({second_operator: "required", data: listOperators()});
  }),
  kagiHttp.post("/v1/operators/requests/{request_id}/confirm", ({params, response}) => {
    if (!isPlatformSession()) return response(403).json(refusePlatformOnly());
    const store = readStore();
    const me = readPersona().person.id;
    const found = [...operatorAccess].find(([, access]) => access.request?.request_id === params.request_id);
    const user = found && findUser(store, found[0]);
    if (!found || !user) return response(404).json(notFound("request"));
    if (user.user_id === me || found[1].request?.requested_by?.includes(me)) {
      return response(409).json(refuseConfirmation());
    }
    operatorAccess.set(user.user_id, {confirmedBy: me, confirmedDaysAgo: 0});
    recordAudit("kagi.operator.confirmed", {type: "user", id: user.user_id});
    return response(200).json(presentUser(store, user));
  }),
  kagiHttp.get("/v1/tenants/{tenant_id}/recovery", ({params, response}) => {
    if (!isPlatformSession()) return response(403).json(refusePlatformOnly());
    const {contact, recovery} = readRecovery(params.tenant_id);
    return response(200).json({has_contact: contact !== undefined, recovery});
  }),
  kagiHttp.post("/v1/tenants/{tenant_id}/recovery", ({params, response}) => {
    if (!isPlatformSession()) return response(403).json(refusePlatformOnly());
    const state = readRecovery(params.tenant_id);
    if (!state.contact) return response(409).json(buildProblem(409, "KAGI-0053", "The tenant has no recovery contact"));
    if (isUnderWay(state)) return response(409).json(buildProblem(409, "KUMI-0006", "A recovery is under way"));
    state.recovery = {
      id: makeId(`recovery:${params.tenant_id}:${Date.now()}`),
      status: "waiting",
      requested_at: new Date().toISOString(),
      usable_at: daysAhead(3),
      expires_at: daysAhead(6),
    };
    recordAudit("kagi.recovery.started", {type: "tenant", id: params.tenant_id});
    return response(201).json(state.recovery);
  }),
  kagiHttp.get("/v1/recovery", ({response}) => {
    const persona = readPersona();
    const admins = readStore().users.filter((u) => u.enabled && (u.profiles ?? []).includes("tenant-admin")).length;
    if (persona.key === "operator" || persona.key === "installation") {
      return response(200).json({available: false, admins, needs_setup: false});
    }
    const {contact, recovery} = readRecovery(persona.tenantId);
    return response(200).json({available: true, admins, needs_setup: !contact && admins < 2, contact, recovery});
  }),
  kagiHttp.put("/v1/recovery/contact", async ({request, response}) => {
    const {person, tenantId} = readPersona();
    const {email} = await request.json();
    const state = readRecovery(tenantId);
    endRecovery(state);
    state.contact = {email: email.trim().toLowerCase(), set_by: person.id, set_at: new Date().toISOString()};
    recordAudit("kagi.recovery_contact.saved", {type: "login_settings", id: "recovery_contact"});
    return response(200).json(state.contact);
  }),
  kagiHttp.delete("/v1/recovery/contact", ({response}) => {
    const state = readRecovery(readPersona().tenantId);
    if (!state.contact) return response(404).json(notFound("recovery contact"));
    endRecovery(state);
    state.contact = undefined;
    recordAudit("kagi.recovery_contact.deleted", {type: "login_settings", id: "recovery_contact"});
    return response(204).empty();
  }),
  kagiHttp.post("/v1/recovery/cancel", ({response}) => {
    const state = readRecovery(readPersona().tenantId);
    if (!isUnderWay(state)) return response(404).json(notFound("recovery"));
    endRecovery(state);
    return response(204).empty();
  }),
  kagiHttp.post("/v1/tenants/{tenant_id}/invitations/{invitation_id}/resend", ({params, response}) => {
    if (!isPlatformSession()) return response(403).json(refusePlatformOnly());
    const {enteredAt, list} = readInvitations(params.tenant_id);
    const invitation = list.find((i) => i.id === params.invitation_id);
    if (enteredAt) return response(409).json(refuseEntered());
    if (!invitation) return response(404).json(notFound("invitation"));
    if (invitation.status !== "pending" && invitation.status !== "expired") {
      return response(409).json(refuseClosedInvitation());
    }
    invitation.status = "pending";
    invitation.sent_at = new Date().toISOString();
    invitation.sent_by = readPersona().person.id;
    invitation.expires_at = daysAhead(3);
    recordAudit("kagi.invitation.resent", {type: "user", id: invitation.id});
    return response(200).json(invitation);
  }),
  kagiHttp.post("/v1/tenants/{tenant_id}/invitations/{invitation_id}/cancel", ({params, response}) => {
    if (!isPlatformSession()) return response(403).json(refusePlatformOnly());
    const {enteredAt, list} = readInvitations(params.tenant_id);
    const invitation = list.find((i) => i.id === params.invitation_id);
    if (enteredAt) return response(409).json(refuseEntered());
    if (!invitation) return response(404).json(notFound("invitation"));
    if (invitation.status === "cancelled") return response(409).json(refuseClosedInvitation());
    closeInvitation(invitation);
    recordAudit("kagi.invitation.cancelled", {type: "user", id: invitation.id});
    return response(200).json(invitation);
  }),
];

export const kagiHandlers: HttpHandler[] = [
  ...userHandlers,
  ...accessHandlers,
  ...brandingHandlers,
  ...connectionHandlers,
  ...identityHandlers,
  ...policyHandlers,
  ...messagingHandlers,
  ...platformHandlers,
];
