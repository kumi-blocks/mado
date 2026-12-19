import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {toast} from "sonner";
import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Skeleton} from "@/components/ui/skeleton";
import {Field} from "@/components/Field";
import {PendingButton} from "@/components/PendingButton";
import {ProblemAlert} from "@/components/ProblemAlert";
import {StepUpNotice} from "@/components/StepUpNotice";
import {Section} from "@/components/data/Section";
import {SettingsHeading} from "@/components/layout/SettingsHeading";
import {kiroku} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {type Settings, settingsQuery} from "@/routes/audit/queries";

// AuditRetentionSection is Settings > Audit retention: what Kiroku's trail records and how long it keeps it. The
// change is itself an entry of the trail, with before and after (ADR 23).
export function AuditRetentionSection() {
  const {t} = useTranslation("audit");
  const {data, error, isPending, refetch} = useQuery(settingsQuery);
  return (
    <>
      <SettingsHeading title={t("settings.title")} description={t("settings.subtitle")} />
      {error ? (
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <Skeleton className="h-64 w-full" />
      ) : (
        <SettingsForm key={data.version} settings={data} />
      )}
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
  });

  return (
    <form
      className="grid gap-8"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <Section framed title={t("settings.recording")} description={t("settings.recordingHint")}>
        <Field id="settings-reads" label={t("settings.accessReads")}>
          <Select
            items={accessReads.map((r) => ({value: r, label: t(`settings.${r}`)}))}
            value={reads}
            disabled={!editable}
            onValueChange={(value) => setReads(accessReads.find((r) => r === value) ?? "sensitive")}
          >
            <SelectTrigger id="settings-reads" className="w-full sm:w-72">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {accessReads.map((r) => (
                  <SelectItem key={r} value={r}>
                    {t(`settings.${r}`)}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
      </Section>
      <Section framed title={t("settings.retention")} description={t("settings.retentionHint")}>
        <div className="grid gap-4 sm:grid-cols-3">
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
        </div>
      </Section>
      <ProblemAlert error={save.error} />
      {editable && (
        <div className="flex flex-col items-start gap-3">
          <StepUpNotice operation="kiroku.updateSettings" />
          <PendingButton type="submit" pending={save.isPending}>
            {tc("actions.save")}
          </PendingButton>
        </div>
      )}
    </form>
  );
}
