import {useState} from "react";
import {useInfiniteQuery, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useNavigate, useParams} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {
  RiArrowGoBackLine,
  RiDeleteBinLine,
  RiErrorWarningLine,
  RiHistoryLine,
  RiKey2Line,
  RiPauseLine,
  RiPlayLine,
} from "@remixicon/react";
import {toast} from "sonner";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Skeleton} from "@/components/ui/skeleton";
import {DataTable} from "@/components/data/DataTable";
import {type DetailItem, DetailList} from "@/components/data/DetailList";
import {EmptyState} from "@/components/data/EmptyState";
import {Section} from "@/components/data/Section";
import {StatusBadge, type Tone} from "@/components/data/StatusBadge";
import {BackLink, PageHeader} from "@/components/layout/PageHeader";
import {ConfirmAction} from "@/components/ConfirmAction";
import {Field, formatDate} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {PendingButton} from "@/components/PendingButton";
import {notifyProblem, ProblemAlert} from "@/components/ProblemAlert";
import {SecretReveal} from "@/components/SecretReveal";
import {nagare} from "@/api/client";
import {readData, sendCommand} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {EventTypePicker} from "./EventTypePicker";
import {type Delivery, type DeliveryStatus, deliveriesQuery, type Subscription, subscriptionQuery} from "./queries";
import {EventTypeList, isHttpsURL, SubscriptionStatus} from "./SubscriptionsPage";

const deliveryTones: Record<DeliveryStatus, Tone> = {pending: "info", delivered: "success", dead: "danger"};
const statuses: DeliveryStatus[] = ["pending", "delivered", "dead"];

function buildSubscriptionItems(t: TFunction<"events">, subscription: Subscription): DetailItem[] {
  return [
    {label: t("subscriptions.id"), value: subscription.id, copy: subscription.id},
    {label: t("subscriptions.url"), value: subscription.url, copy: subscription.url},
    {label: t("subscriptions.eventTypes"), value: <EventTypeList types={subscription.event_types} />},
    {label: t("subscriptions.createdAt"), value: formatDate(subscription.created_at)},
    {label: t("subscriptions.updatedAt"), value: formatDate(subscription.updated_at)},
  ];
}

function LoadingSubscription() {
  return (
    <div className="grid gap-6" aria-busy>
      <div className="grid gap-2">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-7 w-80" />
      </div>
      <Skeleton className="h-36 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

// SubscriptionPage is one webhook: its summary and actions, its deliveries, and the form that changes it.
export function SubscriptionPage() {
  const {t} = useTranslation("events");
  const me = useMe();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const {subscriptionId} = useParams({from: "/console/events/subscriptions/$subscriptionId"});
  const {data: subscription, error, isPending, refetch} = useQuery(subscriptionQuery(subscriptionId));
  const [secret, setSecret] = useState("");
  const writable = canCall(me, "nagare.updateSubscription");
  const back = <BackLink to="/events/subscriptions" label={t("subscriptions.title")} />;

  const store = async (updated: Subscription) => {
    queryClient.setQueryData(subscriptionQuery(subscriptionId).queryKey, updated);
    await queryClient.invalidateQueries({queryKey: ["nagare", "subscriptions"], exact: true});
  };
  const changeStatus = async (status: "active" | "paused") => {
    await store(
      await readData(
        nagare.PATCH("/nagare/v1/subscriptions/{subscription_id}", {
          params: {path: {subscription_id: subscriptionId}},
          body: {status},
        }),
      ),
    );
    toast.success(status === "paused" ? t("subscriptions.pauseDone") : t("subscriptions.resumeDone"));
  };
  const rotate = async () => {
    const rotation = await readData(
      nagare.POST("/nagare/v1/subscriptions/{subscription_id}/secret/rotate", {
        params: {path: {subscription_id: subscriptionId}},
        body: {},
      }),
    );
    setSecret(rotation.secret);
  };
  const remove = async () => {
    await sendCommand(
      nagare.DELETE("/nagare/v1/subscriptions/{subscription_id}", {params: {path: {subscription_id: subscriptionId}}}),
    );
    toast.success(t("subscriptions.deleted"));
    queryClient.removeQueries({queryKey: subscriptionQuery(subscriptionId).queryKey});
    await queryClient.invalidateQueries({queryKey: ["nagare", "subscriptions"], exact: true});
    await navigate({to: "/events/subscriptions"});
  };

  if (isPending) return <LoadingSubscription />;
  if (error) {
    return (
      <>
        <PageHeader back={back} title={t("subscriptions.title")} />
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      </>
    );
  }

  return (
    <>
      <PageHeader
        back={back}
        title={<span className="font-mono text-lg">{subscription.url}</span>}
        badges={<SubscriptionStatus subscription={subscription} />}
        subtitle={subscription.description}
        actions={
          <>
            {writable && subscription.status === "active" && (
              <ConfirmAction
                icon={<RiPauseLine />}
                label={t("subscriptions.pause")}
                title={t("subscriptions.pauseTitle")}
                description={t("subscriptions.pauseConfirm", {url: subscription.url})}
                onConfirm={() => changeStatus("paused")}
              />
            )}
            {writable && subscription.status !== "active" && (
              <ConfirmAction
                icon={<RiPlayLine />}
                label={t("subscriptions.resume")}
                title={t("subscriptions.resumeTitle")}
                description={t("subscriptions.resumeConfirm", {url: subscription.url})}
                onConfirm={() => changeStatus("active")}
              />
            )}
            {canCall(me, "nagare.rotateSubscriptionSecret") && (
              <ConfirmAction
                icon={<RiKey2Line />}
                label={t("subscriptions.rotate")}
                title={t("subscriptions.rotateTitle")}
                description={t("subscriptions.rotateConfirm")}
                onConfirm={rotate}
              />
            )}
            {canCall(me, "nagare.deleteSubscription") && (
              <ConfirmAction
                destructive
                icon={<RiDeleteBinLine />}
                label={t("subscriptions.delete")}
                title={t("subscriptions.deleteTitle")}
                description={t("subscriptions.deleteConfirm", {url: subscription.url})}
                onConfirm={remove}
              />
            )}
          </>
        }
      />
      <div className="grid gap-8">
        {subscription.status === "disabled" && subscription.disabled_reason && (
          <Alert variant="destructive">
            <RiErrorWarningLine className="size-4" />
            <AlertTitle>{t("subscriptions.disabledTitle")}</AlertTitle>
            <AlertDescription>
              {t("subscriptions.disabledReason", {reason: t(`subscriptions.${subscription.disabled_reason}`)})}
            </AlertDescription>
          </Alert>
        )}
        <DetailList items={buildSubscriptionItems(t, subscription)} />
        {canCall(me, "nagare.listDeliveries") && <DeliveriesSection subscriptionId={subscriptionId} />}
        {writable && <EditSubscriptionSection key={subscription.version} subscription={subscription} onSaved={store} />}
      </div>
      <SecretReveal
        title={t("subscriptions.secretTitle")}
        hint={t("subscriptions.secretRotated")}
        secret={secret}
        onClose={() => setSecret("")}
      />
    </>
  );
}

function EditSubscriptionSection({
  subscription,
  onSaved,
}: {
  subscription: Subscription;
  onSaved: (subscription: Subscription) => Promise<void>;
}) {
  const {t} = useTranslation("events");
  const [url, setURL] = useState(subscription.url);
  const [description, setDescription] = useState(subscription.description ?? "");
  const [types, setTypes] = useState(subscription.event_types);
  const [checked, setChecked] = useState(false);
  const save = useMutation({
    mutationFn: () =>
      readData(
        nagare.PATCH("/nagare/v1/subscriptions/{subscription_id}", {
          params: {path: {subscription_id: subscription.id}},
          body: {url: url.trim(), description: description.trim(), event_types: types},
        }),
      ),
    onSuccess: async (updated) => {
      await onSaved(updated);
      toast.success(t("subscriptions.saved"));
    },
  });
  const urlError = checked && !isHttpsURL(url.trim()) ? t("subscriptions.urlError") : undefined;
  const typesError = checked && types.length === 0 ? t("subscriptions.pickTypes") : undefined;

  return (
    <Section framed title={t("subscriptions.edit")} description={t("subscriptions.editHint")}>
      <form
        noValidate
        className="grid max-w-2xl gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          setChecked(true);
          if (isHttpsURL(url.trim()) && types.length > 0) save.mutate();
        }}
      >
        <ProblemAlert error={save.error} />
        <Field id="edit-url" label={t("subscriptions.url")} hint={t("subscriptions.urlHelp")} error={urlError}>
          <Input
            id="edit-url"
            type="url"
            autoComplete="off"
            className="font-mono"
            aria-invalid={urlError !== undefined}
            value={url}
            onChange={(event) => setURL(event.target.value)}
          />
        </Field>
        <Field
          id="edit-description"
          label={t("subscriptions.description")}
          optional={t("form.optional")}
          hint={t("subscriptions.descriptionHelp")}
        >
          <Input
            id="edit-description"
            autoComplete="off"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Field>
        <Field
          id="edit-types"
          label={t("subscriptions.eventTypes")}
          hint={t("subscriptions.eventTypesHelp")}
          error={typesError}
        >
          <EventTypePicker
            id="edit-types"
            label={t("subscriptions.eventTypes")}
            value={types}
            onChange={setTypes}
            invalid={typesError !== undefined}
          />
        </Field>
        <div className="flex justify-end border-t pt-4">
          <PendingButton type="submit" pending={save.isPending}>
            {t("subscriptions.saveChanges")}
          </PendingButton>
        </div>
      </form>
    </Section>
  );
}

// buildDeliveryColumns are the columns of a webhook's deliveries; a delivery not yet delivered can be retried.
function buildDeliveryColumns(
  t: TFunction<"events">,
  retry: ((delivery: Delivery) => void) | undefined,
  retrying: string | undefined,
): ColumnDef<Delivery>[] {
  return [
    {
      accessorKey: "event_type",
      header: t("deliveries.event"),
      enableSorting: true,
      cell: ({row}) => (
        <span className="grid">
          <code className="font-mono text-[13px]">{row.original.event_type}</code>
          <span className="font-mono text-xs text-muted-foreground">{row.original.event_id}</span>
        </span>
      ),
    },
    {
      accessorKey: "status",
      header: t("deliveries.status"),
      enableSorting: true,
      cell: ({row}) => (
        <StatusBadge tone={deliveryTones[row.original.status]}>{t(`deliveries.${row.original.status}`)}</StatusBadge>
      ),
    },
    {accessorKey: "attempts", header: t("deliveries.attempts"), enableSorting: true, meta: {align: "right"}},
    {
      id: "last_response",
      header: t("deliveries.lastResponse"),
      meta: {className: "max-w-56"},
      cell: ({row}) => {
        const {last_response_status: status, last_error: failure} = row.original;
        if (status !== undefined) {
          return (
            <code className="font-mono text-[13px]" title={failure}>
              {status}
            </code>
          );
        }
        return (
          failure && (
            <span className="block truncate text-xs text-destructive" title={failure}>
              {failure}
            </span>
          )
        );
      },
    },
    {
      accessorKey: "created_at",
      header: t("deliveries.createdAt"),
      enableSorting: true,
      meta: {align: "right"},
      cell: ({row}) => <span className="text-muted-foreground">{formatDate(row.original.created_at)}</span>,
    },
    {
      id: "actions",
      header: () => <span className="sr-only">{t("deliveries.retry")}</span>,
      meta: {align: "right"},
      cell: ({row}) =>
        retry &&
        row.original.status !== "delivered" && (
          <PendingButton
            variant="ghost"
            size="sm"
            aria-label={t("deliveries.retryLabel", {type: row.original.event_type})}
            pending={retrying === row.original.id}
            onClick={() => retry(row.original)}
          >
            <RiArrowGoBackLine />
            {t("deliveries.retry")}
          </PendingButton>
        ),
    },
  ];
}

function DeliveriesSection({subscriptionId}: {subscriptionId: string}) {
  const {t} = useTranslation("events");
  const {t: tc} = useTranslation();
  const me = useMe();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<DeliveryStatus | "">("");
  const {data, error, isPending, refetch, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(
    deliveriesQuery(subscriptionId, status),
  );
  const deliveries = data?.pages.flatMap((page) => page.data) ?? [];
  const retry = useMutation({
    mutationFn: (delivery: Delivery) =>
      readData(
        nagare.POST("/nagare/v1/subscriptions/{subscription_id}/deliveries/{delivery_id}/retry", {
          params: {path: {subscription_id: subscriptionId, delivery_id: delivery.id}},
        }),
      ),
    onSuccess: async () => {
      toast.success(t("deliveries.retried"));
      await queryClient.invalidateQueries({queryKey: ["nagare", "deliveries", subscriptionId]});
    },
    onError: (failure) => notifyProblem(failure, tc),
  });
  const columns = buildDeliveryColumns(
    t,
    canCall(me, "nagare.retryDelivery") ? (delivery) => retry.mutate(delivery) : undefined,
    retry.isPending ? retry.variables?.id : undefined,
  );

  return (
    <Section
      title={t("deliveries.title")}
      description={t("deliveries.hint")}
      actions={canCall(me, "nagare.replayDeadDeliveries") && <ReplayDialog subscriptionId={subscriptionId} />}
    >
      <DataTable
        key={status}
        label={t("deliveries.title")}
        columns={columns}
        data={deliveries}
        isPending={isPending}
        error={error}
        onRetry={() => void refetch()}
        getRowId={(delivery) => delivery.id}
        toolbar={
          <Select
            items={[
              {value: "all", label: t("deliveries.all")},
              ...statuses.map((s) => ({value: s, label: t(`deliveries.${s}`)})),
            ]}
            value={status || "all"}
            onValueChange={(value) => setStatus(statuses.find((s) => s === value) ?? "")}
          >
            <SelectTrigger aria-label={t("deliveries.status")} className="w-auto min-w-40">
              <span className="text-muted-foreground">{t("deliveries.status")}:</span>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="all">{t("deliveries.all")}</SelectItem>
                {statuses.map((s) => (
                  <SelectItem key={s} value={s}>
                    {t(`deliveries.${s}`)}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        }
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        fetchNextPage={fetchNextPage}
        empty={
          status ? (
            <EmptyState
              icon={RiHistoryLine}
              title={t("deliveries.emptyStatus")}
              description={t("deliveries.emptyStatusHint")}
            />
          ) : (
            <EmptyState icon={RiHistoryLine} title={t("deliveries.empty")} description={t("deliveries.emptyHint")} />
          )
        }
      />
    </Section>
  );
}

function toInputValue(date: Date): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function ReplayDialog({subscriptionId}: {subscriptionId: string}) {
  const {t} = useTranslation("events");
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [since, setSince] = useState(() => toInputValue(new Date(Date.now() - 24 * 3600_000)));
  const [until, setUntil] = useState(() => toInputValue(new Date()));
  const [checked, setChecked] = useState(false);
  const replay = useMutation({
    mutationFn: () =>
      readData(
        nagare.POST("/nagare/v1/subscriptions/{subscription_id}/replays", {
          params: {path: {subscription_id: subscriptionId}},
          body: {since: new Date(since).toISOString(), until: new Date(until).toISOString()},
        }),
      ),
    onSuccess: async (result) => {
      setOpen(false);
      setChecked(false);
      toast.success(t("deliveries.replayed", {count: result.replayed}));
      await queryClient.invalidateQueries({queryKey: ["nagare", "deliveries", subscriptionId]});
    },
  });
  const ordered = since !== "" && until !== "" && new Date(since) < new Date(until);
  const rangeError = checked && !ordered ? t("deliveries.rangeError") : undefined;
  return (
    <FormDialog
      label={t("deliveries.replay")}
      description={t("deliveries.replayHint")}
      icon={<RiHistoryLine />}
      triggerVariant="outline"
      triggerSize="sm"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          replay.reset();
          setChecked(false);
        }
      }}
      pending={replay.isPending}
      error={replay.error}
      onSubmit={(event) => {
        event.preventDefault();
        setChecked(true);
        if (ordered) replay.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="replay-since" label={t("deliveries.since")}>
          <Input
            id="replay-since"
            type="datetime-local"
            value={since}
            onChange={(event) => setSince(event.target.value)}
          />
        </Field>
        <Field id="replay-until" label={t("deliveries.until")} error={rangeError}>
          <Input
            id="replay-until"
            type="datetime-local"
            aria-invalid={rangeError !== undefined}
            value={until}
            onChange={(event) => setUntil(event.target.value)}
          />
        </Field>
      </div>
    </FormDialog>
  );
}
