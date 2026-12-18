import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {toast} from "sonner";
import {Card, CardContent, CardDescription, CardHeader, CardTitle} from "@/components/ui/card";
import {Input} from "@/components/ui/input";
import {Skeleton} from "@/components/ui/skeleton";
import {PageHeader} from "@/components/layout/Shell";
import {Field} from "@/components/Field";
import {PendingButton} from "@/components/PendingButton";
import {notifyProblem, ProblemAlert} from "@/components/ProblemAlert";
import {kagi} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, meQuery, useMe} from "@/api/session";
import {type Branding, brandingQuery} from "./queries";

const fields = ["display_name", "logo_url", "logo_dark_url"] as const;

// BrandPage is Access Manager > Brand: the customer's name and logo inside the console, after the sign-in. The
// sign-in screen stays Kumi's, since it does not know the tenant before the email (ADR 32, answers).
export function BrandPage() {
  const {t} = useTranslation("settings");
  const {data, error, isPending} = useQuery(brandingQuery);
  return (
    <>
      <PageHeader title={t("brand.title")} subtitle={t("brand.subtitle")} />
      {error && <ProblemAlert error={error} />}
      {isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        data && <BrandForm key={JSON.stringify(data)} branding={data} />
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
    onError: (failure) => notifyProblem(failure, tc),
  });
  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle className="text-base">{t("brand.title")}</CardTitle>
        <CardDescription>{t("brand.hint")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {fields.map((field) => (
          <Field
            key={field}
            id={`brand-${field}`}
            label={t(`brand.${field}`)}
            error={field !== "display_name" && !isImageURL(draft[field] ?? "") ? t("brand.httpsOnly") : undefined}
          >
            <Input
              id={`brand-${field}`}
              value={draft[field] ?? ""}
              disabled={!editable}
              onChange={(event) => setDraft({...draft, [field]: event.target.value})}
            />
          </Field>
        ))}
        {editable && (
          <div>
            <PendingButton pending={save.isPending} disabled={invalid} onClick={() => save.mutate(draft)}>
              {tc("actions.save")}
            </PendingButton>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
