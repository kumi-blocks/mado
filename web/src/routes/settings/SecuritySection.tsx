import {useId, useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Controller, useForm} from "react-hook-form";
import {zodResolver} from "@hookform/resolvers/zod";
import {z} from "zod";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiAddLine, RiDeleteBinLine, RiMapPinUserLine} from "@remixicon/react";
import {toast} from "sonner";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
import {Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle} from "@/components/ui/card";
import {FieldGroup, FieldLegend, FieldSeparator, FieldSet} from "@/components/ui/field";
import {Input} from "@/components/ui/input";
import {Separator} from "@/components/ui/separator";
import {Skeleton} from "@/components/ui/skeleton";
import {Switch} from "@/components/ui/switch";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {Tabs, TabsContent, TabsList, TabsTrigger} from "@/components/ui/tabs";
import {ConfirmAction} from "@/components/ConfirmAction";
import {PendingButton} from "@/components/PendingButton";
import {notifyProblem, ProblemAlert} from "@/components/ProblemAlert";
import {StepUpNotice} from "@/components/StepUpNotice";
import {StatusBadge} from "@/components/data/StatusBadge";
import {SettingsHeading} from "@/components/layout/SettingsHeading";
import {kagi} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, meQuery, useMe} from "@/api/session";
import {admits, buildOwnCIDR, checkCIDR} from "@/lib/cidr";
import {
  type AllowlistByKey,
  type AllowlistEntry,
  type AllowlistKey,
  type IpAllowlist,
  joinAllowlist,
  splitAllowlist,
  type PasswordPolicy,
  ipAllowlistQuery,
  passwordPolicyQuery,
  passwordRecoveryQuery,
  mfaPolicyQuery,
} from "./queries";
import {ConnectionsPanel} from "./ConnectionsPanel";
import {DomainsPanel} from "./DomainsPanel";
import {ProvidersPanel} from "./ProvidersPanel";
import {RecoveryPanel} from "./RecoveryPanel";
import {SignInPolicyPanel} from "./SignInPolicyPanel";
import {FormField, FormFooter, SwitchField} from "./FormParts";

// SecuritySection is Settings > Security: the tenant's second factor, its IP allowlist, its password policy, its
// single sign-on with its email domains and whether SSO is required, the services of Kumi connected to it and who
// recovers it, each tab shown with its read operation and editable with its write one (ADR 32, point 5).
export function SecuritySection() {
  const {t} = useTranslation("settings");
  const me = useMe();
  const tabs = [
    {key: "mfa", operation: "kagi.getMfaPolicy", content: <SecondFactorPanel />},
    {key: "allowlist", operation: "kagi.getIpAllowlist", content: <AllowlistPanel />},
    {key: "password", operation: "kagi.getPasswordPolicy", content: <PasswordPanel />},
    {key: "sso", operation: "kagi.listIdentityProviders", content: <ProvidersPanel />},
    {key: "domains", operation: "kagi.listIdentityDomains", content: <DomainsPanel />},
    {key: "policy", operation: "kagi.getSignInPolicy", content: <SignInPolicyPanel />},
    {key: "connections", operation: "kagi.listConnections", content: <ConnectionsPanel />},
    {key: "recovery", operation: "kagi.getRecovery", content: <RecoveryPanel />},
  ].filter((tab) => canCall(me, tab.operation));
  return (
    <>
      <SettingsHeading title={t("security.title")} description={t("security.subtitle")} />
      {tabs.length > 0 && (
        <Tabs defaultValue={tabs[0].key}>
          <TabsList variant="line" className="mb-2 w-full justify-start overflow-x-auto overflow-y-hidden border-b">
            {tabs.map((tab) => (
              <TabsTrigger key={tab.key} value={tab.key} className="flex-none">
                {t(`security.tabs.${tab.key}`)}
              </TabsTrigger>
            ))}
          </TabsList>
          {tabs.map((tab) => (
            <TabsContent key={tab.key} value={tab.key} className="pt-4">
              {tab.content}
            </TabsContent>
          ))}
        </Tabs>
      )}
    </>
  );
}

// SecondFactorPanel turns the tenant's second factor on or off. Off, no sign-in asks for a code and no action asks
// for a step-up, money included; turning it off asks for the second factor of who does it while it still holds. The
// platform tenant always keeps it (ADR 32, the change of 2026-12-18).
function SecondFactorPanel() {
  const {t} = useTranslation("settings");
  const me = useMe();
  const queryClient = useQueryClient();
  const {data, error, isPending, refetch} = useQuery(mfaPolicyQuery);
  const locked = me.area === "platform";
  const editable = !locked && canCall(me, "kagi.updateMfaPolicy");
  const save = async (mfa: "required" | "optional") => {
    const updated = await readData(kagi.PUT("/v1/mfa-policy", {body: {mfa}}));
    queryClient.setQueryData(mfaPolicyQuery.queryKey, updated);
    await queryClient.invalidateQueries({queryKey: meQuery.queryKey});
    toast.success(updated.mfa === "optional" ? t("mfa.turnedOff") : t("mfa.turnedOn"));
  };

  if (isPending) return <Skeleton className="h-32 w-full" />;
  if (error) return <ProblemAlert error={error} onRetry={() => void refetch()} />;
  const required = data.mfa !== "optional";
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("mfa.title")}</CardTitle>
        <CardDescription className="max-w-prose">{t("mfa.description")}</CardDescription>
        <CardAction>
          <StatusBadge tone={required ? "success" : "warning"}>{required ? t("mfa.on") : t("mfa.off")}</StatusBadge>
        </CardAction>
      </CardHeader>
      {(locked || editable) && (
        <CardContent className="flex flex-col gap-4">
          {locked && (
            <Alert>
              <AlertDescription>{t("mfa.platformLocked")}</AlertDescription>
            </Alert>
          )}
          {editable && (
            <>
              <Separator />
              <StepUpNotice operation="kagi.updateMfaPolicy" />
              <div>
                {required ? (
                  <ConfirmAction
                    key="off"
                    destructive
                    label={t("mfa.turnOff")}
                    title={t("mfa.turnOffTitle")}
                    description={t("mfa.turnOffWarning")}
                    onConfirm={() => save("optional")}
                  />
                ) : (
                  <ConfirmAction
                    key="on"
                    label={t("mfa.turnOn")}
                    title={t("mfa.turnOnTitle")}
                    description={t("mfa.turnOnNote")}
                    onConfirm={() => save("required")}
                  />
                )}
              </div>
            </>
          )}
        </CardContent>
      )}
    </Card>
  );
}

// AllowlistPanel edits the two keys of the list: console, for people, and api, for apps. The editor's own address
// stays admitted: the console refuses to save a console list without it, the first entry and every change of the
// api key ask to confirm, and there is no exemption for the admin (ADR 32, point 5).
function AllowlistPanel() {
  const {data, error, isPending, refetch} = useQuery(ipAllowlistQuery);
  if (isPending) return <Skeleton className="h-40 w-full" />;
  if (error) return <ProblemAlert error={error} onRetry={() => void refetch()} />;
  return <AllowlistEditor key={JSON.stringify(data)} saved={data} />;
}

function AllowlistEditor({saved}: {saved: IpAllowlist}) {
  const {t} = useTranslation("settings");
  const {t: tc} = useTranslation();
  const me = useMe();
  const queryClient = useQueryClient();
  const editable = canCall(me, "kagi.replaceIpAllowlist");
  const before = splitAllowlist(saved);
  const [lists, setLists] = useState<AllowlistByKey>(before);
  const own = me.client_ip;
  const consoleCIDRs = lists.console.map((entry) => entry.cidr);
  const locksOut = !admits(consoleCIDRs, own);
  const firstEntry = before.console.length === 0 && lists.console.length > 0;
  const apiChanged = JSON.stringify(before.api) !== JSON.stringify(lists.api);
  const changed = JSON.stringify(before) !== JSON.stringify(lists);
  const save = useMutation({
    mutationFn: () => readData(kagi.PUT("/v1/ip-allowlist", {body: joinAllowlist(lists)})),
    onSuccess: (updated) => {
      queryClient.setQueryData(ipAllowlistQuery.queryKey, updated);
      toast.success(t("allowlist.saved"));
    },
  });
  const confirmations = [
    firstEntry ? t("allowlist.confirmFirst") : "",
    apiChanged ? t("allowlist.confirmApi") : "",
  ].filter(Boolean);

  return (
    <div className="flex flex-col gap-6">
      <Alert>
        <RiMapPinUserLine />
        <AlertDescription>
          {t("allowlist.description")}
          {own && (
            <span className="text-foreground">
              {" "}
              {t("allowlist.youAreAt")} <code className="font-mono text-[13px]">{own}</code>
            </span>
          )}
        </AlertDescription>
      </Alert>
      {(["console", "api"] as const).map((key) => (
        <AllowlistKeyEditor
          key={key}
          listKey={key}
          entries={lists[key]}
          editable={editable}
          ownAddress={key === "console" ? own : ""}
          onChange={(entries) => setLists((current) => ({...current, [key]: entries}))}
        />
      ))}
      {locksOut && (
        <Alert variant="destructive">
          <AlertTitle>{t("allowlist.locksOut", {address: own})}</AlertTitle>
        </Alert>
      )}
      <ProblemAlert error={save.error} />
      {editable && changed && (
        <div className="flex flex-col gap-3">
          <StepUpNotice operation="kagi.replaceIpAllowlist" />
          <div className="flex flex-wrap gap-2">
            {confirmations.length > 0 && !locksOut ? (
              <ConfirmAction
                variant="default"
                label={tc("actions.save")}
                title={t("allowlist.confirmTitle")}
                description={confirmations.join(" ")}
                onConfirm={() => save.mutateAsync()}
              />
            ) : (
              <PendingButton pending={save.isPending} disabled={locksOut} onClick={() => save.mutate()}>
                {tc("actions.save")}
              </PendingButton>
            )}
            <Button variant="ghost" onClick={() => setLists(before)}>
              {t("allowlist.discard")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

interface AllowlistKeyEditorProps {
  listKey: AllowlistKey;
  entries: AllowlistEntry[];
  editable: boolean;
  ownAddress: string;
  onChange: (entries: AllowlistEntry[]) => void;
}

// readRangeProblem is why a range cannot join the list, in the console's words, or "" when it can.
function readRangeProblem(t: TFunction<"settings">, cidr: string, entries: AllowlistEntry[]): string {
  const checked = checkCIDR(cidr);
  if (checked) return t(`allowlist.${checked}`);
  if (entries.some((e) => e.cidr === cidr)) return t("allowlist.duplicate");
  return "";
}

function buildRangeSchema(t: TFunction<"settings">, entries: AllowlistEntry[]) {
  return z.object({
    cidr: z.string().superRefine((cidr, context) => {
      const problem = readRangeProblem(t, cidr.trim(), entries);
      if (problem) context.addIssue({code: "custom", message: problem});
    }),
    label: z.string(),
  });
}

type RangeDraft = z.infer<ReturnType<typeof buildRangeSchema>>;

function AllowlistKeyEditor({listKey, entries, editable, ownAddress, onChange}: AllowlistKeyEditorProps) {
  const {t} = useTranslation("settings");
  const titleId = useId();
  const form = useForm<RangeDraft>({
    resolver: zodResolver(buildRangeSchema(t, entries)),
    defaultValues: {cidr: "", label: ""},
  });
  const add = (entry: AllowlistEntry) => {
    onChange([...entries, entry]);
    form.reset();
  };
  const own = buildOwnCIDR(ownAddress);
  const error = form.formState.errors.cidr?.message;
  const cidrId = `${listKey}-cidr`;

  return (
    <section aria-labelledby={titleId}>
      <Card>
        <CardHeader>
          <CardTitle id={titleId}>{t(`allowlist.keys.${listKey}`)}</CardTitle>
          <CardDescription>{t(`allowlist.hints.${listKey}`)}</CardDescription>
          <CardAction>
            {entries.length === 0 ? (
              <StatusBadge tone="neutral">{t("allowlist.open")}</StatusBadge>
            ) : (
              <StatusBadge tone="info">{t("allowlist.restricted", {count: entries.length})}</StatusBadge>
            )}
          </CardAction>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="overflow-hidden rounded-lg border">
            <Table>
              <TableHeader className="bg-muted/60">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="h-8 px-3 text-xs text-muted-foreground">{t("allowlist.cidr")}</TableHead>
                  <TableHead className="h-8 px-3 text-xs text-muted-foreground">{t("allowlist.label")}</TableHead>
                  <TableHead className="h-8 w-12 px-3">
                    <span className="sr-only">{t("allowlist.actions")}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {entries.map((entry) => (
                  <TableRow key={entry.cidr}>
                    <TableCell className="h-9 px-3 font-mono text-[13px]">{entry.cidr}</TableCell>
                    <TableCell className="h-9 px-3 text-sm">{entry.label}</TableCell>
                    <TableCell className="h-9 px-3 text-right">
                      {editable && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t("allowlist.remove", {cidr: entry.cidr})}
                          onClick={() => onChange(entries.filter((e) => e.cidr !== entry.cidr))}
                        >
                          <RiDeleteBinLine />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
                {entries.length === 0 && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={3} className="h-12 px-3 text-center text-sm text-muted-foreground">
                      {t("allowlist.empty")}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
          {editable && (
            <form
              noValidate
              className="flex flex-col gap-2"
              onSubmit={(event) => {
                event.stopPropagation();
                void form.handleSubmit(({cidr, label}) => add({cidr: cidr.trim(), label: label.trim() || undefined}))(
                  event,
                );
              }}
            >
              <FieldGroup className="grid items-start gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                <FormField id={cidrId} label={t("allowlist.cidr")} error={error}>
                  <Input
                    id={cidrId}
                    placeholder="198.51.100.0/24"
                    className="font-mono"
                    aria-invalid={error ? true : undefined}
                    {...form.register("cidr")}
                  />
                </FormField>
                <FormField id={`${listKey}-label`} label={t("allowlist.label")}>
                  <Input id={`${listKey}-label`} {...form.register("label")} />
                </FormField>
                <Button type="submit" variant="outline" className="sm:mt-6">
                  <RiAddLine data-icon="inline-start" />
                  {t("allowlist.add")}
                </Button>
              </FieldGroup>
              {own && !entries.some((e) => e.cidr === own) && (
                <Button
                  type="button"
                  variant="link"
                  className="h-auto w-fit px-0"
                  onClick={() => add({cidr: own, label: t("allowlist.myAddress")})}
                >
                  {t("allowlist.addMine", {address: ownAddress})}
                </Button>
              )}
            </form>
          )}
        </CardContent>
      </Card>
    </section>
  );
}

// PasswordPanel is the password policy and the password recovery, with the APIs Kagi already has.
function PasswordPanel() {
  const {t} = useTranslation("settings");
  const {t: tc} = useTranslation();
  const me = useMe();
  const queryClient = useQueryClient();
  const policy = useQuery(passwordPolicyQuery);
  const recovery = useQuery(passwordRecoveryQuery);
  const editable = canCall(me, "kagi.updatePasswordPolicy");
  const savePolicy = useMutation({
    mutationFn: (body: PasswordPolicy) => readData(kagi.PUT("/v1/password-policy", {body})),
    onSuccess: (updated) => {
      queryClient.setQueryData(passwordPolicyQuery.queryKey, updated);
      toast.success(t("password.saved"));
    },
  });
  const saveRecovery = useMutation({
    mutationFn: (enabled: boolean) => readData(kagi.PUT("/v1/password-recovery", {body: {enabled}})),
    onSuccess: (updated) => {
      queryClient.setQueryData(passwordRecoveryQuery.queryKey, updated);
      toast.success(t("password.recoverySaved"));
    },
    onError: (failure) => notifyProblem(failure, tc),
  });

  if (policy.isPending) return <Skeleton className="h-40 w-full" />;
  if (policy.error) return <ProblemAlert error={policy.error} onRetry={() => void policy.refetch()} />;
  const recoveryEditable = canCall(me, "kagi.updatePasswordRecovery");
  return (
    <div className="flex flex-col gap-6">
      <PasswordPolicyForm
        key={JSON.stringify(policy.data)}
        policy={policy.data}
        editable={editable}
        pending={savePolicy.isPending}
        error={savePolicy.error}
        onSave={(body) => savePolicy.mutate(body)}
      />
      {recovery.data && (
        <Card>
          <CardContent>
            <SwitchField
              id="password-recovery"
              label={t("password.recovery")}
              description={t("password.recoveryHint")}
              disabled={!recoveryEditable}
            >
              <Switch
                id="password-recovery"
                checked={recovery.data.enabled}
                disabled={!recoveryEditable || saveRecovery.isPending}
                onCheckedChange={(on) => saveRecovery.mutate(on)}
              />
            </SwitchField>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

const flags = ["require_mixed_case_and_digit", "require_special", "forbid_repeated_characters"] as const;

function buildPolicySchema(t: TFunction<"settings">) {
  const whole = z.number({error: t("notifications.required")}).int();
  return z.object({
    min_length: whole,
    max_age_days: whole,
    require_mixed_case_and_digit: z.boolean(),
    require_special: z.boolean(),
    forbid_repeated_characters: z.boolean(),
  });
}

function PasswordPolicyForm({
  policy,
  editable,
  pending,
  error,
  onSave,
}: {
  policy: PasswordPolicy;
  editable: boolean;
  pending: boolean;
  error: unknown;
  onSave: (body: PasswordPolicy) => void;
}) {
  const {t} = useTranslation("settings");
  const form = useForm<PasswordPolicy>({resolver: zodResolver(buildPolicySchema(t)), defaultValues: policy});
  const errors = form.formState.errors;
  return (
    <form noValidate onSubmit={(event) => void form.handleSubmit((body) => onSave({...policy, ...body}))(event)}>
      <Card>
        <CardHeader>
          <CardTitle>{t("password.title")}</CardTitle>
          <CardDescription>{t("password.description")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          <FieldGroup className="grid items-start gap-4 sm:grid-cols-2">
            <FormField
              id="min-length"
              label={t("password.minLength")}
              description={t("password.minLengthHint")}
              error={errors.min_length?.message}
            >
              <Input
                id="min-length"
                type="number"
                inputMode="numeric"
                className="tabular-nums"
                min={8}
                disabled={!editable}
                aria-invalid={errors.min_length ? true : undefined}
                {...form.register("min_length", {valueAsNumber: true})}
              />
            </FormField>
            <FormField
              id="max-age"
              label={t("password.maxAgeDays")}
              description={t("password.maxAgeHint")}
              error={errors.max_age_days?.message}
            >
              <Input
                id="max-age"
                type="number"
                inputMode="numeric"
                className="tabular-nums"
                min={0}
                disabled={!editable}
                aria-invalid={errors.max_age_days ? true : undefined}
                {...form.register("max_age_days", {valueAsNumber: true})}
              />
            </FormField>
          </FieldGroup>
          <FieldSet className="gap-4">
            <FieldLegend variant="label">{t("password.mustHave")}</FieldLegend>
            <FieldGroup className="gap-4">
              {flags.map((flag, index) => (
                <div key={flag} className="flex flex-col gap-4">
                  {index > 0 && <FieldSeparator />}
                  <Controller
                    control={form.control}
                    name={flag}
                    render={({field}) => (
                      <SwitchField id={flag} label={t(`password.${flag}`)} disabled={!editable}>
                        <Switch id={flag} checked={field.value} disabled={!editable} onCheckedChange={field.onChange} />
                      </SwitchField>
                    )}
                  />
                </div>
              ))}
            </FieldGroup>
          </FieldSet>
          <ProblemAlert error={error} />
          {editable && (
            <FormFooter
              operation="kagi.updatePasswordPolicy"
              dirty={form.formState.isDirty}
              pending={pending}
              onDiscard={() => form.reset()}
            />
          )}
        </CardContent>
      </Card>
    </form>
  );
}
