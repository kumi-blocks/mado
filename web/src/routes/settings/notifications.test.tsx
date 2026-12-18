import {afterEach, describe, expect, it, vi} from "vitest";
import {screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {buildMe, renderAt, stubFetch} from "@/test/render";

const operations = [
  "kagi.getEmailProvider",
  "kagi.saveEmailProvider",
  "kagi.deleteEmailProvider",
  "kagi.testEmailProvider",
  "kagi.getSmsProvider",
  "kagi.saveSmsProvider",
];

const email = {
  host: "smtp.acme.test",
  port: 587,
  tls: "starttls",
  username: "mailer",
  from_address: "no-reply@acme.test",
  from_name: "Acme",
  updated_at: "2026-12-10T10:00:00Z",
};

const missing = {status: 404, body: {code: "KUMI-0005", title: "Not found", status: 404}};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the notifications", () => {
  it("shows the saved email provider and sends a test through it", async () => {
    const calls = stubFetch(({method, path}) => {
      if (path === "/api/kagi/v1/messaging/email") return {body: email};
      if (path === "/api/kagi/v1/messaging/sms") return missing;
      if (method === "POST" && path === "/api/kagi/v1/messaging/email/test") return {status: 204};
      return undefined;
    });
    renderAt("/?settings=notifications", buildMe(operations));
    expect(await screen.findByDisplayValue("smtp.acme.test")).toBeInTheDocument();
    expect(screen.getByText(/Set up, changed/)).toBeInTheDocument();
    expect(await screen.findByText("Not set up")).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", {name: "Send a test"}));
    const dialog = await screen.findByRole("dialog", {name: "Send a test"});
    expect(within(dialog).getByLabelText("Send to")).toHaveValue("admin@acme.test");
    await user.click(within(dialog).getByRole("button", {name: "Send test"}));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/email/test"))).toBe(true));
    expect(calls.find((c) => c.path.endsWith("/email/test"))?.body).toEqual({to: "admin@acme.test"});
  });

  it("sets up an SMS gateway, asking for the code's place in the message first", async () => {
    const calls = stubFetch(({method, path}) => {
      if (method === "GET" && path.startsWith("/api/kagi/v1/messaging/")) return missing;
      if (method === "PUT" && path === "/api/kagi/v1/messaging/sms") {
        return {
          body: {
            endpoint: "https://sms.acme.test/send",
            method: "POST",
            message_template: "Code %s",
            updated_at: "2026-12-18T10:00:00Z",
          },
        };
      }
      return undefined;
    });
    renderAt("/?settings=notifications", buildMe(operations));
    const user = userEvent.setup();
    const sms = await screen.findByRole("region", {name: "SMS"});
    await user.type(await within(sms).findByLabelText("Gateway URL"), "https://sms.acme.test/send");
    await user.type(within(sms).getByLabelText("Message"), "Your code");
    await user.click(within(sms).getByRole("button", {name: "Save"}));
    expect(await within(sms).findByText("Put %s where the code goes")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "PUT")).toBe(false);

    await user.type(within(sms).getByLabelText("Message"), " %s");
    await user.click(within(sms).getByRole("button", {name: "Save"}));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
      endpoint: "https://sms.acme.test/send",
      method: "POST",
      content_type: "application/json",
      message_template: "Your code %s",
    });
    expect(await within(sms).findByText(/Set up, changed/)).toBeInTheDocument();
  });

  it("shows a provider that failed to load with a way to try again", async () => {
    stubFetch(({path}) => {
      if (path === "/api/kagi/v1/messaging/email") {
        return {status: 503, body: {code: "KUMI-0015", title: "Service unavailable", status: 503}};
      }
      if (path === "/api/kagi/v1/messaging/sms") return missing;
      return undefined;
    });
    renderAt("/?settings=notifications", buildMe(operations));
    const region = await screen.findByRole("region", {name: "Email (SMTP)"});
    expect(await within(region).findByRole("alert")).toBeInTheDocument();
    expect(within(region).getByRole("button", {name: "Try again"})).toBeInTheDocument();
  });

  it("shows the providers read only without the write", async () => {
    stubFetch(({path}) => {
      if (path === "/api/kagi/v1/messaging/email") return {body: email};
      return undefined;
    });
    renderAt("/?settings=notifications", buildMe(["kagi.getEmailProvider"]));
    expect(await screen.findByDisplayValue("smtp.acme.test")).toBeDisabled();
    expect(screen.queryByRole("button", {name: "Save"})).not.toBeInTheDocument();
    expect(screen.queryByRole("region", {name: "SMS"})).not.toBeInTheDocument();
  });
});
