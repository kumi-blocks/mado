import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {RiKeyLine, RiPencilLine} from "@remixicon/react";
import {toast} from "sonner";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {DataTable} from "@/components/data/DataTable";
import {EmptyState} from "@/components/data/EmptyState";
import {Section} from "@/components/data/Section";
import {ConfirmAction} from "@/components/ConfirmAction";
import {CopyField} from "@/components/CopyField";
import {Field} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {StepUpNotice} from "@/components/StepUpNotice";
import {kagi} from "@/api/client";
import {isApiError, readData, sendCommand} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {
  type Provider,
  type ProviderField,
  type ProviderRequest,
  type ProviderType,
  providerTypesQuery,
  providersQuery,
} from "./queries";

type ProviderFieldName = ProviderField["name"];

function buildEmpty(type: ProviderRequest["type"] = "oidc"): ProviderRequest {
  return {
    name: "",
    type,
    display_name: "",
    issuer: "",
    client_id: "",
    client_secret: "",
    directory_id: "",
  };
}

// buildSent keeps only the fields of the chosen type, and leaves an empty secret out so Kagi keeps the stored one.
function buildSent(form: ProviderRequest, type: ProviderType | undefined): ProviderRequest {
  const sent: ProviderRequest = {
    name: form.name,
    type: form.type,
    client_id: form.client_id,
  };
  if (form.display_name?.trim()) sent.display_name = form.display_name.trim();
  for (const field of type?.fields ?? []) {
    const value = (form[field.name] ?? "").trim();
    if (value) sent[field.name] = value;
  }
  return sent;
}

// readFieldErrors are the problem's field errors by field, for the form to show each one under its field.
function readFieldErrors(error: unknown): Partial<Record<string, string>> {
  if (!isApiError(error)) return {};
  return Object.fromEntries((error.problem.errors ?? []).map((e) => [e.field, e.message]));
}

// buildProviderColumns are the columns of the providers' table; editing and deleting need the write operation.
function buildProviderColumns(
  t: TFunction<"settings">,
  tc: TFunction,
  editable: boolean,
  types: ProviderType[],
  remove: (provider: Provider) => Promise<void>,
): ColumnDef<Provider>[] {
  return [
    {
      id: "name",
      accessorFn: (provider) => provider.display_name || provider.name,
      header: t("sso.name"),
      enableSorting: true,
      cell: ({row}) => (
        <span className="grid">
          <span className="font-medium">{row.original.display_name || row.original.name}</span>
          <span className="font-mono text-xs text-muted-foreground">{row.original.name}</span>
        </span>
      ),
    },
    {
      id: "type",
      accessorFn: (provider) => types.find((type) => type.type === provider.type)?.display_name ?? provider.type,
      header: t("sso.type"),
    },
    {
      id: "issuer",
      accessorFn: (provider) => provider.issuer || provider.directory_id || "",
      header: t("sso.issuer"),
      meta: {className: "max-w-64 truncate"},
    },
    {
      accessorKey: "client_id",
      header: t("sso.client_id"),
      meta: {mono: true},
    },
    {
      id: "actions",
      header: tc("table.actions"),
      meta: {align: "right"},
      cell: ({row}) =>
        editable && (
          <div className="flex justify-end gap-1">
            <ProviderDialog provider={row.original} />
            <ConfirmAction
              destructive
              size="sm"
              variant="ghost"
              label={tc("actions.delete")}
              title={t("sso.deleteTitle", {name: row.original.name})}
              description={t("sso.deleteConfirm")}
              onConfirm={() => remove(row.original)}
            />
          </div>
        ),
    },
  ];
}

// ProvidersPanel is the tenant's single sign-on: its identity providers of the types Kagi federates, through Kagi's
// provider API. Signing in to the console with them is phase C of ADR 30; this panel keeps them (ADR 32, point 1).
export function ProvidersPanel() {
  const {t} = useTranslation("settings");
  const {t: tc} = useTranslation();
  const me = useMe();
  const queryClient = useQueryClient();
  const {data, error, isPending, refetch} = useQuery(providersQuery);
  const {data: typesData} = useQuery(providerTypesQuery);
  const editable = canCall(me, "kagi.createIdentityProvider");
  const providers = data?.data ?? [];
  const remove = async (provider: Provider) => {
    await sendCommand(
      kagi.DELETE("/v1/identity-providers/{provider_name}", {
        params: {path: {provider_name: provider.name}},
      }),
    );
    await queryClient.invalidateQueries({queryKey: providersQuery.queryKey});
    toast.success(t("sso.deleted", {name: provider.name}));
  };
  const columns = buildProviderColumns(t, tc, editable, typesData?.data ?? [], remove);
  return (
    <Section title={t("sso.title")} description={t("sso.description")} actions={editable && <ProviderDialog />}>
      {editable && <StepUpNotice operation="kagi.createIdentityProvider" />}
      <DataTable
        label={t("sso.title")}
        columns={columns}
        data={providers}
        isPending={isPending}
        error={error}
        onRetry={() => void refetch()}
        getRowId={(provider) => provider.name}
        empty={<EmptyState icon={RiKeyLine} title={t("sso.empty")} description={t("sso.emptyHint")} />}
      />
    </Section>
  );
}

function ProviderDialog({provider}: {provider?: Provider}) {
  const {t} = useTranslation("settings");
  const {t: tc} = useTranslation();
  const queryClient = useQueryClient();
  const {data: typesData} = useQuery(providerTypesQuery);
  const types = typesData?.data ?? [];
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<ProviderRequest>(() =>
    provider ? {...buildEmpty(provider.type), ...provider, client_secret: ""} : buildEmpty(),
  );
  const [checked, setChecked] = useState(false);
  const type = types.find((candidate) => candidate.type === form.type);
  const isRequired = (field: ProviderField) => field.required && !(field.secret && provider);
  const missing = (name: "name" | ProviderFieldName) => {
    if (!checked || (form[name] ?? "").trim()) return false;
    return name === "name" || (type?.fields ?? []).some((field) => field.name === name && isRequired(field));
  };
  const save = useMutation({
    mutationFn: (body: ProviderRequest) =>
      provider
        ? readData(
            kagi.PUT("/v1/identity-providers/{provider_name}", {
              params: {path: {provider_name: provider.name}},
              body,
            }),
          )
        : readData(kagi.POST("/v1/identity-providers", {body})),
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({
        queryKey: providersQuery.queryKey,
      });
      toast.success(t("sso.saved", {name: saved.name}));
      setOpen(false);
      if (!provider) setForm(buildEmpty());
    },
  });
  const fieldErrors = readFieldErrors(save.error);
  const shown = new Set<string>(["name", "type", "display_name", ...(type?.fields ?? []).map((field) => field.name)]);
  const inline = Object.keys(fieldErrors).some((field) => shown.has(field));
  const readError = (name: "name" | ProviderFieldName) => (missing(name) ? t("sso.required") : fieldErrors[name]);
  const hints: Partial<Record<ProviderFieldName, string>> = {
    issuer: t("sso.issuerHint"),
    directory_id: t("sso.directoryHint"),
    client_secret: provider ? t("sso.secretKept") : undefined,
  };
  const redirectURI = provider?.redirect_uri ?? typesData?.redirect_uri;

  return (
    <FormDialog
      wide
      label={provider ? t("sso.edit", {name: provider.display_name || provider.name}) : t("sso.new")}
      icon={provider ? <RiPencilLine /> : undefined}
      triggerVariant={provider ? "ghost" : "default"}
      triggerSize={provider ? "sm" : "default"}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) save.reset();
      }}
      pending={save.isPending}
      error={inline ? undefined : save.error}
      submitLabel={tc("actions.save")}
      onSubmit={(event) => {
        event.preventDefault();
        setChecked(true);
        const required = ["name" as const, ...(type?.fields ?? []).filter(isRequired).map((field) => field.name)];
        if (!type || required.some((field) => !(form[field] ?? "").trim())) return;
        save.mutate(buildSent(form, type));
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="sso-type" label={t("sso.type")} error={fieldErrors.type}>
          <Select
            items={types.map((candidate) => ({value: candidate.type, label: candidate.display_name}))}
            value={form.type}
            onValueChange={(value) => {
              const chosen = types.find((candidate) => candidate.type === value);
              if (chosen) setForm({...form, type: chosen.type});
            }}
          >
            <SelectTrigger id="sso-type" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {types.map((candidate) => (
                  <SelectItem key={candidate.type} value={candidate.type}>
                    {candidate.display_name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        <Field id="sso-name" label={t("sso.name")} error={readError("name")}>
          <Input
            id="sso-name"
            value={form.name}
            disabled={provider !== undefined}
            onChange={(e) => setForm({...form, name: e.target.value})}
          />
        </Field>
        <Field id="sso-display_name" label={t("sso.display_name")} error={fieldErrors.display_name}>
          <Input
            id="sso-display_name"
            value={form.display_name ?? ""}
            onChange={(e) => setForm({...form, display_name: e.target.value})}
          />
        </Field>
        {(type?.fields ?? []).map((field) => (
          <Field
            key={field.name}
            id={`sso-${field.name}`}
            label={t(`sso.${field.name}`)}
            hint={hints[field.name]}
            error={readError(field.name)}
          >
            <Input
              id={`sso-${field.name}`}
              type={field.secret ? "password" : "text"}
              autoComplete="off"
              value={form[field.name] ?? ""}
              onChange={(e) => setForm({...form, [field.name]: e.target.value})}
            />
          </Field>
        ))}
      </div>
      {redirectURI && (
        <Field id="sso-redirect" label={t("sso.redirect_uri")} hint={t("sso.redirectHint")}>
          <CopyField id="sso-redirect" value={redirectURI} label={t("sso.redirect_uri")} />
        </Field>
      )}
    </FormDialog>
  );
}
