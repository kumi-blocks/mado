import {type ReactNode, useId, useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Controller, useForm} from "react-hook-form";
import {zodResolver} from "@hookform/resolvers/zod";
import {z} from "zod";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {toast} from "sonner";
import {RiDeleteBinLine, RiSendPlaneLine} from "@remixicon/react";
import {Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle} from "@/components/ui/card";
import {FieldGroup, FieldLegend, FieldSet} from "@/components/ui/field";
import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Separator} from "@/components/ui/separator";
import {Skeleton} from "@/components/ui/skeleton";
import {Textarea} from "@/components/ui/textarea";
import {ConfirmAction} from "@/components/ConfirmAction";
import {formatDate} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {ProblemAlert} from "@/components/ProblemAlert";
import {StatusBadge} from "@/components/data/StatusBadge";
import {SettingsHeading} from "@/components/layout/SettingsHeading";
import {kagi} from "@/api/client";
import {readData, sendCommand} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {FormField, FormFooter} from "./FormParts";
import {
  type EmailProvider,
  emailProviderQuery,
  type MessagingChannel,
  type SmsProvider,
  smsProviderQuery,
} from "./queries";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// NotificationsSection is Settings > Notifications: the tenant's own email and SMS providers, which send its people
// the sign-in codes and the password reset links. Without one, Kumi's provider sends them (ADR 32, point 1).
export function NotificationsSection() {
  const {t} = useTranslation("settings");
  const me = useMe();
  return (
    <>
      <SettingsHeading title={t("notifications.title")} description={t("notifications.subtitle")} />
      <div className="flex flex-col gap-6">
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

interface ProviderCardProps {
  title: string;
  description: string;
  state: ReactNode;
  children: ReactNode;
}

function ProviderCard({title, description, state, children}: ProviderCardProps) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <Card>
        <CardHeader>
          <CardTitle id={id}>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
          <CardAction>{state}</CardAction>
        </CardHeader>
        <CardContent>{children}</CardContent>
      </Card>
    </section>
  );
}

function EmailProviderPart() {
  const {t} = useTranslation("settings");
  const {data, error, isPending, refetch} = useQuery(emailProviderQuery);
  return (
    <ProviderCard
      title={t("notifications.email")}
      description={t("notifications.emailHint")}
      state={data !== undefined && <ProviderState updatedAt={data?.updated_at} />}
    >
      {error ? (
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <Skeleton className="h-72 w-full" />
      ) : (
        <EmailForm key={data?.updated_at ?? "none"} provider={data} />
      )}
    </ProviderCard>
  );
}

const tlsModes = ["starttls", "tls"] as const satisfies readonly EmailProvider["tls"][];

function buildEmailSchema(t: TFunction<"settings">) {
  return z.object({
    host: z.string().refine((host) => host.trim() !== "", t("notifications.required")),
    port: z.string().refine((port) => {
      const number = Number(port);
      return Number.isInteger(number) && number >= 1 && number <= 65535;
    }, t("notifications.invalidPort")),
    tls: z.enum(tlsModes),
    username: z.string(),
    password: z.string(),
    fromAddress: z.string().refine((address) => emailPattern.test(address.trim()), t("notifications.invalidEmail")),
    fromName: z.string(),
  });
}

type EmailDraft = z.infer<ReturnType<typeof buildEmailSchema>>;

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

function EmailForm({provider}: {provider: EmailProvider | null}) {
  const {t} = useTranslation("settings");
  const me = useMe();
  const queryClient = useQueryClient();
  const editable = canCall(me, "kagi.saveEmailProvider");
  const form = useForm<EmailDraft>({
    resolver: zodResolver(buildEmailSchema(t)),
    defaultValues: readEmailDraft(provider),
  });
  const errors = form.formState.errors;
  const save = useMutation({
    mutationFn: (draft: EmailDraft) =>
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
      className="flex flex-col gap-6"
      noValidate
      onSubmit={(event) => void form.handleSubmit((draft) => save.mutate(draft))(event)}
    >
      <ProblemAlert error={save.error} />
      <FieldSet className="gap-4">
        <FieldLegend variant="label">{t("notifications.server")}</FieldLegend>
        <FieldGroup className="grid items-start gap-4 sm:grid-cols-[2fr_1fr_1fr]">
          <FormField
            id="email-host"
            label={t("notifications.host")}
            description={t("notifications.hostHint")}
            error={errors.host?.message}
          >
            <Input
              id="email-host"
              autoComplete="off"
              className="font-mono"
              disabled={!editable}
              aria-invalid={errors.host ? true : undefined}
              {...form.register("host")}
            />
          </FormField>
          <FormField id="email-port" label={t("notifications.port")} error={errors.port?.message}>
            <Input
              id="email-port"
              type="number"
              inputMode="numeric"
              className="tabular-nums"
              min={1}
              max={65535}
              disabled={!editable}
              aria-invalid={errors.port ? true : undefined}
              {...form.register("port")}
            />
          </FormField>
          <FormField id="email-tls" label={t("notifications.tls")}>
            <Controller
              control={form.control}
              name="tls"
              render={({field}) => (
                <Select
                  items={tlsModes.map((mode) => ({value: mode, label: t(`notifications.tlsModes.${mode}`)}))}
                  value={field.value}
                  disabled={!editable}
                  onValueChange={(value) => field.onChange(tlsModes.find((mode) => mode === value) ?? "starttls")}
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
              )}
            />
          </FormField>
        </FieldGroup>
        <FieldGroup className="grid items-start gap-4 sm:grid-cols-2">
          <FormField id="email-username" label={t("notifications.username")} optional>
            <Input id="email-username" autoComplete="off" disabled={!editable} {...form.register("username")} />
          </FormField>
          <FormField
            id="email-password"
            label={t("notifications.password")}
            optional
            description={provider ? t("notifications.secretKept") : t("notifications.secretWriteOnly")}
          >
            <Input
              id="email-password"
              type="password"
              autoComplete="new-password"
              disabled={!editable}
              {...form.register("password")}
            />
          </FormField>
        </FieldGroup>
      </FieldSet>
      <Separator />
      <FieldSet className="gap-4">
        <FieldLegend variant="label">{t("notifications.sender")}</FieldLegend>
        <FieldGroup className="grid items-start gap-4 sm:grid-cols-2">
          <FormField id="email-from" label={t("notifications.fromAddress")} error={errors.fromAddress?.message}>
            <Input
              id="email-from"
              type="email"
              autoComplete="off"
              disabled={!editable}
              aria-invalid={errors.fromAddress ? true : undefined}
              {...form.register("fromAddress")}
            />
          </FormField>
          <FormField id="email-from-name" label={t("notifications.fromName")} optional>
            <Input id="email-from-name" autoComplete="off" disabled={!editable} {...form.register("fromName")} />
          </FormField>
        </FieldGroup>
      </FieldSet>
      {editable && (
        <FormFooter
          operation="kagi.saveEmailProvider"
          dirty={form.formState.isDirty}
          pending={save.isPending}
          onDiscard={() => form.reset()}
        >
          {provider && <TestMessageDialog channel="email" />}
          {provider && (
            <ConfirmAction
              destructive
              variant="ghost"
              icon={<RiDeleteBinLine />}
              label={t("notifications.emailDelete")}
              title={t("notifications.emailDeleteTitle")}
              description={t("notifications.emailDeleteHint")}
              onConfirm={remove}
            />
          )}
        </FormFooter>
      )}
    </form>
  );
}

function SmsProviderPart() {
  const {t} = useTranslation("settings");
  const {data, error, isPending, refetch} = useQuery(smsProviderQuery);
  return (
    <ProviderCard
      title={t("notifications.sms")}
      description={t("notifications.smsHint")}
      state={data !== undefined && <ProviderState updatedAt={data?.updated_at} />}
    >
      {error ? (
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <Skeleton className="h-72 w-full" />
      ) : (
        <SmsForm key={data?.updated_at ?? "none"} provider={data} />
      )}
    </ProviderCard>
  );
}

const smsMethods = ["POST", "PUT", "GET"] as const satisfies readonly SmsProvider["method"][];
const contentTypes = ["application/json", "application/x-www-form-urlencoded", "text/plain"] as const;

function buildSmsSchema(t: TFunction<"settings">) {
  return z.object({
    endpoint: z.string().refine((url) => /^https?:\/\/\S+$/.test(url.trim()), t("notifications.invalidUrl")),
    method: z.enum(smsMethods),
    contentType: z.enum(contentTypes),
    authHeaderName: z.string(),
    authHeaderValue: z.string(),
    messageTemplate: z.string().superRefine((message, context) => {
      if (!message.trim()) context.addIssue({code: "custom", message: t("notifications.required")});
      else if (!message.includes("%s")) context.addIssue({code: "custom", message: t("notifications.missingCode")});
    }),
    bodyTemplate: z.string(),
  });
}

type SmsDraft = z.infer<ReturnType<typeof buildSmsSchema>>;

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

function SmsForm({provider}: {provider: SmsProvider | null}) {
  const {t} = useTranslation("settings");
  const me = useMe();
  const queryClient = useQueryClient();
  const editable = canCall(me, "kagi.saveSmsProvider");
  const form = useForm<SmsDraft>({resolver: zodResolver(buildSmsSchema(t)), defaultValues: readSmsDraft(provider)});
  const errors = form.formState.errors;
  const save = useMutation({
    mutationFn: (draft: SmsDraft) =>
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
      className="flex flex-col gap-6"
      noValidate
      onSubmit={(event) => void form.handleSubmit((draft) => save.mutate(draft))(event)}
    >
      <ProblemAlert error={save.error} />
      <FieldSet className="gap-4">
        <FieldLegend variant="label">{t("notifications.gateway")}</FieldLegend>
        <FieldGroup className="grid items-start gap-4 sm:grid-cols-[3fr_1fr]">
          <FormField
            id="sms-endpoint"
            label={t("notifications.endpoint")}
            description={t("notifications.endpointHint")}
            error={errors.endpoint?.message}
          >
            <Input
              id="sms-endpoint"
              autoComplete="off"
              className="font-mono"
              placeholder="https://"
              disabled={!editable}
              aria-invalid={errors.endpoint ? true : undefined}
              {...form.register("endpoint")}
            />
          </FormField>
          <FormField id="sms-method" label={t("notifications.method")}>
            <Controller
              control={form.control}
              name="method"
              render={({field}) => (
                <Select
                  items={smsMethods.map((method) => ({value: method, label: method}))}
                  value={field.value}
                  disabled={!editable}
                  onValueChange={(value) => field.onChange(smsMethods.find((method) => method === value) ?? "POST")}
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
              )}
            />
          </FormField>
        </FieldGroup>
        <FieldGroup className="grid items-start gap-4 sm:grid-cols-3">
          <FormField id="sms-content-type" label={t("notifications.contentType")}>
            <Controller
              control={form.control}
              name="contentType"
              render={({field}) => (
                <Select
                  items={contentTypes.map((type) => ({value: type, label: type}))}
                  value={field.value}
                  disabled={!editable}
                  onValueChange={(value) =>
                    field.onChange(contentTypes.find((type) => type === value) ?? "application/json")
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
              )}
            />
          </FormField>
          <FormField id="sms-auth-name" label={t("notifications.authHeaderName")} optional>
            <Input
              id="sms-auth-name"
              autoComplete="off"
              className="font-mono"
              placeholder="Authorization"
              disabled={!editable}
              {...form.register("authHeaderName")}
            />
          </FormField>
          <FormField
            id="sms-auth-value"
            label={t("notifications.authHeaderValue")}
            optional
            description={
              provider?.auth_header_name ? t("notifications.secretKept") : t("notifications.secretWriteOnly")
            }
          >
            <Input
              id="sms-auth-value"
              type="password"
              autoComplete="new-password"
              disabled={!editable}
              {...form.register("authHeaderValue")}
            />
          </FormField>
        </FieldGroup>
      </FieldSet>
      <Separator />
      <FieldSet className="gap-4">
        <FieldLegend variant="label">{t("notifications.content")}</FieldLegend>
        <FieldGroup className="gap-4">
          <FormField
            id="sms-message"
            label={t("notifications.messageTemplate")}
            description={t("notifications.messageTemplateHint")}
            error={errors.messageTemplate?.message}
          >
            <Input
              id="sms-message"
              autoComplete="off"
              disabled={!editable}
              aria-invalid={errors.messageTemplate ? true : undefined}
              {...form.register("messageTemplate")}
            />
          </FormField>
          <FormField
            id="sms-body"
            label={t("notifications.bodyTemplate")}
            optional
            description={t("notifications.bodyTemplateHint")}
          >
            <Textarea
              id="sms-body"
              rows={4}
              className="font-mono text-[13px]"
              disabled={!editable}
              {...form.register("bodyTemplate")}
            />
          </FormField>
        </FieldGroup>
      </FieldSet>
      {editable && (
        <FormFooter
          operation="kagi.saveSmsProvider"
          dirty={form.formState.isDirty}
          pending={save.isPending}
          onDiscard={() => form.reset()}
        >
          {provider && <TestMessageDialog channel="sms" />}
          {provider && (
            <ConfirmAction
              destructive
              variant="ghost"
              icon={<RiDeleteBinLine />}
              label={t("notifications.smsDelete")}
              title={t("notifications.smsDeleteTitle")}
              description={t("notifications.smsDeleteHint")}
              onConfirm={remove}
            />
          )}
        </FormFooter>
      )}
    </form>
  );
}

function buildTestSchema(t: TFunction<"settings">, channel: MessagingChannel) {
  return z.object({
    to: z
      .string()
      .refine(
        (to) => (channel === "email" ? emailPattern : /^\+[1-9]\d{6,14}$/).test(to.trim()),
        channel === "email" ? t("notifications.invalidEmail") : t("notifications.invalidPhone"),
      ),
  });
}

type TestDraft = z.infer<ReturnType<typeof buildTestSchema>>;

// TestMessageDialog sends one message through the saved provider, to see it arrive before people depend on it.
function TestMessageDialog({channel}: {channel: MessagingChannel}) {
  const {t} = useTranslation("settings");
  const me = useMe();
  const [open, setOpen] = useState(false);
  const form = useForm<TestDraft>({
    resolver: zodResolver(buildTestSchema(t, channel)),
    defaultValues: {to: channel === "email" ? me.user.email : ""},
  });
  const error = form.formState.errors.to?.message;
  const send = useMutation({
    mutationFn: (to: string) =>
      channel === "email"
        ? sendCommand(kagi.POST("/v1/messaging/email/test", {body: {to}}))
        : sendCommand(kagi.POST("/v1/messaging/sms/test", {body: {to}})),
    onSuccess: (_, to) => {
      setOpen(false);
      toast.success(t("notifications.testSent", {to}));
    },
  });
  const id = `test-${channel}-to`;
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
      onSubmit={(event) => void form.handleSubmit(({to}) => send.mutate(to.trim()))(event)}
    >
      <FormField
        id={id}
        label={channel === "email" ? t("notifications.testTo") : t("notifications.testPhone")}
        description={channel === "sms" ? t("notifications.testPhoneHint") : undefined}
        error={error}
      >
        <Input
          id={id}
          type={channel === "email" ? "email" : "tel"}
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          {...form.register("to")}
        />
      </FormField>
    </FormDialog>
  );
}
