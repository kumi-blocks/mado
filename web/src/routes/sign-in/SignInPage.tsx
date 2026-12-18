import {type FormEvent, type ReactNode, useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useSearch} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {QRCodeSVG} from "qrcode.react";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
import {Card, CardContent, CardDescription, CardHeader, CardTitle} from "@/components/ui/card";
import {Input} from "@/components/ui/input";
import {CopyField} from "@/components/CopyField";
import {Field} from "@/components/Field";
import {PendingButton} from "@/components/PendingButton";
import {ProblemAlert} from "@/components/ProblemAlert";
import {isApiError} from "@/api/problem";
import {goTo, readPrefilledEmail, forgetPrefilledEmail} from "@/api/navigation";
import {
  changePassword,
  confirmMFASetup,
  discoverSignIn,
  type MFASetup,
  type SignInStep,
  startMFASetup,
  startSignInQuery,
  submitPassword,
  verifyMFA,
} from "./steps";

const SIGN_IN_EXPIRED = "MADO-0011";

type Stage = "email" | "password" | SignInStep["next"];

const stageTitles = {
  email: "title",
  password: "title",
  password_change: "passwordChange.title",
  mfa_setup: "mfaSetup.title",
  mfa: "mfa.title",
  done: "recovery.title",
} as const;

// SignInPage is the console's own sign-in, the same address for every organization: the email, the password, the
// change of a temporary password, the enrollment of the TOTP and the second factor (ADR 30). Kagi finds the
// organization from the email; the browser only ever holds the login cookie.
export function SignInPage() {
  const {t} = useTranslation("signIn");
  const search: {return_to?: string} = useSearch({strict: false});
  const returnTo = search.return_to ?? "";
  const queryClient = useQueryClient();
  const started = useQuery(startSignInQuery(returnTo));
  const [stage, setStage] = useState<Stage>("email");
  const [email, setEmail] = useState(readPrefilledEmail);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [restarted, setRestarted] = useState(false);

  const restart = () => {
    setStage("email");
    setRestarted(true);
    void queryClient.resetQueries({queryKey: startSignInQuery(returnTo).queryKey});
  };

  const advance = (step: SignInStep) => {
    setRestarted(false);
    if (step.next !== "done") {
      setStage(step.next);
      return;
    }
    forgetPrefilledEmail();
    if (step.recovery_codes?.length) {
      setRecoveryCodes(step.recovery_codes);
      setStage("done");
      return;
    }
    goTo(step.return_to || "/");
  };

  const onError = (error: unknown) => {
    if (isApiError(error, SIGN_IN_EXPIRED)) restart();
  };

  let body: ReactNode;
  if (started.error) {
    body = <ProblemAlert error={started.error} />;
  } else if (stage === "email") {
    body = (
      <EmailStep
        email={email}
        ready={started.isSuccess}
        onError={onError}
        onDone={(typed) => {
          setEmail(typed);
          setRestarted(false);
          setStage("password");
        }}
      />
    );
  } else if (stage === "password") {
    body = <PasswordStep email={email} onDone={advance} onError={onError} onBack={() => setStage("email")} />;
  } else if (stage === "password_change") {
    body = <PasswordChangeStep onDone={advance} onError={onError} />;
  } else if (stage === "mfa_setup") {
    body = <MFASetupStep onDone={advance} onError={onError} />;
  } else if (stage === "mfa") {
    body = <MFAStep onDone={advance} onError={onError} />;
  } else {
    body = <RecoveryCodes codes={recoveryCodes} onDone={() => goTo(returnTo || "/")} />;
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-muted/40 p-4">
      <KumiMark />
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>{t(stageTitles[stage])}</CardTitle>
          {stage === "email" && <CardDescription>{t("subtitle")}</CardDescription>}
        </CardHeader>
        <CardContent className="grid gap-4">
          {restarted && (
            <Alert>
              <AlertDescription>{t("restarted")}</AlertDescription>
            </Alert>
          )}
          {body}
        </CardContent>
      </Card>
    </div>
  );
}

function KumiMark() {
  return (
    <div className="flex items-center gap-2 text-lg font-semibold tracking-tight" aria-hidden="true">
      <span className="grid size-8 place-items-center rounded-md bg-primary text-primary-foreground">K</span>
      Kumi
    </div>
  );
}

interface StepProps {
  onDone: (step: SignInStep) => void;
  onError: (error: unknown) => void;
}

function useStep<T>(send: (input: T) => Promise<SignInStep>, {onDone, onError}: StepProps) {
  return useMutation({mutationFn: send, onSuccess: onDone, onError});
}

function submit(event: FormEvent<HTMLFormElement>, run: () => void) {
  event.preventDefault();
  run();
}

function EmailStep({
  email,
  ready,
  onDone,
  onError,
}: {
  email: string;
  ready: boolean;
  onDone: (email: string) => void;
  onError: (error: unknown) => void;
}) {
  const {t} = useTranslation("signIn");
  const [typed, setTyped] = useState(email);
  const discover = useMutation({mutationFn: discoverSignIn, onSuccess: () => onDone(typed.trim()), onError});
  return (
    <form className="grid gap-4" onSubmit={(e) => submit(e, () => discover.mutate(typed.trim()))}>
      {discover.error ? <ProblemAlert error={discover.error} /> : null}
      <Field id="email" label={t("email")} hint={t("emailHint")}>
        <Input
          id="email"
          type="email"
          autoComplete="username"
          required
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
      </Field>
      <PendingButton type="submit" pending={discover.isPending} disabled={!ready || !typed.trim()}>
        {t("continue")}
      </PendingButton>
    </form>
  );
}

function PasswordStep({email, onBack, ...props}: StepProps & {email: string; onBack: () => void}) {
  const {t} = useTranslation("signIn");
  const [password, setPassword] = useState("");
  const step = useStep(submitPassword, props);
  return (
    <form className="grid gap-4" onSubmit={(e) => submit(e, () => step.mutate(password))}>
      {step.error ? <ProblemAlert error={step.error} /> : null}
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="truncate font-medium">{email}</span>
        <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={onBack}>
          {t("notYou")}
        </Button>
      </div>
      <Field id="password" label={t("password")}>
        <Input
          id="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </Field>
      <PendingButton type="submit" pending={step.isPending} disabled={!password}>
        {t("signIn")}
      </PendingButton>
    </form>
  );
}

function PasswordChangeStep(props: StepProps) {
  const {t} = useTranslation("signIn");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const step = useStep(changePassword, props);
  const mismatch = again !== "" && again !== password;
  return (
    <form className="grid gap-4" onSubmit={(e) => submit(e, () => !mismatch && step.mutate(password))}>
      <p className="text-sm text-muted-foreground">{t("passwordChange.hint")}</p>
      {step.error ? <ProblemAlert error={step.error} /> : null}
      <Field id="new-password" label={t("passwordChange.new")}>
        <Input
          id="new-password"
          type="password"
          autoComplete="new-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </Field>
      <Field
        id="confirm-password"
        label={t("passwordChange.confirm")}
        error={mismatch ? t("passwordChange.mismatch") : undefined}
      >
        <Input
          id="confirm-password"
          type="password"
          autoComplete="new-password"
          required
          value={again}
          onChange={(e) => setAgain(e.target.value)}
        />
      </Field>
      <PendingButton type="submit" pending={step.isPending} disabled={!password || again !== password}>
        {t("passwordChange.submit")}
      </PendingButton>
    </form>
  );
}

function MFASetupStep(props: StepProps) {
  const {t} = useTranslation("signIn");
  const [setup, setSetup] = useState<MFASetup | null>(null);
  const [passcode, setPasscode] = useState("");
  const start = useMutation({mutationFn: startMFASetup, onSuccess: setSetup, onError: props.onError});
  const confirm = useStep(confirmMFASetup, props);
  if (!setup) {
    return (
      <div className="grid gap-4">
        <p className="text-sm text-muted-foreground">{t("mfaSetup.hint")}</p>
        {start.error ? <ProblemAlert error={start.error} /> : null}
        <PendingButton pending={start.isPending} onClick={() => start.mutate()}>
          {t("mfaSetup.start")}
        </PendingButton>
      </div>
    );
  }
  return (
    <form className="grid gap-4" onSubmit={(e) => submit(e, () => confirm.mutate(passcode.trim()))}>
      <p className="text-sm text-muted-foreground">{t("mfaSetup.hint")}</p>
      <div className="mx-auto rounded-md bg-white p-3">
        <QRCodeSVG value={setup.otpauth_url} size={176} title={t("mfaSetup.qr")} />
      </div>
      <Field id="setup-key" label={t("mfaSetup.key")} hint={t("mfaSetup.keyHint")}>
        <CopyField value={setup.secret} label={t("mfaSetup.key")} />
      </Field>
      {confirm.error ? <ProblemAlert error={confirm.error} /> : null}
      <PasscodeField id="passcode" label={t("mfaSetup.code")} value={passcode} onChange={setPasscode} />
      <PendingButton type="submit" pending={confirm.isPending} disabled={!passcode.trim()}>
        {t("mfaSetup.submit")}
      </PendingButton>
    </form>
  );
}

function MFAStep(props: StepProps) {
  const {t} = useTranslation("signIn");
  const [recovery, setRecovery] = useState(false);
  const [value, setValue] = useState("");
  const step = useStep(verifyMFA, props);
  const answer = recovery ? {recovery_code: value.trim()} : {passcode: value.trim()};
  return (
    <form className="grid gap-4" onSubmit={(e) => submit(e, () => step.mutate(answer))}>
      <p className="text-sm text-muted-foreground">{recovery ? t("mfa.recoveryHint") : t("mfa.hint")}</p>
      {step.error ? <ProblemAlert error={step.error} /> : null}
      {recovery ? (
        <Field id="recovery-code" label={t("mfa.recoveryCode")}>
          <Input
            id="recovery-code"
            autoComplete="off"
            required
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </Field>
      ) : (
        <PasscodeField id="passcode" label={t("mfa.code")} value={value} onChange={setValue} />
      )}
      <PendingButton type="submit" pending={step.isPending} disabled={!value.trim()}>
        {t("mfa.submit")}
      </PendingButton>
      <Button
        type="button"
        variant="link"
        size="sm"
        onClick={() => {
          setRecovery(!recovery);
          setValue("");
          step.reset();
        }}
      >
        {recovery ? t("mfa.useCode") : t("mfa.useRecovery")}
      </Button>
    </form>
  );
}

function PasscodeField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field id={id} label={label}>
      <Input
        id={id}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={8}
        required
        className="font-mono tracking-widest"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\s/g, ""))}
      />
    </Field>
  );
}

function RecoveryCodes({codes, onDone}: {codes: string[]; onDone: () => void}) {
  const {t} = useTranslation("signIn");
  return (
    <div className="grid gap-4">
      <Alert>
        <AlertDescription>{t("recovery.hint")}</AlertDescription>
      </Alert>
      <ul className="grid grid-cols-2 gap-1 rounded-md border p-3 font-mono text-sm" aria-label={t("recovery.codes")}>
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <CopyField value={codes.join(" ")} label={t("recovery.codes")} />
      <Button onClick={onDone}>{t("recovery.submit")}</Button>
    </div>
  );
}
