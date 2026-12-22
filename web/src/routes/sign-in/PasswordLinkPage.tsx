import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {RiArrowGoBackLine, RiCheckboxCircleLine} from "@remixicon/react";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
import {ProblemAlert} from "@/components/ProblemAlert";
import {isApiError} from "@/api/problem";
import {goTo} from "@/api/navigation";
import {NewPasswordForm, SIGN_IN_EXPIRED, SignInCard} from "./SignInPage";
import {acceptInvitation, acceptRecovery, confirmPasswordReset, startSignInQuery} from "./steps";

const RESET_LINK_EXPIRED = "MADO-0018";
const INVITATION_EXPIRED = "MADO-0020";
const RECOVERY_EXPIRED = "MADO-0022";

// readLinkToken takes the token of the link out of the address fragment, which never reaches a server, and drops it
// from the address so it stays out of the history.
function readLinkToken(): string {
  const token = new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
  if (window.location.hash) {
    window.history.replaceState(null, "", window.location.pathname);
  }
  return token;
}

interface PasswordLink {
  texts: "reset" | "invitation" | "tenantRecovery";
  submit: (token: string, password: string) => Promise<void>;
  expiredCode: string;
}

// PasswordLinkPage is where a link of an email lands: a new password, then the sign-in. Its call is a step of a
// sign-in, so it opens one first for the login cookie and the CSRF token.
function PasswordLinkPage({texts, submit, expiredCode}: PasswordLink) {
  const {t} = useTranslation("signIn");
  const queryClient = useQueryClient();
  const started = useQuery(startSignInQuery("", false));
  const [token] = useState(readLinkToken);
  const [done, setDone] = useState(false);
  const [restarted, setRestarted] = useState(false);
  const confirm = useMutation({
    mutationFn: (password: string) => submit(token, password),
    onSuccess: () => setDone(true),
    onError: (error) => {
      if (!isApiError(error, SIGN_IN_EXPIRED)) return;
      setRestarted(true);
      void queryClient.resetQueries({queryKey: startSignInQuery("", false).queryKey});
    },
  });

  const expired = !token || isApiError(confirm.error, expiredCode);
  let body;
  if (started.error) {
    body = <ProblemAlert error={started.error} />;
  } else if (done) {
    body = (
      <div className="grid gap-4">
        <Alert>
          <RiCheckboxCircleLine className="text-success" />
          <AlertDescription className="text-foreground">{t(`${texts}.done`)}</AlertDescription>
        </Alert>
        <Button className="w-full" onClick={() => goTo("/sign-in")}>
          {t(`${texts}.signIn`)}
        </Button>
      </div>
    );
  } else if (expired) {
    body = (
      <div className="grid gap-4">
        <Alert variant="destructive">
          <RiArrowGoBackLine />
          <AlertDescription>{t(`${texts}.expired`)}</AlertDescription>
        </Alert>
        <Button className="w-full" onClick={() => goTo("/sign-in")}>
          {t(`${texts}.again`)}
        </Button>
      </div>
    );
  } else {
    body = (
      <NewPasswordForm
        pending={confirm.isPending || !started.isSuccess}
        error={confirm.error}
        submitLabel={t(`${texts}.submit`)}
        onSubmit={(password) => {
          setRestarted(false);
          confirm.mutate(password);
        }}
      />
    );
  }
  return (
    <SignInCard
      title={t(done ? `${texts}.doneTitle` : `${texts}.title`)}
      description={done || expired ? undefined : t(`${texts}.hint`)}
      notice={
        restarted && (
          <Alert>
            <RiArrowGoBackLine />
            <AlertDescription>{t(`${texts}.restarted`)}</AlertDescription>
          </Alert>
        )
      }
    >
      {body}
    </SignInCard>
  );
}

// ResetPasswordPage is where the reset link lands (ADR 30 phase B).
export function ResetPasswordPage() {
  return <PasswordLinkPage texts="reset" submit={confirmPasswordReset} expiredCode={RESET_LINK_EXPIRED} />;
}

// AcceptInvitationPage is where the invitation of an organization's first administrator lands (ADR 42).
export function AcceptInvitationPage() {
  return <PasswordLinkPage texts="invitation" submit={acceptInvitation} expiredCode={INVITATION_EXPIRED} />;
}

// AcceptRecoveryPage is where the link of an organization's recovery contact lands (ADR 42).
export function AcceptRecoveryPage() {
  return <PasswordLinkPage texts="tenantRecovery" submit={acceptRecovery} expiredCode={RECOVERY_EXPIRED} />;
}
