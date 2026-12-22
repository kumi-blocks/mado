import {useQuery, useQueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {RiDeleteBinLine} from "@remixicon/react";
import {toast} from "sonner";
import {canCall, useMe} from "@/api/session";
import {ConfirmAction} from "@/components/ConfirmAction";
import {ProblemAlert} from "@/components/ProblemAlert";
import {Card, CardContent, CardDescription, CardHeader, CardTitle} from "@/components/ui/card";
import {Skeleton} from "@/components/ui/skeleton";
import {formatDate} from "@/lib/dates";
import {CancelRecovery} from "./CancelRecovery";
import {deleteRecoveryContact, recoveryQuery} from "./queries";
import {RecoveryContactDialog} from "./RecoveryContactDialog";
import {RecoveryState} from "./RecoveryState";

// RecoveryPanel is Settings > Security > Recovery: who gets the organization back when it loses its administrators,
// and the recovery under way (ADR 42 section 5).
export function RecoveryPanel() {
  const {t} = useTranslation("settings");
  const me = useMe();
  const queryClient = useQueryClient();
  const {data, error, isPending, refetch} = useQuery(recoveryQuery);
  if (isPending) return <Skeleton className="h-32 w-full" />;
  if (error) return <ProblemAlert error={error} onRetry={() => void refetch()} />;
  const underWay = data.recovery?.status === "waiting" || data.recovery?.status === "usable";
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("recovery.title")}</CardTitle>
        <CardDescription className="max-w-prose">
          {data.available ? t("recovery.description") : t("recovery.unavailable")}
        </CardDescription>
      </CardHeader>
      {data.available && (
        <CardContent className="grid gap-4 text-sm">
          {data.contact ? (
            <p>
              <span className="font-medium">{data.contact.email}</span>
              <span className="block text-xs text-muted-foreground">
                {t("recovery.since", {date: formatDate(data.contact.set_at)})}
              </span>
            </p>
          ) : (
            <p>{t("recovery.none")}</p>
          )}
          {data.recovery && <RecoveryState recovery={data.recovery} />}
          <div className="flex flex-wrap gap-2">
            {canCall(me, "kagi.saveRecoveryContact") && <RecoveryContactDialog current={data.contact?.email} />}
            {data.contact && canCall(me, "kagi.deleteRecoveryContact") && (
              <ConfirmAction
                destructive
                variant="ghost"
                icon={<RiDeleteBinLine />}
                label={t("recovery.remove")}
                title={t("recovery.removeTitle")}
                description={t("recovery.removeHint")}
                stepUpOperation="kagi.deleteRecoveryContact"
                onConfirm={async () => {
                  await deleteRecoveryContact();
                  await queryClient.invalidateQueries({queryKey: recoveryQuery.queryKey});
                  toast.success(t("recovery.removed"));
                }}
              />
            )}
            {underWay && <CancelRecovery />}
          </div>
        </CardContent>
      )}
    </Card>
  );
}
