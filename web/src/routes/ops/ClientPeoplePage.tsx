import {useState} from "react";
import {useInfiniteQuery, useMutation} from "@tanstack/react-query";
import {useSearch} from "@tanstack/react-router";
import {zodResolver} from "@hookform/resolvers/zod";
import type {TFunction} from "i18next";
import {Controller, useForm} from "react-hook-form";
import {useTranslation} from "react-i18next";
import {z} from "zod";
import {bff} from "@/api/client";
import {readData} from "@/api/problem";
import {CopyField} from "@/components/CopyField";
import {Field} from "@/components/Field";
import {PageHeader} from "@/components/layout/Shell";
import {PendingButton} from "@/components/PendingButton";
import {SearchSelect} from "@/components/Picker";
import {notifyProblem} from "@/components/ProblemAlert";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Card, CardContent, CardHeader, CardTitle} from "@/components/ui/card";
import {Input} from "@/components/ui/input";
import {tenantsQuery} from "./queries";

const clientProfiles = ["tenant-admin", "auditor"] as const;

function buildPersonSchema(t: TFunction<"ops">) {
  return z.object({
    tenant: z.string().min(1, t("people.required")),
    username: z
      .string()
      .min(1, t("people.required"))
      .regex(/^[A-Za-z0-9._-]+$/, t("people.usernameFormat")),
    display_name: z.string().trim().min(1, t("people.required")),
    email: z.email(t("people.email")),
    profile: z.enum(clientProfiles),
  });
}

type PersonForm = z.infer<ReturnType<typeof buildPersonSchema>>;

interface Created {
  username: string;
  password: string;
  login_url: string;
}

// ClientPeoplePage lets a platform operator create a person in a customer tenant: only create, only tenant-admin or
// auditor, with a password the console generates and shows once (ADR 24, section 13.6).
export function ClientPeoplePage() {
  const {t} = useTranslation("ops");
  const {t: tc} = useTranslation();
  const search: {tenant?: string} = useSearch({strict: false});
  const [created, setCreated] = useState<Created | null>(null);
  const {data} = useInfiniteQuery(tenantsQuery);
  const tenants = (data?.pages.flatMap((page) => page.tenants ?? []) ?? [])
    .filter((tenant) => tenant.status !== "closed")
    .map((tenant) => ({value: tenant.id, label: tenant.name, description: tenant.id}));
  const form = useForm<PersonForm>({
    resolver: zodResolver(buildPersonSchema(t)),
    defaultValues: {tenant: search.tenant ?? "", username: "", display_name: "", email: "", profile: "tenant-admin"},
  });
  const create = useMutation({
    mutationFn: ({tenant, ...body}: PersonForm) =>
      readData(bff.POST("/bff/platform/tenants/{tenant_id}/people", {params: {path: {tenant_id: tenant}}, body})),
    onSuccess: (person) => {
      setCreated(person);
      form.reset({...form.getValues(), username: "", display_name: "", email: ""});
    },
    onError: (error) => notifyProblem(error, tc),
  });
  const errors = form.formState.errors;

  return (
    <>
      <PageHeader title={t("people.title")} subtitle={t("people.subtitle")} />
      {created && (
        <Card className="mb-6 border-emerald-600/40">
          <CardHeader>
            <CardTitle className="text-base">{t("people.created", {username: created.username})}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 text-sm">
            <Alert>
              <AlertDescription>{t("people.passwordOnce")}</AlertDescription>
            </Alert>
            <Field id="created-password" label={t("people.password")}>
              <CopyField value={created.password} label={t("people.password")} />
            </Field>
            <Field id="created-link" label={t("people.link")}>
              <CopyField value={created.login_url} label={t("people.link")} />
            </Field>
          </CardContent>
        </Card>
      )}
      <Card className="max-w-xl">
        <CardContent className="pt-6">
          <form
            className="grid gap-4"
            noValidate
            onSubmit={(event) => void form.handleSubmit((body) => create.mutate(body))(event)}
          >
            <Field id="person-tenant" label={t("people.tenant")} error={errors.tenant?.message}>
              <Controller
                control={form.control}
                name="tenant"
                render={({field}) => (
                  <SearchSelect
                    id="person-tenant"
                    options={tenants}
                    value={field.value}
                    onChange={field.onChange}
                    placeholder={t("people.tenantPlaceholder")}
                    searchPlaceholder={t("people.tenantSearch")}
                    emptyText={t("people.tenantEmpty")}
                  />
                )}
              />
            </Field>
            <Field id="person-name" label={t("people.displayName")} error={errors.display_name?.message}>
              <Input id="person-name" {...form.register("display_name")} />
            </Field>
            <Field id="person-email" label={t("people.emailLabel")} error={errors.email?.message}>
              <Input id="person-email" type="email" {...form.register("email")} />
            </Field>
            <Field id="person-username" label={t("people.username")} error={errors.username?.message}>
              <Input id="person-username" autoComplete="off" {...form.register("username")} />
            </Field>
            <Field id="person-profile" label={t("people.profile")}>
              <Controller
                control={form.control}
                name="profile"
                render={({field}) => (
                  <SearchSelect
                    id="person-profile"
                    options={clientProfiles.map((profile) => ({
                      value: profile,
                      label: profile,
                      description: t(`people.profiles.${profile}`),
                    }))}
                    value={field.value}
                    onChange={field.onChange}
                    placeholder={t("people.profile")}
                    searchPlaceholder={t("people.profile")}
                    emptyText={t("people.tenantEmpty")}
                  />
                )}
              />
            </Field>
            <p className="text-xs text-muted-foreground">{t("people.mfaHint")}</p>
            <div>
              <PendingButton type="submit" pending={create.isPending}>
                {t("people.create")}
              </PendingButton>
            </div>
          </form>
        </CardContent>
      </Card>
    </>
  );
}
