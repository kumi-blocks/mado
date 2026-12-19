import {useState} from "react";
import {useInfiniteQuery, useMutation, useQueryClient} from "@tanstack/react-query";
import {Link, useNavigate} from "@tanstack/react-router";
import {Controller, useForm} from "react-hook-form";
import {zodResolver} from "@hookform/resolvers/zod";
import {z} from "zod";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiAddLine, RiWindow2Line} from "@remixicon/react";
import {toast} from "sonner";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {DataTable} from "@/components/data/DataTable";
import {DateTime} from "@/components/data/DateTime";
import {CopyButton} from "@/components/CopyField";
import {EmptyState} from "@/components/data/EmptyState";
import {PageHeader} from "@/components/layout/PageHeader";
import {Field} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {SecretReveal} from "@/components/SecretReveal";
import {kagi} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {ScopePicker} from "./AccessPicker";
import {type App, appsQuery} from "./queries";
import {RowMenu} from "./RowParts";

// readClientIdTail drops the tenant prefix every client ID of the organization shares, keeping the part that tells
// the apps apart; the full ID stays in the title and the copy button.
function readClientIdTail(clientId: string): string {
  const dot = clientId.indexOf(".");
  return dot < 0 ? clientId : `…${clientId.slice(dot)}`;
}

function buildAppColumns(t: TFunction<"org">, open: (app: App) => void): ColumnDef<App>[] {
  return [
    {
      accessorKey: "name",
      header: t("apps.name"),
      enableSorting: true,
      cell: ({row}) => (
        <span className="flex items-center gap-3">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-md border bg-muted text-muted-foreground">
            <RiWindow2Line className="size-4" aria-hidden />
          </span>
          <Link to="/org/apps/$appId" params={{appId: row.original.app_id}} className="link font-medium">
            {row.original.name}
          </Link>
        </span>
      ),
    },
    {
      accessorKey: "client_id",
      header: t("apps.clientId"),
      cell: ({row}) => (
        <span className="flex items-center gap-1">
          <span title={row.original.client_id} className="max-w-80 truncate font-mono text-xs text-muted-foreground">
            {readClientIdTail(row.original.client_id)}
          </span>
          <CopyButton value={row.original.client_id} label={t("apps.clientId")} />
        </span>
      ),
    },
    {
      id: "scopes",
      accessorFn: (app) => (app.scopes ?? []).length,
      header: t("apps.scopes"),
      enableSorting: true,
      meta: {align: "right", className: "tabular-nums"},
    },
    {
      accessorKey: "created_at",
      header: t("apps.createdAt"),
      enableSorting: true,
      meta: {align: "right", className: "text-muted-foreground"},
      cell: ({row}) => <DateTime value={row.original.created_at} format="day" />,
    },
    {
      id: "actions",
      header: () => <span className="sr-only">{t("rowActions.open")}</span>,
      meta: {align: "right", className: "w-10"},
      cell: ({row}) => (
        <RowMenu
          name={row.original.name}
          onOpen={() => open(row.original)}
          copies={[
            {label: t("rowActions.copyClientId"), value: row.original.client_id},
            {label: t("rowActions.copyId"), value: row.original.app_id},
          ]}
        />
      ),
    },
  ];
}

// AppsPage lists the machine clients of the organization; creating one shows its secret once.
export function AppsPage() {
  const {t} = useTranslation("org");
  const me = useMe();
  const [creating, setCreating] = useState(false);
  const query = useInfiniteQuery(appsQuery);
  const apps = query.data?.pages.flatMap((page) => page.data ?? []) ?? [];
  const creates = canCall(me, "kagi.createApp");
  const navigate = useNavigate();
  const columns = buildAppColumns(t, (app) => void navigate({to: "/org/apps/$appId", params: {appId: app.app_id}}));

  return (
    <>
      <PageHeader
        title={t("apps.title")}
        subtitle={t("apps.subtitle")}
        actions={creates ? <CreateAppDialog open={creating} onOpenChange={setCreating} /> : undefined}
      />
      <DataTable
        label={t("apps.list")}
        columns={columns}
        data={apps}
        isPending={query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
        getRowId={(app) => app.app_id}
        initialSort={[{id: "name", desc: false}]}
        search={{placeholder: t("apps.search"), searchText: (app) => `${app.name} ${app.client_id}`}}
        hasNextPage={query.hasNextPage}
        isFetchingNextPage={query.isFetchingNextPage}
        fetchNextPage={query.fetchNextPage}
        empty={
          <EmptyState
            icon={RiWindow2Line}
            title={t("apps.empty")}
            description={t("apps.emptyHint")}
            action={
              creates && (
                <Button variant="outline" size="sm" onClick={() => setCreating(true)}>
                  <RiAddLine />
                  {t("apps.first")}
                </Button>
              )
            }
          />
        }
      />
    </>
  );
}

function buildAppSchema(t: TFunction<"org">) {
  return z.object({
    name: z.string().trim().min(1, t("validation.required")),
    scopes: z.array(z.string()),
  });
}

type AppForm = z.infer<ReturnType<typeof buildAppSchema>>;

function CreateAppDialog({open, onOpenChange}: {open: boolean; onOpenChange: (open: boolean) => void}) {
  const {t} = useTranslation("org");
  const [secret, setSecret] = useState("");
  const queryClient = useQueryClient();
  const form = useForm<AppForm>({resolver: zodResolver(buildAppSchema(t)), defaultValues: {name: "", scopes: []}});
  const create = useMutation({
    mutationFn: (body: AppForm) => readData(kagi.POST("/v1/apps", {body})),
    onSuccess: async (created, body) => {
      toast.success(t("apps.created", {name: body.name}));
      onOpenChange(false);
      setSecret(created.client_secret);
      form.reset();
      await queryClient.invalidateQueries({queryKey: appsQuery.queryKey});
    },
  });

  return (
    <>
      <FormDialog
        wide
        label={t("apps.new")}
        description={t("apps.newHint")}
        open={open}
        onOpenChange={(next) => {
          onOpenChange(next);
          if (!next) create.reset();
        }}
        pending={create.isPending}
        error={create.error}
        onSubmit={(event) => void form.handleSubmit((body) => create.mutate(body))(event)}
      >
        <Field id="name" label={t("apps.name")} error={form.formState.errors.name?.message}>
          <Input id="name" autoComplete="off" {...form.register("name")} />
        </Field>
        <div className="grid gap-1.5">
          <h3 className="text-[13px] font-medium">{t("apps.scopes")}</h3>
          <Controller
            control={form.control}
            name="scopes"
            render={({field}) => <ScopePicker value={field.value} onChange={field.onChange} />}
          />
        </div>
      </FormDialog>
      <SecretReveal
        title={t("apps.secretTitle")}
        hint={t("apps.secretOnce")}
        secret={secret}
        onClose={() => setSecret("")}
      />
    </>
  );
}
