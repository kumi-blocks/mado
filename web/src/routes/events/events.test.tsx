import {afterEach, describe, expect, it, vi} from "vitest";
import {screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch, TENANT} from "@/test/render";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the events", () => {
  it("creates a subscription and shows its secret once", async () => {
    const calls = stubFetch(({method, path}) => {
      if (method === "GET" && path.startsWith("/api/nagare/nagare/v1/subscriptions"))
        return {body: {data: [], page: {has_more: false}}};
      if (method === "GET" && path === "/api/nagare/nagare/v1/event-types") {
        return {body: {data: [{type: "kura.transaction.posted", description: "A transaction was posted"}]}};
      }
      if (method === "POST" && path === "/api/nagare/nagare/v1/subscriptions") {
        return {
          status: 201,
          body: {
            secret: "whsec_1",
            subscription: {
              id: "s-1",
              url: "https://hooks.example.com/kumi",
              event_types: ["kura.transaction.posted"],
              status: "active",
              created_at: "",
              updated_at: "",
              version: 1,
            },
          },
        };
      }
      return undefined;
    });
    renderAt(`/t/${TENANT}/events/subscriptions`, buildMe(["nagare.listSubscriptions", "nagare.createSubscription"]));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Create subscription"}));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("URL"), "http://insecure.example.com");
    await user.click(within(dialog).getByRole("button", {name: "Create"}));
    expect(await within(dialog).findByText("HTTPS endpoint that receives the events")).toBeInTheDocument();
    expect(within(dialog).getByText("Pick at least one event type")).toBeInTheDocument();

    await user.clear(within(dialog).getByLabelText("URL"));
    await user.type(within(dialog).getByLabelText("URL"), "https://hooks.example.com/kumi");
    await user.click(within(dialog).getByRole("checkbox", {name: "kura.transaction.posted"}));
    await user.click(within(dialog).getByRole("button", {name: "Create"}));
    expect(await screen.findByDisplayValue("whsec_1")).toBeInTheDocument();
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      url: "https://hooks.example.com/kumi",
      event_types: ["kura.transaction.posted"],
    });
  });
});
