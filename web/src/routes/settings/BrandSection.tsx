import {useRef, useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {toast} from "sonner";
import {RiImageLine} from "@remixicon/react";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Skeleton} from "@/components/ui/skeleton";
import {Field} from "@/components/Field";
import {PendingButton} from "@/components/PendingButton";
import {ProblemAlert} from "@/components/ProblemAlert";
import {StepUpNotice} from "@/components/StepUpNotice";
import {Section} from "@/components/data/Section";
import {SettingsHeading} from "@/components/layout/SettingsHeading";
import {kagi} from "@/api/client";
import {readData, sendCommand} from "@/api/problem";
import {canCall, meQuery, useMe} from "@/api/session";
import {cn} from "cn";
import {type LogoVariant, buildLogoPath, checkLogoFile, readLogoFile} from "./logo";
import {type Branding, brandingQuery} from "./queries";

// BrandSection is Settings > Brand: the customer's name and logo inside the console, after the sign-in. The
// sign-in screen stays Kumi's, since it does not know the tenant before the email (ADR 32, answers).
export function BrandSection() {
  const {t} = useTranslation("settings");
  const {data, error, isPending, refetch} = useQuery(brandingQuery);
  return (
    <>
      <SettingsHeading title={t("brand.title")} description={t("brand.subtitle")} />
      {error ? (
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <Skeleton className="h-56 w-full" />
      ) : (
        <div className="grid gap-8">
          <NameForm key={data.display_name ?? ""} branding={data} />
          <LogoSection branding={data} />
        </div>
      )}
    </>
  );
}

function useBrandChanged() {
  const queryClient = useQueryClient();
  return async (updated?: Branding) => {
    if (updated) queryClient.setQueryData(brandingQuery.queryKey, updated);
    else await queryClient.invalidateQueries({queryKey: brandingQuery.queryKey});
    await queryClient.invalidateQueries({queryKey: meQuery.queryKey});
  };
}

function NameForm({branding}: {branding: Branding}) {
  const {t} = useTranslation("settings");
  const {t: tc} = useTranslation();
  const me = useMe();
  const changed = useBrandChanged();
  const [name, setName] = useState(branding.display_name ?? "");
  const editable = canCall(me, "kagi.updateBranding");
  const save = useMutation({
    mutationFn: () =>
      readData(
        kagi.PUT("/v1/branding", {
          body: {
            display_name: name,
            favicon_url: branding.favicon_url,
            background_url: branding.background_url,
            primary_color: branding.primary_color,
          },
        }),
      ),
    onSuccess: async (updated) => {
      await changed(updated);
      toast.success(t("brand.saved"));
    },
  });
  return (
    <form
      className="grid gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <Section framed title={t("brand.identity")}>
        <Field id="brand-display_name" label={t("brand.display_name")} hint={t("brand.displayNameHint")}>
          <Input
            id="brand-display_name"
            value={name}
            maxLength={100}
            disabled={!editable}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
      </Section>
      <ProblemAlert error={save.error} />
      {editable && (
        <>
          <StepUpNotice operation="kagi.updateBranding" />
          <div>
            <PendingButton type="submit" pending={save.isPending}>
              {tc("actions.save")}
            </PendingButton>
          </div>
        </>
      )}
    </form>
  );
}

function LogoSection({branding}: {branding: Branding}) {
  const {t} = useTranslation("settings");
  const me = useMe();
  const editable = canCall(me, "kagi.replaceBrandingLogo");
  return (
    <Section framed title={t("brand.logos")} description={t("brand.logosHint")}>
      {!branding.logo_upload ? (
        <Alert>
          <RiImageLine className="size-4" />
          <AlertDescription>{t("brand.uploadOff")}</AlertDescription>
        </Alert>
      ) : (
        <div className="grid gap-4">
          <div className="grid gap-4 md:grid-cols-2">
            <LogoCard variant="light" branding={branding} editable={editable} />
            <LogoCard variant="dark" branding={branding} editable={editable} />
          </div>
          {editable && <StepUpNotice operation="kagi.replaceBrandingLogo" />}
        </div>
      )}
    </Section>
  );
}

interface Chosen {
  file: File;
  preview: string;
}

function LogoCard({variant, branding, editable}: {variant: LogoVariant; branding: Branding; editable: boolean}) {
  const {t} = useTranslation("settings");
  const {t: tc} = useTranslation();
  const changed = useBrandChanged();
  const input = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [invalid, setInvalid] = useState("");
  const current = variant === "light" ? branding.logo : branding.logo_dark;
  const upload = useMutation({
    mutationFn: async (file: File) => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      return readData(
        kagi.PUT("/v1/branding/logo/{variant}", {
          params: {path: {variant}},
          body: "",
          bodySerializer: () => bytes,
          headers: {"Content-Type": file.type},
        }),
      );
    },
    onSuccess: async (updated) => {
      setChosen(null);
      await changed(updated);
      toast.success(t("brand.logoSaved"));
    },
  });
  const remove = useMutation({
    mutationFn: () => sendCommand(kagi.DELETE("/v1/branding/logo/{variant}", {params: {path: {variant}}})),
    onSuccess: async () => {
      await changed();
      toast.success(t("brand.logoRemoved"));
    },
  });
  const choose = async (file: File | undefined) => {
    upload.reset();
    remove.reset();
    if (!file) return;
    const problem = checkLogoFile(file);
    setInvalid(problem ? t(`brand.${problem}`) : "");
    if (problem) {
      setChosen(null);
      return;
    }
    setChosen({file, preview: await readLogoFile(file)});
  };
  const shown = chosen?.preview ?? (current ? buildLogoPath(variant, current.version) : "");
  const id = `brand-logo-${variant}`;
  return (
    <div className="grid content-start gap-3">
      <Field id={id} label={t(`brand.logo_${variant}`)} hint={t("brand.logoHint")} error={invalid || undefined}>
        <div
          className={cn(
            "flex h-28 items-center justify-center rounded-md border p-4",
            variant === "dark" ? "bg-neutral-900" : "bg-white",
          )}
        >
          {shown ? (
            <img src={shown} alt={t(`brand.logo_${variant}`)} className="max-h-full max-w-full object-contain" />
          ) : (
            <span className={cn("text-xs", variant === "dark" ? "text-neutral-400" : "text-neutral-500")}>
              {t("brand.noLogo")}
            </span>
          )}
        </div>
        {editable && (
          <input
            ref={input}
            id={id}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            onChange={(event) => {
              void choose(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        )}
      </Field>
      {current && !chosen && (
        <p className="text-xs text-muted-foreground">
          {t("brand.logoSize", {width: current.width, height: current.height})}
        </p>
      )}
      <ProblemAlert error={upload.error ?? remove.error} />
      {editable && (
        <div className="flex flex-wrap gap-2">
          {chosen ? (
            <>
              <PendingButton
                type="button"
                size="sm"
                pending={upload.isPending}
                onClick={() => upload.mutate(chosen.file)}
              >
                {t("brand.upload")}
              </PendingButton>
              <Button type="button" size="sm" variant="outline" onClick={() => setChosen(null)}>
                {tc("actions.cancel")}
              </Button>
            </>
          ) : (
            <>
              <Button type="button" size="sm" variant="outline" onClick={() => input.current?.click()}>
                {current ? t("brand.replace") : t("brand.choose")}
              </Button>
              {current && (
                <PendingButton
                  type="button"
                  size="sm"
                  variant="outline"
                  className="text-destructive"
                  pending={remove.isPending}
                  onClick={() => remove.mutate()}
                >
                  {t("brand.remove")}
                </PendingButton>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
