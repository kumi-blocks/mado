import {useState} from "react";
import {useInfiniteQuery, useMutation, useQueryClient} from "@tanstack/react-query";
import {Link, useParams} from "@tanstack/react-router";
import {Controller, useForm} from "react-hook-form";
import {zodResolver} from "@hookform/resolvers/zod";
import {z} from "zod";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {toast} from "sonner";
import {Input} from "@/components/ui/input";
import {Skeleton} from "@/components/ui/skeleton";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {PageHeader} from "@/components/layout/Shell";
import {Field, formatDate} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {EmptyRow, LoadMore} from "@/components/LoadMore";
import {notifyProblem, ProblemAlert} from "@/components/ProblemAlert";
import {kura} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {useIdempotencyKey} from "@/lib/idempotency";
import {ledgersQuery} from "./queries";
import {showCreated} from "@/lib/projection";
import {SearchSelect} from "@/components/Picker";

export function LedgersPage() {
  const {t} = useTranslation("ledger");
  const me = useMe();
  const {tenant} = useParams({from: "/t/$tenant"});
  const {data, error, isPending, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(ledgersQuery);
  const ledgers = data?.pages.flatMap((page) => page.data) ?? [];

  return (
    <>
      <PageHeader
        title={t("ledgers.title")}
        subtitle={t("ledgers.subtitle")}
        actions={canCall(me, "kura.createLedger") ? <CreateLedgerDialog /> : undefined}
      />
      {error && <ProblemAlert error={error} />}
      {isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("ledgers.name")}</TableHead>
              <TableHead>{t("ledgers.timezone")}</TableHead>
              <TableHead>{t("ledgers.createdAt")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {ledgers.map((ledger) => (
              <TableRow key={ledger.id}>
                <TableCell>
                  <Link
                    to="/t/$tenant/ledger/$ledgerId"
                    params={{tenant, ledgerId: ledger.id}}
                    className="font-medium hover:underline"
                  >
                    {ledger.name}
                  </Link>
                </TableCell>
                <TableCell>{ledger.timezone}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{formatDate(ledger.created_at)}</TableCell>
              </TableRow>
            ))}
            {ledgers.length === 0 && <EmptyRow columns={3} />}
          </TableBody>
        </Table>
      )}
      <LoadMore hasMore={hasNextPage} pending={isFetchingNextPage} onLoad={() => void fetchNextPage()} />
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

function CreateLedgerDialog() {
  const {t} = useTranslation("ledger");
  const {t: tv} = useTranslation("org");
  const {t: tc} = useTranslation();
  const [open, setOpen] = useState(false);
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
      setOpen(false);
      form.reset();
      renewKey();
      showCreated(queryClient, ["kura", "ledgers"], ledger, ["kura", "ledgers", ledger.id]);
    },
    onError: (error) => notifyProblem(error, tc),
  });

  return (
    <FormDialog
      label={t("ledgers.new")}
      open={open}
      onOpenChange={setOpen}
      pending={create.isPending}
      onSubmit={(event) => void form.handleSubmit((body) => create.mutate(body))(event)}
    >
      <Field id="ledger-name" label={t("ledgers.name")} error={form.formState.errors.name?.message}>
        <Input id="ledger-name" {...form.register("name")} />
      </Field>
      <Field id="ledger-timezone" label={t("ledgers.timezone")}>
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
