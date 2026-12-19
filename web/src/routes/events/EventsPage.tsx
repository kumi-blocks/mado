import {useState} from "react";
import {useInfiniteQuery, useMutation, useQuery} from "@tanstack/react-query";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiBaseStationLine, RiSendPlaneLine} from "@remixicon/react";
import {toast} from "sonner";
import {Field, FieldDescription, FieldLabel} from "@/components/ui/field";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Separator} from "@/components/ui/separator";
import {Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle} from "@/components/ui/sheet";
import {DataTable} from "@/components/data/DataTable";
import {DateTime} from "@/components/data/DateTime";
import {DetailList} from "@/components/data/DetailList";
import {EmptyState} from "@/components/data/EmptyState";
import {PageHeader} from "@/components/layout/PageHeader";
import {PendingButton} from "@/components/PendingButton";
import {ProblemAlert} from "@/components/ProblemAlert";
import {nagare} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {formatDate} from "@/lib/dates";
import {JsonBlock} from "./JsonBlock";
import {eventsQuery, eventTypesQuery, type StreamEvent, type Subscription, subscriptionsQuery} from "./queries";

const allTypes = "*";

// buildEventColumns are the columns of the event stream; the type opens the event on the side.
function buildEventColumns(t: TFunction<"events">, open: (event: StreamEvent) => void): ColumnDef<StreamEvent>[] {
  return [
    {
      accessorKey: "type",
      header: t("events.type"),
      enableSorting: true,
      cell: ({row}) => (
        <button
          type="button"
          className="text-left font-mono text-[13px] link"
          aria-label={t("events.open", {type: row.original.type, time: formatDate(row.original.time)})}
          onClick={() => open(row.original)}
        >
          {row.original.type}
        </button>
      ),
    },
    {
      id: "subject",
      accessorFn: (event) => event.subject ?? "",
      header: t("events.subject"),
      enableSorting: true,
      meta: {mono: true, className: "max-w-72 truncate text-xs text-muted-foreground"},
    },
    {
      accessorKey: "source",
      header: t("events.source"),
      enableSorting: true,
      meta: {mono: true, className: "text-xs text-muted-foreground"},
    },
    {
      accessorKey: "time",
      header: t("events.time"),
      enableSorting: true,
      meta: {align: "right"},
      cell: ({row}) => <DateTime value={row.original.time} className="text-muted-foreground" />,
    },
  ];
}

// EventsPage is the organization's event stream: every event its products emitted, by type, with its data.
export function EventsPage() {
  const {t} = useTranslation("events");
  const [type, setType] = useState("");
  const [opened, setOpened] = useState<StreamEvent | null>(null);
  const types = useQuery(eventTypesQuery).data?.data ?? [];
  const {data, error, isPending, refetch, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(
    eventsQuery(type),
  );
  const events = data?.pages.flatMap((page) => page.data) ?? [];
  const items = [
    {value: allTypes, label: t("events.allTypes")},
    ...types.map((eventType) => ({value: eventType.type, label: eventType.type})),
  ];

  return (
    <>
      <PageHeader title={t("events.title")} subtitle={t("events.subtitle")} />
      <DataTable
        key={type}
        label={t("events.title")}
        columns={buildEventColumns(t, setOpened)}
        data={events}
        isPending={isPending}
        error={error}
        onRetry={() => void refetch()}
        getRowId={(event) => event.id}
        search={{
          placeholder: t("events.search"),
          searchText: (event) => `${event.type} ${event.subject ?? ""} ${event.id}`,
        }}
        toolbar={
          <Select
            items={items}
            value={type || allTypes}
            onValueChange={(value) => setType(value === null || value === allTypes ? "" : value)}
          >
            <SelectTrigger aria-label={t("events.type")} className="w-auto min-w-56">
              <span className="text-muted-foreground">{t("events.type")}:</span>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {items.map((item) => (
                  <SelectItem
                    key={item.value}
                    value={item.value}
                    className={item.value === allTypes ? undefined : "font-mono text-[13px]"}
                  >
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
          type ? (
            <EmptyState
              icon={RiBaseStationLine}
              title={t("events.emptyType")}
              description={t("events.emptyTypeHint")}
            />
          ) : (
            <EmptyState icon={RiBaseStationLine} title={t("events.empty")} description={t("events.emptyHint")} />
          )
        }
      />
      <EventSheet event={opened} onClose={() => setOpened(null)} />
    </>
  );
}

function EventSheet({event, onClose}: {event: StreamEvent | null; onClose: () => void}) {
  const {t} = useTranslation("events");
  const me = useMe();
  return (
    <Sheet open={event !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full gap-0 data-[side=right]:sm:max-w-xl">
        {event && (
          <>
            <SheetHeader className="border-b">
              <SheetTitle className="font-mono text-base">{event.type}</SheetTitle>
              <SheetDescription>
                <DateTime value={event.time} />
              </SheetDescription>
            </SheetHeader>
            <div className="flex flex-col gap-6 overflow-y-auto p-6">
              <DetailList
                className="sm:grid-cols-[minmax(7rem,9rem)_1fr]"
                items={[
                  {label: t("events.id"), value: event.id, copy: event.id},
                  {label: t("events.seq"), value: event.seq, mono: true},
                  {label: t("events.source"), value: event.source, mono: true},
                  ...(event.subject ? [{label: t("events.subject"), value: event.subject, copy: event.subject}] : []),
                ]}
              />
              <JsonBlock title="data" value={event.data} copyLabel={t("events.copyData")} />
              {canCall(me, "nagare.redeliverEvent") && canCall(me, "nagare.listSubscriptions") && (
                <>
                  <Separator />
                  <Redeliver event={event} />
                </>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

// receivesType answers whether a webhook receives an event type, named exactly or by a prefix ending in .*.
function receivesType(subscription: Subscription, type: string): boolean {
  return subscription.event_types.some(
    (pattern) => pattern === type || (pattern.endsWith(".*") && type.startsWith(pattern.slice(0, -1))),
  );
}

function Redeliver({event}: {event: StreamEvent}) {
  const {t} = useTranslation("events");
  const [subscriptionId, setSubscriptionId] = useState("");
  const subscriptions = useInfiniteQuery(subscriptionsQuery);
  const options = (subscriptions.data?.pages.flatMap((page) => page.data) ?? []).filter((subscription) =>
    receivesType(subscription, event.type),
  );
  const redeliver = useMutation({
    mutationFn: () =>
      readData(
        nagare.POST("/nagare/v1/events/{event_id}/redeliver", {
          params: {path: {event_id: event.id}},
          body: {subscription_id: subscriptionId},
        }),
      ),
    onSuccess: () => toast.success(t("events.redelivered")),
  });
  const items = options.map((subscription) => ({value: subscription.id, label: subscription.url}));
  return (
    <section aria-labelledby="redeliver-title" className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h3 id="redeliver-title" className="text-sm font-semibold">
          {t("events.redeliverTitle")}
        </h3>
        <p className="text-sm text-muted-foreground">{t("events.redeliverHint")}</p>
      </div>
      <ProblemAlert error={redeliver.error ?? subscriptions.error} />
      {!subscriptions.isPending && options.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("events.noSubscriptions")}</p>
      ) : (
        <Field>
          <FieldLabel htmlFor="redeliver-subscription">{t("events.subscription")}</FieldLabel>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              items={items}
              value={subscriptionId || null}
              onValueChange={(value) => {
                setSubscriptionId(value ?? "");
                redeliver.reset();
              }}
            >
              <SelectTrigger id="redeliver-subscription" className="min-w-0 flex-1 font-mono text-[13px]">
                <SelectValue placeholder={t("events.pickSubscription")} />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {items.map((item) => (
                    <SelectItem key={item.value} value={item.value} className="font-mono text-[13px]">
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <PendingButton pending={redeliver.isPending} disabled={!subscriptionId} onClick={() => redeliver.mutate()}>
              {!redeliver.isPending && <RiSendPlaneLine data-icon="inline-start" />}
              {t("events.redeliver")}
            </PendingButton>
          </div>
          <FieldDescription>{t("events.subscriptionHint")}</FieldDescription>
        </Field>
      )}
    </section>
  );
}
