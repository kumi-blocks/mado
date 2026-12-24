import type {components} from "@/api/schema/kagi";
import {daysAgo, makeId, platform, TIME_ZONE, tenants} from "../seed";
import {orlaWorkspace} from "./kagiPeople";

type Schemas = components["schemas"];

export interface StoredLogo {
  meta: Schemas["LogoBody"];
  image?: Blob;
}

export interface TenantSettings {
  branding: Schemas["BrandingFields"];
  logo_upload: boolean;
  logos: {light?: StoredLogo; dark?: StoredLogo};
  domains: Schemas["DomainBody"][];
  providers: Schemas["ProviderBody"][];
  sso: Schemas["SignInPolicyOutputBody"]["sso"];
  mfa: Schemas["MfaPolicyBody"];
  password: Schemas["PasswordPolicyBody"];
  recovery: Schemas["PasswordRecoveryBody"];
  allowlist: Schemas["AllowlistEntryBody"][];
  connections: Schemas["ConnectionBody"][];
  email: Schemas["EmailProviderBody"] | null;
  sms: Schemas["SmsProviderBody"] | null;
  system: Schemas["SystemSettingsBody"];
}

export const redirectURI = `https://console.${platform.domain}/bff/sign-in/sso/callback`;

export const providerTypes: Schemas["ProviderTypesOutputBody"] = {
  redirect_uri: redirectURI,
  data: [
    {
      type: "oidc",
      display_name: "OpenID Connect",
      fields: [
        {name: "issuer", required: true, secret: false},
        {name: "client_id", required: true, secret: false},
        {name: "client_secret", required: true, secret: true},
      ],
    },
    {
      type: "google",
      display_name: "Google Workspace",
      fields: [
        {name: "client_id", required: true, secret: false},
        {name: "client_secret", required: true, secret: true},
      ],
    },
    {
      type: "microsoft",
      display_name: "Microsoft Entra ID",
      fields: [
        {name: "directory_id", required: true, secret: false},
        {name: "client_id", required: true, secret: false},
        {name: "client_secret", required: true, secret: true},
      ],
    },
  ],
};

export function buildDomain(domain: string, createdAt: string, verifiedAt?: string): Schemas["DomainBody"] {
  const body: Schemas["DomainBody"] = {
    domain,
    created_at: createdAt,
    status: verifiedAt ? "verified" : "pending",
    txt_name: `_kumi-challenge.${domain}`,
    txt_value: `kumi-domain-verification=${makeId(`domain:${domain}`).replaceAll("-", "").slice(0, 32)}`,
  };
  if (verifiedAt) {
    body.verified_at = verifiedAt;
    body.last_checked_at = daysAgo(0, 6, 0);
  }
  return body;
}

export function buildProviderEndpoints(provider: Schemas["ProviderBody"]): Schemas["ProviderBody"] {
  if (provider.type === "google") {
    return {
      ...provider,
      issuer: "https://accounts.google.com",
      authorization_url: "https://accounts.google.com/o/oauth2/v2/auth",
      token_url: "https://oauth2.googleapis.com/token",
      userinfo_url: "https://openidconnect.googleapis.com/v1/userinfo",
    };
  }
  if (provider.type === "microsoft") {
    const base = `https://login.microsoftonline.com/${provider.directory_id ?? "common"}`;
    return {
      ...provider,
      issuer: `${base}/v2.0`,
      authorization_url: `${base}/oauth2/v2.0/authorize`,
      token_url: `${base}/oauth2/v2.0/token`,
      userinfo_url: "https://graph.microsoft.com/oidc/userinfo",
    };
  }
  const issuer = provider.issuer ?? "";
  return {
    ...provider,
    authorization_url: `${issuer}/oauth2/authorize`,
    token_url: `${issuer}/oauth2/token`,
    userinfo_url: `${issuer}/oauth2/userinfo`,
  };
}

// buildKuraConnection is the Kura as Kagi offers it to a tenant that has not connected it.
function buildKuraConnection(): Schemas["ConnectionBody"] {
  return {
    service: "kura",
    name: "Kura",
    status: "available",
    scopes: ["mamori:decisions:write"],
    audiences: ["mamori"],
  };
}

export function buildOrlaSettings(): TenantSettings {
  return {
    branding: {display_name: tenants.orla.name, primary_color: "#0F766E"},
    logo_upload: true,
    logos: {
      light: {meta: {content_type: "image/png", width: 480, height: 128, version: "orla-light-3"}},
      dark: {meta: {content_type: "image/png", width: 480, height: 128, version: "orla-dark-3"}},
    },
    domains: [
      buildDomain(tenants.orla.domain, daysAgo(210, 11, 20), daysAgo(209, 8, 42)),
      buildDomain(`cards.${tenants.orla.domain}`, daysAgo(4, 15, 8)),
    ],
    providers: [
      buildProviderEndpoints({
        name: orlaWorkspace.name,
        display_name: "Orla Workspace",
        type: "oidc",
        issuer: orlaWorkspace.issuer,
        client_id: "kumi-console",
        redirect_uri: redirectURI,
        created_at: daysAgo(203, 10, 30),
      }),
    ],
    sso: "optional",
    mfa: {mfa: "required"},
    password: {
      min_length: 12,
      require_mixed_case_and_digit: true,
      require_special: true,
      forbid_repeated_characters: true,
      max_age_days: 180,
    },
    recovery: {enabled: true},
    allowlist: [
      {key: "console", cidr: "203.0.113.0/24", label: "São Paulo office"},
      {key: "console", cidr: "198.51.100.0/24", label: "Corporate VPN"},
      {key: "api", cidr: "192.0.2.0/24", label: "Production egress"},
      {key: "api", cidr: "198.51.100.0/24", label: "Staging egress"},
    ],
    connections: [buildKuraConnection()],
    email: {
      host: `smtp.${tenants.orla.domain}`,
      port: 587,
      tls: "starttls",
      username: "kumi-mailer",
      from_address: `no-reply@${tenants.orla.domain}`,
      from_name: tenants.orla.name,
      updated_at: daysAgo(37, 14, 2),
    },
    sms: null,
    system: {time_zone: TIME_ZONE},
  };
}

export function buildPlatformSettings(): TenantSettings {
  return {
    branding: {display_name: platform.name},
    logo_upload: false,
    logos: {},
    domains: [buildDomain(platform.domain, daysAgo(405, 9, 0), daysAgo(405, 9, 40))],
    providers: [],
    sso: "optional",
    mfa: {mfa: "required"},
    password: {
      min_length: 14,
      require_mixed_case_and_digit: true,
      require_special: true,
      forbid_repeated_characters: true,
      max_age_days: 90,
    },
    recovery: {enabled: false},
    allowlist: [
      {key: "console", cidr: "198.51.100.0/24", label: "Operations VPN"},
      {key: "api", cidr: "192.0.2.0/24", label: "Control plane egress"},
    ],
    connections: [],
    email: {
      host: `smtp.${platform.domain}`,
      port: 465,
      tls: "tls",
      username: "kagi",
      from_address: `no-reply@${platform.domain}`,
      from_name: platform.name,
      updated_at: daysAgo(122, 10, 18),
    },
    sms: null,
    system: {time_zone: TIME_ZONE},
  };
}
