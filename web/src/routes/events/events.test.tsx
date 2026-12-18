import {afterEach, describe, expect, it, vi} from "vitest";
import {screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch} from "@/test/render";

const created = {
  id: "s-1",
  url: "https://hooks.example.com/kumi",
  event_types: ["kura.transaction.posted"],
  status: "active",
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
  version: 1,
};

const eventTypes = {data: [{type: "kura.transaction.posted", description: "A transaction was posted"}]};

function readURLs() {
  return screen.getAllByRole("link", {name: /^https:/}).map((link) => link.textContent);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the webhooks", () => {
  it("adds a webhook, shows its secret once and lists it", async () => {
    let added = false;
    const calls = stubFetch(({method, path}) => {
      if (method === "GET" && path.startsWith("/api/nagare/nagare/v1/subscriptions"))
        return {body: {data: added ? [created] : [], page: {has_more: false}}};
      if (method === "GET" && path === "/api/nagare/nagare/v1/event-types") return {body: eventTypes};
      if (method === "POST" && path === "/api/nagare/nagare/v1/subscriptions") {
        added = true;
        return {status: 201, body: {secret: "whsec_1", subscription: created}};
      }
      return undefined;
    });
    renderAt(`/events/subscriptions`, buildMe(["nagare.listSubscriptions", "nagare.createSubscription"]));
    const user = userEvent.setup();
    expect(await screen.findByText("No webhooks yet")).toBeInTheDocument();
    const [headerAction] = screen.getAllByRole("button", {name: "Add webhook"});
    await user.click(headerAction);
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("URL"), "http://insecure.example.com");
    await user.click(within(dialog).getByRole("button", {name: "Add webhook"}));
    expect(
      await within(dialog).findByText("Type an HTTPS address, such as https://hooks.example.com/kumi"),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Pick at least one event type")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);

    await user.clear(within(dialog).getByLabelText("URL"));
    await user.type(within(dialog).getByLabelText("URL"), "https://hooks.example.com/kumi");
    await user.click(within(dialog).getByRole("checkbox", {name: "kura.transaction.posted"}));
    await user.click(within(dialog).getByRole("button", {name: "Add webhook"}));
    expect(await screen.findByDisplayValue("whsec_1")).toBeInTheDocument();
    expect(screen.getByRole("textbox", {name: "Signing secret"})).toHaveValue("whsec_1");
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      url: "https://hooks.example.com/kumi",
      event_types: ["kura.transaction.posted"],
    });

    const secretDialog = screen.getByRole("dialog");
    const [close] = within(secretDialog).getAllByRole("button", {name: "Close"});
    await user.click(close);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await screen.findByRole("link", {name: "https://hooks.example.com/kumi"})).toBeInTheDocument();
  });

  it("shows a refused webhook inside the dialog, and clears it when the dialog closes", async () => {
    stubFetch(({method, path}) => {
      if (method === "GET" && path.startsWith("/api/nagare/nagare/v1/subscriptions"))
        return {body: {data: [], page: {has_more: false}}};
      if (method === "GET" && path === "/api/nagare/nagare/v1/event-types") return {body: eventTypes};
      if (method === "POST" && path === "/api/nagare/nagare/v1/subscriptions") {
        return {
          status: 422,
          body: {
            code: "NAGARE-9999",
            title: "Invalid",
            status: 422,
            detail: "The endpoint resolves to a private address.",
          },
        };
      }
      return undefined;
    });
    renderAt(`/events/subscriptions`, buildMe(["nagare.listSubscriptions", "nagare.createSubscription"]));
    const user = userEvent.setup();
    const [headerAction] = await screen.findAllByRole("button", {name: "Add webhook"});
    await user.click(headerAction);
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("URL"), "https://10.0.0.1/hook");
    await user.click(await within(dialog).findByRole("checkbox", {name: "kura.transaction.posted"}));
    await user.click(within(dialog).getByRole("button", {name: "Add webhook"}));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("The endpoint resolves to a private address.");
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", {name: "Cancel"}));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await user.click(screen.getAllByRole("button", {name: "Add webhook"})[0]);
    const reopened = await screen.findByRole("dialog");
    expect(within(reopened).queryByText("The endpoint resolves to a private address.")).not.toBeInTheDocument();
  });

  it("sorts the webhooks by URL and filters them by status", async () => {
    const paused = {...created, id: "s-2", url: "https://a.example.com/hook", status: "paused"};
    stubFetch(({method, path}) => {
      if (method === "GET" && path.startsWith("/api/nagare/nagare/v1/subscriptions"))
        return {body: {data: [created, paused], page: {has_more: false}}};
      return undefined;
    });
    renderAt(`/events/subscriptions`, buildMe(["nagare.listSubscriptions"]));
    const user = userEvent.setup();
    await screen.findByRole("link", {name: "https://a.example.com/hook"});
    expect(readURLs()).toEqual(["https://hooks.example.com/kumi", "https://a.example.com/hook"]);

    await user.click(screen.getByRole("button", {name: "URL"}));
    expect(readURLs()).toEqual(["https://a.example.com/hook", "https://hooks.example.com/kumi"]);
    expect(screen.getByRole("columnheader", {name: "URL"})).toHaveAttribute("aria-sort", "ascending");

    await user.click(screen.getByRole("combobox", {name: "Filter by Status"}));
    await user.click(await screen.findByRole("option", {name: "Paused"}));
    expect(readURLs()).toEqual(["https://a.example.com/hook"]);
    expect(screen.getByText("Paused", {selector: "[data-tone]"})).toBeInTheDocument();
  });
});
