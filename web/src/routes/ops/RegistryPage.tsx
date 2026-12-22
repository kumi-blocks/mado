import {useTranslation} from "react-i18next";
import {RiBaseStationLine} from "@remixicon/react";
import {toast} from "sonner";
import {Item, ItemActions, ItemContent, ItemDescription, ItemTitle} from "@/components/ui/item";
import {ConfirmAction} from "@/components/ConfirmAction";
import {PageHeader} from "@/components/layout/PageHeader";
import {useIdempotencyKey} from "@/lib/idempotency";
import {republishRegistry} from "./queries";

// RegistryPage is Operations > Registry: the republish of every live tenant on the kanri.tenant.v1 topic, for a topic
// lost or a product that starts fresh (ADR 13).
export function RegistryPage() {
  const {t} = useTranslation("ops");
  const [key, renewKey] = useIdempotencyKey();

  const republish = async () => {
    const answer = await republishRegistry(key);
    renewKey();
    toast.success(t("registry.republished", {count: answer.tenants}));
  };

  return (
    <>
      <PageHeader title={t("registry.title")} subtitle={t("registry.subtitle")} />
      <Item variant="outline" className="bg-card">
        <ItemContent>
          <ItemTitle>{t("registry.republish")}</ItemTitle>
          <ItemDescription>{t("registry.when")}</ItemDescription>
        </ItemContent>
        <ItemActions>
          <ConfirmAction
            icon={<RiBaseStationLine />}
            label={t("registry.republish")}
            title={t("registry.republishTitle")}
            description={t("registry.republishHint")}
            stepUpOperation="kanri.republishRegistry"
            onConfirm={republish}
          />
        </ItemActions>
      </Item>
    </>
  );
}
