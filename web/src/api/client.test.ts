import {afterEach, assert, describe, expect, it, vi} from "vitest";
import {bff, CSRF_HEADER, kagi, setCSRFToken} from "./client";
import {ApiError, isApiError, readData, STEP_UP_REQUIRED} from "./problem";
import {leaveForLogin, readTenantFromPath} from "@/queryClient";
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
    const failure = await readData(kagi.POST("/v1/users", {body: {username: "a", password: "b"}})).catch(
      (e: unknown) => e,
    );
    assert(failure instanceof ApiError);
    expect(isApiError(failure, "KAGI-0102")).toBe(true);
    expect(failure.traceId).toBe("trace-1");
    expect(failure.status).toBe(409);
  });
});

describe("leaving for the login", () => {
  it("asks Kagi for the second factor and comes back to the same page", () => {
    const assign = vi.fn<(url: string) => void>();
    vi.stubGlobal("location", {origin: window.location.origin, pathname: "/t/x/org/users", search: "?a=1", assign});
    expect(leaveForLogin(new ApiError(401, {code: STEP_UP_REQUIRED}))).toBe(true);
    expect(assign).toHaveBeenCalledWith("/bff/login?step_up=1&return_to=%2Ft%2Fx%2Forg%2Fusers%3Fa%3D1");
  });

  it("signs in again to the tenant of the URL when the session ended", () => {
    const assign = vi.fn<(url: string) => void>();
    vi.stubGlobal("location", {origin: window.location.origin, pathname: "/t/abc/org/apps", search: "", assign});
    expect(leaveForLogin(new ApiError(401, {code: "MADO-0002"}))).toBe(true);
    expect(assign).toHaveBeenCalledWith("/bff/login?tenant=abc&return_to=%2Ft%2Fabc%2Forg%2Fapps");
  });

  it("leaves any other error to the page", () => {
    expect(leaveForLogin(new ApiError(409, {code: "KAGI-0102"}))).toBe(false);
  });

  it("reads the tenant of a console path", () => {
    expect(readTenantFromPath("/t/0199-a/org")).toBe("0199-a");
    expect(readTenantFromPath("/")).toBe("");
  });
});
