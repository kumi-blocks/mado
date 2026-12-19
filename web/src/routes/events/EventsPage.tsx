import {useState} from "react";
import {useInfiniteQuery, useMutation, useQuery} from "@tanstack/react-query";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiBaseStationLine, RiSendPlaneLine} from "@remixicon/react";
import {toast} from "sonner";
import {Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle} from "@/components/ui/dialog";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {DataTable} from "@/components/data/DataTable";
import {DetailList} from "@/components/data/DetailList";
import {EmptyState} from "@/components/data/EmptyState";
import {PageHeader} from "@/components/layout/PageHeader";
import {CopyButton} from "@/components/CopyField";
import {Field, formatDate} from "@/components/Field";
import {PendingButton} from "@/components/PendingButton";
import {ProblemAlert} from "@/components/ProblemAlert";
import {nagare} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {eventsQuery, eventTypesQuery, type StreamEvent, subscriptionsQuery} from "./queries";

const allTypes = "*";

// buildEventColumns are the columns of the event stream; the time opens the event.
function buildEventColumns(t: TFunction<"events">, open: (event: StreamEvent) => void): ColumnDef<StreamEvent>[] {
  return [
    {
      accessorKey: "time",
      header: t("events.time"),
      enableSorting: true,
      cell: ({row}) => (
        <button
          type="button"
          className="whitespace-nowrap text-primary hover:underline"
          aria-label={t("events.open", {type: row.original.type, time: formatDate(row.original.time)})}
          onClick={() => open(row.original)}
        >
          {formatDate(row.original.time)}
        </button>
      ),
    },
    {accessorKey: "type", header: t("events.type"), enableSorting: true, meta: {mono: true}},
    {
      id: "subject",
      accessorFn: (event) => event.subject ?? "",
      header: t("events.subject"),
      enableSorting: true,
      meta: {mono: true, className: "max-w-72 truncate"},
    },
    {
      accessorKey: "source",
      header: t("events.source"),
      enableSorting: true,
      meta: {className: "text-muted-foreground"},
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
            items={[
              {value: allTypes, label: t("events.allTypes")},
              ...types.map((eventType) => ({value: eventType.type, label: eventType.type})),
            ]}
            value={type || allTypes}
            onValueChange={(value) => setType(value === null || value === allTypes ? "" : value)}
          >
            <SelectTrigger aria-label={t("events.type")} className="w-auto min-w-56">
              <span className="text-muted-foreground">{t("events.type")}:</span>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value={allTypes}>{t("events.allTypes")}</SelectItem>
                {types.map((eventType) => (
                  <SelectItem key={eventType.type} value={eventType.type} className="font-mono text-[13px]">
                    {eventType.type}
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
      {opened && <EventDialog event={opened} onClose={() => setOpened(null)} />}
    </>
  );
}

function EventDialog({event, onClose}: {event: StreamEvent; onClose: () => void}) {
  const {t} = useTranslation("events");
  const me = useMe();
  const data = JSON.stringify(event.data, null, 2);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="font-mono text-base">{event.type}</DialogTitle>
          <DialogDescription>{formatDate(event.time)}</DialogDescription>
        </DialogHeader>
        <div className="grid max-h-[70vh] gap-4 overflow-y-auto">
          <DetailList
            items={[
              {label: t("events.id"), value: event.id, copy: event.id},
              {label: t("events.source"), value: event.source, mono: true},
              ...(event.subject ? [{label: t("events.subject"), value: event.subject, copy: event.subject}] : []),
            ]}
          />
          <div className="grid gap-1.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[13px] font-medium">{t("events.data")}</h3>
              <CopyButton value={data} label={t("events.copyData")} />
            </div>
            <pre className="max-h-72 overflow-auto rounded-md border bg-muted/50 p-3 font-mono text-xs">{data}</pre>
          </div>
          {canCall(me, "nagare.redeliverEvent") && canCall(me, "nagare.listSubscriptions") && (
            <Redeliver eventId={event.id} />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Redeliver({eventId}: {eventId: string}) {
  const {t} = useTranslation("events");
  const [subscriptionId, setSubscriptionId] = useState("");
  const subscriptions = useInfiniteQuery(subscriptionsQuery);
  const options = subscriptions.data?.pages.flatMap((page) => page.data) ?? [];
  const redeliver = useMutation({
    mutationFn: () =>
      readData(
        nagare.POST("/nagare/v1/events/{event_id}/redeliver", {
          params: {path: {event_id: eventId}},
          body: {subscription_id: subscriptionId},
        }),
      ),
    onSuccess: () => toast.success(t("events.redelivered")),
  });
  return (
    <section aria-labelledby="redeliver-title" className="grid gap-3 border-t pt-4">
      <div>
        <h3 id="redeliver-title" className="text-[13px] font-medium">
          {t("events.redeliverTitle")}
        </h3>
        <p className="text-xs text-muted-foreground">{t("events.redeliverHint")}</p>
      </div>
      <ProblemAlert error={redeliver.error ?? subscriptions.error} />
      {!subscriptions.isPending && options.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("events.noSubscriptions")}</p>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1">
            <Field id="redeliver-subscription" label={t("events.subscription")}>
              <Select
                items={options.map((subscription) => ({value: subscription.id, label: subscription.url}))}
                value={subscriptionId}
                onValueChange={(value) => {
                  setSubscriptionId(value ?? "");
                  redeliver.reset();
                }}
              >
                <SelectTrigger id="redeliver-subscription" className="w-full font-mono text-[13px]">
                  <SelectValue placeholder={t("events.pickSubscription")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {options.map((subscription) => (
                      <SelectItem key={subscription.id} value={subscription.id} className="font-mono text-[13px]">
                        {subscription.url}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          </div>
          <PendingButton pending={redeliver.isPending} disabled={!subscriptionId} onClick={() => redeliver.mutate()}>
            <RiSendPlaneLine />
            {t("events.redeliver")}
          </PendingButton>
        </div>
      )}
    </section>
  );
}
