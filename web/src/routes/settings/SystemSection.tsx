import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {useTheme} from "next-themes";
import {RiComputerLine, RiMoonLine, RiSunLine} from "@remixicon/react";
import {toast} from "sonner";
import {Skeleton} from "@/components/ui/skeleton";
import {ToggleGroup, ToggleGroupItem} from "@/components/ui/toggle-group";
import {Field} from "@/components/Field";
import {PendingButton} from "@/components/PendingButton";
import {SearchSelect} from "@/components/Picker";
import {ProblemAlert} from "@/components/ProblemAlert";
import {Section} from "@/components/data/Section";
import {SettingsHeading} from "@/components/layout/SettingsHeading";
import {kagi} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, meQuery, useMe} from "@/api/session";
import {listTimeZones, readTimeZone} from "@/lib/dates";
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
      <div className="grid gap-8">
        <Section title={t("system.thisBrowser")} description={t("system.thisBrowserHint")}>
          <div className="grid gap-4 rounded-lg border bg-card p-4">
            <div className="grid gap-1.5">
              <span className="text-[13px] font-medium">{t("system.language")}</span>
              <span className="text-sm">English</span>
              <span className="text-xs text-muted-foreground">{t("system.languageHint")}</span>
            </div>
            <div className="grid gap-1.5">
              <span id="theme-label" className="text-[13px] font-medium">
                {tc("session.theme")}
              </span>
              <ToggleGroup
                variant="outline"
                value={[theme]}
                onValueChange={([value]) => value && setTheme(value)}
                aria-labelledby="theme-label"
                className="w-fit"
              >
                {themes.map(({value, icon: Icon}) => (
                  <ToggleGroupItem key={value} value={value} className="gap-1.5 px-3">
                    <Icon aria-hidden />
                    {tc(`session.themes.${value}`)}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          </div>
        </Section>
        {canCall(me, "kagi.getSystemSettings") ? (
          <TimeZoneSection />
        ) : (
          <Section framed title={t("system.timeZone")} description={t("system.timeZoneHint")}>
            <span className="text-sm">{readTimeZone()}</span>
          </Section>
        )}
      </div>
    </>
  );
}

function TimeZoneSection() {
  const {t} = useTranslation("settings");
  const {t: tc} = useTranslation();
  const me = useMe();
  const queryClient = useQueryClient();
  const {data, error, isPending, refetch} = useQuery(systemSettingsQuery);
  const [zone, setZone] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (timeZone: string) => readData(kagi.PUT("/v1/system-settings", {body: {time_zone: timeZone}})),
    onSuccess: async (updated) => {
      queryClient.setQueryData(systemSettingsQuery.queryKey, updated);
      await queryClient.invalidateQueries({queryKey: meQuery.queryKey});
      toast.success(t("system.saved", {zone: updated.time_zone}));
    },
  });
  const editable = canCall(me, "kagi.updateSystemSettings");
  return (
    <Section framed title={t("system.timeZone")} description={t("system.timeZoneHint")}>
      {error ? (
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : (
        <div className="grid gap-4">
          <Field id="time-zone" label={t("system.timeZone")} hint={t("system.timeZoneScope")}>
            <SearchSelect
              id="time-zone"
              options={listTimeZones().map((z) => ({value: z, label: z}))}
              value={zone ?? data.time_zone ?? readTimeZone()}
              onChange={(value) => setZone(value)}
              disabled={!editable}
              placeholder={t("system.timeZone")}
              searchPlaceholder={t("system.timeZoneSearch")}
              emptyText={tc("states.empty")}
            />
          </Field>
          <ProblemAlert error={save.error} />
          {editable && (
            <div>
              <PendingButton
                pending={save.isPending}
                disabled={(zone ?? data.time_zone) === data.time_zone}
                onClick={() => save.mutate(zone ?? data.time_zone ?? readTimeZone())}
              >
                {tc("actions.save")}
              </PendingButton>
            </div>
          )}
        </div>
      )}
    </Section>
  );
}
