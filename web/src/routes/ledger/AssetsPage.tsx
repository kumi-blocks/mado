import {useState} from "react";
import {useInfiniteQuery, useMutation, useQueryClient} from "@tanstack/react-query";
import {useForm} from "react-hook-form";
import {zodResolver} from "@hookform/resolvers/zod";
import {z} from "zod";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiAddLine, RiCoinsLine} from "@remixicon/react";
import {toast} from "sonner";
import {DateTime} from "@/components/data/DateTime";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {DataTable} from "@/components/data/DataTable";
import {EmptyState} from "@/components/data/EmptyState";
import {PageHeader} from "@/components/layout/PageHeader";
import {Field} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {kura} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {useIdempotencyKey} from "@/lib/idempotency";
import {showCreated} from "@/lib/projection";
import {type Asset, assetsQuery} from "./queries";

// buildAssetColumns are the columns of the assets' table: an asset has no page of its own, so no cell links.
function buildAssetColumns(t: TFunction<"ledger">): ColumnDef<Asset>[] {
  return [
    {
      accessorKey: "code",
      header: t("assets.code"),
      enableSorting: true,
      meta: {mono: true, className: "font-medium"},
    },
    {accessorKey: "name", header: t("assets.name"), enableSorting: true},
    {accessorKey: "scale", header: t("assets.scale"), enableSorting: true, meta: {align: "right"}},
    {
      accessorKey: "created_at",
      header: t("ledgers.createdAt"),
      enableSorting: true,
      meta: {align: "right"},
      cell: ({row}) => <DateTime value={row.original.created_at} className="text-muted-foreground" />,
    },
  ];
}

// AssetsPage lists the currencies and units the organization's ledgers move.
export function AssetsPage() {
  const {t} = useTranslation("ledger");
  const me = useMe();
  const [creating, setCreating] = useState(false);
  const {data, error, isPending, refetch, fetchNextPage, hasNextPage, isFetchingNextPage} =
    useInfiniteQuery(assetsQuery);
  const assets = data?.pages.flatMap((page) => page.data) ?? [];
  const creatable = canCall(me, "kura.createAsset");

  return (
    <>
      <PageHeader
        title={t("assets.title")}
        subtitle={t("assets.subtitle")}
        actions={creatable && <CreateAssetDialog open={creating} onOpenChange={setCreating} />}
      />
      <DataTable
        label={t("assets.title")}
        columns={buildAssetColumns(t)}
        data={assets}
        isPending={isPending}
        error={error}
        onRetry={() => void refetch()}
        getRowId={(asset) => asset.id}
        initialSort={[{id: "code", desc: false}]}
        search={{placeholder: t("assets.search"), searchText: (asset) => `${asset.code} ${asset.name}`}}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        fetchNextPage={fetchNextPage}
        empty={
          <EmptyState
            icon={RiCoinsLine}
            title={t("assets.empty")}
            description={t("assets.emptyHint")}
            action={
              creatable && (
                <Button variant="outline" onClick={() => setCreating(true)}>
                  <RiAddLine />
                  {t("assets.new")}
                </Button>
              )
            }
          />
        }
      />
    </>
  );
}

function buildAssetSchema(t: TFunction<"ledger">, tv: TFunction<"org">) {
  return z.object({
    code: z
      .string()
      .trim()
      .regex(/^[A-Z][A-Z0-9]{1,15}$/, t("assets.codeError")),
    name: z.string().trim().min(1, tv("validation.required")),
    scale: z.coerce
      .number<string>(t("assets.scaleError"))
      .int(t("assets.scaleError"))
      .min(0, t("assets.scaleError"))
      .max(18, t("assets.scaleError")),
  });
}

type AssetForm = z.input<ReturnType<typeof buildAssetSchema>>;
type AssetBody = z.output<ReturnType<typeof buildAssetSchema>>;

function CreateAssetDialog({open, onOpenChange}: {open: boolean; onOpenChange: (open: boolean) => void}) {
  const {t} = useTranslation("ledger");
  const {t: tv} = useTranslation("org");
  const [key, renewKey] = useIdempotencyKey();
  const queryClient = useQueryClient();
  const form = useForm<AssetForm, unknown, AssetBody>({
    resolver: zodResolver(buildAssetSchema(t, tv)),
    defaultValues: {code: "", name: "", scale: "2"},
  });
  const create = useMutation({
    mutationFn: (body: AssetBody) =>
      readData(kura.POST("/kura/v1/assets", {params: {header: {"Idempotency-Key": key}}, body})),
    onSuccess: (asset) => {
      toast.success(t("assets.created", {code: asset.code}));
      onOpenChange(false);
      form.reset();
      renewKey();
      showCreated(queryClient, ["kura", "assets"], asset);
    },
  });
  const errors = form.formState.errors;

  return (
    <FormDialog
      label={t("assets.new")}
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) create.reset();
      }}
      pending={create.isPending}
      error={create.error}
      onSubmit={(event) => void form.handleSubmit((body) => create.mutate(body))(event)}
    >
      <Field id="asset-code" label={t("assets.code")} error={errors.code?.message}>
        <Input
          id="asset-code"
          autoComplete="off"
          placeholder={t("assets.codeHint")}
          className="font-mono uppercase placeholder:font-sans placeholder:normal-case"
          {...form.register("code", {setValueAs: (value: string) => value.toUpperCase()})}
        />
      </Field>
      <Field id="asset-name" label={t("assets.name")} error={errors.name?.message}>
        <Input id="asset-name" autoComplete="off" {...form.register("name")} />
      </Field>
      <Field id="asset-scale" label={t("assets.scale")} hint={t("assets.scaleHelp")} error={errors.scale?.message}>
        <Input id="asset-scale" type="number" inputMode="numeric" min={0} max={18} {...form.register("scale")} />
      </Field>
    </FormDialog>
  );
}
