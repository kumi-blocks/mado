import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Controller, useForm} from "react-hook-form";
import {zodResolver} from "@hookform/resolvers/zod";
import {z} from "zod";
import {useTranslation} from "react-i18next";
import {RiPuzzle2Line} from "@remixicon/react";
import {Link} from "@tanstack/react-router";
import {toast} from "sonner";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Card, CardContent} from "@/components/ui/card";
import {FieldDescription, FieldGroup, FieldLegend, FieldSet} from "@/components/ui/field";
import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Separator} from "@/components/ui/separator";
import {Skeleton} from "@/components/ui/skeleton";
import {ProblemAlert} from "@/components/ProblemAlert";
import {SettingsHeading} from "@/components/layout/SettingsHeading";
import {kiroku} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, isExtensionOff, useMe} from "@/api/session";
import {type Settings, settingsQuery} from "@/routes/audit/queries";
import {FormField, FormFooter} from "./FormParts";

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

const accessReads = ["sensitive", "all", "none"] as const;

const settingsSchema = z.object({
  access_reads: z.enum(accessReads),
  change_hot_days: z.string(),
  access_hot_days: z.string(),
  archive_years: z.string(),
});

type SettingsDraft = z.infer<typeof settingsSchema>;

function readDraft(settings: Settings): SettingsDraft {
  return {
    access_reads: settings.access_reads,
    change_hot_days: String(settings.change_hot_days),
    access_hot_days: String(settings.access_hot_days),
    archive_years: String(settings.archive_years),
  };
}

function SettingsForm({settings}: {settings: Settings}) {
  const {t} = useTranslation("audit");
  const me = useMe();
  const queryClient = useQueryClient();
  const off = isExtensionOff(me, "kiroku");
  const editable = canCall(me, "kiroku.updateSettings") && !off;
  const form = useForm<SettingsDraft>({resolver: zodResolver(settingsSchema), defaultValues: readDraft(settings)});
  const save = useMutation({
    mutationFn: (draft: SettingsDraft) =>
      readData(
        kiroku.PUT("/kiroku/v1/settings", {
          body: {
            access_reads: draft.access_reads,
            change_hot_days: Number(draft.change_hot_days),
            access_hot_days: Number(draft.access_hot_days),
            archive_years: Number(draft.archive_years),
          },
        }),
      ),
    onSuccess: (updated) => {
      queryClient.setQueryData(settingsQuery.queryKey, updated);
      toast.success(t("settings.saved"));
    },
  });
  const days = [
    {name: "change_hot_days", id: "settings-change-days", min: 30, max: undefined},
    {name: "access_hot_days", id: "settings-access-days", min: 1, max: 395},
    {name: "archive_years", id: "settings-archive-years", min: 1, max: 10},
  ] as const;
  const labels = {
    change_hot_days: ["settings.changeHotDays", "settings.changeHotDaysHint"],
    access_hot_days: ["settings.accessHotDays", "settings.accessHotDaysHint"],
    archive_years: ["settings.archiveYears", "settings.archiveYearsHint"],
  } as const;

  return (
    <form noValidate onSubmit={(event) => void form.handleSubmit((draft) => save.mutate(draft))(event)}>
      <Card>
        <CardContent className="flex flex-col gap-6">
          <ProblemAlert error={save.error} />
          {off && (
            <Alert>
              <RiPuzzle2Line />
              <AlertDescription>
                {t("settings.off")} <Link to="/extensions">{t("trail.openExtensions")}</Link>
              </AlertDescription>
            </Alert>
          )}
          <FieldSet>
            <FieldLegend>{t("settings.recording")}</FieldLegend>
            <FieldDescription>{t("settings.recordingHint")}</FieldDescription>
            <FormField id="settings-reads" label={t("settings.accessReads")}>
              <Controller
                control={form.control}
                name="access_reads"
                render={({field}) => (
                  <Select
                    items={accessReads.map((r) => ({value: r, label: t(`settings.${r}`)}))}
                    value={field.value}
                    disabled={!editable}
                    onValueChange={(value) => field.onChange(accessReads.find((r) => r === value) ?? "sensitive")}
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
                )}
              />
            </FormField>
          </FieldSet>
          <Separator />
          <FieldSet>
            <FieldLegend>{t("settings.retention")}</FieldLegend>
            <FieldDescription>{t("settings.retentionHint")}</FieldDescription>
            <FieldGroup className="grid items-start gap-4 sm:grid-cols-3">
              {days.map(({name, id, min, max}) => (
                <FormField key={name} id={id} label={t(labels[name][0])} description={t(labels[name][1])}>
                  <Input
                    id={id}
                    type="number"
                    inputMode="numeric"
                    className="tabular-nums"
                    min={min}
                    max={max}
                    disabled={!editable}
                    aria-describedby={`${id}-description`}
                    {...form.register(name)}
                  />
                </FormField>
              ))}
            </FieldGroup>
          </FieldSet>
          {editable && (
            <FormFooter
              operation="kiroku.updateSettings"
              dirty={form.formState.isDirty}
              pending={save.isPending}
              onDiscard={() => form.reset()}
            />
          )}
        </CardContent>
      </Card>
    </form>
  );
}
