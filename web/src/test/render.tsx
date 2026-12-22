import {render} from "@testing-library/react";
import {QueryClientProvider} from "@tanstack/react-query";
import {createMemoryHistory, createRouter, RouterProvider} from "@tanstack/react-router";
import {vi} from "vitest";
import type {Me} from "@/api/session";
import {meQuery} from "@/api/session";
import {setCSRFToken} from "@/api/client";
import {setDraftOwner} from "@/lib/draft";
import {createQueryClient} from "@/queryClient";
import {routeTree} from "@/router";

export const TENANT = "0199aaaa-0000-7000-8000-000000000001";

export function buildMe(operations: string[], overrides: Partial<Me> = {}): Me {
  return {
    tenant_id: TENANT,
    tenant_kind: overrides.area === "platform" ? "platform" : "saas",
    own_installation: false,
    extensions: [],
    area: "tenant",
    user: {subject: "user-1", name: "Test Admin", email: "admin@acme.test"},
    mfa: true,
    mfa_required: true,
    scopes: [],
    time_zone: "UTC",
    brand: {},
    client_ip: "198.51.100.7",
    csrf_token: "csrf-1",
    expires_at: "2026-12-17T20:00:00Z",
    products: [],
    operations,
    contract_unavailable: false,
    ...overrides,
  };
}

export interface Call {
  method: string;
  path: string;
  headers: Headers;
  body: unknown;
}

type Handler = (call: Call) => {status?: number; body?: unknown; headers?: Record<string, string>} | undefined;

// stubFetch answers the console's calls from the handler and records them; an unexpected call is a 404 problem.
export function stubFetch(handler: Handler): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    const text = await input.text();
    const call = {
      method: input.method,
      path: url.pathname + url.search,
      headers: input.headers,
      body: text && !input.headers.get("Content-Type")?.startsWith("image/") ? JSON.parse(text) : text || undefined,
    };
    calls.push(call);
    const answer: ReturnType<Handler> = handler(call) ?? {
      status: 404,
      body: {code: "MADO-0004", title: "Not found", status: 404},
    };
    const status = answer.status ?? 200;
    return new Response(status === 204 ? null : JSON.stringify(answer.body ?? {}), {
      status,
      headers: {"Content-Type": status >= 400 ? "application/problem+json" : "application/json", ...answer.headers},
    });
  });
  return calls;
}

// renderAt opens the console at path, signed in as me; without me, as a browser with no session.
export function renderAt(path: string, me?: Me) {
  const queryClient = createQueryClient();
  if (me) {
    queryClient.setQueryData(meQuery.queryKey, me);
    setCSRFToken(me.csrf_token);
    setDraftOwner(me.tenant_id, me.user.subject);
  }
  const router = createRouter({
    routeTree,
    context: {queryClient},
    history: createMemoryHistory({initialEntries: [path]}),
  });
  return {
    ...render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    ),
    router,
    queryClient,
  };
}
