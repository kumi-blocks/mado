import {useState} from "react";
import {useInfiniteQuery, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {toast} from "sonner";
import {Label} from "@/components/ui/label";
import {Skeleton} from "@/components/ui/skeleton";
import {Switch} from "@/components/ui/switch";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {ConfirmAction} from "@/components/ConfirmAction";
import {ProblemAlert} from "@/components/ProblemAlert";
import {StepUpNotice} from "@/components/StepUpNotice";
import {Section} from "@/components/data/Section";
import {StatusBadge} from "@/components/data/StatusBadge";
import {kagi} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {type User, usersQuery} from "@/routes/org/queries";
import {type SignInPolicy, signInPolicyQuery} from "./queries";

// SignInPolicyPanel requires single sign-on of the organization's people, or not. Required, Kagi makes the password
// of everyone without the emergency access mark unusable when it saves, so the confirmation says how many; Kagi
// refuses it without a provider on the console, a verified domain and an emergency tenant-admin with the second
// factor (ADR 34, point 4).
export function SignInPolicyPanel() {
  const {t} = useTranslation("settings");
  const me = useMe();
  const queryClient = useQueryClient();
  const {data, error, isPending, refetch} = useQuery(signInPolicyQuery);
  const editable = canCall(me, "kagi.updateSignInPolicy");
  const save = async (sso: SignInPolicy["sso"]) => {
    const updated = await readData(kagi.PUT("/v1/sign-in-policy", {body: {sso}}));
    queryClient.setQueryData(signInPolicyQuery.queryKey, updated);
    await queryClient.invalidateQueries({queryKey: usersQuery.queryKey});
    toast.success(updated.sso === "required" ? t("policy.required") : t("policy.optional"));
  };

  let body;
  if (isPending) body = <Skeleton className="h-24 w-full" />;
  else if (error) body = <ProblemAlert error={error} onRetry={() => void refetch()} />;
  else {
    const required = data.sso === "required";
    body = (
      <div className="grid gap-4">
        <div className="flex items-center gap-3">
          <Switch id="sso-required" checked={required} disabled aria-readonly />
          <Label htmlFor="sso-required">{required ? t("policy.on") : t("policy.off")}</Label>
        </div>
        {editable && (
          <div className="flex flex-col items-start gap-3 border-t pt-4">
            <StepUpNotice operation="kagi.updateSignInPolicy" />
            {required ? (
              <ConfirmAction
                key="optional"
                label={t("policy.makeOptional")}
                title={t("policy.makeOptionalTitle")}
                description={t("policy.makeOptionalNote")}
                onConfirm={() => save("optional")}
              />
            ) : (
              <ConfirmAction
                key="required"
                destructive
                label={t("policy.require")}
                title={t("policy.requireTitle")}
                description={t("policy.requireWarning", {count: data.passwords_to_clear})}
                onConfirm={() => save("required")}
              />
            )}
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="grid gap-8">
      <Section framed title={t("policy.title")} description={t("policy.description")}>
        {body}
      </Section>
      {canCall(me, "kagi.listUsers") && <BreakGlassPicker editable={canCall(me, "kagi.updateUserBreakGlass")} />}
    </div>
  );
}

// BreakGlassPicker marks the people who keep a password while SSO is required, for the day the provider fails.
function BreakGlassPicker({editable}: {editable: boolean}) {
  const {t} = useTranslation("settings");
  const queryClient = useQueryClient();
  const users = useInfiniteQuery(usersQuery);
  const people = users.data?.pages.flatMap((page) => page.data ?? []) ?? [];
  const [pending, setPending] = useState("");
  const mark = useMutation({
    mutationFn: ({user, breakGlass}: {user: User; breakGlass: boolean}) =>
      readData(
        kagi.PUT("/v1/users/{user_id}/break-glass", {
          // oxlint-disable-next-line no-unsafe-type-assertion -- Kagi's contract leaves user_id out of this operation's parameters.
          params: {path: {user_id: user.user_id}} as unknown as {path?: never},
          body: {break_glass: breakGlass},
        }),
      ),
    onMutate: ({user}) => setPending(user.user_id),
    onSettled: () => setPending(""),
    onSuccess: async (updated) => {
      await queryClient.invalidateQueries({queryKey: usersQuery.queryKey});
      await queryClient.invalidateQueries({queryKey: signInPolicyQuery.queryKey});
      toast.success(
        updated.break_glass
          ? t("policy.marked", {username: updated.username})
          : t("policy.unmarked", {username: updated.username}),
      );
    },
  });

  let body;
  if (users.isPending) body = <Skeleton className="h-24 w-full" />;
  else if (users.error) body = <ProblemAlert error={users.error} onRetry={() => void users.refetch()} />;
  else
    body = (
      <div className="overflow-hidden rounded-md border">
        <Table>
          <TableHeader className="bg-muted/60">
            <TableRow className="hover:bg-transparent">
              <TableHead className="h-8 px-3 text-xs text-muted-foreground">{t("policy.person")}</TableHead>
              <TableHead className="h-8 px-3 text-xs text-muted-foreground">{t("policy.secondFactor")}</TableHead>
              <TableHead className="h-8 px-3 text-right text-xs text-muted-foreground">
                {t("policy.breakGlass")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {people.map((user) => (
              <TableRow key={user.user_id}>
                <TableCell className="px-3">
                  <span className="grid">
                    <span className="font-medium">{user.display_name || user.username}</span>
                    <span className="text-xs text-muted-foreground">{user.email}</span>
                  </span>
                </TableCell>
                <TableCell className="px-3">
                  {user.mfa_enrolled ? (
                    <StatusBadge tone="success">{t("policy.mfaEnrolled")}</StatusBadge>
                  ) : (
                    <StatusBadge tone="warning">{t("policy.mfaMissing")}</StatusBadge>
                  )}
                </TableCell>
                <TableCell className="px-3 text-right">
                  <Switch
                    aria-label={t("policy.markLabel", {username: user.username})}
                    checked={user.break_glass}
                    disabled={!editable || pending === user.user_id}
                    onCheckedChange={(breakGlass) => mark.mutate({user, breakGlass})}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    );
  return (
    <Section framed title={t("policy.breakGlassTitle")} description={t("policy.breakGlassHint")}>
      <div className="grid gap-4">
        {editable && <StepUpNotice operation="kagi.updateUserBreakGlass" />}
        <ProblemAlert error={mark.error} />
        {body}
      </div>
    </Section>
  );
}
