import {useState} from "react";
import {useInfiniteQuery, useMutation, useQueryClient} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import {Controller, useForm} from "react-hook-form";
import {zodResolver} from "@hookform/resolvers/zod";
import {z} from "zod";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiAddLine, RiBookOpenLine} from "@remixicon/react";
import {toast} from "sonner";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {DataTable} from "@/components/data/DataTable";
import {EmptyState} from "@/components/data/EmptyState";
import {PageHeader} from "@/components/layout/PageHeader";
import {Field, formatDate} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {SearchSelect} from "@/components/Picker";
import {kura} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {useIdempotencyKey} from "@/lib/idempotency";
import {showCreated} from "@/lib/projection";
import {type Ledger, ledgersQuery} from "./queries";

// buildLedgerColumns are the columns of the ledgers' table; the name opens the ledger.
function buildLedgerColumns(t: TFunction<"ledger">): ColumnDef<Ledger>[] {
  return [
    {
      accessorKey: "name",
      header: t("ledgers.name"),
      enableSorting: true,
      cell: ({row}) => (
        <Link
          to="/ledger/$ledgerId"
          params={{ledgerId: row.original.id}}
          className="font-medium text-primary hover:underline"
        >
          {row.original.name}
        </Link>
      ),
    },
    {
      id: "timezone",
      accessorFn: (ledger) => ledger.timezone ?? "",
      header: t("ledgers.timezone"),
      enableSorting: true,
      cell: ({row}) =>
        row.original.timezone || <span className="text-muted-foreground">{t("ledgers.noTimezone")}</span>,
    },
    {
      accessorKey: "created_at",
      header: t("ledgers.createdAt"),
      enableSorting: true,
      meta: {align: "right"},
      cell: ({row}) => <span className="text-muted-foreground">{formatDate(row.original.created_at)}</span>,
    },
  ];
}

// LedgersPage lists the organization's ledgers, the books every account and transaction lives in.
export function LedgersPage() {
  const {t} = useTranslation("ledger");
  const me = useMe();
  const [creating, setCreating] = useState(false);
  const {data, error, isPending, refetch, fetchNextPage, hasNextPage, isFetchingNextPage} =
    useInfiniteQuery(ledgersQuery);
  const ledgers = data?.pages.flatMap((page) => page.data) ?? [];
  const creatable = canCall(me, "kura.createLedger");

  return (
    <>
      <PageHeader
        title={t("ledgers.title")}
        subtitle={t("ledgers.subtitle")}
        actions={creatable && <CreateLedgerDialog open={creating} onOpenChange={setCreating} />}
      />
      <DataTable
        label={t("ledgers.title")}
        columns={buildLedgerColumns(t)}
        data={ledgers}
        isPending={isPending}
        error={error}
        onRetry={() => void refetch()}
        getRowId={(ledger) => ledger.id}
        search={{
          placeholder: t("ledgers.search"),
          searchText: (ledger) => `${ledger.name} ${ledger.timezone ?? ""}`,
        }}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        fetchNextPage={fetchNextPage}
        empty={
          <EmptyState
            icon={RiBookOpenLine}
            title={t("ledgers.empty")}
            description={t("ledgers.emptyHint")}
            action={
              creatable && (
                <Button variant="outline" onClick={() => setCreating(true)}>
                  <RiAddLine />
                  {t("ledgers.new")}
                </Button>
              )
            }
          />
        }
      />
    </>
  );
}

// The ledger's time zone is an IANA name, as Kura expects it (America/Sao_Paulo); the browser's own is the default.
const browserTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const timeZoneOptions = Intl.supportedValuesOf("timeZone").map((zone) => ({
  value: zone,
  label: zone.replaceAll("_", " "),
}));

function buildLedgerSchema(t: TFunction<"org">) {
  return z.object({name: z.string().trim().min(1, t("validation.required")), timezone: z.string().trim()});
}

type LedgerForm = z.infer<ReturnType<typeof buildLedgerSchema>>;

function CreateLedgerDialog({open, onOpenChange}: {open: boolean; onOpenChange: (open: boolean) => void}) {
  const {t} = useTranslation("ledger");
  const {t: tv} = useTranslation("org");
  const [key, renewKey] = useIdempotencyKey();
  const queryClient = useQueryClient();
  const form = useForm<LedgerForm>({
    resolver: zodResolver(buildLedgerSchema(tv)),
    defaultValues: {name: "", timezone: browserTimeZone},
  });
  const create = useMutation({
    mutationFn: (body: LedgerForm) =>
      readData(
        kura.POST("/kura/v1/ledgers", {
          params: {header: {"Idempotency-Key": key}},
          body: {name: body.name, timezone: body.timezone || undefined},
        }),
      ),
    onSuccess: (ledger) => {
      toast.success(t("ledgers.created", {name: ledger.name}));
      onOpenChange(false);
      form.reset();
      renewKey();
      showCreated(queryClient, ["kura", "ledgers"], ledger, ["kura", "ledgers", ledger.id]);
    },
  });

  return (
    <FormDialog
      label={t("ledgers.new")}
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) create.reset();
      }}
      pending={create.isPending}
      error={create.error}
      onSubmit={(event) => void form.handleSubmit((body) => create.mutate(body))(event)}
    >
      <Field id="ledger-name" label={t("ledgers.name")} error={form.formState.errors.name?.message}>
        <Input id="ledger-name" autoComplete="off" {...form.register("name")} />
      </Field>
      <Field id="ledger-timezone" label={t("ledgers.timezone")} hint={t("ledgers.timezoneHelp")}>
        <Controller
          control={form.control}
          name="timezone"
          render={({field}) => (
            <SearchSelect
              id="ledger-timezone"
              options={timeZoneOptions}
              value={field.value}
              onChange={field.onChange}
              placeholder={t("ledgers.timezoneHint")}
              searchPlaceholder={t("ledgers.timezoneSearch")}
              emptyText={t("ledgers.timezoneEmpty")}
            />
          )}
        />
      </Field>
    </FormDialog>
  );
}
