import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {Plus, Trash2} from "lucide-react";
import {toast} from "sonner";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
import {Card, CardContent, CardDescription, CardHeader, CardTitle} from "@/components/ui/card";
import {Input} from "@/components/ui/input";
import {Label} from "@/components/ui/label";
import {Skeleton} from "@/components/ui/skeleton";
import {Switch} from "@/components/ui/switch";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {Tabs, TabsContent, TabsList, TabsTrigger} from "@/components/ui/tabs";
import {PageHeader} from "@/components/layout/Shell";
import {ConfirmAction} from "@/components/ConfirmAction";
import {Field} from "@/components/Field";
import {PendingButton} from "@/components/PendingButton";
import {notifyProblem, ProblemAlert} from "@/components/ProblemAlert";
import {StepUpNotice} from "@/components/StepUpNotice";
import {kagi} from "@/api/client";
import {type AllowlistEntry, type IpAllowlist, kagiPending, pendingOperations} from "@/api/pending";
import {readData} from "@/api/problem";
import {canCall, meQuery, useMe} from "@/api/session";
import {admits, buildOwnCIDR, checkCIDR} from "@/lib/cidr";
import {
  type PasswordPolicy,
  ipAllowlistQuery,
  passwordPolicyQuery,
  passwordRecoveryQuery,
  mfaPolicyQuery,
} from "./queries";
import {ProvidersCard} from "./ProvidersCard";

// SecurityPage is Access Manager > Security: the tenant's second factor, its IP allowlist, its password policy and
// its single sign-on, each card shown with its read operation and editable with its write one (ADR 32, point 5).
export function SecurityPage() {
  const {t} = useTranslation("settings");
  const me = useMe();
  const tabs = [
    {key: "mfa", operation: "kagi.getMfaPolicy", content: <SecondFactorCard />},
    {key: "allowlist", operation: pendingOperations.getIpAllowlist, content: <AllowlistCard />},
    {key: "password", operation: "kagi.getPasswordPolicy", content: <PasswordCard />},
    {key: "sso", operation: "kagi.listIdentityProviders", content: <ProvidersCard />},
  ].filter((tab) => canCall(me, tab.operation));
  return (
    <>
      <PageHeader title={t("security.title")} subtitle={t("security.subtitle")} />
      {tabs.length === 0 ? null : (
        <Tabs defaultValue={tabs[0].key}>
          <TabsList>
            {tabs.map((tab) => (
              <TabsTrigger key={tab.key} value={tab.key}>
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

// SecondFactorCard turns the tenant's second factor on or off. Off, no sign-in asks for a code and no action asks
// for a step-up, money included; turning it off asks for the second factor of who does it while it still holds. The
// platform tenant always keeps it (ADR 32, the change of 2026-12-18).
function SecondFactorCard() {
  const {t} = useTranslation("settings");
  const {t: tc} = useTranslation();
  const me = useMe();
  const queryClient = useQueryClient();
  const {data, error, isPending} = useQuery(mfaPolicyQuery);
  const locked = me.area === "platform";
  const editable = !locked && canCall(me, "kagi.updateMfaPolicy");
  const save = (mfa: "required" | "optional") =>
    readData(kagi.PUT("/v1/mfa-policy", {body: {mfa}})).then(
      async (updated) => {
        queryClient.setQueryData(mfaPolicyQuery.queryKey, updated);
        await queryClient.invalidateQueries({queryKey: meQuery.queryKey});
        toast.success(updated.mfa === "optional" ? t("mfa.turnedOff") : t("mfa.turnedOn"));
      },
      (failure: unknown) => {
        notifyProblem(failure, tc);
        throw failure;
      },
    );

  if (isPending) return <Skeleton className="h-32 w-full" />;
  if (error) return <ProblemAlert error={error} />;
  const required = data.mfa !== "optional";
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("mfa.title")}</CardTitle>
        <CardDescription>{t("mfa.description")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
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
          <div className="flex flex-col items-start gap-3">
            <StepUpNotice operation="kagi.updateMfaPolicy" />
            {required ? (
              <ConfirmAction
                destructive
                label={t("mfa.turnOff")}
                description={t("mfa.turnOffWarning")}
                onConfirm={() => save("optional")}
              />
            ) : (
              <ConfirmAction
                label={t("mfa.turnOn")}
                description={t("mfa.turnOnNote")}
                onConfirm={() => save("required")}
              />
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

type AllowlistKey = "console" | "api";

// AllowlistCard edits the two keys of the list: console, for people, and api, for apps. The editor's own address
// stays admitted: the console refuses to save a console list without it, the first entry and every change of the
// api key ask to confirm, and there is no exemption for the admin (ADR 32, point 5).
function AllowlistCard() {
  const {t} = useTranslation("settings");
  const {data, error, isPending} = useQuery(ipAllowlistQuery);
  if (isPending) return <Skeleton className="h-40 w-full" />;
  if (error) return <ProblemAlert error={error} />;
  return <AllowlistEditor key={JSON.stringify(data)} saved={data} title={t("allowlist.title")} />;
}

function AllowlistEditor({saved, title}: {saved: IpAllowlist; title: string}) {
  const {t} = useTranslation("settings");
  const {t: tc} = useTranslation();
  const me = useMe();
  const queryClient = useQueryClient();
  const editable = canCall(me, pendingOperations.replaceIpAllowlist);
  const [lists, setLists] = useState<Record<AllowlistKey, AllowlistEntry[]>>({
    console: saved.console ?? [],
    api: saved.api ?? [],
  });
  const own = me.client_ip;
  const consoleCIDRs = lists.console.map((entry) => entry.cidr);
  const locksOut = !admits(consoleCIDRs, own);
  const firstEntry = (saved.console ?? []).length === 0 && lists.console.length > 0;
  const apiChanged = JSON.stringify(saved.api ?? []) !== JSON.stringify(lists.api);
  const changed = JSON.stringify({console: saved.console ?? [], api: saved.api ?? []}) !== JSON.stringify(lists);
  const save = useMutation({
    mutationFn: () => readData(kagiPending.PUT("/v1/ip-allowlist", {body: lists})),
    onSuccess: async (updated) => {
      queryClient.setQueryData(ipAllowlistQuery.queryKey, updated);
      toast.success(t("allowlist.saved"));
    },
    onError: (failure) => notifyProblem(failure, tc),
  });
  const confirmations = [
    firstEntry ? t("allowlist.confirmFirst") : "",
    apiChanged ? t("allowlist.confirmApi") : "",
  ].filter(Boolean);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
        <CardDescription>{t("allowlist.description", {address: own})}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6">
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
        {editable && changed && (
          <div className="flex flex-col items-start gap-3">
            <StepUpNotice operation={pendingOperations.replaceIpAllowlist} />
            {confirmations.length > 0 && !locksOut ? (
              <ConfirmAction
                label={tc("actions.save")}
                description={confirmations.join(" ")}
                onConfirm={() => save.mutateAsync()}
              />
            ) : (
              <PendingButton pending={save.isPending} disabled={locksOut} onClick={() => save.mutate()}>
                {tc("actions.save")}
              </PendingButton>
            )}
          </div>
        )}
      </CardContent>
    </Card>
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
    <section aria-label={t(`allowlist.keys.${listKey}`)} className="grid gap-2">
      <h3 className="text-sm font-medium">{t(`allowlist.keys.${listKey}`)}</h3>
      <p className="text-xs text-muted-foreground">{t(`allowlist.hints.${listKey}`)}</p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("allowlist.cidr")}</TableHead>
            <TableHead>{t("allowlist.label")}</TableHead>
            <TableHead className="w-12" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {entries.map((entry) => (
            <TableRow key={entry.cidr}>
              <TableCell className="font-mono text-xs">{entry.cidr}</TableCell>
              <TableCell className="text-sm">{entry.label}</TableCell>
              <TableCell>
                {editable && (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("allowlist.remove", {cidr: entry.cidr})}
                    onClick={() => onChange(entries.filter((e) => e.cidr !== entry.cidr))}
                  >
                    <Trash2 />
                  </Button>
                )}
              </TableCell>
            </TableRow>
          ))}
          {entries.length === 0 && (
            <TableRow>
              <TableCell colSpan={3} className="text-center text-sm text-muted-foreground">
                {t("allowlist.empty")}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
      {editable && (
        <div className="flex flex-wrap items-end gap-2">
          <Field id={`${listKey}-cidr`} label={t("allowlist.cidr")} error={problem || undefined}>
            <Input
              id={`${listKey}-cidr`}
              value={cidr}
              placeholder="198.51.100.0/24"
              onChange={(e) => setCidr(e.target.value)}
            />
          </Field>
          <Field id={`${listKey}-label`} label={t("allowlist.label")}>
            <Input id={`${listKey}-label`} value={label} onChange={(e) => setLabel(e.target.value)} />
          </Field>
          <Button variant="outline" onClick={() => add({cidr: cidr.trim(), label: label.trim() || undefined})}>
            <Plus />
            {t("allowlist.add")}
          </Button>
          {own && !entries.some((e) => e.cidr === own) && (
            <Button variant="outline" onClick={() => add({cidr: own, label: t("allowlist.myAddress")})}>
              {t("allowlist.addMine", {address: ownAddress})}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

// PasswordCard is the password policy and the password recovery, with the APIs Kagi already has.
function PasswordCard() {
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
    onError: (failure) => notifyProblem(failure, tc),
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
  if (policy.error) return <ProblemAlert error={policy.error} />;
  return (
    <div className="grid gap-4">
      <PasswordPolicyForm
        key={JSON.stringify(policy.data)}
        policy={policy.data}
        editable={editable}
        pending={savePolicy.isPending}
        onSave={(body) => savePolicy.mutate(body)}
      />
      {recovery.data && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("password.recovery")}</CardTitle>
            <CardDescription>{t("password.recoveryHint")}</CardDescription>
          </CardHeader>
          <CardContent className="flex items-center gap-3">
            <Switch
              id="password-recovery"
              checked={recovery.data.enabled}
              disabled={!canCall(me, "kagi.updatePasswordRecovery") || saveRecovery.isPending}
              onCheckedChange={(on) => saveRecovery.mutate(on)}
            />
            <Label htmlFor="password-recovery">
              {recovery.data.enabled ? t("password.recoveryOn") : t("password.recoveryOff")}
            </Label>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function PasswordPolicyForm({
  policy,
  editable,
  pending,
  onSave,
}: {
  policy: PasswordPolicy;
  editable: boolean;
  pending: boolean;
  onSave: (body: PasswordPolicy) => void;
}) {
  const {t} = useTranslation("settings");
  const {t: tc} = useTranslation();
  const [draft, setDraft] = useState(policy);
  const flags = ["require_mixed_case_and_digit", "require_special", "forbid_repeated_characters"] as const;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("password.title")}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4 sm:max-w-md">
        <Field id="min-length" label={t("password.minLength")}>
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
        {flags.map((flag) => (
          <div key={flag} className="flex items-center gap-3">
            <Switch
              id={flag}
              checked={draft[flag]}
              disabled={!editable}
              onCheckedChange={(on) => setDraft({...draft, [flag]: on})}
            />
            <Label htmlFor={flag}>{t(`password.${flag}`)}</Label>
          </div>
        ))}
        {editable && (
          <div className="flex flex-col items-start gap-3">
            <StepUpNotice operation="kagi.updatePasswordPolicy" />
            <PendingButton pending={pending} onClick={() => onSave(draft)}>
              {tc("actions.save")}
            </PendingButton>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
