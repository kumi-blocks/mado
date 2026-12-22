import {type FormEvent, type ReactNode, useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useSearch} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {QRCodeSVG} from "qrcode.react";
import {
  RiArrowGoBackLine,
  RiCheckLine,
  RiFileCopyLine,
  RiLoginBoxLine,
  RiMailCheckLine,
  RiShieldCheckLine,
  RiShieldFlashLine,
  RiSmartphoneLine,
} from "@remixicon/react";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {useCopy} from "@/hooks/use-copy";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {InputOTP, InputOTPGroup, InputOTPSeparator, InputOTPSlot} from "@/components/ui/input-otp";
import {REGEXP_ONLY_DIGITS} from "input-otp";
import {Separator} from "@/components/ui/separator";
import {Skeleton} from "@/components/ui/skeleton";
import {KumiMark, KumiWordmark} from "@/components/brand/KumiLogo";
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
  requestPasswordReset,
  resumeSignInQuery,
  type SignInMethods,
  type SignInStep,
  type SSOProvider,
  startMFASetup,
  startSignInQuery,
  startSSOSignIn,
  submitPassword,
  verifyMFA,
} from "./steps";

export const SIGN_IN_EXPIRED = "MADO-0011";

export interface SignInSearch {
  return_to?: string;
  step_up?: true;
  max_age?: number;
  sso?: "continue";
  sso_error?: string;
}

type Stage = "email" | "password" | "forgot" | "forgot_sent" | SignInStep["next"];

type ResumedStage = Extract<Stage, "mfa" | "mfa_setup">;

const stageTexts = {
  email: {title: "title", description: "subtitle"},
  password: {title: "passwordTitle", description: undefined},
  forgot: {title: "forgot.title", description: "forgot.hint"},
  forgot_sent: {title: "forgot.sentTitle", description: undefined},
  password_change: {title: "passwordChange.title", description: "passwordChange.hint"},
  mfa_setup: {title: "mfaSetup.title", description: "mfaSetup.hint"},
  mfa: {title: "mfa.title", description: undefined},
  done: {title: "recovery.title", description: undefined},
} as const;

const ssoErrors = new Set(["failed", "expired", "unavailable", "address", "locked"]);

// SignInPage is the console's own sign-in, the same address for every organization: the email, then the
// organization's identity provider or the password, the change of a temporary password, the enrollment of the TOTP
// and the second factor (ADR 30, ADR 34). Kagi finds the organization from the email; the browser only ever holds
// the login cookie. Back from the provider, the page goes on with the second factor the BFF left the sign-in at.
export function SignInPage() {
  const search: SignInSearch = useSearch({strict: false});
  if (search.sso === "continue") return <ResumedSignIn />;
  return (
    <SignInFlow
      returnTo={search.return_to ?? ""}
      stepUp={search.step_up}
      maxAge={search.max_age}
      ssoError={search.sso_error}
    />
  );
}

function ResumedSignIn() {
  const {t} = useTranslation("signIn");
  const resumed = useQuery(resumeSignInQuery);
  if (resumed.isPending) {
    return (
      <SignInCard title={t("sso.resuming")}>
        <Skeleton className="h-24 w-full" />
      </SignInCard>
    );
  }
  const flow = resumed.data;
  if (flow && (flow.stage === "mfa" || flow.stage === "mfa_setup")) {
    return (
      <SignInFlow
        returnTo={flow.return_to}
        stepUp={flow.step_up}
        resumed={{stage: flow.stage, email: flow.email ?? ""}}
      />
    );
  }
  return <SignInFlow returnTo="" ssoError="expired" />;
}

function SignInFlow({
  returnTo,
  stepUp = false,
  maxAge,
  ssoError,
  resumed,
}: {
  returnTo: string;
  stepUp?: boolean;
  maxAge?: number;
  ssoError?: string;
  resumed?: {stage: ResumedStage; email: string};
}) {
  const {t} = useTranslation("signIn");
  const queryClient = useQueryClient();
  const [fresh, setFresh] = useState(!resumed);
  const started = useQuery({...startSignInQuery(returnTo, stepUp), enabled: fresh});
  const [stage, setStage] = useState<Stage>(resumed?.stage ?? "email");
  const [email, setEmail] = useState(() => resumed?.email || readPrefilledEmail());
  const [methods, setMethods] = useState<SignInMethods | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [restarted, setRestarted] = useState(false);
  const [providerError, setProviderError] = useState(ssoError && (ssoErrors.has(ssoError) ? ssoError : "failed"));

  const restart = () => {
    setStage("email");
    setRestarted(true);
    setFresh(true);
    void queryClient.resetQueries({queryKey: startSignInQuery(returnTo, stepUp).queryKey});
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
        onDone={(typed, found) => {
          setEmail(typed);
          setMethods(found);
          setRestarted(false);
          setProviderError(undefined);
          setStage("password");
        }}
      />
    );
  } else if (stage === "password") {
    body = (
      <PasswordStep
        email={email}
        provider={methods?.sso?.id ? methods.sso : undefined}
        emergencyOnly={methods?.password === false}
        onDone={advance}
        onError={onError}
        onBack={() => setStage("email")}
        onForgot={methods?.password_reset ? () => setStage("forgot") : undefined}
      />
    );
  } else if (stage === "forgot") {
    body = (
      <ForgotStep
        email={email}
        onSent={() => setStage("forgot_sent")}
        onError={onError}
        onBack={() => setStage("password")}
      />
    );
  } else if (stage === "forgot_sent") {
    body = <ForgotSent email={email} onBack={() => setStage("password")} />;
  } else if (stage === "password_change") {
    body = <PasswordChangeStep onDone={advance} onError={onError} />;
  } else if (stage === "mfa_setup") {
    body = <MFASetupStep onDone={advance} onError={onError} />;
  } else if (stage === "mfa") {
    body = <MFAStep onDone={advance} onError={onError} />;
  } else {
    body = <RecoveryCodes codes={recoveryCodes} onDone={() => goTo(returnTo || "/")} />;
  }

  const texts =
    stage === "password" && methods?.sso?.id ? {title: "sso.title", description: "sso.hint"} : stageTexts[stage];
  const description = stepUp && stage === "mfa_setup" ? "stepUp.setupHint" : texts.description;
  let notice: ReactNode = null;
  if (restarted) {
    notice = (
      <Alert>
        <RiArrowGoBackLine />
        <AlertDescription>{t("restarted")}</AlertDescription>
      </Alert>
    );
  } else if (providerError && stage === "email") {
    notice = (
      <Alert variant="destructive">
        <RiShieldFlashLine />
        <AlertDescription>{t(`sso.errors.${providerError}`)}</AlertDescription>
      </Alert>
    );
  } else if (stepUp && stage !== "done") {
    notice = (
      <Alert>
        <RiShieldCheckLine />
        <AlertDescription>
          {maxAge ? t("stepUp.fresh", {count: Math.ceil(maxAge / 60)}) : t("stepUp.mfa")}
        </AlertDescription>
      </Alert>
    );
  }
  return (
    <SignInCard title={t(texts.title)} description={description && t(description)} notice={notice}>
      {body}
    </SignInCard>
  );
}

// SignInCard is the frame of every screen before the session: Kumi's wordmark, the title and the step on one side,
// Kumi's mark on the other on wide screens.
export function SignInCard({
  title,
  description,
  notice,
  children,
}: {
  title: string;
  description?: string;
  notice?: ReactNode;
  children: ReactNode;
}) {
  const {t} = useTranslation("signIn");
  return (
    <div className="grid min-h-svh bg-background lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="flex flex-col gap-4 p-6 md:p-10">
        <div className="flex justify-center md:justify-start">
          <KumiWordmark label={t("brand")} className="h-9 w-auto" />
        </div>
        <main className="flex flex-1 items-center justify-center py-8">
          <section aria-labelledby="sign-in-title" className="flex w-full max-w-sm flex-col gap-6">
            <header className="flex flex-col gap-1.5">
              <h1 id="sign-in-title" className="text-2xl leading-8 font-semibold tracking-tight">
                {title}
              </h1>
              {description && <p className="text-sm text-muted-foreground">{description}</p>}
            </header>
            {notice}
            {children}
          </section>
        </main>
        <p className="text-center text-xs text-muted-foreground">{t("help")}</p>
      </div>
      <div aria-hidden className="hidden items-center justify-center border-l bg-muted lg:flex">
        <KumiMark className="w-1/3 max-w-xs" />
      </div>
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
  onDone: (email: string, methods: SignInMethods) => void;
  onError: (error: unknown) => void;
}) {
  const {t} = useTranslation("signIn");
  const [typed, setTyped] = useState(email);
  const discover = useMutation({
    mutationFn: discoverSignIn,
    onSuccess: (methods) => onDone(typed.trim(), methods),
    onError,
  });
  return (
    <form className="grid gap-4" onSubmit={(e) => submit(e, () => discover.mutate(typed.trim()))}>
      <ProblemAlert error={discover.error} />
      <Field id="email" label={t("email")}>
        <Input
          id="email"
          type="email"
          autoComplete="username"
          required
          placeholder={t("emailPlaceholder")}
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

// PasswordStep is the step after the email. With the organization's identity provider it shows its button first;
// when the organization requires it, the password is the emergency access behind a discreet link, shown for every
// email of the domain so it never tells who has the emergency access (ADR 34, point 4).
function PasswordStep({
  email,
  provider,
  emergencyOnly,
  onBack,
  onForgot,
  ...props
}: StepProps & {
  email: string;
  provider?: SSOProvider;
  emergencyOnly: boolean;
  onBack: () => void;
  onForgot?: () => void;
}) {
  const {t} = useTranslation("signIn");
  const [password, setPassword] = useState("");
  const [emergency, setEmergency] = useState(false);
  const step = useStep(submitPassword, props);
  const showPassword = !provider || !emergencyOnly || emergency;
  return (
    <div className="grid gap-4">
      <div className="flex items-center justify-between gap-3 rounded-md border bg-muted/50 px-3 py-2">
        <span className="grid min-w-0">
          <span className="text-xs text-muted-foreground">{t("passwordSubtitle")}</span>
          <span className="truncate text-sm font-medium">{email}</span>
        </span>
        <Button type="button" variant="link" size="sm" className="h-auto shrink-0 p-0" onClick={onBack}>
          {t("notYou")}
        </Button>
      </div>
      {provider && <ProviderButton provider={provider} onError={props.onError} />}
      {provider && showPassword && (
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <Separator className="flex-1" />
          {emergencyOnly ? t("sso.emergencyTitle") : t("sso.or")}
          <Separator className="flex-1" />
        </div>
      )}
      {showPassword ? (
        <form className="grid gap-4" onSubmit={(e) => submit(e, () => step.mutate(password))}>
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
          <PendingButton
            type="submit"
            variant={provider ? "outline" : "default"}
            className="w-full"
            pending={step.isPending}
            disabled={!password}
          >
            {t("signIn")}
          </PendingButton>
          {onForgot && (
            <Button type="button" variant="link" size="sm" className="justify-self-center" onClick={onForgot}>
              {t("forgot.link")}
            </Button>
          )}
        </form>
      ) : (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="justify-self-center text-muted-foreground"
          onClick={() => setEmergency(true)}
        >
          {t("sso.emergency")}
        </Button>
      )}
    </div>
  );
}

// ProviderButton asks the BFF for the provider's address and sends the browser there; the provider sends it back to
// the console's /bff/sso/callback.
function ProviderButton({provider, onError}: {provider: SSOProvider; onError: (error: unknown) => void}) {
  const {t} = useTranslation("signIn");
  const start = useMutation({
    mutationFn: startSSOSignIn,
    onSuccess: ({authorize_url}) => goTo(authorize_url),
    onError,
  });
  const leaving = start.isPending || start.isSuccess;
  return (
    <div className="grid gap-3">
      <ProblemAlert error={start.error} />
      <PendingButton type="button" className="w-full" pending={leaving} onClick={() => start.mutate()}>
        {!leaving && <RiLoginBoxLine />}
        {t("sso.continue", {name: provider.display_name})}
      </PendingButton>
    </div>
  );
}

// ForgotStep asks for the reset link of the email the person typed; the answer never says whether it has an account.
function ForgotStep({
  email,
  onSent,
  onError,
  onBack,
}: {
  email: string;
  onSent: () => void;
  onError: (error: unknown) => void;
  onBack: () => void;
}) {
  const {t} = useTranslation("signIn");
  const send = useMutation({mutationFn: requestPasswordReset, onSuccess: onSent, onError});
  return (
    <form className="grid gap-4" onSubmit={(e) => submit(e, () => send.mutate(email))}>
      <div className="grid min-w-0 rounded-md border bg-muted/50 px-3 py-2">
        <span className="text-xs text-muted-foreground">{t("forgot.to")}</span>
        <span className="truncate text-sm font-medium">{email}</span>
      </div>
      <ProblemAlert error={send.error} />
      <PendingButton type="submit" className="w-full" pending={send.isPending}>
        {t("forgot.submit")}
      </PendingButton>
      <Button type="button" variant="link" size="sm" className="justify-self-center" onClick={onBack}>
        {t("forgot.back")}
      </Button>
    </form>
  );
}

function ForgotSent({email, onBack}: {email: string; onBack: () => void}) {
  const {t} = useTranslation("signIn");
  return (
    <div className="grid gap-4">
      <Alert>
        <RiMailCheckLine />
        <AlertDescription className="text-foreground">{t("forgot.sent", {email})}</AlertDescription>
      </Alert>
      <Button type="button" variant="outline" className="w-full" onClick={onBack}>
        {t("forgot.back")}
      </Button>
    </div>
  );
}

function PasswordChangeStep(props: StepProps) {
  const {t} = useTranslation("signIn");
  const step = useStep(changePassword, props);
  return (
    <NewPasswordForm
      pending={step.isPending}
      error={step.error}
      submitLabel={t("passwordChange.submit")}
      onSubmit={(password) => step.mutate(password)}
    />
  );
}

// NewPasswordForm asks for a new password twice and sends it once both are the same.
export function NewPasswordForm({
  pending,
  error,
  submitLabel,
  onSubmit,
}: {
  pending: boolean;
  error: unknown;
  submitLabel: string;
  onSubmit: (password: string) => void;
}) {
  const {t} = useTranslation("signIn");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const mismatch = again !== "" && again !== password;
  return (
    <form className="grid gap-4" onSubmit={(e) => submit(e, () => !mismatch && onSubmit(password))}>
      <ProblemAlert error={error} />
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
      <PendingButton type="submit" className="w-full" pending={pending} disabled={!password || again !== password}>
        {submitLabel}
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
          <RiSmartphoneLine className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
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
      <InputOTP
        id={id}
        maxLength={6}
        pattern={REGEXP_ONLY_DIGITS}
        autoComplete="one-time-code"
        inputMode="numeric"
        required
        pushPasswordManagerStrategy="none"
        containerClassName="justify-start"
        value={value}
        onChange={onChange}
      >
        <InputOTPGroup>
          <InputOTPSlot index={0} className="size-11 text-base" />
          <InputOTPSlot index={1} className="size-11 text-base" />
          <InputOTPSlot index={2} className="size-11 text-base" />
        </InputOTPGroup>
        <InputOTPSeparator />
        <InputOTPGroup>
          <InputOTPSlot index={3} className="size-11 text-base" />
          <InputOTPSlot index={4} className="size-11 text-base" />
          <InputOTPSlot index={5} className="size-11 text-base" />
        </InputOTPGroup>
      </InputOTP>
    </Field>
  );
}

function RecoveryCodes({codes, onDone}: {codes: string[]; onDone: () => void}) {
  const {t} = useTranslation("signIn");
  const {copied, copy: copyText} = useCopy(2000);
  const copy = () => copyText(codes.join("\n"));
  return (
    <div className="grid gap-4">
      <Alert>
        <RiShieldFlashLine />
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
        {copied ? <RiCheckLine className="text-success" /> : <RiFileCopyLine />}
        {copied ? t("recovery.copied") : t("recovery.copy")}
      </Button>
      <Button className="w-full" onClick={onDone}>
        {t("recovery.submit")}
      </Button>
    </div>
  );
}
