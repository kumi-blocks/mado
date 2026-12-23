import createClient, {type Client, type Middleware} from "openapi-fetch";
import type {paths as MadoPaths} from "./schema/mado";
import type {paths as KagiPaths} from "./schema/kagi";
import type {paths as KanriPaths} from "./schema/kanri";
import type {paths as KuraPaths} from "./schema/kura";
import type {paths as NagarePaths} from "./schema/nagare";
import type {paths as KirokuPaths} from "./schema/kiroku";
import type {paths as MamoriPaths} from "./schema/mamori";

export const CSRF_HEADER = "X-Mado-CSRF";

const safeMethods = new Set(["GET", "HEAD", "OPTIONS"]);

let csrfToken = "";

// setCSRFToken keeps the token of /bff/me for every write; the BFF refuses a write without it.
export function setCSRFToken(token: string) {
  csrfToken = token;
}

const csrf: Middleware = {
  onRequest({request}) {
    if (!safeMethods.has(request.method)) {
      request.headers.set(CSRF_HEADER, csrfToken);
    }
    return request;
  },
};

export function buildClient<Paths extends object>(baseUrl: string): Client<Paths> {
  const client = createClient<Paths>({
    baseUrl: window.location.origin + baseUrl,
    credentials: "same-origin",
    fetch: (request) => globalThis.fetch(request),
  });
  client.use(csrf);
  return client;
}

export const bff = buildClient<MadoPaths>("");
export const kagi = buildClient<KagiPaths>("/api/kagi");
export const kanri = buildClient<KanriPaths>("/api/kanri");
export const kura = buildClient<KuraPaths>("/api/kura");
export const nagare = buildClient<NagarePaths>("/api/nagare");
export const kiroku = buildClient<KirokuPaths>("/api/kiroku");
export const mamori = buildClient<MamoriPaths>("/api/mamori");
