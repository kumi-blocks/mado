// Full page moves: the login and the logout go through the BFF and Kagi, out of the SPA.

export function readCurrentPath(): string {
  return window.location.pathname + window.location.search;
}

export function buildLoginURL(tenant: string, returnTo?: string): string {
  const query = new URLSearchParams({tenant});
  if (returnTo) {
    query.set("return_to", returnTo);
  }
  return `/bff/login?${query}`;
}

export function buildStepUpURL(returnTo: string): string {
  return `/bff/login?${new URLSearchParams({step_up: "1", return_to: returnTo})}`;
}

export function goTo(url: string) {
  window.location.assign(url);
}
