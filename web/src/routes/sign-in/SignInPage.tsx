import {type FormEvent, type ReactNode, useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useSearch} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {QRCodeSVG} from "qrcode.react";
import {Check, Copy, RotateCcw, ShieldAlert, Smartphone} from "lucide-react";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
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

const stageTexts = {
  email: {title: "title", description: "subtitle"},
  password: {title: "passwordTitle", description: undefined},
  password_change: {title: "passwordChange.title", description: "passwordChange.hint"},
  mfa_setup: {title: "mfaSetup.title", description: "mfaSetup.hint"},
  mfa: {title: "mfa.title", description: undefined},
  done: {title: "recovery.title", description: undefined},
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

  const texts = stageTexts[stage];
  return (
    <div className="flex min-h-svh flex-col bg-background">
      <main className="flex flex-1 flex-col items-center justify-center gap-6 px-4 py-10 sm:py-16">
        <KumiSeal />
        <section
          aria-labelledby="sign-in-title"
          className="grid w-full max-w-sm gap-6 rounded-lg border bg-card p-6 sm:p-8"
        >
          <header className="grid gap-1.5">
            <h1 id="sign-in-title" className="text-xl leading-7 font-semibold tracking-tight">
              {t(texts.title)}
            </h1>
            {texts.description && <p className="text-sm text-muted-foreground">{t(texts.description)}</p>}
          </header>
          {restarted && (
            <Alert>
              <RotateCcw />
              <AlertDescription>{t("restarted")}</AlertDescription>
            </Alert>
          )}
          {body}
        </section>
        <p className="max-w-sm text-center text-xs text-muted-foreground">{t("help")}</p>
      </main>
    </div>
  );
}

// KumiSeal is the ink seal of Kumi with its name, the same seal the console's sidebar shows its operators.
function KumiSeal() {
  const {t} = useTranslation("signIn");
  return (
    <div className="flex items-center gap-2.5">
      <span
        aria-hidden
        className="flex size-9 items-center justify-center rounded-md bg-seal-platform text-sm font-semibold tracking-tight text-background"
      >
        K
      </span>
      <span className="grid leading-tight">
        <span className="text-[15px] font-semibold tracking-tight">{t("brand")}</span>
        <span className="text-xs font-medium text-primary">{t("console")}</span>
      </span>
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
      <ProblemAlert error={discover.error} />
      <Field id="email" label={t("email")} hint={t("emailHint")}>
        <Input
          id="email"
          type="email"
          autoComplete="username"
          required
          aria-describedby="email-hint"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
      </Field>
      <PendingButton type="submit" className="w-full" pending={discover.isPending} disabled={!ready || !typed.trim()}>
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
      <div className="flex items-center justify-between gap-3 rounded-md border bg-muted/50 px-3 py-2">
        <span className="grid min-w-0">
          <span className="text-xs text-muted-foreground">{t("passwordSubtitle")}</span>
          <span className="truncate text-sm font-medium">{email}</span>
        </span>
        <Button type="button" variant="link" size="sm" className="h-auto shrink-0 p-0" onClick={onBack}>
          {t("notYou")}
        </Button>
      </div>
      <ProblemAlert error={step.error} />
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
      <PendingButton type="submit" className="w-full" pending={step.isPending} disabled={!password}>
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
      <ProblemAlert error={step.error} />
      <Field id="new-password" label={t("passwordChange.new")} hint={t("passwordChange.newHint")}>
        <Input
          id="new-password"
          type="password"
          autoComplete="new-password"
          required
          aria-describedby="new-password-hint"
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
          aria-invalid={mismatch || undefined}
          aria-describedby={mismatch ? "confirm-password-error" : undefined}
          value={again}
          onChange={(e) => setAgain(e.target.value)}
        />
      </Field>
      <PendingButton
        type="submit"
        className="w-full"
        pending={step.isPending}
        disabled={!password || again !== password}
      >
        {t("passwordChange.submit")}
      </PendingButton>
    </form>
  );
}

// SetupStep is one numbered step of the enrollment of the authenticator.
function SetupStep({number, text, children}: {number: number; text: string; children: ReactNode}) {
  return (
    <li className="grid gap-3">
      <p className="flex items-start gap-2.5 text-sm font-medium">
        <span
          aria-hidden
          className="flex size-5 shrink-0 items-center justify-center rounded-full bg-accent text-xs text-accent-foreground tabular-nums"
        >
          {number}
        </span>
        {text}
      </p>
      {children}
    </li>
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
        <div className="flex items-start gap-3 rounded-md border bg-muted/50 p-3">
          <Smartphone className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <p className="text-sm">{t("mfaSetup.intro")}</p>
        </div>
        <ProblemAlert error={start.error} />
        <PendingButton className="w-full" pending={start.isPending} onClick={() => start.mutate()}>
          {t("mfaSetup.start")}
        </PendingButton>
      </div>
    );
  }
  return (
    <form className="grid gap-4" onSubmit={(e) => submit(e, () => confirm.mutate(passcode.trim()))}>
      <ol className="grid gap-6">
        <SetupStep number={1} text={t("mfaSetup.scan")}>
          <div className="mx-auto rounded-md border bg-white p-3">
            <QRCodeSVG value={setup.otpauth_url} size={176} title={t("mfaSetup.qr")} />
          </div>
          <Field id="setup-key" label={t("mfaSetup.key")} hint={t("mfaSetup.keyHint")}>
            <CopyField id="setup-key" value={setup.secret} label={t("mfaSetup.key")} />
          </Field>
        </SetupStep>
        <SetupStep number={2} text={t("mfaSetup.type")}>
          <ProblemAlert error={confirm.error} />
          <PasscodeField id="passcode" label={t("mfaSetup.code")} value={passcode} onChange={setPasscode} />
        </SetupStep>
      </ol>
      <PendingButton type="submit" className="w-full" pending={confirm.isPending} disabled={!passcode.trim()}>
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
      <ProblemAlert error={step.error} />
      {recovery ? (
        <Field id="recovery-code" label={t("mfa.recoveryCode")}>
          <Input
            id="recovery-code"
            autoComplete="off"
            required
            className="font-mono"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </Field>
      ) : (
        <PasscodeField id="passcode" label={t("mfa.code")} value={value} onChange={setValue} />
      )}
      <PendingButton type="submit" className="w-full" pending={step.isPending} disabled={!value.trim()}>
        {t("mfa.submit")}
      </PendingButton>
      <Button
        type="button"
        variant="link"
        size="sm"
        className="justify-self-center"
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
        className="h-10 text-center font-mono text-base tracking-[0.3em]"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\s/g, ""))}
      />
    </Field>
  );
}

function RecoveryCodes({codes, onDone}: {codes: string[]; onDone: () => void}) {
  const {t} = useTranslation("signIn");
  const [copied, setCopied] = useState(false);
  const copy = () =>
    void navigator.clipboard.writeText(codes.join("\n")).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    });
  return (
    <div className="grid gap-4">
      <Alert>
        <ShieldAlert />
        <AlertDescription className="text-foreground">{t("recovery.hint")}</AlertDescription>
      </Alert>
      <ol
        aria-label={t("recovery.codes")}
        className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-md border bg-muted/50 p-4 font-mono text-[13px] tabular-nums"
      >
        {codes.map((code) => (
          <li key={code} className="text-center">
            {code}
          </li>
        ))}
      </ol>
      <Button type="button" variant="outline" className="w-full" onClick={copy}>
        {copied ? <Check className="text-success" /> : <Copy />}
        {copied ? t("recovery.copied") : t("recovery.copy")}
      </Button>
      <Button className="w-full" onClick={onDone}>
        {t("recovery.submit")}
      </Button>
    </div>
  );
}
