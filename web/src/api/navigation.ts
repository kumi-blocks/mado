import {bff} from "./client";
import {saveDrafts} from "@/lib/draft";

// Full page moves to the console's own sign-in, so the session of the page starts anew.

const prefillKey = "mado.sign-in.email";

let signedInEmail = "";

// setSignedInEmail keeps the email of /bff/me, to fill the sign-in when the console asks for it again.
export function setSignedInEmail(email: string) {
  signedInEmail = email;
}

export function readCurrentPath(): string {
  return window.location.pathname + window.location.search;
}

export function buildSignInURL(returnTo?: string): string {
  if (!returnTo || returnTo === "/") {
    return "/sign-in";
  }
  return `/sign-in?${new URLSearchParams({return_to: returnTo})}`;
}

// buildStepUpURL opens a sign-in that asks the second factor whatever the organization's policy (ADR 40). maxAge, in
// seconds, is how recent the product wants it, for the screen to say.
function buildStepUpURL(returnTo: string, maxAge?: number): string {
  const query = new URLSearchParams({return_to: returnTo, step_up: "true"});
  if (maxAge !== undefined) query.set("max_age", String(maxAge));
  return `/sign-in?${query}`;
}

// readPrefilledEmail answers the email signInAgain left for the sign-in, kept until the sign-in is done.
export function readPrefilledEmail(): string {
  return window.sessionStorage.getItem(prefillKey) ?? "";
}

export function forgetPrefilledEmail() {
  window.sessionStorage.removeItem(prefillKey);
}

// signInAgain ends the session and opens the sign-in with the same email, for an action that asks for a second
// factor the session does not have, or a more recent one (MADO-0001, ADR 30, ADR 40). The forms open on the page keep
// their drafts for the return. A second call while the first is leaving does nothing.
let leaving = false;

export function signInAgain(returnTo: string, maxAge?: number) {
  if (leaving) return;
  leaving = true;
  saveDrafts(returnTo);
  if (signedInEmail) {
    window.sessionStorage.setItem(prefillKey, signedInEmail);
  }
  void bff
    .POST("/bff/logout")
    .catch(() => undefined)
    .finally(() => {
      goTo(buildStepUpURL(returnTo, maxAge));
      leaving = false;
    });
}

export function goTo(url: string) {
  window.location.assign(url);
}
