import {useState} from "react";
import {useInfiniteQuery, useMutation, useQuery} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {SendIcon} from "lucide-react";
import {toast} from "sonner";
import {Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle} from "@/components/ui/dialog";
import {Select, SelectContent, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Skeleton} from "@/components/ui/skeleton";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {PageHeader} from "@/components/layout/PageHeader";
import {Field, formatDate} from "@/components/Field";
import {EmptyRow, LoadMore} from "@/components/LoadMore";
import {PendingButton} from "@/components/PendingButton";
import {notifyProblem, ProblemAlert} from "@/components/ProblemAlert";
import {nagare} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {eventsQuery, eventTypesQuery, type StreamEvent, subscriptionsQuery} from "./queries";

const allTypes = "*";

export function EventsPage() {
  const {t} = useTranslation("events");
  const [type, setType] = useState("");
  const [opened, setOpened] = useState<StreamEvent | null>(null);
  const types = useQuery(eventTypesQuery).data?.data ?? [];
  const {data, error, isPending, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(eventsQuery(type));
  const events = data?.pages.flatMap((page) => page.data) ?? [];

  return (
    <>
      <PageHeader
        title={t("events.title")}
        subtitle={t("events.subtitle")}
        actions={
          <Select value={type || allTypes} onValueChange={(value) => setType(value === allTypes ? "" : value)}>
            <SelectTrigger aria-label={t("events.type")} className="w-64">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={allTypes}>{t("events.allTypes")}</SelectItem>
              {types.map((eventType) => (
                <SelectItem key={eventType.type} value={eventType.type}>
                  {eventType.type}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
      {error && <ProblemAlert error={error} />}
      {isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("events.time")}</TableHead>
              <TableHead>{t("events.type")}</TableHead>
              <TableHead>{t("events.subject")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {events.map((event) => (
              <TableRow key={event.id} className="cursor-pointer" onClick={() => setOpened(event)}>
                <TableCell>
                  <button type="button" className="hover:underline" onClick={() => setOpened(event)}>
                    {formatDate(event.time)}
                  </button>
                </TableCell>
                <TableCell>
                  <code className="text-xs">{event.type}</code>
                </TableCell>
                <TableCell className="font-mono text-xs">{event.subject}</TableCell>
              </TableRow>
            ))}
            {events.length === 0 && <EmptyRow columns={3} />}
          </TableBody>
        </Table>
      )}
      <LoadMore hasMore={hasNextPage} pending={isFetchingNextPage} onLoad={() => void fetchNextPage()} />
      {opened && <EventDialog event={opened} onClose={() => setOpened(null)} />}
    </>
  );
}

function EventDialog({event, onClose}: {event: StreamEvent; onClose: () => void}) {
  const me = useMe();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="font-mono text-sm">{event.type}</DialogTitle>
          <DialogDescription>{`${formatDate(event.time)} · ${event.source}`}</DialogDescription>
        </DialogHeader>
        <pre className="max-h-80 overflow-auto rounded-md bg-muted p-3 text-xs">
          {JSON.stringify(event.data, null, 2)}
        </pre>
        {canCall(me, "nagare.redeliverEvent") && canCall(me, "nagare.listSubscriptions") && (
          <Redeliver eventId={event.id} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function Redeliver({eventId}: {eventId: string}) {
  const {t} = useTranslation("events");
  const {t: tc} = useTranslation();
  const [subscriptionId, setSubscriptionId] = useState("");
  const subscriptions = useInfiniteQuery(subscriptionsQuery).data?.pages.flatMap((page) => page.data) ?? [];
  const redeliver = useMutation({
    mutationFn: () =>
      readData(
        nagare.POST("/nagare/v1/events/{event_id}/redeliver", {
          params: {path: {event_id: eventId}},
          body: {subscription_id: subscriptionId},
        }),
      ),
    onSuccess: () => toast.success(t("events.redelivered")),
    onError: (failure) => notifyProblem(failure, tc),
  });
  return (
    <div className="grid gap-2 border-t pt-4">
      <p className="text-sm text-muted-foreground">{t("events.redeliverHint")}</p>
      <div className="flex items-end gap-2">
        <Field id="redeliver-subscription" label={t("events.subscription")}>
          <Select value={subscriptionId} onValueChange={setSubscriptionId}>
            <SelectTrigger id="redeliver-subscription" className="w-80">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {subscriptions.map((subscription) => (
                <SelectItem key={subscription.id} value={subscription.id}>
                  {subscription.url}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <PendingButton pending={redeliver.isPending} disabled={!subscriptionId} onClick={() => redeliver.mutate()}>
          <SendIcon />
          {t("events.redeliver")}
        </PendingButton>
      </div>
    </div>
  );
}
