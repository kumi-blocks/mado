import {useState} from "react";
import {useInfiniteQuery, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiArrowGoBackLine, RiEyeLine, RiHistoryLine, RiMore2Line} from "@remixicon/react";
import {toast} from "sonner";
import {Badge} from "@/components/ui/badge";
import {Button} from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {Field, FieldDescription, FieldError, FieldGroup, FieldLabel} from "@/components/ui/field";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle} from "@/components/ui/sheet";
import {Skeleton} from "@/components/ui/skeleton";
import {ToggleGroup, ToggleGroupItem} from "@/components/ui/toggle-group";
import {DataTable} from "@/components/data/DataTable";
import {DateTime} from "@/components/data/DateTime";
import {type DetailItem, DetailList} from "@/components/data/DetailList";
import {EmptyState} from "@/components/data/EmptyState";
import {Section} from "@/components/data/Section";
import {StatusBadge, type Tone} from "@/components/data/StatusBadge";
import {FormDialog} from "@/components/FormDialog";
import {PendingButton} from "@/components/PendingButton";
import {notifyProblem, ProblemAlert} from "@/components/ProblemAlert";
import {nagare} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {formatDate} from "@/lib/dates";
import {type DateRange, DateRangePicker, readInstants} from "@/routes/audit/DateRangePicker";
import {JsonBlock} from "./JsonBlock";
import {
  type Delivery,
  type DeliveryAttempt,
  type DeliveryStatus,
  deliveriesQuery,
  deliveryQuery,
  eventQuery,
} from "./queries";

const deliveryTones: Record<DeliveryStatus, Tone> = {pending: "info", delivered: "success", dead: "danger"};
const statuses: DeliveryStatus[] = ["pending", "delivered", "dead"];

// DeliveryStatusBadge shows where a delivery stands, in a word and a colour.
export function DeliveryStatusBadge({status}: {status: DeliveryStatus}) {
  const {t} = useTranslation("events");
  return <StatusBadge tone={deliveryTones[status]}>{t(`deliveries.${status}`)}</StatusBadge>;
}

// ResponseBadge shows the HTTP status the endpoint answered, green for 2xx and red otherwise.
export function ResponseBadge({status}: {status: number}) {
  return (
    <Badge variant={status < 300 ? "secondary" : "destructive"} className="font-mono tabular-nums">
      {status}
    </Badge>
  );
}

function LastAnswer({delivery}: {delivery: Delivery}) {
  const {last_response_status: status, last_error: failure} = delivery;
  if (status !== undefined) return <ResponseBadge status={status} />;
  if (!failure) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="block truncate text-xs text-destructive" title={failure}>
      {failure}
    </span>
  );
}

// buildDeliveryColumns are the columns of a webhook's deliveries; the event opens the delivery on the side, and a
// delivery not yet delivered can be retried from its menu.
function buildDeliveryColumns(
  t: TFunction<"events">,
  open: (delivery: Delivery) => void,
  retry: ((delivery: Delivery) => void) | undefined,
  retrying: string | undefined,
): ColumnDef<Delivery>[] {
  return [
    {
      accessorKey: "event_type",
      header: t("deliveries.event"),
      enableSorting: true,
      cell: ({row}) => (
        <span className="flex min-w-0 flex-col">
          <button
            type="button"
            className="w-fit text-left font-mono text-[13px] link"
            aria-label={t("deliveries.open", {type: row.original.event_type})}
            onClick={() => open(row.original)}
          >
            {row.original.event_type}
          </button>
          <span className="truncate font-mono text-xs text-muted-foreground">{row.original.event_id}</span>
        </span>
      ),
    },
    {
      accessorKey: "status",
      header: t("deliveries.status"),
      enableSorting: true,
      cell: ({row}) => <DeliveryStatusBadge status={row.original.status} />,
    },
    {
      accessorKey: "attempts",
      header: t("deliveries.attempts"),
      enableSorting: true,
      meta: {align: "right", className: "tabular-nums"},
    },
    {
      id: "last_response",
      header: t("deliveries.lastResponse"),
      meta: {className: "max-w-56"},
      cell: ({row}) => <LastAnswer delivery={row.original} />,
    },
    {
      accessorKey: "created_at",
      header: t("deliveries.createdAt"),
      enableSorting: true,
      meta: {align: "right"},
      cell: ({row}) => <DateTime value={row.original.created_at} className="text-muted-foreground" />,
    },
    {
      id: "actions",
      header: () => <span className="sr-only">{t("deliveries.actions")}</span>,
      meta: {align: "right", className: "w-12"},
      cell: ({row}) => (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("deliveries.actionsFor", {type: row.original.event_type})}
                className="text-muted-foreground"
              />
            }
          >
            <RiMore2Line />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => open(row.original)}>
                <RiEyeLine />
                {t("deliveries.view")}
              </DropdownMenuItem>
              {retry && row.original.status !== "delivered" && (
                <DropdownMenuItem disabled={retrying === row.original.id} onClick={() => retry(row.original)}>
                  <RiArrowGoBackLine />
                  {t("deliveries.retry")}
                </DropdownMenuItem>
              )}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ];
}

function AttemptList({attempts}: {attempts: DeliveryAttempt[]}) {
  const {t} = useTranslation("events");
  if (attempts.length === 0) return <p className="text-sm text-muted-foreground">{t("deliveries.noAttempts")}</p>;
  return (
    <ol className="flex flex-col overflow-hidden rounded-lg border">
      {attempts
        .toSorted((a, b) => b.number - a.number)
        .map((attempt) => (
          <li key={attempt.number} className="flex flex-col gap-1 border-b px-3 py-2.5 last:border-b-0">
            <div className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-sm">
                <span className="text-muted-foreground tabular-nums">#{attempt.number}</span>
                {attempt.response_status !== undefined ? (
                  <ResponseBadge status={attempt.response_status} />
                ) : (
                  <Badge variant="destructive">{t("deliveries.noResponse")}</Badge>
                )}
                <span className="text-xs text-muted-foreground tabular-nums">
                  {t("deliveries.duration", {ms: attempt.duration_ms})}
                </span>
              </span>
              <DateTime value={attempt.attempted_at} className="text-xs text-muted-foreground" />
            </div>
            {attempt.error && <p className="font-mono text-xs break-all text-destructive">{attempt.error}</p>}
          </li>
        ))}
    </ol>
  );
}

function DeliveryDetails({subscriptionId, delivery}: {subscriptionId: string; delivery: Delivery}) {
  const {t} = useTranslation("events");
  const me = useMe();
  const detail = useQuery({...deliveryQuery(subscriptionId, delivery.id), enabled: canCall(me, "nagare.getDelivery")});
  const event = useQuery({...eventQuery(delivery.event_id), enabled: canCall(me, "nagare.getEvent")});
  const current = detail.data?.delivery ?? delivery;
  const items: DetailItem[] = [
    {label: t("deliveries.status"), value: <DeliveryStatusBadge status={current.status} />},
    {label: t("deliveries.lastResponse"), value: <LastAnswer delivery={current} />},
    {label: t("deliveries.createdAt"), value: <DateTime value={current.created_at} />},
    ...(current.delivered_at
      ? [{label: t("deliveries.deliveredAt"), value: <DateTime value={current.delivered_at} />}]
      : []),
    ...(current.next_attempt_at
      ? [{label: t("deliveries.nextAttempt"), value: <DateTime value={current.next_attempt_at} />}]
      : []),
    {label: t("deliveries.id"), value: current.id, copy: current.id},
    {label: t("events.id"), value: current.event_id, copy: current.event_id},
  ];
  return (
    <div className="flex flex-col gap-6 overflow-y-auto p-6">
      <DetailList items={items} className="sm:grid-cols-[minmax(7rem,9rem)_1fr]" />
      <section className="flex flex-col gap-2" aria-label={t("deliveries.attemptsTitle")}>
        <h3 className="text-sm font-semibold">
          {t("deliveries.attemptsTitle")}
          <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">{current.attempts}</span>
        </h3>
        {detail.isPending && detail.fetchStatus !== "idle" ? (
          <Skeleton className="h-24 w-full" />
        ) : detail.error ? (
          <ProblemAlert error={detail.error} onRetry={() => void detail.refetch()} />
        ) : (
          detail.data && <AttemptList attempts={detail.data.attempts} />
        )}
      </section>
      {canCall(me, "nagare.getEvent") && (
        <section className="flex flex-col gap-2" aria-label={t("events.data")}>
          <h3 className="text-sm font-semibold">{t("deliveries.payload")}</h3>
          {event.isPending ? (
            <Skeleton className="h-40 w-full" />
          ) : event.error ? (
            <ProblemAlert error={event.error} onRetry={() => void event.refetch()} />
          ) : (
            <JsonBlock title={event.data.type} value={event.data} copyLabel={t("events.copyData")} />
          )}
        </section>
      )}
    </div>
  );
}

function DeliverySheet({
  subscriptionId,
  delivery,
  onClose,
  retry,
  retrying,
}: {
  subscriptionId: string;
  delivery: Delivery | null;
  onClose: () => void;
  retry: ((delivery: Delivery) => void) | undefined;
  retrying: boolean;
}) {
  const {t} = useTranslation("events");
  return (
    <Sheet open={delivery !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full gap-0 data-[side=right]:sm:max-w-xl">
        {delivery && (
          <>
            <SheetHeader className="border-b">
              <SheetTitle className="font-mono text-base">{delivery.event_type}</SheetTitle>
              <SheetDescription>{t("deliveries.sheetHint", {time: formatDate(delivery.created_at)})}</SheetDescription>
            </SheetHeader>
            <DeliveryDetails subscriptionId={subscriptionId} delivery={delivery} />
            {retry && delivery.status !== "delivered" && (
              <SheetFooter className="border-t sm:flex-row sm:justify-end">
                <PendingButton pending={retrying} onClick={() => retry(delivery)}>
                  {!retrying && <RiArrowGoBackLine data-icon="inline-start" />}
                  {t("deliveries.retry")}
                </PendingButton>
              </SheetFooter>
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

// DeliveriesSection lists a webhook's deliveries by status, opens one on the side, retries it and replays the dead.
export function DeliveriesSection({subscriptionId}: {subscriptionId: string}) {
  const {t} = useTranslation("events");
  const {t: tc} = useTranslation();
  const me = useMe();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<DeliveryStatus | "">("");
  const [opened, setOpened] = useState<Delivery | null>(null);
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
    onSuccess: async (updated) => {
      toast.success(t("deliveries.retried"));
      setOpened((current) => (current?.id === updated.id ? updated : current));
      await queryClient.invalidateQueries({queryKey: ["nagare", "deliveries", subscriptionId]});
    },
    onError: (failure) => notifyProblem(failure, tc),
  });
  const retryable = canCall(me, "nagare.retryDelivery") ? (delivery: Delivery) => retry.mutate(delivery) : undefined;
  const retrying = retry.isPending ? retry.variables?.id : undefined;
  const columns = buildDeliveryColumns(t, setOpened, retryable, retrying);
  const items = [
    {value: "all", label: t("deliveries.all")},
    ...statuses.map((s) => ({value: s, label: t(`deliveries.${s}`)})),
  ];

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
            items={items}
            value={status || "all"}
            onValueChange={(value) => setStatus(statuses.find((s) => s === value) ?? "")}
          >
            <SelectTrigger aria-label={t("deliveries.status")} className="w-auto min-w-40">
              <span className="text-muted-foreground">{t("deliveries.status")}:</span>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {items.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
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
      <DeliverySheet
        subscriptionId={subscriptionId}
        delivery={opened}
        onClose={() => setOpened(null)}
        retry={retryable}
        retrying={opened !== null && retrying === opened.id}
      />
    </Section>
  );
}

const windows = ["1h", "24h", "7d", "custom"] as const;
type Window = (typeof windows)[number];
const windowHours: Record<Exclude<Window, "custom">, number> = {"1h": 1, "24h": 24, "7d": 168};

function readWindow(period: Window, days: DateRange | undefined): {since?: string; until?: string} {
  if (period === "custom") {
    const {from, to} = readInstants(days);
    return {since: from, until: to};
  }
  const now = Date.now();
  return {since: new Date(now - windowHours[period] * 3600_000).toISOString(), until: new Date(now).toISOString()};
}

function ReplayDialog({subscriptionId}: {subscriptionId: string}) {
  const {t} = useTranslation("events");
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [period, setPeriod] = useState<Window>("24h");
  const [days, setDays] = useState<DateRange | undefined>(undefined);
  const [checked, setChecked] = useState(false);
  const replay = useMutation({
    mutationFn: (range: {since: string; until: string}) =>
      readData(
        nagare.POST("/nagare/v1/subscriptions/{subscription_id}/replays", {
          params: {path: {subscription_id: subscriptionId}},
          body: range,
        }),
      ),
    onSuccess: async (result) => {
      setOpen(false);
      setChecked(false);
      toast.success(t("deliveries.replayed", {count: result.replayed}));
      await queryClient.invalidateQueries({queryKey: ["nagare", "deliveries", subscriptionId]});
    },
  });
  const rangeError = checked && period === "custom" && !days?.from ? t("deliveries.rangeError") : undefined;
  return (
    <FormDialog
      label={t("deliveries.replay")}
      description={t("deliveries.replayHint")}
      submitLabel={t("deliveries.replaySubmit")}
      icon={<RiHistoryLine data-icon="inline-start" />}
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
        const {since, until} = readWindow(period, days);
        if (since && until) replay.mutate({since, until});
      }}
    >
      <FieldGroup>
        <Field>
          <FieldLabel id="replay-period-label">{t("deliveries.period")}</FieldLabel>
          <ToggleGroup
            aria-labelledby="replay-period-label"
            variant="outline"
            value={[period]}
            onValueChange={(next: string[]) => setPeriod(windows.find((w) => w === next[0]) ?? period)}
          >
            {windows.map((w) => (
              <ToggleGroupItem key={w} value={w} className="px-3">
                {t(`deliveries.windows.${w}`)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          {period !== "custom" && <FieldDescription>{t("deliveries.windowHint")}</FieldDescription>}
        </Field>
        {period === "custom" && (
          <Field data-invalid={rangeError ? true : undefined}>
            <FieldLabel htmlFor="replay-days">{t("deliveries.days")}</FieldLabel>
            <DateRangePicker id="replay-days" value={days} onChange={setDays} className="w-full" />
            {rangeError ? (
              <FieldError>{rangeError}</FieldError>
            ) : (
              <FieldDescription>{t("deliveries.daysHint")}</FieldDescription>
            )}
          </Field>
        )}
      </FieldGroup>
    </FormDialog>
  );
}
