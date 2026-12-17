import {useState} from "react";
import {useInfiniteQuery, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Link, useNavigate, useParams} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {ArrowLeftIcon, KeyRoundIcon, PauseIcon, PlayIcon, RotateCcwIcon, Trash2Icon} from "lucide-react";
import {toast} from "sonner";
import {Badge} from "@/components/ui/badge";
import {Button} from "@/components/ui/button";
import {Card, CardContent, CardHeader, CardTitle} from "@/components/ui/card";
import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Skeleton} from "@/components/ui/skeleton";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {PageHeader} from "@/components/layout/Shell";
import {ConfirmAction} from "@/components/ConfirmAction";
import {Field, formatDate} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {EmptyRow, LoadMore} from "@/components/LoadMore";
import {PendingButton} from "@/components/PendingButton";
import {notifyProblem, ProblemAlert} from "@/components/ProblemAlert";
import {SecretReveal} from "@/components/SecretReveal";
import {nagare} from "@/api/client";
import {readData, sendCommand} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {EventTypePicker} from "./EventTypePicker";
import {type DeliveryStatus, deliveriesQuery, type Subscription, subscriptionQuery} from "./queries";
import {SubscriptionStatus} from "./SubscriptionsPage";

export function SubscriptionPage() {
  const {t} = useTranslation("events");
  const {t: tc} = useTranslation();
  const me = useMe();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const {tenant, subscriptionId} = useParams({from: "/t/$tenant/events/subscriptions/$subscriptionId"});
  const {data: subscription, error, isPending} = useQuery(subscriptionQuery(subscriptionId));
  const [secret, setSecret] = useState("");
  const writable = canCall(me, "nagare.updateSubscription");

  const store = async (updated: Subscription) => {
    queryClient.setQueryData(subscriptionQuery(subscriptionId).queryKey, updated);
    await queryClient.invalidateQueries({queryKey: ["nagare", "subscriptions"], exact: true});
  };
  const changeStatus = async (status: "active" | "paused") => {
    try {
      await store(
        await readData(
          nagare.PATCH("/nagare/v1/subscriptions/{subscription_id}", {
            params: {path: {subscription_id: subscriptionId}},
            body: {status},
          }),
        ),
      );
      toast.success(t("subscriptions.saved"));
    } catch (failure) {
      notifyProblem(failure, tc);
      throw failure;
    }
  };
  const rotate = async () => {
    try {
      const rotation = await readData(
        nagare.POST("/nagare/v1/subscriptions/{subscription_id}/secret/rotate", {
          params: {path: {subscription_id: subscriptionId}},
          body: {},
        }),
      );
      setSecret(rotation.secret);
    } catch (failure) {
      notifyProblem(failure, tc);
      throw failure;
    }
  };
  const remove = async () => {
    try {
      await sendCommand(
        nagare.DELETE("/nagare/v1/subscriptions/{subscription_id}", {
          params: {path: {subscription_id: subscriptionId}},
        }),
      );
    } catch (failure) {
      notifyProblem(failure, tc);
      throw failure;
    }
    toast.success(t("subscriptions.deleted"));
    queryClient.removeQueries({queryKey: subscriptionQuery(subscriptionId).queryKey});
    await queryClient.invalidateQueries({queryKey: ["nagare", "subscriptions"], exact: true});
    await navigate({to: "/t/$tenant/events/subscriptions", params: {tenant}});
  };

  if (isPending) return <Skeleton className="h-64 w-full" />;
  if (error) return <ProblemAlert error={error} />;

  return (
    <>
      <Button variant="ghost" size="sm" asChild className="mb-2">
        <Link to="/t/$tenant/events/subscriptions" params={{tenant}}>
          <ArrowLeftIcon />
          {tc("actions.back")}
        </Link>
      </Button>
      <PageHeader
        title={subscription.url}
        subtitle={subscription.description}
        actions={
          <>
            {writable && subscription.status === "active" && (
              <ConfirmAction
                icon={<PauseIcon />}
                label={t("subscriptions.pause")}
                description={subscription.url}
                onConfirm={() => changeStatus("paused")}
              />
            )}
            {writable && subscription.status !== "active" && (
              <ConfirmAction
                icon={<PlayIcon />}
                label={t("subscriptions.resume")}
                description={subscription.url}
                onConfirm={() => changeStatus("active")}
              />
            )}
            {canCall(me, "nagare.rotateSubscriptionSecret") && (
              <ConfirmAction
                icon={<KeyRoundIcon />}
                label={t("subscriptions.rotate")}
                description={t("subscriptions.rotateConfirm")}
                onConfirm={rotate}
              />
            )}
            {canCall(me, "nagare.deleteSubscription") && (
              <ConfirmAction
                destructive
                icon={<Trash2Icon />}
                label={tc("actions.delete")}
                description={t("subscriptions.deleteConfirm", {url: subscription.url})}
                onConfirm={remove}
              />
            )}
          </>
        }
      />
      <div className="mb-6 flex items-center gap-3 text-sm">
        <SubscriptionStatus subscription={subscription} />
        {subscription.disabled_reason && (
          <span className="text-muted-foreground">
            {t("subscriptions.disabledReason", {reason: t(`subscriptions.${subscription.disabled_reason}`)})}
          </span>
        )}
      </div>
      <div className="grid gap-6 lg:grid-cols-[1fr_2fr]">
        <EditSubscriptionCard
          key={subscription.version}
          subscription={subscription}
          editable={writable}
          onSaved={store}
        />
        {canCall(me, "nagare.listDeliveries") && <DeliveriesCard subscriptionId={subscriptionId} />}
      </div>
      <SecretReveal
        title={t("subscriptions.secretTitle")}
        hint={t("subscriptions.secretOnce")}
        secret={secret}
        onClose={() => setSecret("")}
      />
    </>
  );
}

function EditSubscriptionCard({
  subscription,
  editable,
  onSaved,
}: {
  subscription: Subscription;
  editable: boolean;
  onSaved: (subscription: Subscription) => Promise<void>;
}) {
  const {t} = useTranslation("events");
  const {t: tc} = useTranslation();
  const [url, setURL] = useState(subscription.url);
  const [description, setDescription] = useState(subscription.description ?? "");
  const [types, setTypes] = useState(subscription.event_types);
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
    onError: (error) => notifyProblem(error, tc),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{tc("actions.edit")}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <Field id="edit-url" label={t("subscriptions.url")}>
          <Input
            id="edit-url"
            type="url"
            value={url}
            disabled={!editable}
            onChange={(event) => setURL(event.target.value)}
          />
        </Field>
        <Field id="edit-description" label={t("subscriptions.description")}>
          <Input
            id="edit-description"
            value={description}
            disabled={!editable}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Field>
        <Field id="edit-types" label={t("subscriptions.eventTypes")}>
          <EventTypePicker value={types} onChange={setTypes} disabled={!editable} />
        </Field>
        {editable && (
          <div>
            <PendingButton pending={save.isPending} disabled={types.length === 0} onClick={() => save.mutate()}>
              {tc("actions.save")}
            </PendingButton>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

const statuses: DeliveryStatus[] = ["pending", "delivered", "dead"];

function DeliveriesCard({subscriptionId}: {subscriptionId: string}) {
  const {t} = useTranslation("events");
  const {t: tc} = useTranslation();
  const me = useMe();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<DeliveryStatus | "">("");
  const {data, error, isPending, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(
    deliveriesQuery(subscriptionId, status),
  );
  const deliveries = data?.pages.flatMap((page) => page.data) ?? [];
  const retry = useMutation({
    mutationFn: (deliveryId: string) =>
      readData(
        nagare.POST("/nagare/v1/subscriptions/{subscription_id}/deliveries/{delivery_id}/retry", {
          params: {path: {subscription_id: subscriptionId, delivery_id: deliveryId}},
        }),
      ),
    onSuccess: async () => {
      toast.success(t("deliveries.retried"));
      await queryClient.invalidateQueries({queryKey: ["nagare", "deliveries", subscriptionId]});
    },
    onError: (failure) => notifyProblem(failure, tc),
  });
  const canRetry = canCall(me, "nagare.retryDelivery");

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="text-base">{t("deliveries.title")}</CardTitle>
        <div className="flex items-center gap-2">
          <Select value={status || "all"} onValueChange={(value) => setStatus(statuses.find((s) => s === value) ?? "")}>
            <SelectTrigger aria-label={t("deliveries.status")} className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("deliveries.all")}</SelectItem>
              {statuses.map((s) => (
                <SelectItem key={s} value={s}>
                  {t(`deliveries.${s}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {canCall(me, "nagare.replayDeadDeliveries") && <ReplayDialog subscriptionId={subscriptionId} />}
        </div>
      </CardHeader>
      <CardContent>
        {error && <ProblemAlert error={error} />}
        {isPending ? (
          <Skeleton className="h-32 w-full" />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("deliveries.event")}</TableHead>
                <TableHead>{t("deliveries.status")}</TableHead>
                <TableHead>{t("deliveries.attempts")}</TableHead>
                <TableHead>{t("deliveries.lastResponse")}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {deliveries.map((delivery) => (
                <TableRow key={delivery.id}>
                  <TableCell>
                    <code className="text-xs">{delivery.event_type}</code>
                    <span className="block text-xs text-muted-foreground">{formatDate(delivery.created_at)}</span>
                  </TableCell>
                  <TableCell>
                    <Badge variant={delivery.status === "dead" ? "destructive" : "secondary"}>
                      {t(`deliveries.${delivery.status}`)}
                    </Badge>
                  </TableCell>
                  <TableCell>{delivery.attempts}</TableCell>
                  <TableCell className="text-xs" title={delivery.last_error}>
                    {delivery.last_response_status ?? delivery.last_error ?? ""}
                  </TableCell>
                  <TableCell className="text-right">
                    {canRetry && delivery.status !== "delivered" && (
                      <PendingButton
                        variant="ghost"
                        size="sm"
                        pending={retry.isPending && retry.variables === delivery.id}
                        onClick={() => retry.mutate(delivery.id)}
                      >
                        <RotateCcwIcon />
                        {t("deliveries.retry")}
                      </PendingButton>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {deliveries.length === 0 && <EmptyRow columns={5} />}
            </TableBody>
          </Table>
        )}
        <LoadMore hasMore={hasNextPage} pending={isFetchingNextPage} onLoad={() => void fetchNextPage()} />
      </CardContent>
    </Card>
  );
}

function toInputValue(date: Date): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function ReplayDialog({subscriptionId}: {subscriptionId: string}) {
  const {t} = useTranslation("events");
  const {t: tc} = useTranslation();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [since, setSince] = useState(() => toInputValue(new Date(Date.now() - 24 * 3600_000)));
  const [until, setUntil] = useState(() => toInputValue(new Date()));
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
      toast.success(t("deliveries.replayed", {count: result.replayed}));
      await queryClient.invalidateQueries({queryKey: ["nagare", "deliveries", subscriptionId]});
    },
    onError: (failure) => notifyProblem(failure, tc),
  });
  return (
    <FormDialog
      label={t("deliveries.replay")}
      description={t("deliveries.replayHint")}
      submitLabel={t("deliveries.replay")}
      icon={null}
      triggerVariant="outline"
      open={open}
      onOpenChange={setOpen}
      pending={replay.isPending}
      onSubmit={(event) => {
        event.preventDefault();
        replay.mutate();
      }}
    >
      <Field id="replay-since" label={t("deliveries.since")}>
        <Input
          id="replay-since"
          type="datetime-local"
          value={since}
          onChange={(event) => setSince(event.target.value)}
        />
      </Field>
      <Field id="replay-until" label={t("deliveries.until")}>
        <Input
          id="replay-until"
          type="datetime-local"
          value={until}
          onChange={(event) => setUntil(event.target.value)}
        />
      </Field>
    </FormDialog>
  );
}
