import {useState} from "react";
import {useInfiniteQuery, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useParams} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {RiPencilLine, RiWallet3Line} from "@remixicon/react";
import {toast} from "sonner";
import {DateTime} from "@/components/data/DateTime";
import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {DataTable} from "@/components/data/DataTable";
import {DetailList} from "@/components/data/DetailList";
import {EmptyState} from "@/components/data/EmptyState";
import {Section} from "@/components/data/Section";
import {BackLink, PageHeader} from "@/components/layout/PageHeader";
import {Field} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {ProblemAlert} from "@/components/ProblemAlert";
import {kura} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {useIdempotencyKey} from "@/lib/idempotency";
import {type Holder, holderAccountsQuery, holderQuery} from "./queries";
import {HolderStatus, LoadingDetail} from "./LedgerParts";
import {buildAccountColumns} from "./LedgerPage";
import {formatDocument} from "./HoldersPage";

// HolderPage is one holder: who it is, by CPF or CNPJ, and the accounts linked to it in every ledger.
export function HolderPage() {
  const {t} = useTranslation("ledger");
  const me = useMe();
  const {holderId} = useParams({from: "/console/ledger/holders/$holderId"});
  const {data: holder, error, isPending, refetch} = useQuery(holderQuery(holderId));
  const back = <BackLink to="/ledger/holders" label={t("holders.title")} />;
  if (isPending) return <LoadingDetail />;
  if (error) {
    return (
      <>
        <PageHeader back={back} title={t("holders.title")} />
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      </>
    );
  }
  const document = formatDocument(holder.document, holder.type);
  return (
    <>
      <PageHeader
        back={back}
        title={holder.name}
        subtitle={t(`holders.types.${holder.type}`)}
        badges={<HolderStatus status={holder.status} />}
        actions={canCall(me, "kura.updateHolder") && <EditHolderDialog key={holder.version} holder={holder} />}
      />
      <div className="grid gap-8">
        <DetailList
          items={[
            {label: t("holders.id"), value: holder.id, copy: holder.id},
            {label: t("holders.document"), value: document, copy: holder.document},
            {label: t("holders.type"), value: t(`holders.types.${holder.type}`)},
            {label: t("holders.createdAt"), value: <DateTime value={holder.created_at} />},
          ]}
        />
        {canCall(me, "kura.listHolderAccounts") && <HolderAccounts holderId={holderId} />}
      </div>
    </>
  );
}

function HolderAccounts({holderId}: {holderId: string}) {
  const {t} = useTranslation("ledger");
  const {data, error, isPending, refetch, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(
    holderAccountsQuery(holderId),
  );
  return (
    <Section title={t("accounts.title")} description={t("holders.accountsHint")}>
      <DataTable
        label={t("accounts.title")}
        columns={buildAccountColumns(t)}
        data={data?.pages.flatMap((page) => page.data) ?? []}
        isPending={isPending}
        error={error}
        onRetry={() => void refetch()}
        getRowId={(account) => account.id}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        fetchNextPage={fetchNextPage}
        empty={
          <EmptyState icon={RiWallet3Line} title={t("holders.noAccounts")} description={t("holders.noAccountsHint")} />
        }
      />
    </Section>
  );
}

function EditHolderDialog({holder}: {holder: Holder}) {
  const {t} = useTranslation("ledger");
  const {t: tc} = useTranslation();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [key, renewKey] = useIdempotencyKey();
  const [name, setName] = useState(holder.name);
  const [status, setStatus] = useState(holder.status);
  const [invalid, setInvalid] = useState(false);
  const save = useMutation({
    mutationFn: () =>
      readData(
        kura.PATCH("/kura/v1/holders/{holder_id}", {
          params: {path: {holder_id: holder.id}, header: {"Idempotency-Key": key}},
          body: {name: name.trim(), status},
        }),
      ),
    onSuccess: async (updated) => {
      renewKey();
      setOpen(false);
      queryClient.setQueryData(holderQuery(holder.id).queryKey, updated);
      toast.success(t("holders.saved"));
      await queryClient.invalidateQueries({queryKey: ["kura", "holders"], exact: true});
    },
  });
  return (
    <FormDialog
      label={t("holders.edit")}
      icon={<RiPencilLine />}
      triggerVariant="outline"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) save.reset();
      }}
      pending={save.isPending}
      error={save.error}
      submitLabel={tc("actions.save")}
      onSubmit={(event) => {
        event.preventDefault();
        const empty = name.trim() === "";
        setInvalid(empty);
        if (!empty) save.mutate();
      }}
    >
      <Field id="holder-edit-name" label={t("holders.name")} error={invalid ? t("holders.required") : undefined}>
        <Input
          id="holder-edit-name"
          autoComplete="off"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      <Field id="holder-edit-status" label={t("holders.status")} hint={t("holders.statusHint")}>
        <Select
          items={[
            {value: "active", label: t("holders.statuses.active")},
            {value: "inactive", label: t("holders.statuses.inactive")},
          ]}
          value={status}
          onValueChange={(value) => setStatus(value === "inactive" ? "inactive" : "active")}
        >
          <SelectTrigger id="holder-edit-status" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="active">{t("holders.statuses.active")}</SelectItem>
              <SelectItem value="inactive">{t("holders.statuses.inactive")}</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
    </FormDialog>
  );
}
