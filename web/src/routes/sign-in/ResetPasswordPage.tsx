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
import {confirmPasswordReset, startSignInQuery} from "./steps";

const RESET_LINK_EXPIRED = "MADO-0018";

// readResetToken takes the token of the link out of the address fragment, which never reaches a server, and drops it
// from the address so it stays out of the history.
function readResetToken(): string {
  const token = new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
  if (window.location.hash) {
    window.history.replaceState(null, "", window.location.pathname);
  }
  return token;
}

// ResetPasswordPage is where the reset link of the email lands (ADR 30 phase B): a new password, then the sign-in.
// Its call is a step of a sign-in, so it opens one first for the login cookie and the CSRF token.
export function ResetPasswordPage() {
  const {t} = useTranslation("signIn");
  const queryClient = useQueryClient();
  const started = useQuery(startSignInQuery("", false));
  const [token] = useState(readResetToken);
  const [done, setDone] = useState(false);
  const [restarted, setRestarted] = useState(false);
  const confirm = useMutation({
    mutationFn: (password: string) => confirmPasswordReset(token, password),
    onSuccess: () => setDone(true),
    onError: (error) => {
      if (!isApiError(error, SIGN_IN_EXPIRED)) return;
      setRestarted(true);
      void queryClient.resetQueries({queryKey: startSignInQuery("", false).queryKey});
    },
  });

  const expired = !token || isApiError(confirm.error, RESET_LINK_EXPIRED);
  let body;
  if (started.error) {
    body = <ProblemAlert error={started.error} />;
  } else if (done) {
    body = (
      <div className="grid gap-4">
        <Alert>
          <RiCheckboxCircleLine className="text-success" />
          <AlertDescription className="text-foreground">{t("reset.done")}</AlertDescription>
        </Alert>
        <Button className="w-full" onClick={() => goTo("/sign-in")}>
          {t("reset.signIn")}
        </Button>
      </div>
    );
  } else if (expired) {
    body = (
      <div className="grid gap-4">
        <Alert variant="destructive">
          <RiArrowGoBackLine />
          <AlertDescription>{t("reset.expired")}</AlertDescription>
        </Alert>
        <Button className="w-full" onClick={() => goTo("/sign-in")}>
          {t("reset.again")}
        </Button>
      </div>
    );
  } else {
    body = (
      <NewPasswordForm
        pending={confirm.isPending || !started.isSuccess}
        error={confirm.error}
        submitLabel={t("reset.submit")}
        onSubmit={(password) => {
          setRestarted(false);
          confirm.mutate(password);
        }}
      />
    );
  }
  return (
    <SignInCard
      title={t(done ? "reset.doneTitle" : "reset.title")}
      description={done || expired ? undefined : t("reset.hint")}
      notice={
        restarted && (
          <Alert>
            <RiArrowGoBackLine />
            <AlertDescription>{t("reset.restarted")}</AlertDescription>
          </Alert>
        )
      }
    >
      {body}
    </SignInCard>
  );
}
