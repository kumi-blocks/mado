import {afterEach, describe, expect, it, vi} from "vitest";
import {screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch} from "@/test/render";

const keys = [
  {kid: "kumi-access/v2", status: "pending", published_at: "2026-12-18T10:00:00Z"},
  {
    kid: "kumi-access/v1",
    status: "signing",
    published_at: "2026-11-01T10:00:00Z",
    activated_at: "2026-11-01T11:00:00Z",
  },
];

function buildOperator(operations: string[]) {
  return buildMe(operations, {area: "platform"});
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the signing keys", () => {
  it("lists the key versions with the signing one first", async () => {
    stubFetch(({path}) => (path === "/api/kagi/v1/keys" ? {body: {data: keys}} : undefined));
    renderAt("/ops/keys", buildOperator(["kagi.listSigningKeys"]));
    const table = await screen.findByRole("table", {name: "Signing keys"});
    await within(table).findByText("kumi-access/v1");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows[0]).toHaveTextContent("kumi-access/v1");
    expect(within(rows[0]).getByText("Signing")).toHaveAttribute("data-tone", "success");
    expect(within(rows[1]).getByText("Not yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Rotate signing key"})).not.toBeInTheDocument();
  });

  it("says what an empty list means", async () => {
    stubFetch(({path}) => (path === "/api/kagi/v1/keys" ? {body: {data: []}} : undefined));
    renderAt("/ops/keys", buildOperator(["kagi.listSigningKeys"]));
    expect(await screen.findByText("No signing keys published")).toBeInTheDocument();
  });

  it("shows a list that failed to load", async () => {
    stubFetch(({path}) =>
      path === "/api/kagi/v1/keys"
        ? {status: 500, body: {code: "KUMI-0014", title: "Internal error", status: 500, trace_id: "trace-9"}}
        : undefined,
    );
    renderAt("/ops/keys", buildOperator(["kagi.listSigningKeys"]));
    expect(await screen.findByText("trace-9")).toBeInTheDocument();
    expect(screen.getByRole("button", {name: "Try again"})).toBeInTheDocument();
  });

  it("rotates after the confirmation and keeps a refusal inside it", async () => {
    let refuse = true;
    const calls = stubFetch(({method, path}) => {
      if (path === "/api/kagi/v1/keys") return {body: {data: keys}};
      if (method === "POST" && path === "/api/kagi/v1/keys/rotate") {
        if (refuse) {
          return {
            status: 409,
            body: {code: "KAGI-0007", title: "Conflict", status: 409, detail: "The key provider does not rotate."},
          };
        }
        return {status: 202, body: {kid: "kumi-access/v3"}};
      }
      return undefined;
    });
    renderAt("/ops/keys", buildOperator(["kagi.listSigningKeys", "kagi.rotateSigningKey"]));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Rotate signing key"}));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", {name: "Rotate signing key"}));
    expect(await within(dialog).findByText("The key provider does not rotate.")).toBeInTheDocument();

    refuse = false;
    await user.click(within(dialog).getByRole("button", {name: "Rotate signing key"}));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(await screen.findByText(/Key kumi-access\/v3 published/)).toBeInTheDocument();
    expect(calls.filter((c) => c.path === "/api/kagi/v1/keys/rotate")).toHaveLength(2);
  });
});
