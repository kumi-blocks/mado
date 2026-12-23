import {useState} from "react";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {RiCheckLine, RiCloseLine, RiErrorWarningLine} from "@remixicon/react";
import {toast} from "sonner";
import {z} from "zod";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
import {Textarea} from "@/components/ui/textarea";
import {DateTime} from "@/components/data/DateTime";
import {DetailList} from "@/components/data/DetailList";
import {Section} from "@/components/data/Section";
import {Field} from "@/components/Field";
import {PendingButton} from "@/components/PendingButton";
import {ProblemAlert} from "@/components/ProblemAlert";
import {StepUpNotice} from "@/components/StepUpNotice";
import {mamori} from "@/api/client";
import {isStepUp, readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {matchDraft, useKeepDraft, useRestoredDraft} from "@/lib/draft";
import {ActorName} from "@/routes/audit/ActorName";
import {ResolutionBadge} from "./Badges";
import {type DecisionDetail, decisionsKey, type Resolution, type Review} from "./queries";

const maxReason = 500;

// attempt is the one the person read, which the answer must still find.
const answerSchema = z.object({attempt: z.number(), reason: z.string()});
const isAnswer = matchDraft(answerSchema);

function GivenReview({review}: {review: Review}) {
  const {t} = useTranslation("control");
  return (
    <DetailList
      items={[
        {label: t("reviews.answer"), value: <ResolutionBadge resolution={review.resolution} />},
        {
          label: t("reviews.reason"),
          value: <span className="[word-break:normal] wrap-anywhere whitespace-pre-wrap">{review.reason}</span>,
        },
        {label: t("reviews.reviewedBy"), value: <ActorName actor={{id: review.reviewed_by, type: "user"}} />},
        {label: t("reviews.reviewedAt"), value: <DateTime value={review.reviewed_at} />},
      ]}
    />
  );
}

// ReviewSection is what a person answered to a decision in review, or the form that answers it. It stays on the page
// after a refusal of Mamori, which says why, while the decision above is read again.
export function ReviewSection({decision}: {decision: DecisionDetail}) {
  const {t} = useTranslation("control");
  const me = useMe();
  const queryClient = useQueryClient();
  const draftKey = `mamori-review:${decision.id}`;
  const restored = useRestoredDraft(draftKey, isAnswer);
  const [draft, setDraft] = useState(restored ?? {attempt: decision.attempt, reason: ""});
  const [checked, setChecked] = useState(false);
  const open = decision.status === "in_review";
  const reason = draft.reason.trim();
  useKeepDraft(draftKey, open && reason ? draft : undefined);

  const answer = useMutation({
    mutationFn: (resolution: Resolution) => {
      const sent = {params: {path: {decision_id: decision.id}}, body: {attempt: draft.attempt, reason}};
      return readData(
        resolution === "approved"
          ? mamori.POST("/mamori/v1/reviews/{decision_id}/approve", sent)
          : mamori.POST("/mamori/v1/reviews/{decision_id}/refuse", sent),
      );
    },
    onSuccess: ({review}) => {
      toast.success(t(`reviews.done.${review.resolution}`));
      setDraft({...draft, reason: ""});
      setChecked(false);
    },
    onSettled: (_answered, error) =>
      isStepUp(error) ? undefined : queryClient.invalidateQueries({queryKey: decisionsKey}),
  });

  if (!open && !decision.review && !answer.error) return null;
  const answerable = canCall(me, "mamori.approveReview") && canCall(me, "mamori.refuseReview");
  const behind = open && decision.attempt !== draft.attempt;
  const send = (resolution: Resolution) => {
    setChecked(true);
    if (reason) answer.mutate(resolution);
  };
  const readAgain = () => {
    setDraft({...draft, attempt: decision.attempt});
    answer.reset();
  };

  return (
    <Section title={t("reviews.one")} description={open && answerable ? t("reviews.hint") : undefined}>
      <div className="grid gap-4">
        {!behind && <ProblemAlert error={answer.error} />}
        {decision.review && <GivenReview review={decision.review} />}
        {open && !answerable && <p className="text-sm text-muted-foreground">{t("reviews.readOnly")}</p>}
        {open && answerable && (
          <>
            <Field
              id="review-reason"
              label={t("reviews.reason")}
              hint={t("reviews.reasonHint")}
              error={checked && !reason ? t("errors.reason") : undefined}
            >
              <Textarea
                id="review-reason"
                maxLength={maxReason}
                aria-invalid={checked && !reason}
                value={draft.reason}
                onChange={(event) => setDraft({...draft, reason: event.target.value})}
              />
            </Field>
            {behind ? (
              <Alert variant="destructive" role="alert">
                <RiErrorWarningLine />
                <AlertTitle>{t("reviews.changed")}</AlertTitle>
                <AlertDescription className="grid justify-items-start gap-3">
                  <p>{t("reviews.changedHint", {attempt: decision.attempt})}</p>
                  <Button type="button" variant="outline" size="sm" onClick={readAgain}>
                    {t("reviews.readAgain", {attempt: decision.attempt})}
                  </Button>
                </AlertDescription>
              </Alert>
            ) : (
              <StepUpNotice
                operation="mamori.approveReview"
                keepsForm
                restored={restored !== undefined && answer.isIdle}
              />
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <PendingButton
                type="button"
                variant="destructive"
                pending={answer.isPending && answer.variables === "refused"}
                disabled={answer.isPending || behind}
                onClick={() => send("refused")}
              >
                <RiCloseLine data-icon="inline-start" />
                {t("reviews.refuse")}
              </PendingButton>
              <PendingButton
                type="button"
                pending={answer.isPending && answer.variables === "approved"}
                disabled={answer.isPending || behind}
                onClick={() => send("approved")}
              >
                <RiCheckLine data-icon="inline-start" />
                {t("reviews.approve")}
              </PendingButton>
            </div>
          </>
        )}
      </div>
    </Section>
  );
}
