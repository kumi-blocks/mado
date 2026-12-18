import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {toast} from "sonner";
import {Card, CardContent, CardDescription, CardHeader, CardTitle} from "@/components/ui/card";
import {Skeleton} from "@/components/ui/skeleton";
import {PageHeader} from "@/components/layout/Shell";
import {Field} from "@/components/Field";
import {PendingButton} from "@/components/PendingButton";
import {SearchSelect} from "@/components/Picker";
import {notifyProblem, ProblemAlert} from "@/components/ProblemAlert";
import {kagiPending, pendingOperations} from "@/api/pending";
import {readData} from "@/api/problem";
import {canCall, meQuery, useMe} from "@/api/session";
import {listTimeZones, readTimeZone} from "@/lib/dates";
import {systemSettingsQuery} from "./queries";

// SystemPage is Settings > System, open to every person signed in: the language of the console and the tenant's
// time zone, which every screen shows dates in (ADR 32, answers). The zone is the tenant's, kept in Kagi.
export function SystemPage() {
  const {t} = useTranslation("settings");
  const me = useMe();
  return (
    <>
      <PageHeader title={t("system.title")} subtitle={t("system.subtitle")} />
      <div className="grid max-w-2xl gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("system.language")}</CardTitle>
            <CardDescription>{t("system.languageHint")}</CardDescription>
          </CardHeader>
          <CardContent className="text-sm">English</CardContent>
        </Card>
        {canCall(me, pendingOperations.getSystemSettings) ? (
          <TimeZoneCard />
        ) : (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t("system.timeZone")}</CardTitle>
              <CardDescription>{t("system.timeZoneHint")}</CardDescription>
            </CardHeader>
            <CardContent className="text-sm">{readTimeZone()}</CardContent>
          </Card>
        )}
      </div>
    </>
  );
}

function TimeZoneCard() {
  const {t} = useTranslation("settings");
  const {t: tc} = useTranslation();
  const me = useMe();
  const queryClient = useQueryClient();
  const {data, error, isPending} = useQuery(systemSettingsQuery);
  const [zone, setZone] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (timeZone: string) => readData(kagiPending.PUT("/v1/system-settings", {body: {time_zone: timeZone}})),
    onSuccess: async (updated) => {
      queryClient.setQueryData(systemSettingsQuery.queryKey, updated);
      await queryClient.invalidateQueries({queryKey: meQuery.queryKey});
      toast.success(t("system.saved", {zone: updated.time_zone}));
    },
    onError: (failure) => notifyProblem(failure, tc),
  });
  if (isPending) return <Skeleton className="h-32 w-full" />;
  if (error) return <ProblemAlert error={error} />;
  const current = zone ?? data.time_zone ?? readTimeZone();
  const editable = canCall(me, pendingOperations.updateSystemSettings);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("system.timeZone")}</CardTitle>
        <CardDescription>{t("system.timeZoneHint")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <Field id="time-zone" label={t("system.timeZone")}>
          <SearchSelect
            id="time-zone"
            options={listTimeZones().map((z) => ({value: z, label: z}))}
            value={current}
            onChange={(value) => setZone(value)}
            disabled={!editable}
            placeholder={t("system.timeZone")}
            searchPlaceholder={t("system.timeZoneSearch")}
            emptyText={tc("states.empty")}
          />
        </Field>
        {editable && (
          <div>
            <PendingButton
              pending={save.isPending}
              disabled={current === data.time_zone}
              onClick={() => save.mutate(current)}
            >
              {tc("actions.save")}
            </PendingButton>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
