import {afterEach, describe, expect, it, vi} from "vitest";
import {screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {CSRF_HEADER} from "@/api/client";
import {renderAt, stubFetch, type Call} from "@/test/render";

const email = "nova@acme.test";

function stubLocation() {
  const assign = vi.fn<(url: string) => void>();
  vi.stubGlobal("location", {origin: window.location.origin, pathname: "/sign-in", search: "", assign});
  return assign;
}

function answerSignIn(steps: Record<string, {status?: number; body?: unknown}>) {
  let started = 0;
  const calls = stubFetch(({method, path}) => {
    if (method === "GET" && path.startsWith("/bff/sign-in")) {
      started++;
      return {body: {csrf_token: `login-csrf-${started}`}};
    }
    return steps[path.replace("/bff/sign-in/", "")];
  });
  return {calls, readStarts: () => started};
}

function readPosts(calls: Call[]) {
  return calls.filter((c) => c.method === "POST").map((c) => [c.path, c.body, c.headers.get(CSRF_HEADER)]);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.sessionStorage.clear();
});

describe("the sign-in of the console", () => {
  it("changes a temporary password, enrolls the TOTP and shows the recovery codes once", async () => {
    const assign = stubLocation();
    const {calls} = answerSignIn({
      discover: {body: {password: true, sso: null, passkey: false}},
      password: {body: {next: "password_change", methods: ["app"]}},
      "password-change": {body: {next: "mfa_setup", methods: ["app"]}},
      "mfa/setup": {
        body: {secret: "JBSWY3DPEHPK3PXP", otpauth_url: "otpauth://totp/Kumi:nova?secret=JBSWY3DPEHPK3PXP"},
      },
      "mfa/confirm": {body: {next: "done", recovery_codes: ["rec-1", "rec-2"], return_to: "/ledger"}},
    });
    renderAt("/sign-in?return_to=%2Fledger");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Email"), email);
    await waitFor(() => expect(screen.getByRole("button", {name: "Continue"})).toBeEnabled());
    await user.click(screen.getByRole("button", {name: "Continue"}));
    await user.type(await screen.findByLabelText("Password"), "temporary-1");
    await user.click(screen.getByRole("button", {name: "Sign in"}));

    await user.type(await screen.findByLabelText("New password"), "a-long-new-password");
    await user.type(screen.getByLabelText("Repeat the new password"), "a-long-new-pass");
    expect(screen.getByText("The passwords are not the same")).toBeInTheDocument();
    expect(screen.getByRole("button", {name: "Change password"})).toBeDisabled();
    await user.type(screen.getByLabelText("Repeat the new password"), "word");
    await user.click(screen.getByRole("button", {name: "Change password"}));

    await user.click(await screen.findByRole("button", {name: "Show the QR code"}));
    expect(await screen.findByTitle("QR code of the authenticator")).toBeInTheDocument();
    expect(screen.getByLabelText("Setup key")).toHaveValue("JBSWY3DPEHPK3PXP");
    await user.type(screen.getByLabelText("Code from the app"), "123 456");
    await user.click(screen.getByRole("button", {name: "Verify"}));

    expect(await screen.findByText("Save your recovery codes")).toBeInTheDocument();
    expect(screen.getByText("rec-1")).toBeInTheDocument();
    const list = screen.getByRole("list", {name: "Recovery codes"});
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["rec-1", "rec-2"]);
    await user.click(screen.getByRole("button", {name: "Copy the codes"}));
    expect(await navigator.clipboard.readText()).toBe("rec-1\nrec-2");
    expect(await screen.findByRole("button", {name: "Codes copied"})).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", {name: "Continue to the console"}));
    expect(assign).toHaveBeenCalledWith("/ledger");

    expect(calls[0].path).toBe("/bff/sign-in?return_to=%2Fledger");
    expect(readPosts(calls)).toEqual([
      ["/bff/sign-in/discover", {email}, "login-csrf-1"],
      ["/bff/sign-in/password", {password: "temporary-1"}, "login-csrf-1"],
      ["/bff/sign-in/password-change", {new_password: "a-long-new-password"}, "login-csrf-1"],
      ["/bff/sign-in/mfa/setup", undefined, "login-csrf-1"],
      ["/bff/sign-in/mfa/confirm", {passcode: "123456"}, "login-csrf-1"],
    ]);
  });

  it("says why it asks to sign in again and asks the console for a step-up", async () => {
    stubLocation();
    const {calls} = answerSignIn({});
    renderAt("/sign-in?return_to=%2Fops%2Fplans&step_up=true&max_age=600");
    expect(await screen.findByText(/needs your second factor from the last 10 minutes/)).toBeInTheDocument();
    await waitFor(() => expect(calls[0]?.path).toBe("/bff/sign-in?return_to=%2Fops%2Fplans&step_up=true"));
  });

  it("reaches the console without a code step when the organization has the second factor off", async () => {
    const assign = stubLocation();
    const {calls} = answerSignIn({
      discover: {body: {password: true, sso: null, passkey: false}},
      password: {body: {next: "done", return_to: "/ledger"}},
    });
    renderAt("/sign-in?return_to=%2Fledger");
    const user = userEvent.setup();
    expect(await screen.findByRole("heading", {level: 1, name: "Sign in to the Kumi console"})).toBeInTheDocument();
    await user.type(screen.getByLabelText("Email"), email);
    await waitFor(() => expect(screen.getByRole("button", {name: "Continue"})).toBeEnabled());
    await user.click(screen.getByRole("button", {name: "Continue"}));
    expect(await screen.findByRole("heading", {level: 1, name: "Enter your password"})).toBeInTheDocument();
    expect(screen.getByText(email)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Password"), "secret");
    await user.click(screen.getByRole("button", {name: "Sign in"}));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/ledger"));
    expect(screen.queryByLabelText("Code from the app")).not.toBeInTheDocument();
    expect(readPosts(calls).map(([path]) => path)).toEqual(["/bff/sign-in/discover", "/bff/sign-in/password"]);
  });

  it("says a wrong password without saying whether the email exists", async () => {
    stubLocation();
    answerSignIn({
      discover: {body: {password: true, sso: null, passkey: false}},
      password: {status: 400, body: {code: "MADO-0005", title: "Sign-in failed", status: 400}},
    });
    renderAt("/sign-in");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Email"), email);
    await waitFor(() => expect(screen.getByRole("button", {name: "Continue"})).toBeEnabled());
    await user.click(screen.getByRole("button", {name: "Continue"}));
    await user.type(await screen.findByLabelText("Password"), "wrong");
    await user.click(screen.getByRole("button", {name: "Sign in"}));
    expect(await screen.findByText("Check the email and the password and try again.")).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
  });

  it("starts over from the email when the sign-in expired", async () => {
    stubLocation();
    const {calls, readStarts} = answerSignIn({
      discover: {body: {password: true, sso: null, passkey: false}},
      password: {status: 400, body: {code: "MADO-0011", title: "Sign-in expired, start again", status: 400}},
    });
    renderAt("/sign-in");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Email"), email);
    await waitFor(() => expect(screen.getByRole("button", {name: "Continue"})).toBeEnabled());
    await user.click(screen.getByRole("button", {name: "Continue"}));
    await user.type(await screen.findByLabelText("Password"), "late");
    await user.click(screen.getByRole("button", {name: "Sign in"}));
    expect(await screen.findByText("The sign-in expired. Start again with your email.")).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toHaveValue(email);
    await waitFor(() => expect(readStarts()).toBe(2));
    await waitFor(() => expect(screen.getByRole("button", {name: "Continue"})).toBeEnabled());
    await user.click(screen.getByRole("button", {name: "Continue"}));
    await screen.findByLabelText("Password");
    expect(
      calls
        .filter((c) => c.path === "/bff/sign-in/discover")
        .at(-1)
        ?.headers.get(CSRF_HEADER),
    ).toBe("login-csrf-2");
  });

  it("fills the email the console asked for again and takes a recovery code", async () => {
    const assign = stubLocation();
    window.sessionStorage.setItem("mado.sign-in.email", email);
    const {calls} = answerSignIn({
      discover: {body: {password: true, sso: null, passkey: false}},
      password: {body: {next: "mfa", methods: ["app"]}},
      "mfa/verify": {body: {next: "done", return_to: "/"}},
    });
    renderAt("/sign-in");
    const user = userEvent.setup();
    expect(await screen.findByLabelText("Email")).toHaveValue(email);
    await waitFor(() => expect(screen.getByRole("button", {name: "Continue"})).toBeEnabled());
    await user.click(screen.getByRole("button", {name: "Continue"}));
    await user.type(await screen.findByLabelText("Password"), "secret");
    await user.click(screen.getByRole("button", {name: "Sign in"}));
    await user.click(await screen.findByRole("button", {name: "Use a recovery code"}));
    await user.type(screen.getByLabelText("Recovery code"), "rec-1");
    await user.click(screen.getByRole("button", {name: "Verify"}));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
    expect(calls.at(-1)?.body).toEqual({recovery_code: "rec-1"});
    expect(window.sessionStorage.getItem("mado.sign-in.email")).toBeNull();
  });

  it("asks for the next code when the code was already used", async () => {
    stubLocation();
    answerSignIn({
      discover: {body: {password: true, sso: null, passkey: false}},
      password: {body: {next: "mfa", methods: ["app"]}},
      "mfa/verify": {status: 400, body: {code: "MADO-0024", title: "Code already used", status: 400}},
    });
    renderAt("/sign-in");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Email"), email);
    await user.click(screen.getByRole("button", {name: "Continue"}));
    await user.type(await screen.findByLabelText("Password"), "secret");
    await user.click(screen.getByRole("button", {name: "Sign in"}));
    await user.type(await screen.findByLabelText("Code from the app"), "123456");
    await user.click(screen.getByRole("button", {name: "Verify"}));
    expect(await screen.findByText(/Wait for the app to show the next one/)).toBeInTheDocument();
    expect(screen.getByLabelText("Code from the app")).toBeInTheDocument();
  });

  it("sends a browser without a session from the console to the sign-in and back", async () => {
    stubLocation();
    stubFetch(({path}) => {
      if (path === "/bff/me")
        return {status: 401, body: {code: "MADO-0002", title: "Sign in to the console", status: 401}};
      if (path.startsWith("/bff/sign-in")) return {body: {csrf_token: "login-csrf"}};
      return undefined;
    });
    const {router} = renderAt("/ledger");
    await waitFor(() => expect(router.state.location.pathname).toBe("/sign-in"));
    expect(router.state.location.search).toEqual({return_to: "/ledger"});
    expect(await screen.findByText("Sign in to the Kumi console")).toBeInTheDocument();
  });
});

describe("the sign-in through the organization's identity provider", () => {
  const acme = {id: "corp-sso", display_name: "Acme SSO"};

  it("sends the browser to the provider from its button and keeps the password next to it", async () => {
    const assign = stubLocation();
    const {calls} = answerSignIn({
      discover: {body: {password: true, sso: acme, passkey: false}},
      "sso/start": {body: {authorize_url: "https://idp.acme.test/authorize?state=s"}},
    });
    renderAt("/sign-in");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Email"), email);
    await waitFor(() => expect(screen.getByRole("button", {name: "Continue"})).toBeEnabled());
    await user.click(screen.getByRole("button", {name: "Continue"}));
    expect(await screen.findByRole("heading", {level: 1, name: "Continue to your organization"})).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "Continue with Acme SSO"}));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://idp.acme.test/authorize?state=s"));
    expect(readPosts(calls)).toEqual([
      ["/bff/sign-in/discover", {email}, "login-csrf-1"],
      ["/bff/sign-in/sso/start", undefined, "login-csrf-1"],
    ]);
  });

  it("keeps the password behind the emergency access when the organization requires SSO", async () => {
    stubLocation();
    const {calls} = answerSignIn({
      discover: {body: {password: false, sso: acme, passkey: false, password_reset: true}},
      password: {body: {next: "mfa", methods: ["app"]}},
    });
    renderAt("/sign-in");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Email"), email);
    await waitFor(() => expect(screen.getByRole("button", {name: "Continue"})).toBeEnabled());
    await user.click(screen.getByRole("button", {name: "Continue"}));
    expect(await screen.findByRole("button", {name: "Continue with Acme SSO"})).toBeInTheDocument();
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "Emergency access with password"}));
    await user.type(screen.getByLabelText("Password"), "break-glass");
    await user.click(screen.getByRole("button", {name: "Sign in"}));
    expect(await screen.findByLabelText("Code from the app")).toBeInTheDocument();
    expect(readPosts(calls).map(([path]) => path)).toEqual(["/bff/sign-in/discover", "/bff/sign-in/password"]);
  });

  it("says why the provider's return failed without saying which check", async () => {
    stubLocation();
    answerSignIn({});
    renderAt("/sign-in?sso_error=failed");
    expect(await screen.findByText(/did not sign you in to the console/)).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
  });

  it("says a domain whose single sign-on is gone", async () => {
    stubLocation();
    answerSignIn({
      discover: {body: {password: true, sso: acme, passkey: false}},
      "sso/start": {
        status: 409,
        body: {code: "MADO-0019", title: "The email's domain has no single sign-on", status: 409},
      },
    });
    renderAt("/sign-in");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Email"), email);
    await waitFor(() => expect(screen.getByRole("button", {name: "Continue"})).toBeEnabled());
    await user.click(screen.getByRole("button", {name: "Continue"}));
    await user.click(await screen.findByRole("button", {name: "Continue with Acme SSO"}));
    expect(await screen.findByText(/does not sign in through single sign-on now/)).toBeInTheDocument();
  });

  it("goes on with the second factor after the provider, with the flow's CSRF token", async () => {
    const assign = stubLocation();
    const calls = stubFetch(({method, path}) => {
      if (method === "GET" && path === "/bff/sign-in/flow") {
        return {body: {stage: "mfa_setup", email, csrf_token: "resumed-csrf", return_to: "/ledger"}};
      }
      if (path === "/bff/sign-in/mfa/setup")
        return {body: {secret: "S", otpauth_url: "otpauth://totp/Kumi:nova?secret=S"}};
      if (path === "/bff/sign-in/mfa/confirm")
        return {body: {next: "done", recovery_codes: ["rec-1"], return_to: "/ledger"}};
      return undefined;
    });
    renderAt("/sign-in?sso=continue");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Show the QR code"}));
    await user.type(await screen.findByLabelText("Code from the app"), "123456");
    await user.click(screen.getByRole("button", {name: "Verify"}));
    await user.click(await screen.findByRole("button", {name: "Continue to the console"}));
    expect(assign).toHaveBeenCalledWith("/ledger");
    expect(calls.some((c) => c.path.startsWith("/bff/sign-in?") || c.path === "/bff/sign-in")).toBe(false);
    expect(readPosts(calls)).toEqual([
      ["/bff/sign-in/mfa/setup", undefined, "resumed-csrf"],
      ["/bff/sign-in/mfa/confirm", {passcode: "123456"}, "resumed-csrf"],
    ]);
  });

  it("starts over when the sign-in the provider returned to is gone", async () => {
    stubLocation();
    const calls = stubFetch(({method, path}) => {
      if (path === "/bff/sign-in/flow") {
        return {status: 400, body: {code: "MADO-0011", title: "Sign-in expired, start again", status: 400}};
      }
      if (method === "GET" && path.startsWith("/bff/sign-in")) return {body: {csrf_token: "login-csrf"}};
      return undefined;
    });
    renderAt("/sign-in?sso=continue");
    expect(await screen.findByText(/took too long or was opened in another tab/)).toBeInTheDocument();
    await waitFor(() => expect(calls.some((c) => c.method === "GET" && c.path === "/bff/sign-in")).toBe(true));
  });
});

describe("the password reset of the console", () => {
  it("emails the link only when the installation sends them and says the same for every email", async () => {
    stubLocation();
    const {calls} = answerSignIn({
      discover: {body: {password: true, sso: null, passkey: false, password_reset: true}},
      "password-reset": {status: 202},
    });
    renderAt("/sign-in");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Email"), email);
    await waitFor(() => expect(screen.getByRole("button", {name: "Continue"})).toBeEnabled());
    await user.click(screen.getByRole("button", {name: "Continue"}));
    await user.click(await screen.findByRole("button", {name: "Forgot your password?"}));
    expect(screen.getByRole("heading", {level: 1, name: "Reset your password"})).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "Email me the link"}));
    expect(await screen.findByRole("heading", {level: 1, name: "Check your email"})).toBeInTheDocument();
    expect(screen.getByText(/If nova@acme.test has an account/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "Back to the sign-in"}));
    expect(await screen.findByLabelText("Password")).toBeInTheDocument();
    expect(readPosts(calls)).toEqual([
      ["/bff/sign-in/discover", {email}, "login-csrf-1"],
      ["/bff/sign-in/password-reset", {email}, "login-csrf-1"],
    ]);
  });

  it("hides the link when the installation sends no reset email", async () => {
    stubLocation();
    answerSignIn({discover: {body: {password: true, sso: null, passkey: false, password_reset: false}}});
    renderAt("/sign-in");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Email"), email);
    await waitFor(() => expect(screen.getByRole("button", {name: "Continue"})).toBeEnabled());
    await user.click(screen.getByRole("button", {name: "Continue"}));
    await screen.findByLabelText("Password");
    expect(screen.queryByRole("button", {name: "Forgot your password?"})).not.toBeInTheDocument();
  });

  it("sets the new password with the token of the link and drops it from the address", async () => {
    const assign = vi.fn<(url: string) => void>();
    vi.stubGlobal("location", {
      origin: window.location.origin,
      pathname: "/reset-password",
      search: "",
      hash: "#token=reset-token-1",
      assign,
    });
    const replace = vi.spyOn(window.history, "replaceState").mockImplementation(() => {});
    const {calls} = answerSignIn({"password-reset/confirm": {status: 204}});
    renderAt("/reset-password");
    const user = userEvent.setup();
    expect(await screen.findByRole("heading", {level: 1, name: "Choose a new password"})).toBeInTheDocument();
    expect(replace).toHaveBeenCalledWith(null, "", "/reset-password");
    await user.type(screen.getByLabelText("New password"), "a-long-new-password");
    await user.type(screen.getByLabelText("Repeat the new password"), "a-long-new-password");
    await waitFor(() => expect(screen.getByRole("button", {name: "Set the new password"})).toBeEnabled());
    await user.click(screen.getByRole("button", {name: "Set the new password"}));
    expect(await screen.findByRole("heading", {level: 1, name: "Password changed"})).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "Go to the sign-in"}));
    expect(assign).toHaveBeenCalledWith("/sign-in");
    expect(readPosts(calls)).toEqual([
      [
        "/bff/sign-in/password-reset/confirm",
        {reset_token: "reset-token-1", new_password: "a-long-new-password"},
        "login-csrf-1",
      ],
    ]);
  });

  it("asks for a new link when the link was already used", async () => {
    vi.stubGlobal("location", {
      origin: window.location.origin,
      pathname: "/reset-password",
      search: "",
      hash: "#token=used",
    });
    vi.spyOn(window.history, "replaceState").mockImplementation(() => {});
    answerSignIn({
      "password-reset/confirm": {
        status: 400,
        body: {code: "MADO-0018", title: "The reset link expired or was already used", status: 400},
      },
    });
    renderAt("/reset-password");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("New password"), "a-long-new-password");
    await user.type(screen.getByLabelText("Repeat the new password"), "a-long-new-password");
    await waitFor(() => expect(screen.getByRole("button", {name: "Set the new password"})).toBeEnabled());
    await user.click(screen.getByRole("button", {name: "Set the new password"}));
    expect(await screen.findByText(/This reset link expired or was already used/)).toBeInTheDocument();
    expect(screen.getByRole("button", {name: "Ask for a new link"})).toBeInTheDocument();
    expect(screen.queryByLabelText("New password")).not.toBeInTheDocument();
  });
});

function stubLink(token: string) {
  const assign = vi.fn<(url: string) => void>();
  vi.stubGlobal("location", {
    origin: window.location.origin,
    pathname: "/accept-invitation",
    search: "",
    hash: `#token=${token}`,
    assign,
  });
  const replace = vi.spyOn(window.history, "replaceState").mockImplementation(() => {});
  return {assign, replace};
}

async function choosePassword() {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText("New password"), "a-long-new-password");
  await user.type(screen.getByLabelText("Repeat the new password"), "a-long-new-password");
  await waitFor(() => expect(screen.getByRole("button", {name: "Set my password"})).toBeEnabled());
  await user.click(screen.getByRole("button", {name: "Set my password"}));
  return user;
}

describe("the invitation of the first administrator", () => {
  it("sets the chosen password with the token of the link and goes to the sign-in", async () => {
    const {assign, replace} = stubLink("invitation-token-1");
    const {calls} = answerSignIn({"invitation/accept": {status: 204}});
    renderAt("/accept-invitation");
    expect(await screen.findByRole("heading", {level: 1, name: "Welcome to the Kumi console"})).toBeInTheDocument();
    expect(replace).toHaveBeenCalledWith(null, "", "/accept-invitation");
    const user = await choosePassword();
    expect(await screen.findByRole("heading", {level: 1, name: "Your account is ready"})).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "Go to the sign-in"}));
    expect(assign).toHaveBeenCalledWith("/sign-in");
    expect(readPosts(calls)).toEqual([
      [
        "/bff/sign-in/invitation/accept",
        {invitation_token: "invitation-token-1", new_password: "a-long-new-password"},
        "login-csrf-1",
      ],
    ]);
  });

  it("says who to ask when the invitation expired or was used", async () => {
    stubLink("used");
    answerSignIn({
      "invitation/accept": {
        status: 400,
        body: {code: "MADO-0020", title: "The invitation expired or was already used", status: 400},
      },
    });
    renderAt("/accept-invitation");
    await choosePassword();
    expect(await screen.findByText(/This invitation expired or was already used/)).toBeInTheDocument();
    expect(screen.queryByLabelText("New password")).not.toBeInTheDocument();
  });
});
