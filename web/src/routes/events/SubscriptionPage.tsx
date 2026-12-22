import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useNavigate, useParams} from "@tanstack/react-router";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {
  RiDeleteBinLine,
  RiErrorWarningLine,
  RiKey2Line,
  RiMore2Line,
  RiPauseLine,
  RiPencilLine,
  RiPlayLine,
} from "@remixicon/react";
import {toast} from "sonner";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {Button} from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle} from "@/components/ui/sheet";
import {Skeleton} from "@/components/ui/skeleton";
import {DateTime} from "@/components/data/DateTime";
import {type DetailItem, DetailList} from "@/components/data/DetailList";
import {StatusBadge} from "@/components/data/StatusBadge";
import {BackLink, PageHeader} from "@/components/layout/PageHeader";
import {ConfirmAction} from "@/components/ConfirmAction";
import {PendingButton} from "@/components/PendingButton";
import {ProblemAlert} from "@/components/ProblemAlert";
import {SecretReveal} from "@/components/SecretReveal";
import {nagare} from "@/api/client";
import {readData, sendCommand} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {leaveForLogin} from "@/queryClient";
import {DeliveriesSection} from "./DeliveriesSection";
import {DeliveryHealth, useDeliveryHealth} from "./DeliveryHealth";
import {type Subscription, subscriptionQuery} from "./queries";
import {SubscriptionFields, type SubscriptionValues, useSubscriptionForm} from "./SubscriptionForm";
import {EventTypeList, SubscriptionStatus} from "./SubscriptionsPage";

type Confirming = "rotate" | "delete" | null;

function buildSubscriptionItems(t: TFunction<"events">, subscription: Subscription): DetailItem[] {
  return [
    {label: t("subscriptions.url"), value: subscription.url, copy: subscription.url},
    {label: t("subscriptions.eventTypes"), value: <EventTypeList types={subscription.event_types} />},
    {label: t("subscriptions.id"), value: subscription.id, copy: subscription.id},
    {label: t("subscriptions.createdAt"), value: <DateTime value={subscription.created_at} />},
    {label: t("subscriptions.updatedAt"), value: <DateTime value={subscription.updated_at} />},
  ];
}

function LoadingSubscription() {
  return (
    <div className="flex flex-col gap-8" aria-busy>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-7 w-96" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({length: 4}, (_card, i) => (
          <Skeleton key={i} className="h-28 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  label: string;
  destructive?: boolean;
  onConfirm: () => Promise<unknown>;
}

function ConfirmDialog({open, onOpenChange, title, description, label, destructive, onConfirm}: ConfirmDialogProps) {
  const {t} = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (failure) {
      if (!leaveForLogin(failure)) setError(failure);
    } finally {
      setBusy(false);
    }
  };
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) setError(null);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <ProblemAlert error={error} />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{t("actions.cancel")}</AlertDialogCancel>
          <PendingButton
            variant={destructive ? "destructive" : "default"}
            pending={busy}
            onClick={() => void confirm()}
          >
            {label}
          </PendingButton>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// SubscriptionPage is one webhook: its health, its summary and actions, and its deliveries. It is edited on the side.
export function SubscriptionPage() {
  const {t} = useTranslation("events");
  const me = useMe();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const {subscriptionId} = useParams({from: "/console/nagare/events/subscriptions/$subscriptionId"});
  const {data: subscription, error, isPending, refetch} = useQuery(subscriptionQuery(subscriptionId));
  const [secret, setSecret] = useState("");
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState<Confirming>(null);
  const readsDeliveries = canCall(me, "nagare.listDeliveries");
  const health = useDeliveryHealth(subscriptionId, readsDeliveries);
  const writable = canCall(me, "nagare.updateSubscription");
  const rotatable = canCall(me, "nagare.rotateSubscriptionSecret");
  const deletable = canCall(me, "nagare.deleteSubscription");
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

  const failing = subscription.status === "active" && health.health?.failing;

  return (
    <>
      <PageHeader
        back={back}
        title={<span className="font-mono text-lg">{subscription.url}</span>}
        badges={
          <>
            <SubscriptionStatus subscription={subscription} />
            {failing && <StatusBadge tone="warning">{t("health.failing")}</StatusBadge>}
          </>
        }
        subtitle={subscription.description}
        actions={
          <>
            {writable && (
              <Button variant="outline" onClick={() => setEditing(true)}>
                <RiPencilLine data-icon="inline-start" />
                {t("subscriptions.editAction")}
              </Button>
            )}
            {writable && subscription.status === "active" && (
              <ConfirmAction
                icon={<RiPauseLine data-icon="inline-start" />}
                label={t("subscriptions.pause")}
                title={t("subscriptions.pauseTitle")}
                description={t("subscriptions.pauseConfirm", {url: subscription.url})}
                onConfirm={() => changeStatus("paused")}
              />
            )}
            {writable && subscription.status !== "active" && (
              <ConfirmAction
                variant="default"
                icon={<RiPlayLine data-icon="inline-start" />}
                label={t("subscriptions.resume")}
                title={t("subscriptions.resumeTitle")}
                description={t("subscriptions.resumeConfirm", {url: subscription.url})}
                onConfirm={() => changeStatus("active")}
              />
            )}
            {(rotatable || deletable) && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={<Button variant="outline" size="icon" aria-label={t("subscriptions.more")} />}
                >
                  <RiMore2Line />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  {rotatable && (
                    <DropdownMenuGroup>
                      <DropdownMenuItem onClick={() => setConfirming("rotate")}>
                        <RiKey2Line />
                        {t("subscriptions.rotate")}
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                  )}
                  {rotatable && deletable && <DropdownMenuSeparator />}
                  {deletable && (
                    <DropdownMenuGroup>
                      <DropdownMenuItem variant="destructive" onClick={() => setConfirming("delete")}>
                        <RiDeleteBinLine />
                        {t("subscriptions.delete")}
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      />
      <div className="flex flex-col gap-8">
        {subscription.status === "disabled" && subscription.disabled_reason && (
          <Alert variant="destructive">
            <RiErrorWarningLine />
            <AlertTitle>{t("subscriptions.disabledTitle")}</AlertTitle>
            <AlertDescription>
              {t("subscriptions.disabledReason", {reason: t(`subscriptions.${subscription.disabled_reason}`)})}
            </AlertDescription>
          </Alert>
        )}
        {readsDeliveries && <DeliveryHealth health={health.health} isPending={health.isPending} />}
        <DetailList items={buildSubscriptionItems(t, subscription)} />
        {readsDeliveries && <DeliveriesSection subscriptionId={subscriptionId} />}
      </div>
      {writable && (
        <EditSubscriptionSheet
          key={subscription.version}
          open={editing}
          onOpenChange={setEditing}
          subscription={subscription}
          onSaved={store}
        />
      )}
      <ConfirmDialog
        open={confirming === "rotate"}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={t("subscriptions.rotateTitle")}
        description={t("subscriptions.rotateConfirm")}
        label={t("subscriptions.rotate")}
        onConfirm={rotate}
      />
      <ConfirmDialog
        open={confirming === "delete"}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={t("subscriptions.deleteTitle")}
        description={t("subscriptions.deleteConfirm", {url: subscription.url})}
        label={t("subscriptions.delete")}
        destructive
        onConfirm={remove}
      />
      <SecretReveal
        title={t("subscriptions.secretTitle")}
        hint={t("subscriptions.secretRotated")}
        secret={secret}
        onClose={() => setSecret("")}
      />
    </>
  );
}

interface EditSubscriptionSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subscription: Subscription;
  onSaved: (subscription: Subscription) => Promise<void>;
}

function EditSubscriptionSheet({open, onOpenChange, subscription, onSaved}: EditSubscriptionSheetProps) {
  const {t} = useTranslation("events");
  const {t: tc} = useTranslation();
  const form = useSubscriptionForm(subscription);
  const save = useMutation({
    mutationFn: (values: SubscriptionValues) =>
      readData(
        nagare.PATCH("/nagare/v1/subscriptions/{subscription_id}", {
          params: {path: {subscription_id: subscription.id}},
          body: {url: values.url, description: values.description, event_types: values.event_types},
        }),
      ),
    onSuccess: async (updated) => {
      await onSaved(updated);
      onOpenChange(false);
      toast.success(t("subscriptions.saved"));
    },
  });
  const change = (next: boolean) => {
    onOpenChange(next);
    if (!next) {
      save.reset();
      form.reset();
    }
  };
  return (
    <Sheet open={open} onOpenChange={change}>
      <SheetContent className="w-full gap-0 data-[side=right]:sm:max-w-xl">
        <SheetHeader className="border-b">
          <SheetTitle className="text-base font-semibold">{t("subscriptions.edit")}</SheetTitle>
          <SheetDescription>{t("subscriptions.editHint")}</SheetDescription>
        </SheetHeader>
        <form
          noValidate
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => void form.handleSubmit((values) => save.mutate(values))(event)}
        >
          <div className="flex flex-col gap-4 overflow-y-auto p-6">
            <ProblemAlert error={save.error} />
            <SubscriptionFields form={form} idPrefix="edit" />
          </div>
          <SheetFooter className="border-t sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={() => change(false)}>
              {tc("actions.cancel")}
            </Button>
            <PendingButton type="submit" pending={save.isPending}>
              {t("subscriptions.saveChanges")}
            </PendingButton>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
