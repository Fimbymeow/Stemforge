"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, Eye, FileText, Info, Lightbulb, TriangleAlert, X } from "lucide-react";
import { ReportDialog } from "@/components/beta-reports/report-dialog";
import { AppShell } from "@/components/layout/app-shell";
import { AppTopbar } from "@/components/layout/app-topbar";
import { PathCompletionPanel } from "@/components/learning/path-completion-panel";
import { StageCompletionPanel } from "@/components/learning/stage-completion-panel";
import { useLearnerNextAction } from "@/components/learning/use-learner-next-action";
import { InlineMathContent, MathContent } from "@/components/questions/math-content";
import { QuestionAnswerInput } from "@/components/questions/answer-inputs";
import { QuestionGraphVisual } from "@/components/questions/question-graph-visual";
import { WorkedSolutionContent } from "@/components/questions/worked-solution-content";
import { FormulaSheetDrawer } from "@/components/questions/formula-sheet-drawer";
import { Card, ProgressBar } from "@/components/ui";
import type { LearningStage, Question } from "@/data/types";
import { markQuestionAnswer } from "@/lib/answer-engine";
import { getQuestionContext } from "@/lib/learning-paths";
import { getEmptyProgressEvidence } from "@/lib/local-progress";
import { productionLearningRuntime } from "@/lib/learning/production-runtime";
import type { LearningRuntime } from "@/lib/learning/runtime";
import type { LearnerNextAction } from "@/lib/learning/next-action";
import {
  classifyAnswerFeedback,
  internalAnswerFailureFeedback,
  type StudentAnswerFeedback,
} from "@/lib/questions/answer-feedback";
import {
  createAnswerDraftKey,
  type AnswerDraftIdentity,
} from "@/lib/questions/answer-drafts";
import { deriveMathInputCapabilities, hasRichMathInputProfile } from "@/lib/questions/math-input-capabilities";
import { canonicalMathToLatex, normalizeRichMathSource } from "@/lib/questions/rich-math-normalization";
import { deriveStageQuestionPosition } from "@/lib/questions/question-context";
import { describeReviewReason } from "@/lib/questions/review-reason";
import { deriveQuestionSupportPresentation } from "@/lib/questions/question-support";
import { getContextualResourceHref, getRelatedResourcesForQuestion } from "@/lib/study-context";
import { useHasMounted } from "@/lib/use-mounted";
import {
  WORKING_CONTEXT_NOTES_ORIGIN_PREFIX,
  questionHelpNotesHref,
} from "@/lib/working-context";
import type { GuidedSelfAssessmentOutcome } from "@/lib/progress/types";
import { didCurrentSubmissionResolveMistake } from "@/lib/mistakes/resolution-feedback";
import { contentResolver } from "@/lib/content-resolver";
import { derivePracticeDependencies, isPracticeCompatibleSkill } from "@/lib/practice-model";

type SubmissionIntent = "keyboard" | "pointer";

export type QuestionWorkspaceSessionConfig = {
  practiceSessionId: string;
  panel: ReactNode;
  answerLocked: boolean;
  returnHref: string;
  currentSelfAssessment: GuidedSelfAssessmentOutcome | null;
  onEvidenceRecorded?: () => void | Promise<void>;
  supportRestricted?: boolean;
};

type WorkspaceProps = {
  question: Question;
  session?: QuestionWorkspaceSessionConfig;
  persistenceMode?: "persistent" | "ephemeral";
  runtime?: LearningRuntime;
  preview?: { pathway: ReactNode; nextAction: { href: string; label: string } };
};

/** Production recommendation hooks are mounted only in the production branch. */
export function QuestionWorkspace(props: WorkspaceProps) {
  if (props.runtime?.kind === "demo") return <QuestionWorkspaceCore {...props} runtime={props.runtime} />;
  return <ProductionQuestionWorkspace {...props} />;
}

function ProductionQuestionWorkspace(props: WorkspaceProps) {
  const nextAction = useLearnerNextAction();
  return <QuestionWorkspaceCore {...props} runtime={productionLearningRuntime} productionNextAction={nextAction} />;
}

function QuestionWorkspaceCore({
  question,
  session,
  persistenceMode = "persistent",
  runtime,
  preview,
  productionNextAction,
}: WorkspaceProps & { runtime: LearningRuntime; productionNextAction?: LearnerNextAction }) {
  const [answer, setAnswer] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [submittedAnswer, setSubmittedAnswer] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<StudentAnswerFeedback | null>(null);
  const [feedbackSequence, setFeedbackSequence] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submissionInteractionCompleted, setSubmissionInteractionCompleted] = useState(false);
  const [hintViewed, setHintViewed] = useState(false);
  const [solutionOpenedThisInteraction, setSolutionOpenedThisInteraction] = useState(false);
  const [selfAssessmentSaving, setSelfAssessmentSaving] = useState(false);
  const [selfAssessmentError, setSelfAssessmentError] = useState<string | null>(null);
  const [clearedEarlierMistake, setClearedEarlierMistake] = useState(false);
  const [progressVersion, setProgressVersion] = useState(0);
  const [showCompletionPanel, setShowCompletionPanel] = useState(false);
  const [showStageCompletionPanel, setShowStageCompletionPanel] = useState(false);
  const wasPathCompleteRef = useRef<boolean | null>(null);
  const wasStageCompleteRef = useRef<boolean | null>(null);
  const feedbackHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const hintContentRef = useRef<HTMLDivElement | null>(null);
  const solutionHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const submissionIntentRef = useRef<SubmissionIntent>("keyboard");
  const hasMounted = useHasMounted();
  const isPreview = runtime.kind === "demo";
  const shouldPersist = isPreview || persistenceMode === "persistent";
  const nextAction = productionNextAction;
  const resetVersion = runtime.resetVersion;
  const context = useMemo(() => getQuestionContext(question.id), [question.id]);
  const skillPath = context?.skillPath;
  const stage = context?.stage;
  const practiceCompatible = !isPreview && isPracticeCompatibleSkill(skillPath);
  const practicePosition = practiceCompatible ? contentResolver.getPracticeQuestionPosition(question.id) : undefined;
  const practiceDependencies = useMemo(() => practiceCompatible && skillPath ? derivePracticeDependencies(skillPath) : null, [practiceCompatible, skillPath]);
  const questionConditionalDependencies = useMemo(() => {
    const conditionalById = new Map(practiceDependencies?.conditional.map((item) => [item.skillPathId, item]) ?? []);
    return (question.curriculum?.requiredSkillIds ?? [])
      .map((skillId) => conditionalById.get(skillId))
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [practiceDependencies, question.curriculum?.requiredSkillIds]);
  const stagePosition = deriveStageQuestionPosition(context);
  const position = {
    index: practicePosition?.index ?? context?.questionIndexInPath ?? -1,
    current: practicePosition?.position ?? (context ? context.questionIndexInPath + 1 : 0),
    total: practicePosition?.total ?? context?.pathQuestions.length ?? 0,
    previous: practicePosition?.previousQuestion ?? context?.previousQuestion,
  };
  const hasPosition = position.index >= 0 && position.total > 0;
  const currentQuestion = hasPosition ? position.current : 1;
  const totalQuestions = hasPosition ? position.total : 1;
  const draftIdentity = useMemo<AnswerDraftIdentity>(() => ({
    questionId: question.id,
    questionVersion: question.questionVersion,
    contentRevision: question.contentRevision,
  }), [question.id, question.questionVersion, question.contentRevision]);
  const draftKey = createAnswerDraftKey(draftIdentity);
  const evidenceOverride = hasMounted || isPreview ? undefined : getEmptyProgressEvidence();
  void progressVersion;
  const localProgress = skillPath ? runtime.getSkillProgress(skillPath, evidenceOverride) : undefined;
  const stageLocalProgress = stage ? localProgress?.stageProgress[stage.id] : undefined;
  const questionProgress = runtime.getQuestionProgress(question.id, evidenceOverride);
  const relatedResources = getRelatedResourcesForQuestion(question.id);
  const questionSupportResources = [
    relatedResources.find((item) => item.type === "revision-notes"),
  ].filter((item): item is NonNullable<typeof item> => Boolean(item));
  const notesOriginToken = `${question.id}-${question.questionVersion}`;
  const isHigherMathsQuestion = context?.subject.subjectSlug === "higher-maths";
  const solutionViewed = questionProgress.solutionViewed;
  const solutionVisible = solutionViewed || solutionOpenedThisInteraction;
  const supportPresentation = deriveQuestionSupportPresentation({
    hasHint: question.hint.trim().length > 0,
    hintViewed,
    solutionViewed: solutionVisible,
    supportRestricted: session?.supportRestricted,
  });
  const usesRichMathInput = question.answerType === "algebraic" && hasRichMathInputProfile(question.marking);
  const mathInputCapabilities = useMemo(() => deriveMathInputCapabilities(question), [question]);
  const markedSubmission = submitted && submittedAnswer !== null ? markQuestionAnswer(question, submittedAnswer) : null;
  const usesGuidedMarking = markedSubmission?.outcomeKind === "guided_pending";
  const isCorrect = markedSubmission?.isCorrect === true;
  const completedWithCurrentSolution = submitted && solutionOpenedThisInteraction;
  const isPositiveFeedback = isCorrect || completedWithCurrentSolution || feedback?.category === "guided";
  const fallbackPathHref = isPreview ? runtime.navigation.skill : skillPath?.href ?? "/subjects";
  const pathCompletedQuestionCount = localProgress?.completedQuestionIds.length ?? 0;
  const pathTotalQuestionCount = localProgress?.totalQuestions ?? 0;
  const pathStatus = localProgress?.status;
  const stageCompletedQuestionCount = stageLocalProgress?.completedQuestionIds.length ?? 0;
  const stageTotalQuestionCount = stageLocalProgress?.totalQuestions ?? 0;
  const stageStatus = stageLocalProgress?.status;

  useEffect(() => {
    const draft = shouldPersist ? runtime.loadDraft(draftIdentity) : null;
    const restoredAnswer = draft?.kind === "rich-math"
      ? draft.source
      : draft?.kind === "plain" && usesRichMathInput
        ? canonicalMathToLatex(draft.answer, mathInputCapabilities) ?? draft.answer
        : draft?.kind === "plain" ? draft.answer : "";
    setAnswer(restoredAnswer);
    setSubmitted(false);
    setSubmittedAnswer(null);
    setFeedback(null);
    setSubmitting(false);
    setSubmissionInteractionCompleted(false);
    setHintViewed(isPreview && runtime.getQuestionProgress(question.id).hintViewed);
    setSolutionOpenedThisInteraction(false);
    setSelfAssessmentSaving(false);
    setSelfAssessmentError(null);
    setClearedEarlierMistake(false);
    setShowCompletionPanel(false);
    setShowStageCompletionPanel(false);
  }, [draftKey, draftIdentity, mathInputCapabilities, shouldPersist, usesRichMathInput, runtime, isPreview, question.id, resetVersion]);

  useEffect(() => {
    const update = () => setProgressVersion((current) => current + 1);
    return runtime.subscribe(update);
  }, [runtime]);

  useEffect(() => {
    if (!hintViewed) return;
    hintContentRef.current?.focus();
  }, [hintViewed]);

  useEffect(() => {
    if (!feedbackSequence || !feedback) return;
    const frame = window.requestAnimationFrame(() => {
      if (feedback.isInputError && !submitted) {
        document.getElementById("question-answer")?.focus();
        return;
      }
      if (submissionIntentRef.current === "keyboard") feedbackHeadingRef.current?.focus();
      else feedbackHeadingRef.current?.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [feedback, feedbackSequence, submitted]);

  useEffect(() => {
    if (shouldPersist && submitted && markedSubmission?.isCorrect === true) runtime.clearDraft(draftIdentity);
  }, [draftIdentity, markedSubmission?.isCorrect, shouldPersist, submitted, runtime]);

  useEffect(() => {
    if (!hasMounted) return;
    wasPathCompleteRef.current = pathTotalQuestionCount > 0 && pathCompletedQuestionCount >= pathTotalQuestionCount;
    wasStageCompleteRef.current = stageTotalQuestionCount > 0 && stageCompletedQuestionCount >= stageTotalQuestionCount;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [question.id, hasMounted, resetVersion]);

  useEffect(() => {
    if (!hasMounted || !skillPath || !pathStatus || pathTotalQuestionCount === 0) return;
    const isPathCompleteNow = pathCompletedQuestionCount >= pathTotalQuestionCount;
    if (isPathCompleteNow && wasPathCompleteRef.current === false) {
      wasPathCompleteRef.current = true;
      // Inside a practice session, defer the one-time claim to the practice summary screen
      // (see PracticeSummaryCard) rather than claiming it here, where the panel can never
      // render anyway (sessionPanel takes over this row) — claiming it here would silently
      // burn the one-time acknowledgement before the summary gets a chance to show it.
      if (!session) {
        const acknowledgement = runtime.acknowledgePath(skillPath.slug, pathStatus);
        setShowCompletionPanel(
          acknowledgement === "recorded" || acknowledgement === "unavailable" || acknowledgement === "write-failed",
        );
      }
    }
  }, [hasMounted, skillPath, pathStatus, pathCompletedQuestionCount, pathTotalQuestionCount, session, runtime]);

  useEffect(() => {
    if (!hasMounted || practiceCompatible || !skillPath || !stage || !stageStatus || stageTotalQuestionCount === 0) return;
    const isStageCompleteNow = stageCompletedQuestionCount >= stageTotalQuestionCount;
    if (isStageCompleteNow && wasStageCompleteRef.current === false) {
      wasStageCompleteRef.current = true;
      // The path-completion moment is the stronger, dominant acknowledgement. If this same
      // submission also completes the whole path, skip claiming/showing the stage moment —
      // never stack two completion panels for one submission.
      const isPathCompleteAlso = pathTotalQuestionCount > 0 && pathCompletedQuestionCount >= pathTotalQuestionCount;
      if (isPathCompleteAlso || session) return;
      const acknowledgement = runtime.acknowledgeStage(skillPath.slug, stage.id, stageStatus);
      setShowStageCompletionPanel(
        acknowledgement === "recorded" || acknowledgement === "unavailable" || acknowledgement === "write-failed",
      );
    }
  }, [hasMounted, practiceCompatible, skillPath, stage, stageStatus, stageCompletedQuestionCount, stageTotalQuestionCount, pathCompletedQuestionCount, pathTotalQuestionCount, session, runtime]);

  function updateAnswer(nextAnswer: string) {
    setAnswer(nextAnswer);
    if (feedback?.isInputError) setFeedback(null);
    if (!shouldPersist) return;
    runtime.saveDraft(draftIdentity, nextAnswer, usesRichMathInput);
  }

  function showFeedback(nextFeedback: StudentAnswerFeedback) {
    setFeedback(nextFeedback);
    setFeedbackSequence((current) => current + 1);
  }

  async function handleSubmit() {
    if (submitted || submitting || session?.answerLocked) return;
    setSubmitting(true);
    setClearedEarlierMistake(false);
    try {
      let answerForMarking = answer;
      if (usesRichMathInput) {
        if (!answer.trim()) {
          showFeedback({ category: "empty", title: "Enter an answer", message: "Add an answer before submitting.", tone: "neutral", shouldRecordAttempt: false, isInputError: true });
          return;
        }
        const normalization = normalizeRichMathSource(answer, mathInputCapabilities);
        if (normalization.status !== "ready") {
          showFeedback(richMathInputFeedback(normalization.status));
          return;
        }
        answerForMarking = normalization.canonical;
      }
      const marking = markQuestionAnswer(question, answerForMarking);
      const classified = classifyAnswerFeedback(question, answerForMarking, marking);
      if (answerForMarking.trim()) setSubmissionInteractionCompleted(true);
      if (!classified.shouldRecordAttempt) {
        showFeedback(classified);
        return;
      }
      const evidenceBefore = shouldPersist ? runtime.getEvidence() : null;
      const answerForEvidence = marking.strategy === "multipart" ? marking.normalizedStudentAnswer : answerForMarking;
      const saved = !shouldPersist || await runtime.saveAttempt({
        questionId: question.id,
        skillPathId: question.skillPathId ?? skillPath?.slug ?? "unknown",
        stageId: question.stageId ?? stage?.id ?? question.stage,
        isCorrect: marking.isCorrect,
        outcomeKind: marking.outcomeKind as Exclude<typeof marking.outcomeKind, "internal_error">,
        ...(marking.outcomeReason ? { outcomeReason: marking.outcomeReason } : {}),
        strategy: marking.strategy,
        strategyVersion: marking.strategyVersion,
        answer: answerForEvidence,
        ...(marking.partResults ? { partOutcomes: marking.partResults } : {}),
        attemptedAt: new Date().toISOString(),
        ...(session ? { practiceSessionId: session.practiceSessionId } : {}),
      });
      if (!saved) {
        showFeedback(internalAnswerFailureFeedback());
        return;
      }
      if (evidenceBefore && marking.isCorrect === true) {
        setClearedEarlierMistake(didCurrentSubmissionResolveMistake({
          before: evidenceBefore,
          after: runtime.getEvidence(),
          questionId: question.id,
          questionVersion: question.questionVersion,
          skillPathId: question.skillPathId ?? skillPath?.slug ?? "unknown",
          subjectSlug: context?.subject.subjectSlug,
        }));
      }
      setSubmittedAnswer(answerForEvidence);
      setSubmitted(true);
      showFeedback(classified);
      await session?.onEvidenceRecorded?.();
      if (shouldPersist && marking.isCorrect === true) runtime.clearDraft(draftIdentity);
    } catch {
      showFeedback(internalAnswerFailureFeedback());
    } finally {
      setSubmitting(false);
    }
  }

  function supportEventInput() {
    return {
      questionId: question.id,
      skillPathId: question.skillPathId ?? skillPath?.slug ?? "unknown",
      stageId: question.stageId ?? stage?.id ?? question.stage,
      attemptedAt: new Date().toISOString(),
      ...(session ? { practiceSessionId: session.practiceSessionId } : {}),
    };
  }

  async function handleSelfAssessment(outcome: GuidedSelfAssessmentOutcome) {
    if (!session || !usesGuidedMarking || !submitted || selfAssessmentSaving) return;
    setSelfAssessmentSaving(true);
    setSelfAssessmentError(null);
    const saved = await runtime.recordSelfAssessment({
      practiceSessionId: session.practiceSessionId,
      questionId: question.id,
      skillPathId: question.skillPathId ?? skillPath?.slug ?? "unknown",
      stageId: question.stageId ?? stage?.id ?? question.stage,
      outcome,
      occurredAt: new Date().toISOString(),
    });
    setSelfAssessmentSaving(false);
    if (!saved) {
      setSelfAssessmentError("Your self-check could not be saved. Try again.");
      return;
    }
    await session.onEvidenceRecorded?.();
  }

  async function handleHintViewed() {
    if (shouldPersist && !hintViewed) await runtime.recordHint(supportEventInput());
    setHintViewed(true);
  }

    async function handleSolutionViewed() {
      if (questionProgress.attempted) {
        const recorded = shouldPersist ? await runtime.recordSolution(supportEventInput()) : true;
        if (!recorded && !submissionInteractionCompleted) return;
      } else if (!submissionInteractionCompleted) return;
      setSolutionOpenedThisInteraction(true);
      window.requestAnimationFrame(() => solutionHeadingRef.current?.focus());
  }

  function handleRetry() {
    setSubmitted(false);
    setFeedback(null);
    setSolutionOpenedThisInteraction(false);
    setClearedEarlierMistake(false);
    window.requestAnimationFrame(() => {
      const input = (
        document.getElementById("question-answer")
        ?? document.querySelector<HTMLElement>('[data-testid^="answer-field-"]')
      ) as HTMLInputElement | HTMLTextAreaElement | HTMLElement | null;
      input?.focus();
      if (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) input.select();
    });
  }

  const feedbackTitle = usesGuidedMarking
    ? "Ready to self-check"
    : isCorrect
      ? hintViewed ? "Correct with support" : "Correct"
      : completedWithCurrentSolution
        ? "Completed with solution"
        : feedback?.title;
  const feedbackMessage = usesGuidedMarking
    ? "Use the worked solution to compare your method. Written and multi-step responses are not automatically marked."
    : isCorrect
      ? hintViewed
        ? "Correct. Using support is a normal part of learning — answering on your own next time is even stronger practice for the exam."
        : clearedEarlierMistake
          ? "Your answer matches an accepted result — and this clears an earlier mistake."
          : "Your answer matches an accepted result. You can compare it with the worked solution."
      : completedWithCurrentSolution
        ? "You used the solution to complete this question. It remains recommended for review."
        : feedback?.message;
  const feedbackVisualState = isPositiveFeedback
    ? "positive"
    : feedback?.category === "incorrect"
      ? "danger"
      : feedback?.category === "malformed" || feedback?.category === "empty"
        ? "warning"
        : "neutral";
  const feedbackAccessibleLabel = completedWithCurrentSolution
    ? "Answer feedback: completed with solution"
    : feedbackVisualState === "positive"
      ? usesGuidedMarking ? "Answer feedback: ready to self-check" : "Answer feedback: correct"
      : feedbackVisualState === "danger"
        ? "Answer feedback: incorrect"
        : feedbackVisualState === "warning"
          ? "Answer feedback: format warning"
          : feedback?.category === "unmarkable"
            ? "Answer feedback: not marked"
            : "Answer feedback: system issue";
  const feedbackPanelClass = feedbackVisualState === "positive"
    ? "border-success/30 bg-success-soft"
    : feedbackVisualState === "danger"
      ? "border-danger/30 bg-danger-soft"
      : feedbackVisualState === "warning"
        ? "border-warning/30 bg-warning-soft"
        : "border-line bg-paper";
  const feedbackIconClass = feedbackVisualState === "positive"
    ? "bg-success"
    : feedbackVisualState === "danger"
      ? "bg-danger"
      : feedbackVisualState === "warning"
        ? "bg-warning"
        : "bg-forge";

  const workspace = <>
      {!isPreview ? <div className="mx-auto mb-2 flex max-w-[1080px] justify-end">
        <AppTopbar demo />
      </div> : preview?.pathway}
      <div className="mx-auto grid min-w-0 max-w-[1240px] grid-cols-[minmax(0,1fr)_280px] gap-7 max-lg:grid-cols-1">
        <section className="grid min-w-0 gap-5">
          <nav className="flex flex-wrap items-center gap-2 text-sm text-muted" aria-label="Breadcrumb">
            <Link className="inline-flex min-h-11 items-center" href={isPreview ? runtime.navigation.home : context?.subject.href ?? "/subjects"}>{isPreview ? "Preview overview" : context?.subject.subjectName ?? question.subject}</Link>
            <span aria-hidden="true">/</span>
            <Link href={fallbackPathHref}>{skillPath?.name ?? question.skillPath ?? "Question"}</Link>
            <span aria-hidden="true">/</span>
            <span className="font-bold text-forge">{practiceCompatible ? "Practice" : isPreview && stage?.name === "Past Paper-style Questions" ? "Exam practice" : stage?.name ?? question.stage}</span>
            {!isPreview ? <details className="disclosure-motion ml-auto max-sm:ml-0 max-sm:w-full">
              <summary className="inline-flex min-h-10 cursor-pointer items-center text-xs font-bold text-forge">More context</summary>
              <span className="mt-2 flex flex-wrap gap-2 rounded-lg bg-paper p-2 text-xs">
                <span>{context?.courseArea.name ?? question.courseArea}</span>
                <span aria-hidden="true">/</span>
                <span>{context?.specificationStrand.name ?? question.specArea}</span>
              </span>
            </details> : null}
          </nav>

          {session?.panel}

          <Card className="!rounded-lg !border-rule p-7 !shadow-none max-sm:p-4" data-testid="question-workspace-card">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line pb-3">
              <div>
                <p className="font-mono text-[11px] font-extrabold uppercase text-forge">{practiceCompatible ? "Practice" : "Current stage"}</p>
                <p className="mt-1 font-extrabold" data-testid="stage-question-position">
                  {practiceCompatible ? `Practice · Question ${currentQuestion} of ${totalQuestions}` : isPreview && stagePosition ? stagePosition.label.replace("Past Paper-style Questions", "Exam practice") : stagePosition?.label ?? `${question.stage} · Question ${currentQuestion}`}
                </p>
                {practiceCompatible && questionConditionalDependencies.length ? <p className="mt-2 text-xs leading-relaxed text-secondary" data-testid="question-required-skills">You&apos;ll need for this question: {questionConditionalDependencies.map((dependency, index) => <span key={dependency.skillPathId}>{index > 0 ? ", " : null}<Link href={dependency.href} className="orthic-secondary-link font-medium text-navy">{dependency.name}</Link></span>)}</p> : null}
                {isPreview && stage?.name === "Past Paper-style Questions" ? <p className="mt-2 text-xs leading-relaxed text-secondary">Orthic-authored practice, not copied from official past papers.</p> : null}
              </div>
              <details className="disclosure-motion text-sm text-muted">
                <summary className="inline-flex min-h-10 cursor-pointer items-center font-bold text-forge">Question details</summary>
                <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg bg-paper p-3">
                  <dt>Marks</dt><dd className="font-bold text-ink">{question.marks}</dd>
                  <dt>Skill</dt><dd className="font-bold text-ink">{question.skill}</dd>
                  <dt>Source</dt><dd className="font-bold text-ink">{question.source}</dd>
                  <dt>Path</dt><dd className="font-bold text-ink">Question {currentQuestion} of {totalQuestions}</dd>
                </dl>
                <p className="mt-2 max-w-xl text-xs">Original Qualifications Scotland-style practice; not copied from Qualifications Scotland materials.</p>
              </details>
            </div>

            <h1 id="question-heading" tabIndex={-1} className="mt-4 text-[clamp(24px,3vw,32px)] font-extrabold leading-tight outline-none"><InlineMathContent>{question.title}</InlineMathContent></h1>
            <p className="mt-2 text-sm text-secondary" data-testid="question-completion-status">{questionProgress.navigationEligible ? "This question has been completed." : "This question has not yet been completed."}</p>
            {questionProgress.reviewRecommended && !submitted ? (
              <p className="mt-2 text-sm text-muted" data-testid="review-reason">{describeReviewReason(questionProgress)}</p>
            ) : null}
            <div className="mt-6" data-testid="question-interaction">
              <div className="rounded border border-rule bg-canvas p-6 text-lg leading-relaxed max-sm:p-4"><MathContent>{question.questionText}</MathContent></div>
              <QuestionGraphVisual question={question} />
              <div className="mt-7">
                {question.marking.strategy === "multipart"
                  ? <p id="answer-label" className="mb-2 text-sm font-extrabold">Your answers</p>
                  : <label id="answer-label" htmlFor="question-answer" className="mb-2 block text-sm font-extrabold">Your answer</label>}
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void handleSubmit();
                  }}
                  onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) submissionIntentRef.current = "keyboard"; }}
                >
                  <QuestionAnswerInput
                    question={question}
                    value={answer}
                    submitted={submitted}
                    onChange={updateAnswer}
                    inputId="question-answer"
                    describedBy={feedback ? "answer-feedback" : undefined}
                    invalid={feedback?.isInputError}
                  />
                  <div className="mt-6 flex justify-start">
                    <button
                      type="submit"
                      onPointerDown={() => { submissionIntentRef.current = "pointer"; }}
                      disabled={submitted || submitting || session?.answerLocked}
                      className="orthic-primary-action inline-flex min-h-11 items-center justify-center rounded bg-navy px-6 text-sm font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy disabled:cursor-not-allowed disabled:opacity-45 max-sm:w-full"
                    >
                      {session?.answerLocked ? "Session ended" : submitting ? "Saving..." : "Submit Answer"}
                    </button>
                  </div>
                </form>
              </div>

              {feedback ? (
                <div
                  id="answer-feedback"
                  data-testid="question-status"
                  data-feedback-state={feedbackVisualState}
                  role="status"
                  aria-label={feedbackAccessibleLabel}
                  aria-live="polite"
                  aria-atomic="true"
                  className={`mt-4 rounded border p-4 ${feedbackPanelClass}`}
                >
                  <div className="flex items-start gap-3 max-sm:grid">
                    <span aria-hidden="true" className={`grid size-9 shrink-0 place-items-center rounded-full text-white ${feedbackIconClass}`}>
                      {feedbackVisualState === "positive"
                        ? <Check className="size-6" />
                        : feedbackVisualState === "danger"
                          ? <X className="size-6" />
                          : feedbackVisualState === "warning"
                            ? <TriangleAlert className="size-5" />
                            : <Info className="size-5" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <h2 ref={feedbackHeadingRef} tabIndex={-1} className="m-0 text-lg font-extrabold outline-none">{feedbackTitle}</h2>
                      <p className="mt-1 text-ink">{feedbackMessage}</p>
                      {feedback.guidance && !isCorrect && !completedWithCurrentSolution ? <p className="mt-2 text-sm font-semibold text-ink">{feedback.guidance}</p> : null}
                      {submittedAnswer !== null ? (
                        <div className="mt-3 rounded-lg bg-white/75 px-4 py-3" data-testid="submitted-answer">
                          <span className="mb-1 block text-sm font-bold text-muted">Your submitted answer</span>
                          {markedSubmission?.partResults?.length ? (
                            <ul className="grid gap-2" aria-label="Results by answer part">
                              {markedSubmission.partResults.map((part) => (
                                <li key={part.fieldId} data-testid={`answer-result-${part.fieldId}`} className="flex flex-wrap items-center justify-between gap-2 border-b border-line/60 pb-2 last:border-0 last:pb-0">
                                  <span className="font-semibold">{part.label}</span>
                                  <span className={part.isCorrect === true ? "text-success" : part.outcomeKind === "graded" ? "text-danger" : "text-warning"}>
                                    {part.isCorrect === true ? "Correct" : part.outcomeKind === "graded" ? "Check this part" : "Could not mark this part"}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          ) : <code className="block whitespace-pre-wrap break-words font-mono text-base text-ink">{submittedAnswer}</code>}
                        </div>
                      ) : null}
                      {isCorrect || completedWithCurrentSolution ? (
                        <div className="mt-3 rounded-lg bg-white/75 px-4 py-3">
                          <span className="mb-1 block text-sm font-bold text-muted">Accepted final answer</span>
                          <MathContent>{question.answerType === "algebraic" && !question.finalAnswer.includes("$") ? `$${question.finalAnswer}$` : question.finalAnswer}</MathContent>
                        </div>
                      ) : null}
                      {submitted && !usesGuidedMarking && !isCorrect ? (
                        <button
                          type="button"
                          onClick={handleRetry}
                          className={`mt-3 inline-flex min-h-10 items-center justify-center rounded-lg border bg-white px-4 text-sm font-extrabold transition ${
                            feedbackVisualState === "danger"
                              ? "border-danger/30 text-danger hover:border-danger"
                              : feedbackVisualState === "warning"
                                ? "border-warning/30 text-ink hover:border-warning"
                                : "border-line text-forge hover:border-forge"
                          }`}
                        >
                          Try again
                        </button>
                      ) : null}
                      {submitted && usesGuidedMarking && session ? (
                        <fieldset className="mt-4 border-t border-line pt-4" disabled={selfAssessmentSaving}>
                          <legend className="text-sm font-extrabold">How did your method compare?</legend>
                          <div className="mt-2 grid gap-2 sm:grid-cols-3">
                            {([
                              ["confident", "Confident"],
                              ["unsure", "Unsure"],
                              ["needs_review", "Needs review"],
                            ] as const).map(([value, label]) => (
                              <label key={value} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-line bg-white px-3 font-bold">
                                <input
                                  type="radio"
                                  name={`self-assessment-${session.practiceSessionId}-${question.id}`}
                                  value={value}
                                  checked={session.currentSelfAssessment === value}
                                  onChange={() => void handleSelfAssessment(value)}
                                />
                                {label}
                              </label>
                            ))}
                          </div>
                          {selfAssessmentError ? <p role="alert" className="mt-2 text-sm font-bold text-danger">{selfAssessmentError}</p> : null}
                        </fieldset>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          </Card>

          {supportPresentation.showHintPanel ? <Card className="!rounded-lg !border-rule p-6 !shadow-none max-sm:p-4" data-testid="question-hint-panel">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-forge-soft text-forge"><Lightbulb className="size-5" /></span>
                <div>
                  <h2 className="m-0 text-lg font-extrabold">Need a hand?</h2>
                  {!supportPresentation.showHintContent ? <p className="mt-1 text-sm text-muted">Use a hint when you need one. Answering on your own shows you&apos;re ready to move on.</p> : null}
                </div>
              </div>
              {supportPresentation.showHintControl ? (
                <button type="button" data-testid="hint-control" onClick={() => void handleHintViewed()} className="orthic-course-action inline-flex min-h-11 items-center justify-center rounded border border-rule bg-white px-4 text-sm font-medium text-navy focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy max-sm:w-full">Show hint</button>
              ) : null}
            </div>
            {supportPresentation.showHintContent ? <div ref={hintContentRef} tabIndex={-1} data-testid="hint-content" className="mt-3 rounded-lg bg-paper p-4 outline-none"><p className="mb-2 text-sm font-extrabold text-forge">Hint</p><MathContent>{question.hint}</MathContent></div> : null}
          </Card> : null}

          {(submissionInteractionCompleted || questionProgress.attempted) ? (
            <>
              <Card className="p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 ref={solutionHeadingRef} tabIndex={-1} className="m-0 text-xl font-extrabold outline-none">Worked solution</h2>
                    <p className="mt-1 text-sm text-muted">Compare each part with your submitted answer when you are ready.</p>
                  </div>
                  {!solutionVisible ? (
                    <button type="button" data-testid="worked-solution-control" onClick={() => void handleSolutionViewed()} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-forge bg-white px-4 text-sm font-extrabold text-forge">
                      <Eye className="size-4" /> View worked solution
                    </button>
                  ) : null}
                </div>
                {solutionVisible ? <div className="mt-4 border-t border-line pt-4" role="region" aria-label="Worked solution content"><WorkedSolutionContent key={`${question.id}:${question.questionVersion}`} solution={question.workedSolution} finalAnswer={question.finalAnswer} /></div> : null}
              </Card>
            </>
          ) : null}

          {isPreview ? <div className="grid gap-3">
            {showCompletionPanel || showStageCompletionPanel ? <p role="status" className="text-sm text-secondary">{showCompletionPanel ? "All Chain Rule questions completed in this preview." : "All questions in this stage completed in this preview."}</p> : null}
            {preview && (submissionInteractionCompleted || questionProgress.attempted || questionProgress.hintViewed) ?
              <Link data-testid="preview-next-action" href={preview.nextAction.href} className="orthic-primary-action inline-flex min-h-11 items-center justify-center gap-2 rounded bg-navy px-4 py-3 text-center text-sm font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy">{preview.nextAction.label}<ArrowRight aria-hidden="true" className="orthic-arrow size-4" /></Link>
              : <p className="text-sm text-secondary">Try this question or use a hint to explore the next sample. Sampling a stage does not complete it.</p>}
            <Link className="orthic-secondary-link inline-flex min-h-11 items-center text-sm text-secondary" href={runtime.navigation.skill}>Explore Chain Rule</Link>
          </div> : showCompletionPanel && !session && skillPath && localProgress && nextAction ? (
            <PathCompletionPanel skillPath={skillPath} progress={localProgress} nextAction={nextAction} />
          ) : !practiceCompatible && showStageCompletionPanel && !session && skillPath && stage && stageLocalProgress && nextAction ? (
            <StageCompletionPanel skillPath={skillPath} stage={stage as LearningStage} progress={stageLocalProgress} nextAction={nextAction} />
          ) : session ? null : (
            <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
              <Link href={position.previous ? runtime.navigation.question(position.previous.id) ?? fallbackPathHref : fallbackPathHref} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-line bg-white text-sm font-bold transition hover:border-forge">
                <ArrowLeft className="size-5" /> Previous
              </Link>
              {questionProgress.navigationEligible && nextAction?.href ? (
                <Link data-testid="next-question-action" href={nextAction.href} className="orthic-primary-action inline-flex min-h-11 items-center justify-center gap-2 rounded bg-navy text-sm font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy">
                  {nextAction.label}<ArrowRight aria-hidden="true" className="orthic-arrow size-5" />
                </Link>
              ) : (
                <span data-testid="next-question-locked" className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-line px-4 text-center text-sm font-bold text-muted">Complete this question to continue</span>
              )}
            </div>
          )}
        </section>

        <aside className="grid min-w-0 content-start gap-5 lg:pt-14" aria-label="Question support">
          {isHigherMathsQuestion && !isPreview ? (
            <Card className="!rounded-lg !border-rule p-6 !shadow-none">
              <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide">Assessment reference</h2>
              <p className="mb-3 text-sm leading-relaxed text-muted">Open the official formulae supplied for Higher Mathematics assessments.</p>
              <FormulaSheetDrawer />
            </Card>
          ) : null}
          <details className="disclosure-motion border-y border-rule py-2">
            <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium text-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy">{practiceCompatible ? "Practice progress" : "Stage progress"}</summary>
            {!practiceCompatible ? <><PanelProgress
              label={stage?.name ?? "Current stage"}
              value={stageLocalProgress?.completionPercentage ?? 0}
              valueLabel={stageLocalProgress ? `${stageLocalProgress.completedQuestionIds.length} / ${stageLocalProgress.totalQuestions}` : stagePosition ? `${stagePosition.current} / ${stagePosition.total}` : "Not tracked"}
            />
            <div className="mt-4 border-t border-line pt-4">
              <PanelProgress
                label={skillPath?.name ?? question.skillPath ?? "Full path"}
                value={localProgress?.completionPercentage ?? 0}
                valueLabel={localProgress ? `${localProgress.completedQuestionIds.length} / ${localProgress.totalQuestions}` : `${currentQuestion} / ${totalQuestions}`}
                secondary
              />
            </div></> : <PanelProgress label={skillPath?.name ?? "Practice"} value={localProgress?.completionPercentage ?? 0} valueLabel={localProgress ? `${localProgress.completedQuestionIds.length} / ${totalQuestions}` : `${currentQuestion} / ${totalQuestions}`} />}
          </details>
          {isPreview ? <Link href={runtime.navigation.notes} className="orthic-secondary-link inline-flex min-h-11 items-center gap-2 rounded text-sm text-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy"><FileText aria-hidden="true" className="size-4" />Chain Rule Notes</Link> : relatedResources.length ? (
            <div>
              <h2 className="sr-only">Helpful resources</h2>
              <div className="grid gap-1">
                {questionSupportResources.map((item) => {
                    const contextualNotesHref = isHigherMathsQuestion && !session?.returnHref
                      ? questionHelpNotesHref({
                          subjectSlug: context?.subject.subjectSlug ?? "higher-maths",
                          questionId: question.id,
                          questionNumber: currentQuestion,
                          noteId: item.resource.id,
                          token: notesOriginToken,
                        })
                      : null;
                    return (
                      <Link
                        key={item.resource.id}
                        href={contextualNotesHref ?? getContextualResourceHref(item.type, context?.subject.subjectSlug ?? "higher-maths", item.resource.id, session?.returnHref)}
                        onClick={contextualNotesHref ? () => recordNotesOrigin(notesOriginToken) : undefined}
                        className="orthic-secondary-link inline-flex min-h-11 items-center gap-2 rounded px-2 text-sm text-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy"
                      >
                        <FileText className="size-4" />
                        Notes: {item.resource.title}
                      </Link>
                    );
                })}
              </div>
            </div>
          ) : null}
          {!isPreview ? <ReportDialog
            triggerLabel="Report this question"
            defaultKind="content_issue"
            pageArea="question_workspace"
            contentReference={{
              subjectId: context?.subject.subjectSlug,
              courseId: context?.courseArea.slug,
              pathId: question.skillPathId ?? skillPath?.slug,
              stageId: question.stageId ?? stage?.id,
              questionId: question.id,
              questionVersion: question.questionVersion,
              contentRevision: question.contentRevision,
              questionType: question.answerType,
            }}
            component={question.graphConfig ? "graph_question" : question.natureTableConfig ? "nature_table_question" : question.answerType}
          /> : null}
        </aside>
      </div>
    </>;
  return isPreview ? workspace : <AppShell demo active="Current Path" workingContextPathId={skillPath?.slug}>{workspace}</AppShell>;

  function recordNotesOrigin(token: string) {
    try {
      sessionStorage.setItem(`${WORKING_CONTEXT_NOTES_ORIGIN_PREFIX}${token}`, JSON.stringify({
        originHref: `${window.location.pathname}${window.location.search}`,
        historyLength: window.history.length,
      }));
    } catch {
      // The explicit question URL in the Notes query remains a safe fallback.
    }
  }
}

function PanelProgress({ label, value, valueLabel, secondary = false }: { label: string; value: number; valueLabel: string; secondary?: boolean }) {
  return (
    <div className={secondary ? "opacity-80" : ""}>
      <div className="mb-2 flex justify-between gap-3 text-sm">
        <span>{label}</span>
        <strong>{valueLabel}</strong>
      </div>
      <ProgressBar value={value} />
    </div>
  );
}

function richMathInputFeedback(status: "incomplete" | "unsupported" | "invalid"): StudentAnswerFeedback {
  if (status === "incomplete") return {
    category: "empty", title: "Finish the expression", message: "Complete the highlighted maths slots before submitting.",
    guidance: "Use the maths keyboard or type the missing part.", tone: "neutral", shouldRecordAttempt: false, isInputError: true,
  };
  if (status === "unsupported") return {
    category: "unmarkable", title: "This form is not supported here", message: "This answer has not been sent for marking.",
    guidance: "Use the maths controls shown for this question, or rewrite the expression in a supported form.", tone: "constructive", shouldRecordAttempt: false, isInputError: true,
  };
  return {
    category: "malformed", title: "Check the maths expression", message: "We could not safely read this expression, so it has not been marked.",
    guidance: "Check the brackets and operators, then try again.", tone: "constructive", shouldRecordAttempt: false, isInputError: true,
  };
}

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
