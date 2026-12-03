import { canonicalContent, type CanonicalContentSource } from "@/data/canonical-content";
import type { Question, QuestionRole } from "@/data/types";
import { discoverEligiblePracticeQuestions } from "@/lib/practice/practice-eligibility";
import type { EligiblePracticeQuestion } from "@/lib/practice/practice-types";
import { isGradedAttempt, isGradedCorrectAttempt, isGradedIncorrectAttempt } from "@/lib/progress/attempt-outcomes";
import type { ProgressEvidence, QuestionAttempt } from "@/lib/progress/types";
import { resolveQuestionPedagogy } from "@/lib/questions/question-pedagogy";

export const TANGENTS_PATH_ID = "tangents-and-normals";
export const TANGENTS_DIAGNOSTIC_QUESTION_IDS = [
  "hm-calc-tangent-q-001",
  "hm-calc-tangent-q-002",
  "hm-calc-tangent-q-019",
] as const;

export type TangentsPracticeMode = "recommended" | "foundations" | "applications" | "exam_questions" | "mixed";
export type TangentsAdaptiveKind = "diagnostic" | "remediation" | "target_practice" | "mastery" | "manual";

export type TangentsAdaptiveSelection = {
  questionIds: string[];
  reason: string;
  kind: TangentsAdaptiveKind;
  targetPathId: string;
};

export type TangentsAdaptiveProgress = "practice_in_progress" | "ready_for_mastery" | "practice_complete";

export function shouldOfferTangentsDiagnostic({
  evidence,
  dismissed,
  now = new Date(),
}: {
  evidence: ProgressEvidence;
  dismissed: boolean;
  now?: Date;
}) {
  if (dismissed) return false;
  const cutoff = now.getTime() - 90 * 24 * 60 * 60 * 1000;
  const currentTangentsAttempts = evidence.attempts.filter((attempt) =>
    attempt.skillPathId === TANGENTS_PATH_ID
    && isGradedAttempt(attempt)
    && Date.parse(attempt.attemptedAt) >= cutoff,
  );
  return currentTangentsAttempts.length < 2;
}

export function selectTangentsDiagnostic(source: CanonicalContentSource = canonicalContent): TangentsAdaptiveSelection {
  const available = new Set(discoverEligiblePracticeQuestions(source).eligible.map((candidate) => candidate.question.id));
  return {
    questionIds: TANGENTS_DIAGNOSTIC_QUESTION_IDS.filter((id) => available.has(id)),
    reason: "A short prerequisite and Tangents check will help Orthic choose where to begin.",
    kind: "diagnostic",
    targetPathId: TANGENTS_PATH_ID,
  };
}

export function selectTangentsManualPractice({
  mode,
  evidence,
  requestedCount = 6,
  source = canonicalContent,
}: {
  mode: Exclude<TangentsPracticeMode, "recommended">;
  evidence: ProgressEvidence;
  requestedCount?: number;
  source?: CanonicalContentSource;
}): TangentsAdaptiveSelection {
  const candidates = tangentsCandidates(source).filter((candidate) => manualRoleMatches(mode, resolveQuestionPedagogy(candidate.question).role));
  const ordered = orderUseful(candidates, evidence);
  const selected = mode === "mixed" ? representativeMixed(ordered, requestedCount) : ordered.slice(0, requestedCount);
  return {
    questionIds: selected.map((candidate) => candidate.question.id),
    reason: manualReason(mode),
    kind: "manual",
    targetPathId: TANGENTS_PATH_ID,
  };
}

export function selectRecommendedTangentsPractice({
  evidence,
  source = canonicalContent,
}: {
  evidence: ProgressEvidence;
  source?: CanonicalContentSource;
}): TangentsAdaptiveSelection {
  const all = discoverEligiblePracticeQuestions(source).eligible;
  const tangents = all.filter((candidate) => candidate.reference.pathId === TANGENTS_PATH_ID);
  const prerequisite = unresolvedPrerequisite(tangents, all, evidence);
  if (prerequisite) return prerequisite;

  const openMistake = orderUseful(tangents.filter((candidate) => latestGraded(candidate.question, evidence)?.isCorrect === false), evidence)[0];
  if (openMistake) return one(openMistake, "Revisit an unresolved Tangents mistake before moving on.", "target_practice");

  if (getTangentsAdaptiveProgress(evidence, source) === "ready_for_mastery") {
    const mastery = orderUseful(tangents.filter((candidate) => resolveQuestionPedagogy(candidate.question).role === "mastery" && !hasAnyAttempt(candidate.question, evidence)), evidence)[0];
    if (mastery) return one(mastery, "Your prerequisite, foundation, application and exam evidence is ready for an unseen mastery check.", "mastery");
  }

  for (const [role, reason] of [
    ["foundation", "Build missing foundation evidence with one focused Tangents question."],
    ["bridge", "Apply Tangents with less scaffolding and combined algebra."],
    ["authentic_exam", "Use an independent exam-style question to test transfer."],
  ] as const) {
    const next = firstWithoutIndependentSuccess(tangents, role, evidence);
    if (next) return one(next, reason, "target_practice");
  }

  const fallback = orderUseful(tangents.filter((candidate) => !["diagnostic", "mastery"].includes(resolveQuestionPedagogy(candidate.question).role)), evidence)[0];
  return fallback
    ? one(fallback, "Keep your Tangents evidence current with the least recently attempted useful question.", "target_practice")
    : { questionIds: [], reason: "No eligible Tangents questions are currently available.", kind: "target_practice", targetPathId: TANGENTS_PATH_ID };
}

export function isTangentsMasteryEligible(evidence: ProgressEvidence, source: CanonicalContentSource = canonicalContent) {
  const candidates = tangentsCandidates(source);
  const noBlockingMistake = !candidates.some((candidate) => latestGraded(candidate.question, evidence)?.isCorrect === false);
  const prerequisiteClear = !hasOpenPathMistake("basic-differentiation", evidence) && !hasOpenPathMistake("chain-rule", evidence);
  return prerequisiteClear
    && noBlockingMistake
    && independentSuccessCount(candidates, "foundation", evidence) >= 2
    && independentSuccessCount(candidates, "bridge", evidence) >= 2
    && independentSuccessCount(candidates, "authentic_exam", evidence) >= 1;
}

export function getTangentsAdaptiveProgress(evidence: ProgressEvidence, source: CanonicalContentSource = canonicalContent): TangentsAdaptiveProgress {
  const mastery = tangentsCandidates(source).filter((candidate) => resolveQuestionPedagogy(candidate.question).role === "mastery");
  if (mastery.some((candidate) => hasIndependentSuccess(candidate.question, evidence))) return "practice_complete";
  return isTangentsMasteryEligible(evidence, source) ? "ready_for_mastery" : "practice_in_progress";
}

function unresolvedPrerequisite(
  tangents: EligiblePracticeQuestion[],
  all: EligiblePracticeQuestion[],
  evidence: ProgressEvidence,
): TangentsAdaptiveSelection | null {
  for (const pathId of ["basic-differentiation", "chain-rule"] as const) {
    if (hasOpenPathMistake(pathId, evidence)) {
      const candidate = pickPrerequisiteQuestion(pathId, all, evidence);
      if (candidate) return one(candidate, `${pathName(pathId)} has an unresolved mistake, so Orthic is repairing that prerequisite first.`, "remediation");
    }
  }
  const latestWrongTangents = tangents
    .map((candidate) => ({ candidate, attempt: latestGraded(candidate.question, evidence) }))
    .filter((item): item is { candidate: EligiblePracticeQuestion; attempt: QuestionAttempt } => Boolean(item.attempt && isGradedIncorrectAttempt(item.attempt)))
    .sort((left, right) => right.attempt.sequence - left.attempt.sequence)[0];
  if (!latestWrongTangents) return null;
  const dependencies = latestWrongTangents.candidate.question.curriculum?.requiredSkillIds ?? [];
  const inferredPath = dependencies.includes("chain-rule") ? "chain-rule" : "basic-differentiation";
  const latestPrerequisite = latestPathAttempt(inferredPath, evidence);
  if (latestPrerequisite && latestPrerequisite.sequence > latestWrongTangents.attempt.sequence && isGradedCorrectAttempt(latestPrerequisite)) return null;
  const remediation = pickPrerequisiteQuestion(inferredPath, all, evidence);
  return remediation ? one(remediation, `The latest Tangents answer indicates ${pathName(inferredPath)} is the most useful prerequisite to revisit.`, "remediation") : null;
}

function tangentsCandidates(source: CanonicalContentSource) {
  return discoverEligiblePracticeQuestions(source).eligible.filter((candidate) => candidate.reference.pathId === TANGENTS_PATH_ID);
}

function one(candidate: EligiblePracticeQuestion, reason: string, kind: TangentsAdaptiveKind): TangentsAdaptiveSelection {
  return { questionIds: [candidate.question.id], reason, kind, targetPathId: candidate.reference.pathId };
}

function manualRoleMatches(mode: Exclude<TangentsPracticeMode, "recommended">, role: QuestionRole) {
  if (mode === "foundations") return role === "foundation";
  if (mode === "applications") return role === "bridge";
  if (mode === "exam_questions") return role === "authentic_exam";
  return role === "foundation" || role === "bridge" || role === "authentic_exam";
}

function manualReason(mode: Exclude<TangentsPracticeMode, "recommended">) {
  if (mode === "foundations") return "Practise focused Tangents foundations.";
  if (mode === "applications") return "Combine Tangents with progressively less scaffolding.";
  if (mode === "exam_questions") return "Practise Orthic-original exam-style Tangents questions.";
  return "Use a representative mixture of foundation, application and exam-style questions.";
}

function representativeMixed(candidates: EligiblePracticeQuestion[], requestedCount: number) {
  const roles: QuestionRole[] = ["foundation", "bridge", "authentic_exam"];
  const pools = new Map(roles.map((role) => [role, candidates.filter((candidate) => resolveQuestionPedagogy(candidate.question).role === role)]));
  const selected: EligiblePracticeQuestion[] = [];
  while (selected.length < requestedCount && roles.some((role) => (pools.get(role)?.length ?? 0) > 0)) {
    for (const role of roles) {
      const next = pools.get(role)?.shift();
      if (next) selected.push(next);
      if (selected.length >= requestedCount) break;
    }
  }
  return selected;
}

function orderUseful(candidates: EligiblePracticeQuestion[], evidence: ProgressEvidence) {
  return [...candidates].sort((left, right) => {
    const leftAttempt = latestGraded(left.question, evidence);
    const rightAttempt = latestGraded(right.question, evidence);
    if (!leftAttempt && rightAttempt) return -1;
    if (leftAttempt && !rightAttempt) return 1;
    if (leftAttempt && rightAttempt && leftAttempt.sequence !== rightAttempt.sequence) return leftAttempt.sequence - rightAttempt.sequence;
    return left.question.displayOrder - right.question.displayOrder || left.question.id.localeCompare(right.question.id);
  });
}

function firstWithoutIndependentSuccess(candidates: EligiblePracticeQuestion[], role: QuestionRole, evidence: ProgressEvidence) {
  return orderUseful(candidates.filter((candidate) => resolveQuestionPedagogy(candidate.question).role === role && !hasIndependentSuccess(candidate.question, evidence)), evidence)[0];
}

function independentSuccessCount(candidates: EligiblePracticeQuestion[], role: QuestionRole, evidence: ProgressEvidence) {
  return candidates.filter((candidate) => resolveQuestionPedagogy(candidate.question).role === role && hasIndependentSuccess(candidate.question, evidence)).length;
}

function hasIndependentSuccess(question: Question, evidence: ProgressEvidence) {
  return evidence.attempts.some((attempt) => attempt.questionId === question.id
    && attempt.skillPathId === question.skillPathId
    && attempt.versionEvidence.kind === "known"
    && attempt.versionEvidence.questionVersion === question.questionVersion
    && isGradedCorrectAttempt(attempt)
    && !attempt.hintViewedBeforeSubmission);
}

function hasAnyAttempt(question: Question, evidence: ProgressEvidence) {
  return evidence.attempts.some((attempt) => attempt.questionId === question.id);
}

function latestGraded(question: Question, evidence: ProgressEvidence) {
  return evidence.attempts
    .filter((attempt) => attempt.questionId === question.id && isGradedAttempt(attempt))
    .sort((left, right) => right.sequence - left.sequence)[0];
}

function latestPathAttempt(pathId: string, evidence: ProgressEvidence) {
  return evidence.attempts.filter((attempt) => attempt.skillPathId === pathId && isGradedAttempt(attempt)).sort((left, right) => right.sequence - left.sequence)[0];
}

function hasOpenPathMistake(pathId: string, evidence: ProgressEvidence) {
  const latestByQuestion = new Map<string, QuestionAttempt>();
  for (const attempt of evidence.attempts.filter((item) => item.skillPathId === pathId && isGradedAttempt(item))) {
    const current = latestByQuestion.get(attempt.questionId);
    if (!current || attempt.sequence > current.sequence) latestByQuestion.set(attempt.questionId, attempt);
  }
  return [...latestByQuestion.values()].some(isGradedIncorrectAttempt);
}

function pickPrerequisiteQuestion(pathId: string, all: EligiblePracticeQuestion[], evidence: ProgressEvidence) {
  const candidates = all.filter((candidate) => candidate.reference.pathId === pathId && !["diagnostic", "mastery"].includes(resolveQuestionPedagogy(candidate.question).role));
  const unresolved = candidates.filter((candidate) => latestGraded(candidate.question, evidence)?.isCorrect === false);
  return orderUseful(unresolved.length ? unresolved : candidates, evidence)[0];
}

function pathName(pathId: string) {
  return pathId === "chain-rule" ? "Chain Rule" : "Basic Differentiation";
}
