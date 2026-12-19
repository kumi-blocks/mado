import {useRef, useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useForm} from "react-hook-form";
import {zodResolver} from "@hookform/resolvers/zod";
import {z} from "zod";
import {useTranslation} from "react-i18next";
import {toast} from "sonner";
import {RiImageLine, RiUploadLine} from "@remixicon/react";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
import {Card, CardContent, CardDescription, CardHeader, CardTitle} from "@/components/ui/card";
import {FieldGroup} from "@/components/ui/field";
import {Input} from "@/components/ui/input";
import {Skeleton} from "@/components/ui/skeleton";
import {PendingButton} from "@/components/PendingButton";
import {ProblemAlert} from "@/components/ProblemAlert";
import {StepUpNotice} from "@/components/StepUpNotice";
import {SettingsHeading} from "@/components/layout/SettingsHeading";
import {kagi} from "@/api/client";
import {readData, sendCommand} from "@/api/problem";
import {canCall, meQuery, useMe} from "@/api/session";
import {cn} from "cn";
import {type LogoVariant, buildLogoPath, checkLogoFile, readLogoFile} from "./logo";
import {FormField, FormFooter} from "./FormParts";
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
        <div className="flex flex-col gap-6">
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

const nameSchema = z.object({display_name: z.string().max(100)});

type NameDraft = z.infer<typeof nameSchema>;

function NameForm({branding}: {branding: Branding}) {
  const {t} = useTranslation("settings");
  const me = useMe();
  const changed = useBrandChanged();
  const editable = canCall(me, "kagi.updateBranding");
  const form = useForm<NameDraft>({
    resolver: zodResolver(nameSchema),
    defaultValues: {display_name: branding.display_name ?? ""},
  });
  const save = useMutation({
    mutationFn: ({display_name}: NameDraft) =>
      readData(
        kagi.PUT("/v1/branding", {
          body: {
            display_name,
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
  const error = form.formState.errors.display_name?.message;
  return (
    <form noValidate onSubmit={(event) => void form.handleSubmit((draft) => save.mutate(draft))(event)}>
      <Card>
        <CardHeader>
          <CardTitle>{t("brand.identity")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          <ProblemAlert error={save.error} />
          <FormField
            id="brand-display_name"
            label={t("brand.display_name")}
            description={t("brand.displayNameHint")}
            error={error}
          >
            <Input
              id="brand-display_name"
              maxLength={100}
              disabled={!editable}
              aria-invalid={error ? true : undefined}
              aria-describedby="brand-display_name-description"
              className="sm:max-w-md"
              {...form.register("display_name")}
            />
          </FormField>
          {editable && (
            <FormFooter
              operation="kagi.updateBranding"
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

function LogoSection({branding}: {branding: Branding}) {
  const {t} = useTranslation("settings");
  const me = useMe();
  const editable = canCall(me, "kagi.replaceBrandingLogo");
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("brand.logos")}</CardTitle>
        <CardDescription>{t("brand.logosHint")}</CardDescription>
      </CardHeader>
      <CardContent>
        {!branding.logo_upload ? (
          <Alert>
            <RiImageLine />
            <AlertDescription>{t("brand.uploadOff")}</AlertDescription>
          </Alert>
        ) : (
          <div className="flex flex-col gap-4">
            <FieldGroup className="grid items-start gap-6 md:grid-cols-2">
              <LogoField variant="light" branding={branding} editable={editable} />
              <LogoField variant="dark" branding={branding} editable={editable} />
            </FieldGroup>
            {editable && <StepUpNotice operation="kagi.replaceBrandingLogo" />}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

interface Chosen {
  file: File;
  preview: string;
}

function LogoField({variant, branding, editable}: {variant: LogoVariant; branding: Branding; editable: boolean}) {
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
    <FormField
      id={id}
      label={t(`brand.logo_${variant}`)}
      description={t("brand.logoHint")}
      error={invalid || undefined}
    >
      <div
        className={cn(
          "flex h-28 items-center justify-center rounded-lg border p-4",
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
          aria-describedby={`${id}-description`}
          onChange={(event) => {
            void choose(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
      )}
      <ProblemAlert error={upload.error ?? remove.error} />
      {(editable || (current && !chosen)) && (
        <div className="flex flex-wrap items-center gap-2">
          {editable &&
            (chosen ? (
              <>
                <PendingButton
                  type="button"
                  size="sm"
                  pending={upload.isPending}
                  onClick={() => upload.mutate(chosen.file)}
                >
                  {t("brand.upload")}
                </PendingButton>
                <Button type="button" size="sm" variant="ghost" onClick={() => setChosen(null)}>
                  {tc("actions.cancel")}
                </Button>
              </>
            ) : (
              <>
                <Button type="button" size="sm" variant="outline" onClick={() => input.current?.click()}>
                  <RiUploadLine data-icon="inline-start" />
                  {current ? t("brand.replace") : t("brand.choose")}
                </Button>
                {current && (
                  <PendingButton
                    type="button"
                    size="sm"
                    variant="destructive"
                    pending={remove.isPending}
                    onClick={() => remove.mutate()}
                  >
                    {t("brand.remove")}
                  </PendingButton>
                )}
              </>
            ))}
          {current && !chosen && (
            <span className="ml-auto text-xs text-muted-foreground tabular-nums">
              {t("brand.logoSize", {width: current.width, height: current.height})}
            </span>
          )}
        </div>
      )}
    </FormField>
  );
}
