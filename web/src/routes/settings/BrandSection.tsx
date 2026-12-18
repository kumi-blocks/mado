import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {toast} from "sonner";
import {Input} from "@/components/ui/input";
import {Skeleton} from "@/components/ui/skeleton";
import {Field} from "@/components/Field";
import {PendingButton} from "@/components/PendingButton";
import {ProblemAlert} from "@/components/ProblemAlert";
import {Section} from "@/components/data/Section";
import {SettingsHeading} from "@/components/layout/SettingsHeading";
import {kagi} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, meQuery, useMe} from "@/api/session";
import {type Branding, brandingQuery} from "./queries";

const fields = ["display_name", "logo_url", "logo_dark_url"] as const;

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
        <BrandForm key={JSON.stringify(data)} branding={data} />
      )}
    </>
  );
}

function isImageURL(value: string): boolean {
  if (!value) return true;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function BrandForm({branding}: {branding: Branding}) {
  const {t} = useTranslation("settings");
  const {t: tc} = useTranslation();
  const me = useMe();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(branding);
  const editable = canCall(me, "kagi.updateBranding");
  const invalid = !isImageURL(draft.logo_url ?? "") || !isImageURL(draft.logo_dark_url ?? "");
  const save = useMutation({
    mutationFn: (body: Branding) => readData(kagi.PUT("/v1/branding", {body})),
    onSuccess: async (updated) => {
      queryClient.setQueryData(brandingQuery.queryKey, updated);
      await queryClient.invalidateQueries({queryKey: meQuery.queryKey});
      toast.success(t("brand.saved"));
    },
  });
  const preview = isImageURL(draft.logo_url ?? "") ? draft.logo_url : "";
  return (
    <form
      className="grid gap-6"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!invalid) save.mutate(draft);
      }}
    >
      <Section framed title={t("brand.identity")} description={t("brand.hint")}>
        <div className="grid gap-4">
          {fields.map((field) => (
            <Field
              key={field}
              id={`brand-${field}`}
              label={t(`brand.${field}`)}
              hint={field === "display_name" ? t("brand.displayNameHint") : t("brand.logoHint")}
              error={field !== "display_name" && !isImageURL(draft[field] ?? "") ? t("brand.httpsOnly") : undefined}
            >
              <Input
                id={`brand-${field}`}
                value={draft[field] ?? ""}
                disabled={!editable}
                placeholder={field === "display_name" ? "" : "https://"}
                onChange={(event) => setDraft({...draft, [field]: event.target.value})}
              />
            </Field>
          ))}
          <div className="flex items-center gap-3 rounded-md border border-dashed p-3">
            <span className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-background">
              {preview ? (
                <img src={preview} alt="" className="size-8 object-contain" referrerPolicy="no-referrer" />
              ) : (
                <span className="text-xs text-muted-foreground">—</span>
              )}
            </span>
            <div className="grid text-sm leading-tight">
              <span className="font-medium">{draft.display_name || t("brand.previewName")}</span>
              <span className="text-xs text-muted-foreground">{t("brand.preview")}</span>
            </div>
          </div>
        </div>
      </Section>
      <ProblemAlert error={save.error} />
      {editable && (
        <div>
          <PendingButton type="submit" pending={save.isPending} disabled={invalid}>
            {tc("actions.save")}
          </PendingButton>
        </div>
      )}
    </form>
  );
}
