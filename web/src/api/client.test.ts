import {afterEach, assert, describe, expect, it, vi} from "vitest";
import {bff, CSRF_HEADER, kagi, setCSRFToken} from "./client";
import {ApiError, isApiError, KAGI_MFA_REQUIRED, readData, STEP_UP_REQUIRED} from "./problem";
import {leaveForLogin} from "@/queryClient";
import {buildSignInURL, forgetPrefilledEmail, readPrefilledEmail, setSignedInEmail} from "./navigation";
import {stubFetch} from "@/test/render";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the client", () => {
  it("sends the CSRF token with writes and not with reads", async () => {
    const calls = stubFetch(() => ({body: {data: [], page: {has_more: false}}}));
    setCSRFToken("csrf-9");
    await kagi.GET("/v1/users");
    await kagi.POST("/v1/apps", {body: {name: "a", scopes: []}});
    expect(calls[0].headers.get(CSRF_HEADER)).toBeNull();
    expect(calls[1].headers.get(CSRF_HEADER)).toBe("csrf-9");
  });

  it("goes through the BFF's proxy prefix of each product", async () => {
    const calls = stubFetch(() => ({body: {}}));
    await kagi.GET("/v1/users/{user_id}", {params: {path: {user_id: "u 1"}}});
    await bff.GET("/bff/me");
    expect(calls.map((c) => c.path)).toEqual(["/api/kagi/v1/users/u%201", "/bff/me"]);
  });

  it("turns a problem into an ApiError with its code and trace", async () => {
    stubFetch(() => ({
      status: 409,
      body: {code: "KAGI-0102", title: "Conflict", detail: "username taken", trace_id: "trace-1"},
    }));
    const failure = await readData(
      kagi.POST("/v1/users", {body: {username: "a", email: "a@acme.test", password: "b"}}),
    ).catch((e: unknown) => e);
    assert(failure instanceof ApiError);
    expect(isApiError(failure, "KAGI-0102")).toBe(true);
    expect(failure.traceId).toBe("trace-1");
    expect(failure.status).toBe(409);
  });
});

describe("leaving for the sign-in", () => {
  it("ends the session and signs in again with the same email when an action needs the second factor", async () => {
    const assign = vi.fn<(url: string) => void>();
    const calls = stubFetch(({path}) => (path === "/bff/logout" ? {status: 204} : undefined));
    vi.stubGlobal("location", {origin: window.location.origin, pathname: "/org/users", search: "?a=1", assign});
    setSignedInEmail("ana@acme.test");
    expect(leaveForLogin(new ApiError(401, {code: STEP_UP_REQUIRED}))).toBe(true);
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith("/sign-in?return_to=%2Forg%2Fusers%3Fa%3D1&step_up=true"),
    );
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["POST /bff/logout"]);
    expect(readPrefilledEmail()).toBe("ana@acme.test");
    forgetPrefilledEmail();
    expect(readPrefilledEmail()).toBe("");
  });

  it("takes how recent the second factor must be from the challenge to the sign-in", async () => {
    const assign = vi.fn<(url: string) => void>();
    stubFetch(({path}) =>
      path === "/bff/logout"
        ? {status: 204}
        : {
            status: 401,
            body: {code: STEP_UP_REQUIRED, title: "Second factor required"},
            headers: {"WWW-Authenticate": 'Session error="insufficient_user_authentication", max_age=600'},
          },
    );
    vi.stubGlobal("location", {origin: window.location.origin, pathname: "/org/apps", search: "", assign});
    const failure = await readData(kagi.GET("/v1/users")).catch((e: unknown) => e);
    expect(leaveForLogin(failure)).toBe(true);
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith("/sign-in?return_to=%2Forg%2Fapps&step_up=true&max_age=600"),
    );
  });

  it("signs in again on Kagi's own refusal of a session without the second factor", async () => {
    const assign = vi.fn<(url: string) => void>();
    stubFetch(() => ({status: 204}));
    vi.stubGlobal("location", {origin: window.location.origin, pathname: "/org/apps", search: "", assign});
    expect(leaveForLogin(new ApiError(403, {code: KAGI_MFA_REQUIRED}))).toBe(true);
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith("/sign-in?return_to=%2Forg%2Fapps&step_up=true"));
  });

  it("signs in again and comes back to the same page when the session ended", () => {
    const assign = vi.fn<(url: string) => void>();
    vi.stubGlobal("location", {origin: window.location.origin, pathname: "/org/apps", search: "", assign});
    expect(leaveForLogin(new ApiError(401, {code: "MADO-0002"}))).toBe(true);
    expect(assign).toHaveBeenCalledWith("/sign-in?return_to=%2Forg%2Fapps");
  });

  it("leaves any other error to the page", () => {
    expect(leaveForLogin(new ApiError(409, {code: "KAGI-0102"}))).toBe(false);
  });

  it("opens the sign-in without a return to the root", () => {
    expect(buildSignInURL("/")).toBe("/sign-in");
    expect(buildSignInURL()).toBe("/sign-in");
  });
});
