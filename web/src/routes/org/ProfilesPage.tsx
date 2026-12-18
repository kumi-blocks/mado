import {useQuery} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {Plus} from "lucide-react";
import {Badge} from "@/components/ui/badge";
import {Button} from "@/components/ui/button";
import {Skeleton} from "@/components/ui/skeleton";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {PageHeader} from "@/components/layout/PageHeader";
import {ProblemAlert} from "@/components/ProblemAlert";
import {canCall, useMe} from "@/api/session";
import {profilesQuery, type TenantProfile} from "./queries";

export function ProfileKind({profile}: {profile: TenantProfile}) {
  const {t} = useTranslation("org");
  return (
    <Badge variant={profile.kind === "system" ? "secondary" : "outline"}>
      {profile.kind === "system" ? t("profiles.system") : t("profiles.custom")}
    </Badge>
  );
}

// ProfilesPage lists the system profiles, read only, next to the tenant's own (ADR 26, part A; ADR 32, point 4).
export function ProfilesPage() {
  const {t} = useTranslation("org");
  const {t: tc} = useTranslation();
  const me = useMe();
  const {data, error, isPending} = useQuery(profilesQuery);
  const profiles = data?.data ?? [];

  return (
    <>
      <PageHeader
        title={t("profiles.title")}
        subtitle={t("profiles.subtitle")}
        actions={
          canCall(me, "kagi.createProfile") ? (
            <Button asChild>
              <Link to="/org/new-profile">
                <Plus />
                {t("profiles.new")}
              </Link>
            </Button>
          ) : undefined
        }
      />
      {error && <ProblemAlert error={error} />}
      {isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("profiles.name")}</TableHead>
              <TableHead>{t("profiles.kind")}</TableHead>
              <TableHead>{t("profiles.description")}</TableHead>
              <TableHead>{t("profiles.scopes")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {profiles.map((profile) => (
              <TableRow key={profile.name}>
                <TableCell>
                  <Link to="/org/profiles/$name" params={{name: profile.name}} className="font-medium hover:underline">
                    {profile.name}
                  </Link>
                </TableCell>
                <TableCell>
                  <ProfileKind profile={profile} />
                </TableCell>
                <TableCell className="text-sm text-muted-foreground">{profile.description}</TableCell>
                <TableCell className="text-xs">{(profile.scopes ?? []).length}</TableCell>
              </TableRow>
            ))}
            {profiles.length === 0 && (
              <TableRow>
                <TableCell colSpan={4} className="text-center text-muted-foreground">
                  {tc("states.empty")}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      )}
    </>
  );
}
