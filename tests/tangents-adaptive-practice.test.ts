import assert from "node:assert/strict";
import test from "node:test";
import { canonicalContent } from "../data/canonical-content";
import { tangentsAdaptiveAudit } from "../data/curriculum/higher-mathematics/tangents-adaptive-metadata";
import type { QuestionRole } from "../data/types";
import { createCustomPracticeSession } from "../lib/practice/custom-practice";
import { createContentResolver } from "../lib/content-resolver";
import { queryAvailableQuestionBankQuestions } from "../lib/question-bank-query";
import { createBuildATestPlan } from "../lib/practice/test-builder";
import {
  getTangentsAdaptiveProgress,
  isTangentsMasteryEligible,
  selectRecommendedTangentsPractice,
  selectTangentsDiagnostic,
  selectTangentsManualPractice,
  shouldOfferTangentsDiagnostic,
} from "../lib/practice/tangents-adaptive";
import { resolveQuestionPedagogy } from "../lib/questions/question-pedagogy";
import { deriveQuestionSupportPresentation } from "../lib/questions/question-support";
import { attempt, evidence } from "./progress-fixtures";

const stageId = "tangents-and-normals-practice-compatibility";

test("all 30 Tangents questions have an explicit role, independent difficulty, support and owned provenance", () => {
  const tangents = canonicalContent.questions.filter((question) => question.skillPathId === "tangents-and-normals");
  assert.equal(tangents.length, 30);
  assert.equal(new Set(tangents.map((question) => question.id)).size, 30);
  assert.equal(tangentsAdaptiveAudit.length, 30);
  const counts = countRoles(tangents.map((question) => resolveQuestionPedagogy(question).role));
  assert.deepEqual(counts, { diagnostic: 3, foundation: 10, bridge: 10, authentic_exam: 5, mastery: 2 });
  for (const question of tangents) {
    const metadata = resolveQuestionPedagogy(question);
    assert([1, 2, 3, 4, 5].includes(metadata.difficulty));
    assert(["scaffolded", "partial", "independent"].includes(metadata.supportLevel));
    assert.deepEqual(metadata.provenance, { origin: "orthic_original", licenceStatus: "owned" });
    assert.equal(question.curriculum?.primarySkillId, "tangents-and-normals");
  }
});

test("legacy questions remain valid through safe pedagogy defaults", () => {
  const basic = canonicalContent.questions.find((question) => question.skillPathId === "basic-differentiation")!;
  const metadata = resolveQuestionPedagogy(basic);
  assert.equal(metadata.role, basic.stage === "Foundations" ? "foundation" : basic.stage === "Applications" ? "bridge" : "authentic_exam");
  assert.equal(metadata.provenance.licenceStatus, "owned");
});

test("diagnostic is evidence-aware, optional and system-selected", () => {
  assert.equal(shouldOfferTangentsDiagnostic({ evidence: evidence(), dismissed: false, now: new Date("2026-10-01") }), true);
  assert.equal(shouldOfferTangentsDiagnostic({ evidence: evidence(), dismissed: true, now: new Date("2026-10-01") }), false);
  const current = evidence([
    tangentAttempt(1, true, 1, "2026-09-20T10:00:00.000Z"),
    tangentAttempt(2, true, 2, "2026-09-21T10:00:00.000Z"),
  ]);
  assert.equal(shouldOfferTangentsDiagnostic({ evidence: current, dismissed: false, now: new Date("2026-10-01") }), false);
  assert.deepEqual(selectTangentsDiagnostic().questionIds, ["hm-calc-tangent-q-001", "hm-calc-tangent-q-002", "hm-calc-tangent-q-019"]);
});

test("manual modes map to foundation, bridge, authentic exam and representative mixed roles", () => {
  const expected: Array<["foundations" | "applications" | "exam_questions", QuestionRole]> = [
    ["foundations", "foundation"],
    ["applications", "bridge"],
    ["exam_questions", "authentic_exam"],
  ];
  for (const [mode, role] of expected) {
    const selection = selectTangentsManualPractice({ mode, evidence: evidence(), requestedCount: 20 });
    assert(selection.questionIds.length > 0);
    assert(selection.questionIds.every((id) => roleFor(id) === role));
  }
  const mixed = selectTangentsManualPractice({ mode: "mixed", evidence: evidence(), requestedCount: 6 });
  assert.deepEqual(new Set(mixed.questionIds.map(roleFor)), new Set<QuestionRole>(["foundation", "bridge", "authentic_exam"]));
  assert(mixed.questionIds.every((id) => !["diagnostic", "mastery"].includes(roleFor(id))));
});

test("recommended selection is deterministic and routes a revealed Chain Rule weakness into remediation", () => {
  const learner = evidence([tangentAttempt(19, false, 1)]);
  const first = selectRecommendedTangentsPractice({ evidence: learner });
  const repeat = selectRecommendedTangentsPractice({ evidence: learner });
  assert.deepEqual(first, repeat);
  assert.equal(first.kind, "remediation");
  assert.equal(first.targetPathId, "chain-rule");
  assert.match(first.reason, /Chain Rule/);
});

test("resolved prerequisite evidence returns selection to Tangents", () => {
  const learner = evidence([
    tangentAttempt(19, false, 1),
    attempt({ questionId: "hm-calc-diff-chain-f-001", skillPathId: "chain-rule", stageId: "chain-rule-stage-foundations", isCorrect: true, sequence: 2, eventId: "chain-resolved" }),
  ]);
  const selected = selectRecommendedTangentsPractice({ evidence: learner });
  assert.equal(selected.targetPathId, "tangents-and-normals");
  assert.equal(selected.questionIds[0], "hm-calc-tangent-q-019");
});

test("mastery requires distributed independent evidence and stays protected from ordinary selection", () => {
  const learner = evidence([
    tangentAttempt(3, true, 1), tangentAttempt(4, true, 2),
    tangentAttempt(13, true, 3), tangentAttempt(14, true, 4),
    tangentAttempt(25, true, 5),
  ]);
  assert.equal(isTangentsMasteryEligible(learner), true);
  assert.equal(getTangentsAdaptiveProgress(learner), "ready_for_mastery");
  const selected = selectRecommendedTangentsPractice({ evidence: learner });
  assert.equal(selected.kind, "mastery");
  assert.equal(roleFor(selected.questionIds[0]), "mastery");
  assert.equal(createCustomPracticeSession(selected.questionIds).session, null);
  const protectedSession = createCustomPracticeSession(selected.questionIds, { origin: "tangents_mastery", allowSystemControlledQuestions: true });
  assert(protectedSession.session);
  assert.equal(protectedSession.session?.origin, "tangents_mastery");
  assert.deepEqual(deriveQuestionSupportPresentation({ hasHint: true, hintViewed: false, solutionViewed: false, supportRestricted: true }), {
    showHintPanel: false,
    showHintControl: false,
    showHintContent: false,
  });
});

test("Question Bank and Build a Test preserve ordinary access while excluding protected roles", () => {
  const resolver = createContentResolver(canonicalContent);
  const bank = queryAvailableQuestionBankQuestions(resolver, evidence(), { subjectSlug: "higher-maths", skillPathIds: ["tangents-and-normals"] });
  assert.equal(bank.length, 25);
  assert(bank.every((entry) => !["diagnostic", "mastery"].includes(resolveQuestionPedagogy(entry.question).role)));
  const plan = createBuildATestPlan({ selectedRequirementIds: ["hm-calc-tangent"], requestedCount: 5, seed: "protected-roles" });
  // Build a Test additionally excludes the nine conditional Chain Rule questions,
  // because Chain Rule is not a universal Tangents prerequisite in requirement scope.
  assert.equal(plan.availableCount, 18);
  assert(plan.selectedQuestions.every((entry) => !["diagnostic", "mastery"].includes(resolveQuestionPedagogy(entry.question).role)));
});

function tangentAttempt(number: number, isCorrect: boolean, sequence: number, attemptedAt = "2026-09-01T10:00:00.000Z") {
  return attempt({
    questionId: `hm-calc-tangent-q-${String(number).padStart(3, "0")}`,
    skillPathId: "tangents-and-normals",
    stageId,
    isCorrect,
    sequence,
    eventId: `tangent-${number}-${sequence}`,
    attemptedAt,
  });
}

function roleFor(questionId: string) {
  const question = canonicalContent.questions.find((candidate) => candidate.id === questionId)!;
  return resolveQuestionPedagogy(question).role;
}

function countRoles(roles: QuestionRole[]) {
  return roles.reduce<Record<QuestionRole, number>>((counts, role) => ({ ...counts, [role]: counts[role] + 1 }), {
    diagnostic: 0,
    foundation: 0,
    bridge: 0,
    authentic_exam: 0,
    mastery: 0,
  });
}
