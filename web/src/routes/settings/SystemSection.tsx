import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Controller, useForm} from "react-hook-form";
import {zodResolver} from "@hookform/resolvers/zod";
import {z} from "zod";
import {useTranslation} from "react-i18next";
import {useTheme} from "next-themes";
import {RiComputerLine, RiMoonLine, RiSunLine} from "@remixicon/react";
import {toast} from "sonner";
import {Badge} from "@/components/ui/badge";
import {Card, CardContent, CardDescription, CardHeader, CardTitle} from "@/components/ui/card";
import {Field, FieldContent, FieldDescription, FieldGroup, FieldSeparator, FieldTitle} from "@/components/ui/field";
import {Skeleton} from "@/components/ui/skeleton";
import {ToggleGroup, ToggleGroupItem} from "@/components/ui/toggle-group";
import {SearchSelect} from "@/components/Picker";
import {ProblemAlert} from "@/components/ProblemAlert";
import {SettingsHeading} from "@/components/layout/SettingsHeading";
import {kagi} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, meQuery, useMe} from "@/api/session";
import {listTimeZones, readTimeZone} from "@/lib/dates";
import {FormField, FormFooter} from "./FormParts";
import {systemSettingsQuery} from "./queries";

const themes = [
  {value: "system", icon: RiComputerLine},
  {value: "light", icon: RiSunLine},
  {value: "dark", icon: RiMoonLine},
] as const;

// SystemSection is Settings > System, open to every person signed in: the language and the theme, kept in this
// browser, and the tenant's time zone, which every screen shows dates in and Kagi keeps (ADR 32, answers).
export function SystemSection() {
  const {t} = useTranslation("settings");
  const {t: tc} = useTranslation();
  const me = useMe();
  const {theme = "system", setTheme} = useTheme();
  return (
    <>
      <SettingsHeading title={t("system.title")} description={t("system.subtitle")} />
      <div className="flex flex-col gap-6">
        <Card>
          <CardHeader>
            <CardTitle>{t("system.thisBrowser")}</CardTitle>
            <CardDescription>{t("system.thisBrowserHint")}</CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup className="gap-4">
              <Field orientation="horizontal">
                <FieldContent>
                  <FieldTitle>{t("system.language")}</FieldTitle>
                  <FieldDescription>{t("system.languageHint")}</FieldDescription>
                </FieldContent>
                <Badge variant="secondary">English</Badge>
              </Field>
              <FieldSeparator />
              <Field orientation="horizontal">
                <FieldTitle id="theme-label" className="flex-auto">
                  {tc("session.theme")}
                </FieldTitle>
                <ToggleGroup
                  variant="outline"
                  value={[theme]}
                  onValueChange={([value]) => value && setTheme(value)}
                  aria-labelledby="theme-label"
                  className="w-fit"
                >
                  {themes.map(({value, icon: Icon}) => (
                    <ToggleGroupItem key={value} value={value}>
                      <Icon data-icon="inline-start" aria-hidden />
                      {tc(`session.themes.${value}`)}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </Field>
            </FieldGroup>
          </CardContent>
        </Card>
        {canCall(me, "kagi.getSystemSettings") ? (
          <TimeZoneCard />
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>{t("system.timeZone")}</CardTitle>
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
  const {data, error, isPending, refetch} = useQuery(systemSettingsQuery);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("system.timeZone")}</CardTitle>
        <CardDescription>{t("system.timeZoneHint")}</CardDescription>
      </CardHeader>
      <CardContent>
        {error ? (
          <ProblemAlert error={error} onRetry={() => void refetch()} />
        ) : isPending ? (
          <Skeleton className="h-16 w-full" />
        ) : (
          <TimeZoneForm key={data.time_zone ?? ""} settings={data} />
        )}
      </CardContent>
    </Card>
  );
}

const zoneSchema = z.object({time_zone: z.string().min(1)});

type ZoneDraft = z.infer<typeof zoneSchema>;

function TimeZoneForm({settings}: {settings: {time_zone?: string}}) {
  const {t} = useTranslation("settings");
  const {t: tc} = useTranslation();
  const me = useMe();
  const queryClient = useQueryClient();
  const editable = canCall(me, "kagi.updateSystemSettings");
  const form = useForm<ZoneDraft>({
    resolver: zodResolver(zoneSchema),
    defaultValues: {time_zone: settings.time_zone ?? readTimeZone()},
  });
  const save = useMutation({
    mutationFn: (timeZone: string) => readData(kagi.PUT("/v1/system-settings", {body: {time_zone: timeZone}})),
    onSuccess: async (updated) => {
      queryClient.setQueryData(systemSettingsQuery.queryKey, updated);
      await queryClient.invalidateQueries({queryKey: meQuery.queryKey});
      toast.success(t("system.saved", {zone: updated.time_zone}));
    },
  });
  return (
    <form
      noValidate
      className="flex flex-col gap-6"
      onSubmit={(event) => void form.handleSubmit(({time_zone}) => save.mutate(time_zone))(event)}
    >
      <FormField id="time-zone" label={t("system.timeZone")} hideLabel description={t("system.timeZoneScope")}>
        <Controller
          control={form.control}
          name="time_zone"
          render={({field}) => (
            <div className="sm:max-w-sm">
              <SearchSelect
                id="time-zone"
                options={listTimeZones().map((zone) => ({value: zone, label: zone}))}
                value={field.value}
                onChange={field.onChange}
                disabled={!editable}
                placeholder={t("system.timeZone")}
                searchPlaceholder={t("system.timeZoneSearch")}
                emptyText={tc("states.empty")}
              />
            </div>
          )}
        />
      </FormField>
      <ProblemAlert error={save.error} />
      {editable && (
        <FormFooter
          operation="kagi.updateSystemSettings"
          dirty={form.formState.isDirty}
          pending={save.isPending}
          onDiscard={() => form.reset()}
        />
      )}
    </form>
  );
}
