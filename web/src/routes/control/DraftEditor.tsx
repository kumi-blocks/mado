import {type FormEvent, useState} from "react";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {RiAddLine, RiErrorWarningLine, RiFlaskLine, RiUploadCloud2Line} from "@remixicon/react";
import {toast} from "sonner";
import {z} from "zod";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {ConfirmAction} from "@/components/ConfirmAction";
import {Section} from "@/components/data/Section";
import {Field} from "@/components/Field";
import {PendingButton} from "@/components/PendingButton";
import {ProblemAlert} from "@/components/ProblemAlert";
import {StepUpNotice} from "@/components/StepUpNotice";
import {mamori} from "@/api/client";
import {isApiError, readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {matchDraft, useKeepDraft, useRestoredDraft} from "@/lib/draft";
import {Choice} from "./Choice";
import {ContentTables} from "./ContentTables";
import {
  buildLimitDraft,
  buildRuleDraft,
  checkContent,
  type ContentDraft,
  contentDraftSchema,
  type DeadlineDraft,
  deadlineUnits,
  type FieldMessages,
  type LimitDraft,
  policyRow,
  readContentDraft,
  readRefusal,
  type RuleDraft,
} from "./policyDraft";
import {policiesQuery, type Policy, type PolicyContent, policyQuery, REVISION_MISMATCH} from "./queries";
import {LimitEditor, RuleEditor} from "./RowEditors";
import {isSimulationRequest, newSimulationRequest, SimulateDialog} from "./SimulateDialog";

const maxRules = 100;
const maxLimits = 50;

const isKeptDraft = matchDraft(z.object({revision: z.number(), content: contentDraftSchema}));

interface Editing {
  // revision is the one of the draft the person started from, which the save must still find.
  revision: number;
  content: ContentDraft;
  touched: boolean;
}

function startEditing(policy: Policy): Editing {
  return {revision: policy.revision, content: readContentDraft(policy), touched: false};
}

// PublishButton makes the saved draft the next version; what is typed and not saved is not in it.
function PublishButton({policy, unsaved}: {policy: Policy; unsaved: boolean}) {
  const {t} = useTranslation("control");
  const queryClient = useQueryClient();
  const publish = async () => {
    try {
      const version = await readData(
        mamori.POST("/mamori/v1/policies/{policy_id}/publish", {
          params: {path: {policy_id: policy.id}},
          body: {revision: policy.revision},
        }),
      );
      toast.success(t("policies.published", {version: version.version}));
    } finally {
      await queryClient.invalidateQueries({queryKey: policiesQuery.queryKey});
    }
  };
  return (
    <ConfirmAction
      variant="default"
      icon={<RiUploadCloud2Line data-icon="inline-start" />}
      label={t("policies.publish")}
      title={t("policies.publishTitle", {name: policy.name})}
      description={t("policies.publishHint")}
      disabled={unsaved}
      stepUpOperation="mamori.publishPolicy"
      onConfirm={publish}
    />
  );
}

// DraftSection is the draft of a policy: its editor, or its rules and limits when the person may only read them, and
// the publish. It changes nothing in force until it is published. The dialog of a simulation stays outside the form of
// the editor, which would take its submit as a save of the draft.
export function DraftSection({policy}: {policy: Policy}) {
  const {t} = useTranslation("control");
  const me = useMe();
  const simulationKey = `mamori-simulation:${policy.id}`;
  const restored = useRestoredDraft(simulationKey, isSimulationRequest);
  const [simulation, setSimulation] = useState(restored);
  useKeepDraft(simulationKey, simulation);
  if (canCall(me, "mamori.updatePolicyDraft")) {
    return (
      <>
        <DraftEditor policy={policy} onSimulate={() => setSimulation(newSimulationRequest)} />
        {simulation && (
          <SimulateDialog
            policy={policy}
            request={simulation}
            onChange={setSimulation}
            onClose={() => setSimulation(undefined)}
            restored={simulation === restored}
          />
        )}
      </>
    );
  }
  return (
    <div className="grid gap-6">
      {canCall(me, "mamori.publishPolicy") && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-2xl text-sm text-muted-foreground">{t("policies.draftHint")}</p>
          <PublishButton policy={policy} unsaved={false} />
        </div>
      )}
      <ContentTables content={policy} />
    </div>
  );
}

function DraftEditor({policy, onSimulate}: {policy: Policy; onSimulate: () => void}) {
  const {t} = useTranslation("control");
  const me = useMe();
  const queryClient = useQueryClient();
  const draftKey = `mamori-policy:${policy.id}`;
  const restored = useRestoredDraft(draftKey, isKeptDraft);
  const [editing, setEditing] = useState<Editing>(() =>
    restored ? {...restored, touched: true} : startEditing(policy),
  );
  const [messages, setMessages] = useState<FieldMessages<string>>(new Map());
  const [rest, setRest] = useState<string[]>([]);
  const {content, touched} = editing;
  useKeepDraft(draftKey, touched ? {revision: editing.revision, content} : undefined);

  const behind = policy.revision > editing.revision;
  if (behind && !touched) setEditing(startEditing(policy));

  const forget = () => {
    setMessages(new Map());
    setRest([]);
  };
  const save = useMutation({
    mutationFn: ({body, revision}: {body: PolicyContent; revision: number; sent: ContentDraft}) =>
      readData(
        mamori.PUT("/mamori/v1/policies/{policy_id}/draft", {
          params: {path: {policy_id: policy.id}},
          body: {revision, ...body},
        }),
      ),
    onSuccess: async (updated) => {
      setEditing(startEditing(updated));
      queryClient.setQueryData(policyQuery(policy.id).queryKey, updated);
      toast.success(t("policies.saved"));
      await queryClient.invalidateQueries({queryKey: policiesQuery.queryKey, exact: true});
    },
    onError: async (error, {sent}) => {
      const refusal = readRefusal(error, sent);
      setMessages(refusal.fields);
      setRest(refusal.rest);
      if (isApiError(error, REVISION_MISMATCH)) {
        await queryClient.invalidateQueries({queryKey: policyQuery(policy.id).queryKey, exact: true});
      }
    },
  });

  const change = (next: ContentDraft) => setEditing({...editing, content: next, touched: true});
  const forgetFields = (rowId: string, part: object) =>
    setMessages((current) => {
      const next = new Map(current);
      for (const field of ["row", ...Object.keys(part)]) next.delete(`${rowId}.${field}`);
      return next;
    });
  const changeRule = (id: string, part: Partial<RuleDraft>) => {
    change({...content, rules: content.rules.map((rule) => (rule.id === id ? {...rule, ...part} : rule))});
    forgetFields(id, part);
  };
  const changeLimit = (id: string, part: Partial<LimitDraft>) => {
    change({...content, limits: content.limits.map((limit) => (limit.id === id ? {...limit, ...part} : limit))});
    forgetFields(id, part);
  };
  const changeDeadline = (part: Partial<DeadlineDraft>) => {
    change({...content, deadline: {...content.deadline, ...part}});
    forgetFields(policyRow, {review_expires_in: part});
  };
  const startAgain = () => {
    setEditing(startEditing(policy));
    forget();
    save.reset();
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    forget();
    save.reset();
    const {body, errors} = checkContent(content);
    setMessages(new Map([...errors].map(([field, error]) => [field, t(`errors.${error}`)])));
    if (errors.size === 0) save.mutate({body, revision: editing.revision, sent: content});
  };

  const rows = [...content.rules, ...content.limits, {id: policyRow}];
  const wrong = rows.filter((row) => [...messages.keys()].some((key) => key.startsWith(`${row.id}.`))).length;

  return (
    <form className="grid gap-8" noValidate onSubmit={submit}>
      <p className="max-w-2xl text-sm text-muted-foreground">{t("policies.draftHint")}</p>
      <Section title={t("rules.title")} description={t("rules.hint")}>
        <div className="grid gap-4">
          <p className="max-w-3xl text-xs text-muted-foreground">{t("rules.reference")}</p>
          {content.rules.length === 0 && <p className="text-sm text-muted-foreground">{t("rules.empty")}</p>}
          {content.rules.map((rule, index) => (
            <RuleEditor
              key={rule.id}
              draft={rule}
              title={rule.code || t("rules.number", {number: index + 1})}
              readError={(field) => messages.get(`${rule.id}.${field}`)}
              onChange={(part) => changeRule(rule.id, part)}
              onRemove={() => change({...content, rules: content.rules.filter(({id}) => id !== rule.id)})}
            />
          ))}
          <div>
            <Button
              type="button"
              variant="outline"
              disabled={content.rules.length >= maxRules}
              onClick={() => change({...content, rules: [...content.rules, buildRuleDraft()]})}
            >
              <RiAddLine data-icon="inline-start" />
              {t("rules.add")}
            </Button>
          </div>
        </div>
      </Section>
      <Section title={t("limits.title")} description={t("limits.hint")}>
        <div className="grid gap-4">
          {content.limits.length === 0 && <p className="text-sm text-muted-foreground">{t("limits.empty")}</p>}
          {content.limits.map((limit, index) => (
            <LimitEditor
              key={limit.id}
              draft={limit}
              title={limit.code || t("limits.number", {number: index + 1})}
              readError={(field) => messages.get(`${limit.id}.${field}`)}
              onChange={(part) => changeLimit(limit.id, part)}
              onRemove={() => change({...content, limits: content.limits.filter(({id}) => id !== limit.id)})}
            />
          ))}
          <div>
            <Button
              type="button"
              variant="outline"
              disabled={content.limits.length >= maxLimits}
              onClick={() => change({...content, limits: [...content.limits, buildLimitDraft()]})}
            >
              <RiAddLine data-icon="inline-start" />
              {t("limits.add")}
            </Button>
          </div>
        </div>
      </Section>
      <Section title={t("deadline.title")} description={t("deadline.hint")}>
        <DeadlineField
          draft={content.deadline}
          error={messages.get(`${policyRow}.review_expires_in`)}
          onChange={changeDeadline}
        />
      </Section>
      {behind && touched ? (
        <Alert variant="destructive" role="alert">
          <RiErrorWarningLine />
          <AlertTitle>{t("policies.changed")}</AlertTitle>
          <AlertDescription className="grid justify-items-start gap-3">
            <p>{t("policies.changedHint")}</p>
            <Button type="button" variant="outline" size="sm" onClick={startAgain}>
              {t("policies.loadCurrent")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <ProblemAlert error={save.error} />
      )}
      {rest.length > 0 && (
        <ul className="grid list-disc gap-1 pl-5 text-sm text-destructive">
          {rest.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
      <StepUpNotice operation="mamori.updatePolicyDraft" keepsForm restored={restored !== undefined && touched} />
      <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-end gap-2 border-t bg-background/90 px-4 py-3 backdrop-blur md:-mx-8 md:px-8">
        {wrong > 0 ? (
          <p role="alert" className="mr-auto text-sm text-destructive">
            {t("policies.wrongRows", {count: wrong})}
          </p>
        ) : (
          touched && <p className="mr-auto text-sm text-muted-foreground">{t("policies.unsaved")}</p>
        )}
        {touched && (
          <Button type="button" variant="ghost" disabled={save.isPending} onClick={startAgain}>
            {t("policies.discard")}
          </Button>
        )}
        <PendingButton type="submit" variant="outline" pending={save.isPending} disabled={!touched || behind}>
          {t("policies.save")}
        </PendingButton>
        {canCall(me, "mamori.createSimulation") && (
          <Button type="button" variant="outline" disabled={touched} onClick={onSimulate}>
            <RiFlaskLine data-icon="inline-start" />
            {t("simulations.ask")}
          </Button>
        )}
        {canCall(me, "mamori.publishPolicy") && <PublishButton policy={policy} unsaved={touched} />}
      </div>
    </form>
  );
}

function DeadlineField({
  draft,
  error,
  onChange,
}: {
  draft: DeadlineDraft;
  error?: string;
  onChange: (part: Partial<DeadlineDraft>) => void;
}) {
  const {t} = useTranslation("control");
  return (
    <Field id="review-deadline" label={t("deadline.label")} hint={t("deadline.range")} error={error}>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id="review-deadline"
          inputMode="numeric"
          autoComplete="off"
          className="w-28"
          maxLength={7}
          aria-invalid={error !== undefined}
          value={draft.amount}
          onChange={(event) => onChange({amount: event.target.value})}
        />
        <Choice
          id="review-deadline-unit"
          label={t("deadline.unit")}
          value={draft.unit}
          options={deadlineUnits.map((value) => ({value, label: t(`deadline.units.${value}`)}))}
          onChange={(unit) => onChange({unit})}
        />
      </div>
    </Field>
  );
}
