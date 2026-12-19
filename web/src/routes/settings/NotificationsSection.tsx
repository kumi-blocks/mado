import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {toast} from "sonner";
import {RiDeleteBinLine, RiSendPlaneLine} from "@remixicon/react";
import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Skeleton} from "@/components/ui/skeleton";
import {Textarea} from "@/components/ui/textarea";
import {ConfirmAction} from "@/components/ConfirmAction";
import {Field, formatDate} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {PendingButton} from "@/components/PendingButton";
import {ProblemAlert} from "@/components/ProblemAlert";
import {Section} from "@/components/data/Section";
import {StatusBadge} from "@/components/data/StatusBadge";
import {SettingsHeading} from "@/components/layout/SettingsHeading";
import {kagi} from "@/api/client";
import {readData, sendCommand} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {
  type EmailProvider,
  emailProviderQuery,
  type MessagingChannel,
  type SmsProvider,
  smsProviderQuery,
} from "./queries";

// NotificationsSection is Settings > Notifications: the tenant's own email and SMS providers, which send its people
// the sign-in codes and the password reset links. Without one, Kumi's provider sends them (ADR 32, point 1).
export function NotificationsSection() {
  const {t} = useTranslation("settings");
  const me = useMe();
  return (
    <>
      <SettingsHeading title={t("notifications.title")} description={t("notifications.subtitle")} />
      <div className="grid gap-10">
        {canCall(me, "kagi.getEmailProvider") && <EmailProviderPart />}
        {canCall(me, "kagi.getSmsProvider") && <SmsProviderPart />}
      </div>
    </>
  );
}

function ProviderState({updatedAt}: {updatedAt?: string}) {
  const {t} = useTranslation("settings");
  return updatedAt ? (
    <StatusBadge tone="success">{t("notifications.configured", {date: formatDate(updatedAt)})}</StatusBadge>
  ) : (
    <StatusBadge tone="neutral">{t("notifications.notConfigured")}</StatusBadge>
  );
}

function EmailProviderPart() {
  const {t} = useTranslation("settings");
  const {data, error, isPending, refetch} = useQuery(emailProviderQuery);
  return (
    <Section
      title={t("notifications.email")}
      description={t("notifications.emailHint")}
      actions={data !== undefined && <ProviderState updatedAt={data?.updated_at} />}
    >
      {error ? (
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <Skeleton className="h-72 w-full" />
      ) : (
        <EmailForm key={data?.updated_at ?? "none"} provider={data} />
      )}
    </Section>
  );
}

const tlsModes: EmailProvider["tls"][] = ["starttls", "tls"];

interface EmailDraft {
  host: string;
  port: string;
  tls: EmailProvider["tls"];
  username: string;
  password: string;
  fromAddress: string;
  fromName: string;
}

function readEmailDraft(provider: EmailProvider | null): EmailDraft {
  return {
    host: provider?.host ?? "",
    port: String(provider?.port ?? 587),
    tls: provider?.tls ?? "starttls",
    username: provider?.username ?? "",
    password: "",
    fromAddress: provider?.from_address ?? "",
    fromName: provider?.from_name ?? "",
  };
}

type DraftErrors<T> = Partial<Record<keyof T, string>>;

export function checkEmailDraft(draft: EmailDraft, required: string, invalidPort: string, invalidEmail: string) {
  const errors: DraftErrors<EmailDraft> = {};
  if (!draft.host.trim()) errors.host = required;
  const port = Number(draft.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) errors.port = invalidPort;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.fromAddress.trim())) errors.fromAddress = invalidEmail;
  return errors;
}

function EmailForm({provider}: {provider: EmailProvider | null}) {
  const {t} = useTranslation("settings");
  const {t: tc} = useTranslation();
  const me = useMe();
  const queryClient = useQueryClient();
  const editable = canCall(me, "kagi.saveEmailProvider");
  const [draft, setDraft] = useState(() => readEmailDraft(provider));
  const [errors, setErrors] = useState<DraftErrors<EmailDraft>>({});
  const change = (part: Partial<EmailDraft>) => setDraft((current) => ({...current, ...part}));
  const save = useMutation({
    mutationFn: () =>
      readData(
        kagi.PUT("/v1/messaging/email", {
          body: {
            host: draft.host.trim(),
            port: Number(draft.port),
            tls: draft.tls,
            username: draft.username.trim() || undefined,
            password: draft.password || undefined,
            from_address: draft.fromAddress.trim(),
            from_name: draft.fromName.trim() || undefined,
          },
        }),
      ),
    onSuccess: (saved) => {
      queryClient.setQueryData(emailProviderQuery.queryKey, saved);
      toast.success(t("notifications.emailSaved"));
    },
  });
  const remove = async () => {
    await sendCommand(kagi.DELETE("/v1/messaging/email"));
    queryClient.setQueryData(emailProviderQuery.queryKey, null);
    toast.success(t("notifications.emailDeleted"));
  };

  return (
    <form
      className="grid gap-4 rounded-lg border bg-card p-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const found = checkEmailDraft(
          draft,
          t("notifications.required"),
          t("notifications.invalidPort"),
          t("notifications.invalidEmail"),
        );
        setErrors(found);
        if (Object.keys(found).length === 0) save.mutate();
      }}
    >
      <ProblemAlert error={save.error} />
      <div className="grid gap-4 sm:grid-cols-[2fr_1fr_1fr]">
        <Field id="email-host" label={t("notifications.host")} hint={t("notifications.hostHint")} error={errors.host}>
          <Input
            id="email-host"
            autoComplete="off"
            className="font-mono"
            disabled={!editable}
            value={draft.host}
            onChange={(event) => change({host: event.target.value})}
          />
        </Field>
        <Field id="email-port" label={t("notifications.port")} error={errors.port}>
          <Input
            id="email-port"
            type="number"
            min={1}
            max={65535}
            disabled={!editable}
            value={draft.port}
            onChange={(event) => change({port: event.target.value})}
          />
        </Field>
        <Field id="email-tls" label={t("notifications.tls")}>
          <Select
            items={tlsModes.map((mode) => ({value: mode, label: t(`notifications.tlsModes.${mode}`)}))}
            value={draft.tls}
            disabled={!editable}
            onValueChange={(value) => change({tls: tlsModes.find((mode) => mode === value) ?? "starttls"})}
          >
            <SelectTrigger id="email-tls" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {tlsModes.map((mode) => (
                  <SelectItem key={mode} value={mode}>
                    {t(`notifications.tlsModes.${mode}`)}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="email-username" label={t("notifications.username")} optional={t("notifications.optional")}>
          <Input
            id="email-username"
            autoComplete="off"
            disabled={!editable}
            value={draft.username}
            onChange={(event) => change({username: event.target.value})}
          />
        </Field>
        <Field
          id="email-password"
          label={t("notifications.password")}
          optional={t("notifications.optional")}
          hint={provider ? t("notifications.secretKept") : t("notifications.secretWriteOnly")}
        >
          <Input
            id="email-password"
            type="password"
            autoComplete="new-password"
            disabled={!editable}
            value={draft.password}
            onChange={(event) => change({password: event.target.value})}
          />
        </Field>
        <Field id="email-from" label={t("notifications.fromAddress")} error={errors.fromAddress}>
          <Input
            id="email-from"
            type="email"
            autoComplete="off"
            disabled={!editable}
            value={draft.fromAddress}
            onChange={(event) => change({fromAddress: event.target.value})}
          />
        </Field>
        <Field id="email-from-name" label={t("notifications.fromName")} optional={t("notifications.optional")}>
          <Input
            id="email-from-name"
            autoComplete="off"
            disabled={!editable}
            value={draft.fromName}
            onChange={(event) => change({fromName: event.target.value})}
          />
        </Field>
      </div>
      {editable && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <PendingButton type="submit" pending={save.isPending}>
            {tc("actions.save")}
          </PendingButton>
          {provider && <TestMessageDialog channel="email" />}
          {provider && (
            <ConfirmAction
              destructive
              icon={<RiDeleteBinLine />}
              label={t("notifications.emailDelete")}
              title={t("notifications.emailDeleteTitle")}
              description={t("notifications.emailDeleteHint")}
              onConfirm={remove}
            />
          )}
        </div>
      )}
    </form>
  );
}

function SmsProviderPart() {
  const {t} = useTranslation("settings");
  const {data, error, isPending, refetch} = useQuery(smsProviderQuery);
  return (
    <Section
      title={t("notifications.sms")}
      description={t("notifications.smsHint")}
      actions={data !== undefined && <ProviderState updatedAt={data?.updated_at} />}
    >
      {error ? (
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <Skeleton className="h-72 w-full" />
      ) : (
        <SmsForm key={data?.updated_at ?? "none"} provider={data} />
      )}
    </Section>
  );
}

const smsMethods: SmsProvider["method"][] = ["POST", "PUT", "GET"];
const contentTypes = ["application/json", "application/x-www-form-urlencoded", "text/plain"] as const;
type ContentType = (typeof contentTypes)[number];

interface SmsDraft {
  endpoint: string;
  method: SmsProvider["method"];
  contentType: ContentType;
  authHeaderName: string;
  authHeaderValue: string;
  messageTemplate: string;
  bodyTemplate: string;
}

function readSmsDraft(provider: SmsProvider | null): SmsDraft {
  return {
    endpoint: provider?.endpoint ?? "",
    method: provider?.method ?? "POST",
    contentType: contentTypes.find((type) => type === provider?.content_type) ?? "application/json",
    authHeaderName: provider?.auth_header_name ?? "",
    authHeaderValue: "",
    messageTemplate: provider?.message_template ?? "",
    bodyTemplate: provider?.body_template ?? "",
  };
}

export function checkSmsDraft(draft: SmsDraft, required: string, invalidUrl: string, missingCode: string) {
  const errors: DraftErrors<SmsDraft> = {};
  if (!/^https?:\/\/\S+$/.test(draft.endpoint.trim())) errors.endpoint = invalidUrl;
  if (!draft.messageTemplate.trim()) errors.messageTemplate = required;
  else if (!draft.messageTemplate.includes("%s")) errors.messageTemplate = missingCode;
  return errors;
}

function SmsForm({provider}: {provider: SmsProvider | null}) {
  const {t} = useTranslation("settings");
  const {t: tc} = useTranslation();
  const me = useMe();
  const queryClient = useQueryClient();
  const editable = canCall(me, "kagi.saveSmsProvider");
  const [draft, setDraft] = useState(() => readSmsDraft(provider));
  const [errors, setErrors] = useState<DraftErrors<SmsDraft>>({});
  const change = (part: Partial<SmsDraft>) => setDraft((current) => ({...current, ...part}));
  const save = useMutation({
    mutationFn: () =>
      readData(
        kagi.PUT("/v1/messaging/sms", {
          body: {
            endpoint: draft.endpoint.trim(),
            method: draft.method,
            content_type: draft.contentType,
            auth_header_name: draft.authHeaderName.trim() || undefined,
            auth_header_value: draft.authHeaderValue || undefined,
            message_template: draft.messageTemplate,
            body_template: draft.bodyTemplate || undefined,
          },
        }),
      ),
    onSuccess: (saved) => {
      queryClient.setQueryData(smsProviderQuery.queryKey, saved);
      toast.success(t("notifications.smsSaved"));
    },
  });
  const remove = async () => {
    await sendCommand(kagi.DELETE("/v1/messaging/sms"));
    queryClient.setQueryData(smsProviderQuery.queryKey, null);
    toast.success(t("notifications.smsDeleted"));
  };

  return (
    <form
      className="grid gap-4 rounded-lg border bg-card p-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const found = checkSmsDraft(
          draft,
          t("notifications.required"),
          t("notifications.invalidUrl"),
          t("notifications.missingCode"),
        );
        setErrors(found);
        if (Object.keys(found).length === 0) save.mutate();
      }}
    >
      <ProblemAlert error={save.error} />
      <div className="grid gap-4 sm:grid-cols-[3fr_1fr]">
        <Field
          id="sms-endpoint"
          label={t("notifications.endpoint")}
          hint={t("notifications.endpointHint")}
          error={errors.endpoint}
        >
          <Input
            id="sms-endpoint"
            autoComplete="off"
            className="font-mono"
            placeholder="https://"
            disabled={!editable}
            value={draft.endpoint}
            onChange={(event) => change({endpoint: event.target.value})}
          />
        </Field>
        <Field id="sms-method" label={t("notifications.method")}>
          <Select
            items={smsMethods.map((method) => ({value: method, label: method}))}
            value={draft.method}
            disabled={!editable}
            onValueChange={(value) => change({method: smsMethods.find((method) => method === value) ?? "POST"})}
          >
            <SelectTrigger id="sms-method" className="w-full font-mono">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {smsMethods.map((method) => (
                  <SelectItem key={method} value={method} className="font-mono">
                    {method}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field id="sms-content-type" label={t("notifications.contentType")}>
          <Select
            items={contentTypes.map((type) => ({value: type, label: type}))}
            value={draft.contentType}
            disabled={!editable}
            onValueChange={(value) =>
              change({contentType: contentTypes.find((type) => type === value) ?? "application/json"})
            }
          >
            <SelectTrigger id="sms-content-type" className="w-full font-mono">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {contentTypes.map((type) => (
                  <SelectItem key={type} value={type} className="font-mono">
                    {type}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        <Field id="sms-auth-name" label={t("notifications.authHeaderName")} optional={t("notifications.optional")}>
          <Input
            id="sms-auth-name"
            autoComplete="off"
            className="font-mono"
            placeholder="Authorization"
            disabled={!editable}
            value={draft.authHeaderName}
            onChange={(event) => change({authHeaderName: event.target.value})}
          />
        </Field>
        <Field
          id="sms-auth-value"
          label={t("notifications.authHeaderValue")}
          optional={t("notifications.optional")}
          hint={provider?.auth_header_name ? t("notifications.secretKept") : t("notifications.secretWriteOnly")}
        >
          <Input
            id="sms-auth-value"
            type="password"
            autoComplete="new-password"
            disabled={!editable}
            value={draft.authHeaderValue}
            onChange={(event) => change({authHeaderValue: event.target.value})}
          />
        </Field>
      </div>
      <Field
        id="sms-message"
        label={t("notifications.messageTemplate")}
        hint={t("notifications.messageTemplateHint")}
        error={errors.messageTemplate}
      >
        <Input
          id="sms-message"
          autoComplete="off"
          disabled={!editable}
          value={draft.messageTemplate}
          onChange={(event) => change({messageTemplate: event.target.value})}
        />
      </Field>
      <Field
        id="sms-body"
        label={t("notifications.bodyTemplate")}
        optional={t("notifications.optional")}
        hint={t("notifications.bodyTemplateHint")}
      >
        <Textarea
          id="sms-body"
          rows={4}
          className="font-mono text-[13px]"
          disabled={!editable}
          value={draft.bodyTemplate}
          onChange={(event) => change({bodyTemplate: event.target.value})}
        />
      </Field>
      {editable && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <PendingButton type="submit" pending={save.isPending}>
            {tc("actions.save")}
          </PendingButton>
          {provider && <TestMessageDialog channel="sms" />}
          {provider && (
            <ConfirmAction
              destructive
              icon={<RiDeleteBinLine />}
              label={t("notifications.smsDelete")}
              title={t("notifications.smsDeleteTitle")}
              description={t("notifications.smsDeleteHint")}
              onConfirm={remove}
            />
          )}
        </div>
      )}
    </form>
  );
}

// TestMessageDialog sends one message through the saved provider, to see it arrive before people depend on it.
function TestMessageDialog({channel}: {channel: MessagingChannel}) {
  const {t} = useTranslation("settings");
  const me = useMe();
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState(channel === "email" ? me.user.email : "");
  const [invalid, setInvalid] = useState(false);
  const send = useMutation({
    mutationFn: () =>
      channel === "email"
        ? sendCommand(kagi.POST("/v1/messaging/email/test", {body: {to: to.trim()}}))
        : sendCommand(kagi.POST("/v1/messaging/sms/test", {body: {to: to.trim()}})),
    onSuccess: () => {
      setOpen(false);
      toast.success(t("notifications.testSent", {to: to.trim()}));
    },
  });
  const pattern = channel === "email" ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/ : /^\+[1-9]\d{6,14}$/;
  return (
    <FormDialog
      label={t("notifications.test")}
      description={channel === "email" ? t("notifications.testEmailHint") : t("notifications.testSmsHint")}
      icon={<RiSendPlaneLine />}
      triggerVariant="outline"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) send.reset();
      }}
      pending={send.isPending}
      error={send.error}
      submitLabel={t("notifications.testSend")}
      onSubmit={(event) => {
        event.preventDefault();
        const wrong = !pattern.test(to.trim());
        setInvalid(wrong);
        if (!wrong) send.mutate();
      }}
    >
      <Field
        id={`test-${channel}-to`}
        label={channel === "email" ? t("notifications.testTo") : t("notifications.testPhone")}
        hint={channel === "sms" ? t("notifications.testPhoneHint") : undefined}
        error={invalid ? (channel === "email" ? t("notifications.invalidEmail") : t("notifications.invalidPhone")) : ""}
      >
        <Input
          id={`test-${channel}-to`}
          type={channel === "email" ? "email" : "tel"}
          autoComplete="off"
          value={to}
          onChange={(event) => setTo(event.target.value)}
        />
      </Field>
    </FormDialog>
  );
}
