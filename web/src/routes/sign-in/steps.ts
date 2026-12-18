import {queryOptions} from "@tanstack/react-query";
import {bff, setCSRFToken} from "@/api/client";
import {readData} from "@/api/problem";
import type {components} from "@/api/schema/mado";

export type SignInStep = components["schemas"]["SignInStepBody"];
export type MFASetup = components["schemas"]["MFASetupOutputBody"];

// startSignInQuery opens the sign-in in this browser: the BFF sets the login cookie and answers the CSRF token every
// step must carry (ADR 30, point 4).
export function startSignInQuery(returnTo: string) {
  return queryOptions({
    queryKey: ["bff", "sign-in", returnTo],
    queryFn: async () => {
      const started = await readData(bff.GET("/bff/sign-in", {params: {query: {return_to: returnTo || undefined}}}));
      setCSRFToken(started.csrf_token);
      return started;
    },
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
}

export function discoverSignIn(email: string) {
  return readData(bff.POST("/bff/sign-in/discover", {body: {email}}));
}

export function submitPassword(password: string) {
  return readData(bff.POST("/bff/sign-in/password", {body: {password}}));
}

export function changePassword(newPassword: string) {
  return readData(bff.POST("/bff/sign-in/password-change", {body: {new_password: newPassword}}));
}

export function startMFASetup() {
  return readData(bff.POST("/bff/sign-in/mfa/setup"));
}

export function confirmMFASetup(passcode: string) {
  return readData(bff.POST("/bff/sign-in/mfa/confirm", {body: {passcode}}));
}

export function verifyMFA(answer: {passcode: string} | {recovery_code: string}) {
  return readData(bff.POST("/bff/sign-in/mfa/verify", {body: answer}));
}
