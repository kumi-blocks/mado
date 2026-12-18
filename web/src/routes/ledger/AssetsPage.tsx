import {useState} from "react";
import {useInfiniteQuery, useMutation, useQueryClient} from "@tanstack/react-query";
import {useForm} from "react-hook-form";
import {zodResolver} from "@hookform/resolvers/zod";
import {z} from "zod";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {toast} from "sonner";
import {Input} from "@/components/ui/input";
import {Skeleton} from "@/components/ui/skeleton";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {PageHeader} from "@/components/layout/PageHeader";
import {Field} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {EmptyRow, LoadMore} from "@/components/LoadMore";
import {notifyProblem, ProblemAlert} from "@/components/ProblemAlert";
import {kura} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {useIdempotencyKey} from "@/lib/idempotency";
import {assetsQuery} from "./queries";
import {showCreated} from "@/lib/projection";

export function AssetsPage() {
  const {t} = useTranslation("ledger");
  const me = useMe();
  const {data, error, isPending, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(assetsQuery);
  const assets = data?.pages.flatMap((page) => page.data) ?? [];

  return (
    <>
      <PageHeader
        title={t("assets.title")}
        subtitle={t("assets.subtitle")}
        actions={canCall(me, "kura.createAsset") ? <CreateAssetDialog /> : undefined}
      />
      {error && <ProblemAlert error={error} />}
      {isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("assets.code")}</TableHead>
              <TableHead>{t("assets.name")}</TableHead>
              <TableHead>{t("assets.scale")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {assets.map((asset) => (
              <TableRow key={asset.id}>
                <TableCell className="font-mono">{asset.code}</TableCell>
                <TableCell>{asset.name}</TableCell>
                <TableCell>{asset.scale}</TableCell>
              </TableRow>
            ))}
            {assets.length === 0 && <EmptyRow columns={3} />}
          </TableBody>
        </Table>
      )}
      <LoadMore hasMore={hasNextPage} pending={isFetchingNextPage} onLoad={() => void fetchNextPage()} />
    </>
  );
}

function buildAssetSchema(t: TFunction<"org">) {
  return z.object({
    code: z.string().regex(/^[A-Z][A-Z0-9]{1,15}$/, t("validation.required")),
    name: z.string().trim().min(1, t("validation.required")),
    scale: z.coerce.number<string>().int().min(0).max(18),
  });
}

type AssetForm = z.input<ReturnType<typeof buildAssetSchema>>;
type AssetBody = z.output<ReturnType<typeof buildAssetSchema>>;

function CreateAssetDialog() {
  const {t} = useTranslation("ledger");
  const {t: tv} = useTranslation("org");
  const {t: tc} = useTranslation();
  const [open, setOpen] = useState(false);
  const [key, renewKey] = useIdempotencyKey();
  const queryClient = useQueryClient();
  const form = useForm<AssetForm, unknown, AssetBody>({
    resolver: zodResolver(buildAssetSchema(tv)),
    defaultValues: {code: "", name: "", scale: "2"},
  });
  const create = useMutation({
    mutationFn: (body: AssetBody) =>
      readData(kura.POST("/kura/v1/assets", {params: {header: {"Idempotency-Key": key}}, body})),
    onSuccess: (asset) => {
      toast.success(t("assets.created", {code: asset.code}));
      setOpen(false);
      form.reset();
      renewKey();
      showCreated(queryClient, ["kura", "assets"], asset);
    },
    onError: (error) => notifyProblem(error, tc),
  });
  const errors = form.formState.errors;

  return (
    <FormDialog
      label={t("assets.new")}
      open={open}
      onOpenChange={setOpen}
      pending={create.isPending}
      onSubmit={(event) => void form.handleSubmit((body) => create.mutate(body))(event)}
    >
      <Field id="asset-code" label={t("assets.code")} error={errors.code ? t("assets.codeHint") : undefined}>
        <Input id="asset-code" placeholder={t("assets.codeHint")} {...form.register("code")} />
      </Field>
      <Field id="asset-name" label={t("assets.name")} error={errors.name?.message}>
        <Input id="asset-name" {...form.register("name")} />
      </Field>
      <Field id="asset-scale" label={t("assets.scale")} error={errors.scale?.message}>
        <Input id="asset-scale" type="number" min={0} max={18} {...form.register("scale")} />
      </Field>
    </FormDialog>
  );
}
