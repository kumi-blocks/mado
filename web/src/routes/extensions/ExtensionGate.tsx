import {Link, Outlet} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {RiPuzzle2Line} from "@remixicon/react";
import {Button} from "@/components/ui/button";
import {EmptyState} from "@/components/data/EmptyState";
import {PageHeader} from "@/components/layout/PageHeader";
import {canCall, type ExtensionName, isExtensionOff, useMe} from "@/api/session";
import {translateExtension} from "./names";

// ExtensionGate stands in for the pages of an extension that is off: every call of theirs would answer KUMI-0018.
export function ExtensionGate({name, title}: {name: ExtensionName; title: string}) {
  const {t} = useTranslation("extensions");
  const me = useMe();
  if (!isExtensionOff(me, name)) return <Outlet />;
  return (
    <>
      <PageHeader title={title} />
      <EmptyState
        icon={RiPuzzle2Line}
        title={t("isOff", {name: translateExtension(t, name)})}
        description={t(`offState.${name}`)}
        action={
          canCall(me, "kanri.getOwnTenant") && (
            <Button variant="outline" nativeButton={false} render={<Link to="/extensions" />}>
              {t("open")}
            </Button>
          )
        }
      />
    </>
  );
}
