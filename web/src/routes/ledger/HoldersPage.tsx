import {useState} from "react";
import {useInfiniteQuery, useMutation, useQueryClient} from "@tanstack/react-query";
import {Link, useNavigate} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import {zodResolver} from "@hookform/resolvers/zod";
import type {TFunction} from "i18next";
import {Controller, useForm} from "react-hook-form";
import {useTranslation} from "react-i18next";
import {RiAddLine, RiTeamLine} from "@remixicon/react";
import {toast} from "sonner";
import {z} from "zod";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {DataTable} from "@/components/data/DataTable";
import {EmptyState} from "@/components/data/EmptyState";
import {PageHeader} from "@/components/layout/PageHeader";
import {Field, formatDate} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {kura} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {useIdempotencyKey} from "@/lib/idempotency";
import {showCreated} from "@/lib/projection";
import {type Holder, holdersQuery} from "./queries";
import {HolderStatus} from "./LedgerParts";

const holderTypes: Holder["type"][] = ["individual", "company"];

// formatDocument shows a CPF or a CNPJ with its punctuation; Kura keeps it without.
export function formatDocument(document: string, type: Holder["type"]): string {
  if (type === "individual" && /^\d{11}$/.test(document)) {
    return document.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
  }
  if (type === "company" && /^[0-9A-Z]{12}\d{2}$/.test(document)) {
    return document.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, "$1.$2.$3/$4-$5");
  }
  return document;
}

function buildHolderColumns(t: TFunction<"ledger">): ColumnDef<Holder>[] {
  return [
    {
      accessorKey: "name",
      header: t("holders.name"),
      enableSorting: true,
      cell: ({row}) => (
        <Link
          to="/ledger/holders/$holderId"
          params={{holderId: row.original.id}}
          className="font-medium text-primary hover:underline"
        >
          {row.original.name}
        </Link>
      ),
    },
    {
      accessorKey: "document",
      header: t("holders.document"),
      meta: {mono: true},
      cell: ({row}) => formatDocument(row.original.document, row.original.type),
    },
    {
      accessorKey: "type",
      header: t("holders.type"),
      enableSorting: true,
      cell: ({row}) => t(`holders.types.${row.original.type}`),
    },
    {
      accessorKey: "status",
      header: t("holders.status"),
      enableSorting: true,
      cell: ({row}) => <HolderStatus status={row.original.status} />,
    },
    {
      accessorKey: "created_at",
      header: t("holders.createdAt"),
      enableSorting: true,
      meta: {align: "right", className: "text-muted-foreground"},
      cell: ({row}) => formatDate(row.original.created_at),
    },
  ];
}

// HoldersPage is Ledger > Holders: the people and companies the tenant's accounts belong to, by CPF or CNPJ.
export function HoldersPage() {
  const {t} = useTranslation("ledger");
  const me = useMe();
  const [creating, setCreating] = useState(false);
  const {data, error, isPending, refetch, fetchNextPage, hasNextPage, isFetchingNextPage} =
    useInfiniteQuery(holdersQuery);
  const holders = data?.pages.flatMap((page) => page.data) ?? [];
  const creatable = canCall(me, "kura.createHolder");
  return (
    <>
      <PageHeader
        title={t("holders.title")}
        subtitle={t("holders.subtitle")}
        actions={creatable && <CreateHolderDialog open={creating} onOpenChange={setCreating} />}
      />
      <DataTable
        label={t("holders.title")}
        columns={buildHolderColumns(t)}
        data={holders}
        isPending={isPending}
        error={error}
        onRetry={() => void refetch()}
        getRowId={(holder) => holder.id}
        search={{
          placeholder: t("holders.search"),
          searchText: (holder) => `${holder.name} ${holder.document} ${formatDocument(holder.document, holder.type)}`,
        }}
        filters={[
          {
            columnId: "type",
            label: t("holders.type"),
            options: holderTypes.map((type) => ({value: type, label: t(`holders.types.${type}`)})),
          },
          {
            columnId: "status",
            label: t("holders.status"),
            options: (["active", "inactive"] as const).map((status) => ({
              value: status,
              label: t(`holders.statuses.${status}`),
            })),
          },
        ]}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        fetchNextPage={fetchNextPage}
        empty={
          <EmptyState
            icon={RiTeamLine}
            title={t("holders.empty")}
            description={t("holders.emptyHint")}
            action={
              creatable && (
                <Button variant="outline" onClick={() => setCreating(true)}>
                  <RiAddLine />
                  {t("holders.new")}
                </Button>
              )
            }
          />
        }
      />
    </>
  );
}

function buildHolderSchema(t: TFunction<"ledger">) {
  return z
    .object({
      name: z.string().trim().min(1, t("holders.required")).max(255),
      type: z.enum(["individual", "company"]),
      document: z.string().trim(),
    })
    .superRefine((value, context) => {
      const bare = value.document.replace(/[.\-/\s]/g, "").toUpperCase();
      const valid = value.type === "individual" ? /^\d{11}$/.test(bare) : /^[0-9A-Z]{12}\d{2}$/.test(bare);
      if (!valid) {
        context.addIssue({
          code: "custom",
          path: ["document"],
          message: value.type === "individual" ? t("holders.cpfError") : t("holders.cnpjError"),
        });
      }
    });
}

type HolderForm = z.infer<ReturnType<typeof buildHolderSchema>>;

function CreateHolderDialog({open, onOpenChange}: {open: boolean; onOpenChange: (open: boolean) => void}) {
  const {t} = useTranslation("ledger");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [key, renewKey] = useIdempotencyKey();
  const form = useForm<HolderForm>({
    resolver: zodResolver(buildHolderSchema(t)),
    defaultValues: {name: "", type: "individual", document: ""},
  });
  const create = useMutation({
    mutationFn: (body: HolderForm) =>
      readData(kura.POST("/kura/v1/holders", {params: {header: {"Idempotency-Key": key}}, body})),
    onSuccess: async (holder) => {
      renewKey();
      form.reset();
      onOpenChange(false);
      toast.success(t("holders.created", {name: holder.name}));
      showCreated(queryClient, holdersQuery.queryKey, holder, ["kura", "holders", holder.id]);
      await navigate({to: "/ledger/holders/$holderId", params: {holderId: holder.id}});
    },
  });
  const errors = form.formState.errors;
  return (
    <FormDialog
      label={t("holders.new")}
      description={t("holders.newHint")}
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) create.reset();
      }}
      pending={create.isPending}
      error={create.error}
      onSubmit={(event) => void form.handleSubmit((body) => create.mutate(body))(event)}
    >
      <Field id="holder-name" label={t("holders.name")} error={errors.name?.message}>
        <Input id="holder-name" autoComplete="off" {...form.register("name")} />
      </Field>
      <Field id="holder-type" label={t("holders.type")}>
        <Controller
          control={form.control}
          name="type"
          render={({field}) => (
            <Select
              items={holderTypes.map((type) => ({value: type, label: t(`holders.types.${type}`)}))}
              value={field.value}
              onValueChange={(type) => field.onChange(type === "company" ? "company" : "individual")}
            >
              <SelectTrigger id="holder-type" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {holderTypes.map((type) => (
                    <SelectItem key={type} value={type}>
                      {t(`holders.types.${type}`)}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          )}
        />
      </Field>
      <Field
        id="holder-document"
        label={t("holders.document")}
        hint={t("holders.documentHint")}
        error={errors.document?.message}
      >
        <Input id="holder-document" autoComplete="off" className="font-mono" {...form.register("document")} />
      </Field>
    </FormDialog>
  );
}
