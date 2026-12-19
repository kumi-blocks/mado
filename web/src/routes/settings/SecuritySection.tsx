import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {RiAddLine, RiDeleteBinLine} from "@remixicon/react";
import {toast} from "sonner";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Label} from "@/components/ui/label";
import {Skeleton} from "@/components/ui/skeleton";
import {Switch} from "@/components/ui/switch";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {Tabs, TabsContent, TabsList, TabsTrigger} from "@/components/ui/tabs";
import {ConfirmAction} from "@/components/ConfirmAction";
import {Field} from "@/components/Field";
import {PendingButton} from "@/components/PendingButton";
import {notifyProblem, ProblemAlert} from "@/components/ProblemAlert";
import {StepUpNotice} from "@/components/StepUpNotice";
import {Section} from "@/components/data/Section";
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
import {DomainsPanel} from "./DomainsPanel";
import {ProvidersPanel} from "./ProvidersPanel";
import {SignInPolicyPanel} from "./SignInPolicyPanel";

// SecuritySection is Settings > Security: the tenant's second factor, its IP allowlist, its password policy, its
// single sign-on with its email domains and whether SSO is required, each tab shown with its read operation and editable with its write one (ADR 32, point 5).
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
    <Section framed title={t("mfa.title")} description={t("mfa.description")}>
      <div className="grid gap-4">
        <div className="flex items-center gap-3">
          <Switch id="mfa-required" checked={required} disabled aria-readonly />
          <Label htmlFor="mfa-required">{required ? t("mfa.on") : t("mfa.off")}</Label>
        </div>
        {locked && (
          <Alert>
            <AlertDescription>{t("mfa.platformLocked")}</AlertDescription>
          </Alert>
        )}
        {editable && (
          <div className="flex flex-col items-start gap-3 border-t pt-4">
            <StepUpNotice operation="kagi.updateMfaPolicy" />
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
        )}
      </div>
    </Section>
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
    <div className="grid gap-6">
      <p className="text-sm text-muted-foreground">
        {t("allowlist.description")}{" "}
        <span className="text-foreground">
          {t("allowlist.youAreAt")} <code className="font-mono text-[13px]">{own}</code>
        </span>
      </p>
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
        <div className="flex flex-col items-start gap-3 border-t pt-4">
          <StepUpNotice operation="kagi.replaceIpAllowlist" />
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setLists(before)}>
              {t("allowlist.discard")}
            </Button>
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

function AllowlistKeyEditor({listKey, entries, editable, ownAddress, onChange}: AllowlistKeyEditorProps) {
  const {t} = useTranslation("settings");
  const [cidr, setCidr] = useState("");
  const [label, setLabel] = useState("");
  const [problem, setProblem] = useState("");
  const add = (entry: AllowlistEntry) => {
    const checked = checkCIDR(entry.cidr);
    if (checked) {
      setProblem(t(`allowlist.${checked}`));
      return;
    }
    if (entries.some((e) => e.cidr === entry.cidr)) {
      setProblem(t("allowlist.duplicate"));
      return;
    }
    onChange([...entries, entry]);
    setCidr("");
    setLabel("");
    setProblem("");
  };
  const own = buildOwnCIDR(ownAddress);

  return (
    <section aria-label={t(`allowlist.keys.${listKey}`)} className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[15px] font-semibold">{t(`allowlist.keys.${listKey}`)}</h3>
          <p className="text-sm text-muted-foreground">{t(`allowlist.hints.${listKey}`)}</p>
        </div>
        {entries.length === 0 ? (
          <StatusBadge tone="neutral">{t("allowlist.open")}</StatusBadge>
        ) : (
          <StatusBadge tone="info">{t("allowlist.restricted", {count: entries.length})}</StatusBadge>
        )}
      </div>
      <div className="overflow-hidden rounded-lg border bg-card">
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
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-start">
          <Field id={`${listKey}-cidr`} label={t("allowlist.cidr")} error={problem || undefined}>
            <Input
              id={`${listKey}-cidr`}
              value={cidr}
              placeholder="198.51.100.0/24"
              className="font-mono"
              onChange={(e) => setCidr(e.target.value)}
            />
          </Field>
          <Field id={`${listKey}-label`} label={t("allowlist.label")}>
            <Input id={`${listKey}-label`} value={label} onChange={(e) => setLabel(e.target.value)} />
          </Field>
          <Button
            variant="outline"
            className="sm:mt-6"
            onClick={() => add({cidr: cidr.trim(), label: label.trim() || undefined})}
          >
            <RiAddLine />
            {t("allowlist.add")}
          </Button>
          {own && !entries.some((e) => e.cidr === own) && (
            <Button
              variant="link"
              className="h-auto justify-start px-0 sm:col-span-3"
              onClick={() => add({cidr: own, label: t("allowlist.myAddress")})}
            >
              {t("allowlist.addMine", {address: ownAddress})}
            </Button>
          )}
        </div>
      )}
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
  return (
    <div className="grid gap-8">
      <PasswordPolicyForm
        key={JSON.stringify(policy.data)}
        policy={policy.data}
        editable={editable}
        pending={savePolicy.isPending}
        error={savePolicy.error}
        onSave={(body) => savePolicy.mutate(body)}
      />
      {recovery.data && (
        <Section framed title={t("password.recovery")} description={t("password.recoveryHint")}>
          <div className="flex items-center gap-3">
            <Switch
              id="password-recovery"
              checked={recovery.data.enabled}
              disabled={!canCall(me, "kagi.updatePasswordRecovery") || saveRecovery.isPending}
              onCheckedChange={(on) => saveRecovery.mutate(on)}
            />
            <Label htmlFor="password-recovery">
              {recovery.data.enabled ? t("password.recoveryOn") : t("password.recoveryOff")}
            </Label>
          </div>
        </Section>
      )}
    </div>
  );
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
  const {t: tc} = useTranslation();
  const [draft, setDraft] = useState(policy);
  const flags = ["require_mixed_case_and_digit", "require_special", "forbid_repeated_characters"] as const;
  return (
    <Section framed title={t("password.title")} description={t("password.description")}>
      <div className="grid gap-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="min-length" label={t("password.minLength")} hint={t("password.minLengthHint")}>
            <Input
              id="min-length"
              type="number"
              min={8}
              value={draft.min_length}
              disabled={!editable}
              onChange={(e) => setDraft({...draft, min_length: Number(e.target.value)})}
            />
          </Field>
          <Field id="max-age" label={t("password.maxAgeDays")} hint={t("password.maxAgeHint")}>
            <Input
              id="max-age"
              type="number"
              min={0}
              value={draft.max_age_days}
              disabled={!editable}
              onChange={(e) => setDraft({...draft, max_age_days: Number(e.target.value)})}
            />
          </Field>
        </div>
        <fieldset className="grid gap-3">
          <legend className="mb-2 text-[13px] font-medium">{t("password.mustHave")}</legend>
          {flags.map((flag) => (
            <div key={flag} className="flex items-center gap-3">
              <Switch
                id={flag}
                checked={draft[flag]}
                disabled={!editable}
                onCheckedChange={(on) => setDraft({...draft, [flag]: on})}
              />
              <Label htmlFor={flag} className="font-normal">
                {t(`password.${flag}`)}
              </Label>
            </div>
          ))}
        </fieldset>
        <ProblemAlert error={error} />
        {editable && (
          <div className="flex flex-col items-start gap-3 border-t pt-4">
            <StepUpNotice operation="kagi.updatePasswordPolicy" />
            <PendingButton pending={pending} onClick={() => onSave(draft)}>
              {tc("actions.save")}
            </PendingButton>
          </div>
        )}
      </div>
    </Section>
  );
}
