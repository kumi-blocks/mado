import {queryOptions} from "@tanstack/react-query";
import {bff, setCSRFToken} from "@/api/client";
import {readData, sendCommand} from "@/api/problem";
import type {components} from "@/api/schema/mado";

export type SignInStep = components["schemas"]["SignInStepBody"];
export type MFASetup = components["schemas"]["MFASetupOutputBody"];
export type SignInMethods = components["schemas"]["DiscoverOutputBody"];
export type SSOProvider = components["schemas"]["SSOBody"];

// startSignInQuery opens the sign-in in this browser: the BFF sets the login cookie and answers the CSRF token every
// step must carry (ADR 30, point 4). A step-up asks the second factor whatever the organization's policy (ADR 40).
export function startSignInQuery(returnTo: string, stepUp: boolean) {
  return queryOptions({
    queryKey: ["bff", "sign-in", returnTo, stepUp],
    queryFn: async () => {
      const started = await readData(
        bff.GET("/bff/sign-in", {
          params: {query: {return_to: returnTo || undefined, step_up: stepUp || undefined}},
        }),
      );
      setCSRFToken(started.csrf_token);
      return started;
    },
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
}

// resumeSignInQuery picks up the sign-in of the login cookie after the identity provider sent the browser back: its
// stage and the CSRF token of its next steps (ADR 34, point 1).
export const resumeSignInQuery = queryOptions({
  queryKey: ["bff", "sign-in-flow"],
  queryFn: async () => {
    const flow = await readData(bff.GET("/bff/sign-in/flow"));
    setCSRFToken(flow.csrf_token);
    return flow;
  },
  staleTime: Infinity,
  gcTime: 0,
  retry: false,
});

// startSSOSignIn answers the address of the organization's identity provider; the page sends the browser there.
export function startSSOSignIn() {
  return readData(bff.POST("/bff/sign-in/sso/start"));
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

// requestPasswordReset asks for the reset link of the email; the BFF answers the same whether the account exists.
export function requestPasswordReset(email: string) {
  return sendCommand(bff.POST("/bff/sign-in/password-reset", {body: {email}}));
}

export function acceptInvitation(invitationToken: string, newPassword: string) {
  return sendCommand(
    bff.POST("/bff/sign-in/invitation/accept", {body: {invitation_token: invitationToken, new_password: newPassword}}),
  );
}

export function acceptRecovery(recoveryToken: string, newPassword: string) {
  return sendCommand(
    bff.POST("/bff/sign-in/recovery/accept", {body: {recovery_token: recoveryToken, new_password: newPassword}}),
  );
}

export function confirmPasswordReset(resetToken: string, newPassword: string) {
  return sendCommand(
    bff.POST("/bff/sign-in/password-reset/confirm", {body: {reset_token: resetToken, new_password: newPassword}}),
  );
}
