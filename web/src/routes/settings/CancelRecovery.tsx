import {useQueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {RiCloseLine} from "@remixicon/react";
import {toast} from "sonner";
import {canCall, useMe} from "@/api/session";
import {ConfirmAction} from "@/components/ConfirmAction";
import {cancelRecovery, recoveryQuery} from "./queries";

// CancelRecovery ends the recovery under way: whoever still signs in shows the organization did not lose its access.
export function CancelRecovery() {
  const {t} = useTranslation("settings");
  const me = useMe();
  const queryClient = useQueryClient();
  if (!canCall(me, "kagi.cancelRecovery")) return null;
  return (
    <ConfirmAction
      destructive
      icon={<RiCloseLine />}
      label={t("recovery.cancel")}
      title={t("recovery.cancelTitle")}
      description={t("recovery.cancelHint")}
      stepUpOperation="kagi.cancelRecovery"
      onConfirm={async () => {
        await cancelRecovery();
        await queryClient.invalidateQueries({queryKey: recoveryQuery.queryKey});
        toast.success(t("recovery.cancelled"));
      }}
    />
  );
}
