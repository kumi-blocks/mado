import {useQuery, useQueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {RiKey2Line} from "@remixicon/react";
import {toast} from "sonner";
import {canCall, useMe} from "@/api/session";
import {Section} from "@/components/data/Section";
import {ConfirmAction} from "@/components/ConfirmAction";
import {ProblemAlert} from "@/components/ProblemAlert";
import {Skeleton} from "@/components/ui/skeleton";
import {RecoveryState} from "@/routes/settings/RecoveryState";
import {customerRecoveryQuery, startRecovery} from "./queries";

// RecoveryPanel starts the recovery of a tenant that lost its administrators. The operator learns whether the tenant
// registered a contact, and never who (ADR 42 section 5).
export function RecoveryPanel({tenantId}: {tenantId: string}) {
  const {t} = useTranslation("ops");
  const me = useMe();
  const queryClient = useQueryClient();
  const query = customerRecoveryQuery(tenantId);
  const {data, error, isPending, refetch} = useQuery(query);
  const underWay = data?.recovery?.status === "waiting" || data?.recovery?.status === "usable";
  let body;
  if (isPending) body = <Skeleton className="h-16 w-full" />;
  else if (error) body = <ProblemAlert error={error} onRetry={() => void refetch()} />;
  else
    body = (
      <div className="grid gap-3 text-sm">
        <p>{data.has_contact ? t("recovery.hasContact") : t("recovery.noContact")}</p>
        {data.recovery && <RecoveryState recovery={data.recovery} />}
      </div>
    );
  return (
    <Section
      framed
      title={t("recovery.title")}
      description={t("recovery.hint")}
      actions={
        data?.has_contact &&
        !underWay &&
        canCall(me, "kagi.startTenantRecovery") && (
          <ConfirmAction
            icon={<RiKey2Line />}
            label={t("recovery.start")}
            title={t("recovery.startTitle")}
            description={t("recovery.startHint")}
            stepUpOperation="kagi.startTenantRecovery"
            onConfirm={async () => {
              await startRecovery(tenantId);
              await queryClient.invalidateQueries({queryKey: query.queryKey});
              toast.success(t("recovery.started"));
            }}
          />
        )
      }
    >
      {body}
    </Section>
  );
}
