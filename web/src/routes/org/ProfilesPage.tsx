import {useQuery} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiAddLine, RiProfileLine} from "@remixicon/react";
import {Button} from "@/components/ui/button";
import {DataTable} from "@/components/data/DataTable";
import {EmptyState} from "@/components/data/EmptyState";
import {StatusBadge} from "@/components/data/StatusBadge";
import {PageHeader} from "@/components/layout/PageHeader";
import {canCall, useMe} from "@/api/session";
import {profilesQuery, type TenantProfile} from "./queries";

// ProfileKind says whether the profile comes with the console or the organization made it.
export function ProfileKind({profile}: {profile: TenantProfile}) {
  const {t} = useTranslation("org");
  return profile.kind === "system" ? (
    <StatusBadge tone="neutral">{t("profiles.system")}</StatusBadge>
  ) : (
    <StatusBadge tone="info">{t("profiles.custom")}</StatusBadge>
  );
}

function buildProfileColumns(t: TFunction<"org">): ColumnDef<TenantProfile>[] {
  return [
    {
      accessorKey: "name",
      header: t("profiles.name"),
      enableSorting: true,
      cell: ({row}) => (
        <Link
          to="/org/profiles/$name"
          params={{name: row.original.name}}
          className="font-medium text-primary hover:underline"
        >
          {row.original.name}
        </Link>
      ),
    },
    {
      accessorKey: "kind",
      header: t("profiles.kind"),
      enableSorting: true,
      cell: ({row}) => <ProfileKind profile={row.original} />,
    },
    {
      accessorKey: "description",
      header: t("profiles.description"),
      meta: {className: "max-w-96 truncate text-muted-foreground"},
    },
    {
      id: "scopes",
      accessorFn: (profile) => (profile.scopes ?? []).length,
      header: t("profiles.scopes"),
      enableSorting: true,
      meta: {align: "right"},
    },
    {
      id: "people",
      accessorFn: (profile) => profile.users_count ?? 0,
      header: t("profiles.people"),
      enableSorting: true,
      meta: {align: "right"},
    },
  ];
}

// ProfilesPage lists the system profiles, read only, next to the tenant's own (ADR 26, part A; ADR 32, point 4).
export function ProfilesPage() {
  const {t} = useTranslation("org");
  const me = useMe();
  const {data, error, isPending, refetch} = useQuery(profilesQuery);
  const profiles = data?.data ?? [];
  const columns = buildProfileColumns(t);

  return (
    <>
      <PageHeader
        title={t("profiles.title")}
        subtitle={t("profiles.subtitle")}
        actions={
          canCall(me, "kagi.createProfile") ? (
            <Button nativeButton={false} render={<Link to="/org/new-profile" />}>
              <RiAddLine />
              {t("profiles.new")}
            </Button>
          ) : undefined
        }
      />
      <DataTable
        label={t("profiles.list")}
        columns={columns}
        data={profiles}
        isPending={isPending}
        error={error}
        onRetry={() => void refetch()}
        getRowId={(profile) => profile.name}
        initialSort={[{id: "name", desc: false}]}
        search={{
          placeholder: t("profiles.search"),
          searchText: (profile) => `${profile.name} ${profile.description}`,
        }}
        filters={[
          {
            columnId: "kind",
            label: t("profiles.kind"),
            options: [
              {value: "system", label: t("profiles.system")},
              {value: "custom", label: t("profiles.custom")},
            ],
          },
        ]}
        empty={<EmptyState icon={RiProfileLine} title={t("profiles.empty")} description={t("profiles.emptyHint")} />}
      />
    </>
  );
}
