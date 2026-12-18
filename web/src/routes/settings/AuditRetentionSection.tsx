import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {toast} from "sonner";
import {Card, CardContent} from "@/components/ui/card";
import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Skeleton} from "@/components/ui/skeleton";
import {PageHeader} from "@/components/layout/Shell";
import {Field} from "@/components/Field";
import {PendingButton} from "@/components/PendingButton";
import {notifyProblem, ProblemAlert} from "@/components/ProblemAlert";
import {kiroku} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {type Settings, settingsQuery} from "./queries";

export function SettingsPage() {
  const {t} = useTranslation("audit");
  const {data, error, isPending} = useQuery(settingsQuery);
  return (
    <>
      <PageHeader title={t("settings.title")} subtitle={t("settings.subtitle")} />
      {error && <ProblemAlert error={error} />}
      {isPending ? <Skeleton className="h-64 w-full" /> : data && <SettingsForm key={data.version} settings={data} />}
    </>
  );
}

const accessReads: Settings["access_reads"][] = ["sensitive", "all", "none"];

function SettingsForm({settings}: {settings: Settings}) {
  const {t} = useTranslation("audit");
  const {t: tc} = useTranslation();
  const me = useMe();
  const queryClient = useQueryClient();
  const editable = canCall(me, "kiroku.updateSettings");
  const [reads, setReads] = useState(settings.access_reads);
  const [changeDays, setChangeDays] = useState(String(settings.change_hot_days));
  const [accessDays, setAccessDays] = useState(String(settings.access_hot_days));
  const [archiveYears, setArchiveYears] = useState(String(settings.archive_years));
  const save = useMutation({
    mutationFn: () =>
      readData(
        kiroku.PUT("/kiroku/v1/settings", {
          body: {
            access_reads: reads,
            change_hot_days: Number(changeDays),
            access_hot_days: Number(accessDays),
            archive_years: Number(archiveYears),
          },
        }),
      ),
    onSuccess: (updated) => {
      queryClient.setQueryData(settingsQuery.queryKey, updated);
      toast.success(t("settings.saved"));
    },
    onError: (error) => notifyProblem(error, tc),
  });

  return (
    <Card className="max-w-xl">
      <CardContent className="grid gap-4 pt-6">
        <Field id="settings-reads" label={t("settings.accessReads")}>
          <Select
            value={reads}
            disabled={!editable}
            onValueChange={(value) => setReads(accessReads.find((r) => r === value) ?? "sensitive")}
          >
            <SelectTrigger id="settings-reads" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {accessReads.map((r) => (
                <SelectItem key={r} value={r}>
                  {t(`settings.${r}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field id="settings-change-days" label={t("settings.changeHotDays")} hint={t("settings.changeHotDaysHint")}>
          <Input
            id="settings-change-days"
            type="number"
            min={30}
            disabled={!editable}
            value={changeDays}
            onChange={(event) => setChangeDays(event.target.value)}
          />
        </Field>
        <Field id="settings-access-days" label={t("settings.accessHotDays")} hint={t("settings.accessHotDaysHint")}>
          <Input
            id="settings-access-days"
            type="number"
            min={1}
            max={395}
            disabled={!editable}
            value={accessDays}
            onChange={(event) => setAccessDays(event.target.value)}
          />
        </Field>
        <Field id="settings-archive-years" label={t("settings.archiveYears")} hint={t("settings.archiveYearsHint")}>
          <Input
            id="settings-archive-years"
            type="number"
            min={1}
            max={10}
            disabled={!editable}
            value={archiveYears}
            onChange={(event) => setArchiveYears(event.target.value)}
          />
        </Field>
        {editable && (
          <div>
            <PendingButton pending={save.isPending} onClick={() => save.mutate()}>
              {tc("actions.save")}
            </PendingButton>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
