import {afterEach, describe, expect, it, vi} from "vitest";
import {screen, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch} from "@/test/render";

const entries = [
  {
    id: "0199dddd-0000-7000-8000-000000000001",
    action: "tenant.provisioned",
    actor: {subject: "kanri", client_id: "kanri-worker"},
    origin: {channel: "api", ip: "203.0.113.4"},
    result: "success",
    target: {id: "0199bbbb-0000-7000-8000-000000000002", type: "tenant"},
    created_at: "2026-12-18T10:00:00Z",
  },
  {
    id: "0199dddd-0000-7000-8000-000000000002",
    action: "signing_key.rotation_requested",
    actor: {subject: "0199eeee-0000-7000-8000-000000000001"},
    origin: {channel: "api"},
    result: "failure",
    error_code: "KAGI-0007",
    target: {id: "kumi-access", type: "signing_key"},
    created_at: "2026-12-18T11:00:00Z",
  },
];

function buildOperator(operations: string[]) {
  return buildMe(operations, {area: "platform"});
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the platform audit trail", () => {
  it("lists Kagi's entries in words and filters them by the kind of target", async () => {
    stubFetch(({path}) =>
      path.startsWith("/api/kagi/v1/audit?") ? {body: {data: entries, page: {has_more: false}}} : undefined,
    );
    renderAt("/audit/platform", buildOperator(["kagi.listAudit"]));
    const table = await screen.findByRole("table", {name: "Platform audit trail"});
    expect(await within(table).findByText("Tenant provisioned")).toBeInTheDocument();
    expect(within(table).getByText("Key rotation requested")).toBeInTheDocument();
    expect(within(table).getByText("kanri-worker")).toBeInTheDocument();
    expect(within(table).getByText("KAGI-0007")).toBeInTheDocument();
    expect(within(table).getByText("Failure")).toHaveAttribute("data-tone", "danger");

    const user = userEvent.setup();
    await user.type(screen.getByRole("searchbox"), "kumi-access");
    expect(within(table).queryByText("Tenant provisioned")).not.toBeInTheDocument();
    expect(within(table).getByText("Key rotation requested")).toBeInTheDocument();
  });

  it("says what the trail records while it is empty", async () => {
    stubFetch(({path}) =>
      path.startsWith("/api/kagi/v1/audit?") ? {body: {data: [], page: {has_more: false}}} : undefined,
    );
    renderAt("/audit/platform", buildOperator(["kagi.listAudit"]));
    expect(await screen.findByText("No entries yet")).toBeInTheDocument();
  });

  it("shows a trail that failed to load", async () => {
    stubFetch(({path}) =>
      path.startsWith("/api/kagi/v1/audit?")
        ? {status: 403, body: {code: "KUMI-0004", title: "Insufficient scope", status: 403, detail: "No audit read."}}
        : undefined,
    );
    renderAt("/audit/platform", buildOperator(["kagi.listAudit"]));
    expect(await screen.findByText("No audit read.")).toBeInTheDocument();
  });

  it("is in the menu of the platform only", async () => {
    stubFetch(() => undefined);
    renderAt("/", buildMe(["kagi.listAudit"]));
    expect(await screen.findByRole("navigation", {name: "Main"})).toBeInTheDocument();
    expect(screen.queryByRole("link", {name: "Platform audit trail"})).not.toBeInTheDocument();
  });
});
