import {useTranslation} from "react-i18next";
import {RiLogoutBoxRLine} from "@remixicon/react";
import {Button} from "@/components/ui/button";
import {notifyProblem} from "@/components/ProblemAlert";
import {DetailList} from "@/components/data/DetailList";
import {Section} from "@/components/data/Section";
import {StatusBadge} from "@/components/data/StatusBadge";
import {SettingsHeading} from "@/components/layout/SettingsHeading";
import {logout, readTenantLabel, useMe} from "@/api/session";
import {buildSignInURL, goTo} from "@/api/navigation";
import {formatDate} from "@/lib/dates";
import {usePersonName} from "@/lib/people";

// AccountSection is Settings > Account: who is signed in, to which organization, and how. Changing one's own
// password or second factor has no API yet (ADR 32, point 1, "Minha conta"); an administrator resets them.
export function AccountSection() {
  const {t} = useTranslation("settings");
  const {t: tc} = useTranslation();
  const me = useMe();
  const tokenName = me.user.name !== me.user.subject ? me.user.name : "";
  const personName = usePersonName(me, tokenName ? "" : me.user.subject);
  const name = tokenName || personName || tc("session.someone");

  const signOut = async () => {
    try {
      await logout();
      goTo(buildSignInURL());
    } catch (error) {
      notifyProblem(error, tc);
    }
  };

  return (
    <>
      <SettingsHeading title={t("account.title")} description={t("account.subtitle")} />
      <div className="grid gap-8">
        <Section title={t("account.you")}>
          <DetailList
            items={[
              {label: t("account.name"), value: name},
              {label: t("account.email"), value: me.user.email || "—"},
              {label: t("account.organization"), value: readTenantLabel(me, tc("platformName"))},
              {label: t("account.area"), value: tc(`area.${me.area}`)},
              {label: t("account.subject"), value: me.user.subject, copy: me.user.subject},
            ]}
          />
        </Section>
        <Section title={t("account.session")} description={t("account.sessionHint")}>
          <DetailList
            items={[
              {
                label: t("account.secondFactor"),
                value: me.mfa ? (
                  <StatusBadge tone="success">{tc("session.mfa")}</StatusBadge>
                ) : me.mfa_required ? (
                  <StatusBadge tone="warning">{tc("session.noMfa")}</StatusBadge>
                ) : (
                  <StatusBadge tone="neutral">{tc("session.mfaOff")}</StatusBadge>
                ),
              },
              {label: t("account.address"), value: me.client_ip || "—", mono: true},
              {label: t("account.expires"), value: formatDate(me.expires_at)},
            ]}
          />
          <p className="text-sm text-muted-foreground">{t("account.selfService")}</p>
          <div>
            <Button variant="outline" onClick={() => void signOut()}>
              <RiLogoutBoxRLine />
              {tc("session.signOut")}
            </Button>
          </div>
        </Section>
      </div>
    </>
  );
}
