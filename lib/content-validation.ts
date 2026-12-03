import type { StemForgeQuestion } from "@/data/questions";
import type {
  ContentResource,
  Flashcard,
  FormulaCard,
  LearningStage,
  NoteBlock,
  PracticeSet,
  Question,
  SkillPath,
  SpecificationStrand,
  Subject,
  WorkedExample,
} from "@/data/types";
import { markQuestionAnswer } from "@/lib/answer-engine";
import { MARKING_STRATEGIES, type MarkingFixture, type MarkingFixtures } from "@/lib/marking/types";
import { validateElementaryExpressionContract } from "@/lib/marking/elementary-expression";
import { parseNumericLiteral } from "@/lib/marking/numeric";
import { parsePolynomial } from "@/lib/marking/polynomial";
import { parseCompositeAlgebraicExpression } from "@/lib/marking/composite-algebraic";
import { buildVocabulary } from "@/lib/marking/closed-vocabulary-text";
import { parseLinearEquation } from "@/lib/marking/linear-equation";
import { validateGraphDefinition } from "@/lib/maths/graph-validation";
import { higherMathematicsCalculusPrerequisites } from "@/data/curriculum/higher-mathematics/calculus-prerequisites";
import { higherMathematicsSkillPackageById } from "@/data/curriculum/higher-mathematics/skill-packages";
import { validateCurriculumQaMetadataCompleteness, validateQuestionCurriculumMetadataReferences, validateRequiredSkillsWithinPrerequisiteClosure } from "@/lib/curriculum/question-curriculum-metadata";
import { getSubjectFamily, getStudentResourceCapabilities } from "@/lib/resource-capabilities";
import { validateLessonDocument } from "@/lib/lessons/lesson-document";
import { pastPapers } from "@/data/past-papers";
import type { PastPaperRecord } from "@/lib/past-papers/types";
import { validatePastPapers } from "@/lib/past-papers/validation";

export type ContentValidationIssue = {
  severity: "error" | "warning";
  code: string;
  message: string;
  locations: string[];
};

export type ContentValidationCounts = {
  subjects: number;
  courses: number;
  specAreas: number;
  specificationStrands: number;
  skillPaths: number;
  stages: number;
  questions: number;
  legacyQuestions: number;
  resources: number;
  activeSkillPaths: number;
  archivedSkillPaths: number;
  activeStages: number;
  archivedStages: number;
  activeQuestions: number;
  archivedQuestions: number;
  versionedQuestions: number;
  activeResources: number;
  archivedResources: number;
  pastPapers: number;
};

export type ContentValidationReport = {
  counts: ContentValidationCounts;
  issues: ContentValidationIssue[];
  errors: ContentValidationIssue[];
  warnings: ContentValidationIssue[];
};

export type ContentValidationInput = {
  subjects: Subject[];
  questions: Question[];
  legacyQuestions?: StemForgeQuestion[];
  pastPapers?: readonly PastPaperRecord[];
};

type IssueWriter = (
  severity: ContentValidationIssue["severity"],
  code: string,
  message: string,
  ...locations: string[]
) => void;

type SkillPathContext = {
  subject: Subject;
  courseName: string;
  specAreaName: string;
  specificationStrand: SpecificationStrand;
  skillPath: SkillPath;
  location: string;
};

type StageContext = SkillPathContext & {
  stage: LearningStage;
  location: string;
};

const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RESERVED_IDS = new Set(["admin", "new", "null", "root", "undefined", "unknown"]);
const AUTO_MARKED_TYPES = new Set<Question["answerType"]>(["algebraic", "multiple_choice", "numerical", "graph_structured", "nature_table"]);

export function validateContent(input: ContentValidationInput): ContentValidationReport {
  const issues: ContentValidationIssue[] = [];
  const legacyQuestions = input.legacyQuestions ?? [];
  const pastPaperRecords = input.pastPapers ?? pastPapers;
  const counts: ContentValidationCounts = {
    subjects: input.subjects.length,
    courses: 0,
    specAreas: 0,
    specificationStrands: 0,
    skillPaths: 0,
    stages: 0,
    questions: input.questions.length,
    legacyQuestions: legacyQuestions.length,
    resources: 0,
    activeSkillPaths: 0,
    archivedSkillPaths: 0,
    activeStages: 0,
    archivedStages: 0,
    activeQuestions: 0,
    archivedQuestions: 0,
    versionedQuestions: 0,
    activeResources: 0,
    archivedResources: 0,
    pastPapers: pastPaperRecords.length,
  };
  const declaredIds = new Map<string, string>();
  const declaredSkillPathSlugs = new Map<string, string>();
  const skillPaths = new Map<string, SkillPathContext>();
  const stages = new Map<string, StageContext>();
  const questionReferences = new Map<string, string[]>();

  const issue: IssueWriter = (severity, code, message, ...locations) => {
    issues.push({ severity, code, message, locations });
  };

  function validateId(id: unknown, kind: string, location: string, uniquenessKey = `${kind}:${String(id)}`) {
    if (typeof id !== "string" || !id.trim()) {
      issue("error", "missing-id", `${kind} is missing a stable ID.`, location);
      return;
    }
    if (!ID_PATTERN.test(id)) issue("error", "invalid-id-format", `${kind} ID "${id}" must use lowercase kebab-case.`, location);
    if (RESERVED_IDS.has(id)) issue("error", "reserved-id", `${kind} ID "${id}" is reserved.`, location);
    const existing = declaredIds.get(uniquenessKey);
    if (existing) issue("error", "duplicate-id", `Duplicate ${kind.toLowerCase()} ID "${id}".`, existing, location);
    else declaredIds.set(uniquenessKey, location);
  }

  for (const subject of input.subjects) {
    const subjectLocation = `data/${subject.subjectSlug}.ts#subject`;
    validateId(subject.subjectSlug, "Subject", subjectLocation, `subject:${subject.subjectSlug}`);
    validateRequiredText(subject.subjectName, "Subject name", subjectLocation, issue);
    validateContentStatus(subject.contentStatus, "Subject", subject.subjectSlug, subjectLocation, issue);
    const subjectFamily = getSubjectFamily(subject.subject);
    if (!subjectFamily) {
      issue("error", "unsupported-subject-family", `Subject "${subject.subjectSlug}" must resolve to a supported student resource family.`, subjectLocation);
    } else {
      const capabilities = getStudentResourceCapabilities(subjectFamily) as readonly string[];
      if (!capabilities.includes("notes") || !capabilities.includes("practice")) {
        issue("error", "invalid-subject-resource-capabilities", `Subject family "${subjectFamily}" must expose Notes and Practice.`, subjectLocation);
      }
      if ((subjectFamily === "science") !== capabilities.includes("flashcards")) {
        issue("error", "invalid-subject-resource-capabilities", `Only the science subject family may expose Flashcards.`, subjectLocation);
      }
    }
    validateSiblingSlugs(subject.courseAreas.map((course) => course.slug), "course", subjectLocation, issue);
    counts.courses += subject.courseAreas.length;
    counts.stages += subject.learningStages.length;

    for (const stage of subject.learningStages) {
      validateStageShape(stage, `${subjectLocation}/stage:${stage.id}`, validateId, issue, "Subject compatibility stage");
      countLifecycle(stage.contentStatus, "stage", counts);
    }

    for (const course of subject.courseAreas) {
      const courseLocation = `${subjectLocation}/course:${course.slug}`;
      const expectedCourseHref = `${subject.href}/${course.slug}`;
      validateId(course.slug, "Course", courseLocation, `course:${subject.subjectSlug}:${course.slug}`);
      validateRequiredText(course.name, "Course name", courseLocation, issue);
      validateContentStatus(course.contentStatus, "Course", course.slug, courseLocation, issue);
      if (course.href !== expectedCourseHref) {
        issue("error", "inconsistent-course-parent", `Course "${course.slug}" href must be "${expectedCourseHref}".`, courseLocation);
      }
      validateParentLifecycle(subject.contentStatus, course.contentStatus, "subject", subject.subjectSlug, "course", course.slug, subjectLocation, courseLocation, issue);
      const specificationStrands = course.specificationStrands ?? [];
      counts.specificationStrands += specificationStrands.length;
      const strandOrders = new Map<number, string>();
      for (const strand of specificationStrands) {
        const strandLocation = `${courseLocation}/specification-strand:${strand.id}`;
        validateId(strand.id, "Specification strand", strandLocation, `specification-strand:${subject.subjectSlug}:${course.slug}:${strand.id}`);
        validateRequiredText(strand.name, "Specification strand name", strandLocation, issue);
        validateRequiredText(strand.description, "Specification strand description", strandLocation, issue);
        validateRequiredText(strand.href, "Specification strand href", strandLocation, issue);
        validatePositiveInteger(strand.displayOrder, "displayOrder", "Specification strand", strand.id, strandLocation, issue, "invalid-strand-display-order");
        validateContentStatus(strand.contentStatus, "Specification strand", strand.id, strandLocation, issue);
        validateParentLifecycle(course.contentStatus, strand.contentStatus, "course", course.slug, "specification strand", strand.id, courseLocation, strandLocation, issue);
        const existingOrder = strandOrders.get(strand.displayOrder);
        if (existingOrder) issue("error", "duplicate-strand-display-order", `Specification strands "${existingOrder}" and "${strand.id}" share displayOrder ${String(strand.displayOrder)}.`, courseLocation);
        else strandOrders.set(strand.displayOrder, strand.id);
      }
      const pathOrdersByStrand = new Map<string, Map<number, string>>();
      validateSiblingSlugs(course.specAreas.map((specArea) => specArea.slug), "spec area", courseLocation, issue);
      counts.specAreas += course.specAreas.length;

      for (const specArea of course.specAreas) {
        const specLocation = `${courseLocation}/spec-area:${specArea.slug}`;
        const expectedSpecAreaHref = `${course.href}/${specArea.slug}`;
        validateId(specArea.slug, "Spec area", specLocation, `spec-area:${subject.subjectSlug}:${course.slug}:${specArea.slug}`);
        validateRequiredText(specArea.name, "Spec area name", specLocation, issue);
        validateContentStatus(specArea.contentStatus, "Spec area", specArea.slug, specLocation, issue);
        if (specArea.href !== expectedSpecAreaHref) {
          issue("error", "inconsistent-spec-area-parent", `Spec area "${specArea.slug}" href must be "${expectedSpecAreaHref}".`, specLocation, courseLocation);
        }
        validateParentLifecycle(course.contentStatus, specArea.contentStatus, "course", course.slug, "spec area", specArea.slug, courseLocation, specLocation, issue);
        validateSiblingSlugs((specArea.skillPaths ?? []).map((path) => path.slug), "skill path", specLocation, issue);

        for (const skillPath of specArea.skillPaths ?? []) {
          const pathLocation = `${specLocation}/skill-path:${skillPath.slug}`;
          const specificationStrand = specificationStrands.find((strand) => strand.id === skillPath.specificationStrandId);
          validateId(skillPath.slug, "Skill path", pathLocation, `skill-path:${skillPath.slug}:v${String(skillPath.pathVersion)}`);
          const existingSlug = declaredSkillPathSlugs.get(skillPath.slug);
          if (existingSlug) {
            issue("error", "duplicate-skill-path-slug", `Skill path slug "${skillPath.slug}" must be globally unique.`, existingSlug, pathLocation);
          } else {
            declaredSkillPathSlugs.set(skillPath.slug, pathLocation);
          }
          validateRequiredText(skillPath.name, "Skill path name", pathLocation, issue);
          validatePositiveInteger(skillPath.pathVersion, "pathVersion", "Skill path", skillPath.slug, pathLocation, issue, "invalid-path-version");
          validateContentStatus(skillPath.contentStatus, "Skill path", skillPath.slug, pathLocation, issue);
          const canonicalPathHref = `${specArea.href}/${skillPath.slug}`;
          if (skillPath.href !== canonicalPathHref && skillPath.href !== specArea.href) {
            issue("error", "inconsistent-skill-path-parent", `Skill path "${skillPath.slug}" href must remain within its parent spec area.`, pathLocation, specLocation);
          }
          validateParentLifecycle(specArea.contentStatus, skillPath.contentStatus, "spec area", specArea.slug, "skill path", skillPath.slug, specLocation, pathLocation, issue);
          if (specificationStrands.length && !skillPath.specificationStrandId) {
            issue("error", "missing-specification-strand-reference", `Skill path "${skillPath.slug}" has no specificationStrandId.`, pathLocation);
          } else if (specificationStrands.length && !specificationStrand) {
            issue("error", "invalid-specification-strand-reference", `Skill path "${skillPath.slug}" references missing specification strand "${String(skillPath.specificationStrandId)}".`, pathLocation, courseLocation);
          }
          if (specificationStrand) {
            validateParentLifecycle(specificationStrand.contentStatus, skillPath.contentStatus, "specification strand", specificationStrand.id, "skill path", skillPath.slug, `${courseLocation}/specification-strand:${specificationStrand.id}`, pathLocation, issue);
            validatePositiveInteger(skillPath.displayOrder, "displayOrder", "Skill path", skillPath.slug, pathLocation, issue, "invalid-path-display-order");
            if (Number.isInteger(skillPath.displayOrder)) {
              const orders = pathOrdersByStrand.get(specificationStrand.id) ?? new Map<number, string>();
              const existingOrder = orders.get(skillPath.displayOrder as number);
              if (existingOrder) issue("error", "duplicate-path-display-order", `Skill paths "${existingOrder}" and "${skillPath.slug}" share displayOrder ${String(skillPath.displayOrder)} within specification strand "${specificationStrand.id}".`, pathLocation);
              else orders.set(skillPath.displayOrder as number, skillPath.slug);
              pathOrdersByStrand.set(specificationStrand.id, orders);
            }
          }
          countLifecycle(skillPath.contentStatus, "path", counts);
          counts.skillPaths += 1;
          counts.stages += skillPath.learningStages?.length ?? 0;
          counts.resources += countResources(skillPath);
          countResourceLifecycle(skillPath, counts);
          validatePlaceholderHonesty(skillPath, pathLocation, issue);
          const declaredPathQuestionCount = canonicalPathQuestionIds(skillPath).length;
          if (skillPath.questions !== declaredPathQuestionCount) {
            issue("error", "path-question-count-mismatch", `Skill path "${skillPath.slug}" declares ${String(skillPath.questions)} questions but its canonical membership contains ${String(declaredPathQuestionCount)}.`, pathLocation);
          }

          const existingPath = skillPaths.get(skillPath.slug);
          if (skillPath.contentStatus === "active" && existingPath) {
            issue("error", "multiple-active-path-versions", `Skill path "${skillPath.slug}" has more than one active version.`, existingPath.location, pathLocation);
          } else if (skillPath.contentStatus === "active" && specificationStrand) {
            skillPaths.set(skillPath.slug, { subject, courseName: course.name, specAreaName: specArea.name, specificationStrand, skillPath, location: pathLocation });
          }

          validateResources(skillPath, pathLocation, validateId, issue);
          validateLesson(skillPath, pathLocation, issue);
          validatePracticeProjection(subject, skillPath, pathLocation, issue);

          for (const stage of skillPath.learningStages ?? []) {
            const stageLocation = `${pathLocation}/stage:${stage.id}`;
            validateStageShape(stage, stageLocation, validateId, issue, "Stage");
            if (skillPath.isAvailable && stage.contentStatus === "active" && stage.questionIds.length === 0) {
              issue("error", "empty-live-stage", `Available skill path "${skillPath.slug}" contains empty active stage "${stage.id}".`, pathLocation, stageLocation);
            }
            countLifecycle(stage.contentStatus, "stage", counts);
            if (skillPath.contentStatus === "active" && stage.contentStatus === "archived") {
              issue("error", "active-path-includes-archived-stage", `Active skill path "${skillPath.slug}" includes archived stage "${stage.id}".`, pathLocation, stageLocation);
            }
            if (skillPath.contentStatus === "archived" && stage.contentStatus === "active") {
              issue("error", "archived-path-active-stage", `Archived skill path "${skillPath.slug}" includes active stage "${stage.id}".`, pathLocation, stageLocation);
            }
            const existingStage = stages.get(stage.id);
            if (stage.contentStatus === "active" && existingStage) issue("error", "multiple-active-stage-versions", `Stage "${stage.id}" has more than one active version.`, existingStage.location, stageLocation);
            else if (stage.contentStatus === "active" && specificationStrand) stages.set(stage.id, { subject, courseName: course.name, specAreaName: specArea.name, specificationStrand, skillPath, stage, location: stageLocation });

            for (const questionId of findDuplicates(stage.questionIds)) {
              issue("error", "duplicate-stage-question", `Stage "${stage.id}" contains question "${questionId}" more than once.`, stageLocation);
            }
            for (const questionId of stage.questionIds) {
              if (stage.contentStatus !== "active") continue;
              const references = questionReferences.get(questionId) ?? [];
              references.push(stageLocation);
              questionReferences.set(questionId, references);
            }
          }
        }
        if ((specArea.skillPaths?.length ?? 0) > 0) {
          const derivedSpecAreaQuestions = (specArea.skillPaths ?? [])
            .filter((path) => path.contentStatus === "active" && path.isAvailable)
            .reduce((total, path) => total + canonicalPathQuestionIds(path).length, 0);
          if (specArea.questions !== derivedSpecAreaQuestions) {
            issue("error", "spec-area-question-count-mismatch", `Spec area "${specArea.slug}" declares ${String(specArea.questions)} questions but its active skill stages reference ${String(derivedSpecAreaQuestions)}.`, specLocation);
          }
        }
      }
    }
  }

  if (skillPaths.size !== counts.activeSkillPaths) {
    issue(
      "error",
      "active-path-resolution-count-mismatch",
      `Canonical registry declares ${counts.activeSkillPaths} active skill paths, but only ${skillPaths.size} resolve through valid curriculum relationships.`,
      "data/canonical-content.ts",
    );
  }

  const questions = new Map<string, Array<{ question: Question; location: string }>>();
  const activeQuestions = new Map<string, { question: Question; location: string }>();
  const questionVersions = new Map<string, string>();
  for (const question of input.questions) {
    const location = questionLocation(question);
    validateId(question.id, "Question", location, `question:${question.id}:v${String(question.questionVersion)}`);
    validatePositiveInteger(question.questionVersion, "questionVersion", "Question", question.id, location, issue, "invalid-question-version");
    validatePositiveInteger(question.contentRevision, "contentRevision", "Question", question.id, location, issue, "invalid-content-revision");
    validateContentStatus(question.contentStatus, "Question", question.id, location, issue);
    const versionKey = `${question.id}:v${String(question.questionVersion)}`;
    const existingVersion = questionVersions.get(versionKey);
    if (existingVersion) {
      issue("error", "duplicate-question-version", `Question "${question.id}" version ${String(question.questionVersion)} is declared more than once.`, existingVersion, location);
      issue("error", "duplicate-question-id", `Duplicate question ID/version pair "${question.id}" v${String(question.questionVersion)}.`, existingVersion, location);
    }
    else questionVersions.set(versionKey, location);
    const versions = questions.get(question.id) ?? [];
    versions.push({ question, location });
    questions.set(question.id, versions);
    if (question.contentStatus === "active") {
      const existingActive = activeQuestions.get(question.id);
      if (existingActive) issue("error", "multiple-active-question-versions", `Question "${question.id}" has more than one active version.`, existingActive.location, location);
      else activeQuestions.set(question.id, { question, location });
      counts.activeQuestions += 1;
    } else if (question.contentStatus === "archived") counts.archivedQuestions += 1;
    if (Number.isInteger(question.questionVersion) && question.questionVersion > 0) counts.versionedQuestions += 1;
    validateQuestion(question, location, issue, new Set(skillPaths.keys()));
  }

  for (const manifest of higherMathematicsSkillPackageById.values()) {
    const report = validateCurriculumQaMetadataCompleteness(manifest, input.questions);
    for (const metadataIssue of report.issues) issue(metadataIssue.severity, metadataIssue.code, metadataIssue.message, ...metadataIssue.locations);
  }

  const prompts = new Map<string, string>();
  for (const { question, location } of activeQuestions.values()) {
    const normalized = normalizeQuestionPrompt(question.questionText);
    if (!normalized) continue;
    const existing = prompts.get(normalized);
    if (existing) issue("warning", "duplicate-normalized-question-prompt", `Question "${question.id}" has the same normalized prompt as another active question.`, existing, location);
    else prompts.set(normalized, location);
  }

  for (const [questionId, references] of questionReferences) {
    if (!questions.has(questionId)) issue("error", "missing-question-reference", `Stage references question "${questionId}", but that question does not exist.`, ...references);
    else if (!activeQuestions.has(questionId)) issue("error", "active-stage-references-archived-question", `Active stage references question "${questionId}", but it has no active version.`, ...references, ...(questions.get(questionId) ?? []).map((entry) => entry.location));
    if (references.length > 1) issue("error", "question-in-multiple-stages", `Question "${questionId}" is referenced by more than one canonical stage.`, ...references);
  }

  for (const path of skillPaths.values()) {
    for (const questionId of path.skillPath.practiceQuestionIds ?? []) {
      const active = activeQuestions.get(questionId);
      if (!questions.has(questionId)) {
        issue("error", "missing-practice-question-reference", `Practice order references question "${questionId}", but that question does not exist.`, path.location);
      } else if (!active) {
        issue("error", "practice-references-archived-question", `Practice order references question "${questionId}", but it has no active version.`, path.location);
      } else if (active.question.skillPathId !== path.skillPath.slug) {
        issue("error", "cross-path-practice-reference", `Practice order for "${path.skillPath.slug}" references question "${questionId}" owned by "${active.question.skillPathId ?? "unknown"}".`, path.location, active.location);
      }
    }
  }

  for (const { question, location } of activeQuestions.values()) {
    const path = question.skillPathId ? skillPaths.get(question.skillPathId) : undefined;
    const stage = question.stageId ? stages.get(question.stageId) : undefined;
    const references = questionReferences.get(question.id) ?? [];
    const isPracticeCompatibilityQuestion = Boolean(
      path && question.stage === "Practice" &&
      path.skillPath.practiceCompatibilityStageId === question.stageId,
    );

    if (!question.skillPathId) issue("error", "missing-skill-path-reference", `Question "${question.id}" has no skillPathId.`, location);
    else if (!path) issue("error", "invalid-skill-path-reference", `Question "${question.id}" references missing skill path "${question.skillPathId}".`, location);
    if (!question.stageId) issue("error", "missing-stage-reference", `Question "${question.id}" has no stageId.`, location);
    else if (!stage && !isPracticeCompatibilityQuestion) issue("error", "invalid-stage-reference", `Question "${question.id}" references missing stage "${question.stageId}".`, location);
    if (!references.length && !isPracticeCompatibilityQuestion) issue("error", "orphan-question", `Question "${question.id}" is not referenced by any canonical stage.`, location);
    if (isPracticeCompatibilityQuestion && !path?.skillPath.practiceQuestionIds?.includes(question.id)) {
      issue("error", "orphan-practice-question", `Practice question "${question.id}" is not present in its skill's explicit Practice order.`, location, path?.location ?? location);
    }

    if (path) {
      compareReference(question.subject, path.subject.subjectName, "subject", question.id, location, issue);
      compareReference(question.courseArea, path.courseName, "course area", question.id, location, issue);
      compareReference(question.specArea, path.specAreaName, "spec area", question.id, location, issue);
      if (question.specificationStrandId && question.specificationStrandId !== path.specificationStrand.id) {
        issue("error", "specification-strand-mismatch", `Question "${question.id}" specificationStrandId is "${question.specificationStrandId}" but its path belongs to "${path.specificationStrand.id}".`, location, path.location);
      }
      if (question.skillPath) compareReference(question.skillPath, path.skillPath.name, "skill path name", question.id, location, issue);
    }
    if (stage) {
      compareReference(question.stage, stage.stage.name, "stage name", question.id, location, issue);
      if (stage.skillPath.slug !== question.skillPathId) {
        issue("error", "cross-path-stage-reference", `Question "${question.id}" references stage "${stage.stage.id}" from skill path "${stage.skillPath.slug}" instead of "${question.skillPathId}".`, location, stage.location);
      }
    }
  }

  validateLegacyQuestions(legacyQuestions, issue);
  for (const pastPaperIssue of validatePastPapers(pastPaperRecords)) {
    issue("error", pastPaperIssue.code, pastPaperIssue.message, pastPaperIssue.location);
  }
  if (legacyQuestions.length) {
    issue("warning", "legacy-question-system", `${legacyQuestions.length} Higher Physics questions use the retained legacy schema and receive compatibility checks only.`, "data/questions.ts");
  }

  const errors = issues.filter((item) => item.severity === "error");
  const warnings = issues.filter((item) => item.severity === "warning");
  return { counts, issues, errors, warnings };
}

export function formatValidationReport(report: ContentValidationReport) {
  const lines = [
    "Orthic Content Validation",
    "",
    `Subjects: ${report.counts.subjects}`,
    `Courses: ${report.counts.courses}`,
    `Spec areas: ${report.counts.specAreas}`,
    `Specification strands: ${report.counts.specificationStrands}`,
    `Skill paths: ${report.counts.skillPaths}`,
    `Active skill paths: ${report.counts.activeSkillPaths}`,
    `Archived skill paths: ${report.counts.archivedSkillPaths}`,
    `Stages: ${report.counts.stages}`,
    `Active stages: ${report.counts.activeStages}`,
    `Archived stages: ${report.counts.archivedStages}`,
    `Canonical questions: ${report.counts.questions}`,
    `Active canonical questions: ${report.counts.activeQuestions}`,
    `Archived canonical questions: ${report.counts.archivedQuestions}`,
    `Versioned canonical questions: ${report.counts.versionedQuestions}`,
    `Legacy questions: ${report.counts.legacyQuestions}`,
    `Past papers: ${report.counts.pastPapers}`,
    `Resources: ${report.counts.resources}`,
    `Active resources: ${report.counts.activeResources}`,
    `Archived resources: ${report.counts.archivedResources}`,
    "",
  ];
  for (const item of report.issues) {
    lines.push(`${item.severity.toUpperCase()} [${item.code}]`, item.message, "Found in:", ...item.locations.map((location) => `- ${location}`), "");
  }
  lines.push("Validation Summary", `Errors: ${report.errors.length}`, `Warnings: ${report.warnings.length}`);
  return lines.join("\n");
}

function validatePracticeProjection(
  subject: Subject,
  skillPath: SkillPath,
  location: string,
  issue: IssueWriter,
) {
  const activeStageQuestionIds = (skillPath.learningStages ?? [])
    .filter((stage) => stage.contentStatus === "active")
    .flatMap((stage) => stage.questionIds);
  const projection = skillPath.practiceQuestionIds;
  if (skillPath.practiceCompatibilityStageId && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(skillPath.practiceCompatibilityStageId)) {
    issue("error", "invalid-practice-compatibility-stage", `Skill path "${skillPath.slug}" has an unsafe Practice compatibility provenance ID.`, location);
  }

  if (
    subject.subjectSlug === "higher-maths" &&
    skillPath.contentStatus === "active" &&
    skillPath.isAvailable &&
    activeStageQuestionIds.length > 0 &&
    projection === undefined
  ) {
    issue(
      "error",
      "missing-practice-projection",
      `Available Higher Maths skill path "${skillPath.slug}" must declare an explicit Practice question order.`,
      location,
    );
    return;
  }
  if (projection === undefined) return;
  if (!Array.isArray(projection)) {
    issue("error", "invalid-practice-projection", `Skill path "${skillPath.slug}" Practice question order must be an array.`, location);
    return;
  }

  for (const questionId of findDuplicates(projection)) {
    issue(
      "error",
      "duplicate-practice-question",
      `Skill path "${skillPath.slug}" includes question "${questionId}" more than once in its Practice order.`,
      location,
    );
  }

  const stageMembership = new Set(activeStageQuestionIds);
  const practiceMembership = new Set(projection);
  for (const questionId of practiceMembership) {
    if (!stageMembership.has(questionId) && !skillPath.practiceCompatibilityStageId) {
      issue(
        "error",
        "practice-question-outside-legacy-stages",
        `Skill path "${skillPath.slug}" Practice order references "${questionId}", which is not in an active legacy stage.`,
        location,
      );
    }
  }
  for (const questionId of stageMembership) {
    if (!practiceMembership.has(questionId)) {
      issue(
        "error",
        "practice-question-missing",
        `Skill path "${skillPath.slug}" Practice order omits active legacy-stage question "${questionId}".`,
        location,
      );
    }
  }
}

function validateQuestion(question: Question, location: string, issue: IssueWriter, knownSkillIds: ReadonlySet<string>) {
  validateRequiredText(question.questionText, "Question text", location, issue);
  validateRequiredText(question.correctAnswer, "Correct answer", location, issue);
  validateRequiredText(question.source, "Source metadata", location, issue);
  const completenessSeverity = question.subject === "Higher Maths" && question.contentStatus === "active" ? "error" : "warning";
  if (completenessSeverity === "error" && !question.curriculum) {
    issue("error", "missing-question-curriculum-metadata", `Active Higher Maths question "${question.id}" must declare explicit curriculum metadata.`, location);
  }
  validateRequiredText(question.hint, "Hint", location, issue, completenessSeverity);
  validateRequiredText(question.workedSolution, "Worked solution", location, issue, completenessSeverity);
  validateRequiredText(question.finalAnswer, "Final answer", location, issue, completenessSeverity);
  validateRequiredText(question.commonMistake, "Common mistake", location, issue, completenessSeverity);
  if (typeof question.calculatorAllowed !== "boolean") issue("error", "invalid-calculator-metadata", `Question "${question.id}" calculatorAllowed must be Boolean.`, location);
  if (!new Set(["draft", "ready"]).has(question.status)) issue("error", "invalid-question-status", `Question "${question.id}" status must be draft or ready.`, location);
  if (!new Set(["Foundations", "Applications", "Past Paper-style Questions", "Practice"]).has(question.stage)) issue("error", "invalid-question-stage-name", `Question "${question.id}" has an unsupported stage name.`, location);
  if (!new Set(["multiple_choice", "numerical", "algebraic", "written", "multi_step", "graph_structured", "nature_table"]).has(question.answerType)) issue("error", "invalid-answer-type", `Question "${question.id}" has an unsupported answer type.`, location);
  if (!Number.isInteger(question.marks) || question.marks <= 0) issue("error", "invalid-marks", `Question "${question.id}" must have positive whole-number marks.`, location);
  if (!Number.isInteger(question.displayOrder) || question.displayOrder <= 0) issue("error", "invalid-display-order", `Question "${question.id}" must have a positive whole-number displayOrder.`, location);
  if (question.role && !new Set(["diagnostic", "foundation", "bridge", "authentic_exam", "mastery"]).has(question.role)) issue("error", "invalid-question-role", `Question "${question.id}" has an unsupported pedagogical role.`, location);
  if (question.difficulty !== undefined && (![1, 2, 3, 4, 5].includes(question.difficulty) || !Number.isInteger(question.difficulty))) issue("error", "invalid-question-difficulty", `Question "${question.id}" difficulty must be a whole number from 1 to 5.`, location);
  if (question.supportLevel && !new Set(["scaffolded", "partial", "independent"]).has(question.supportLevel)) issue("error", "invalid-question-support-level", `Question "${question.id}" has an unsupported support level.`, location);
  if (question.provenance) {
    if (!new Set(["orthic_original", "qualifications_scotland", "third_party"]).has(question.provenance.origin)) issue("error", "invalid-question-provenance-origin", `Question "${question.id}" has an unsupported provenance origin.`, location);
    if (!new Set(["owned", "qualifications_scotland_owned", "third_party_present", "cleared", "excluded"]).has(question.provenance.licenceStatus)) issue("error", "invalid-question-licence-status", `Question "${question.id}" has an unsupported licence status.`, location);
  }
  if (!Array.isArray(question.acceptedAnswers)) {
    issue("error", "invalid-accepted-answers", `Question "${question.id}" acceptedAnswers must be an array.`, location);
    return;
  }
  if (AUTO_MARKED_TYPES.has(question.answerType) && question.acceptedAnswers.length === 0) {
    issue("error", "empty-accepted-answers", `Auto-marked question "${question.id}" must provide at least one accepted answer.`, location);
  }
  const invalidAnswerIndex = question.acceptedAnswers.findIndex((answer) => typeof answer !== "string" || !answer.trim());
  if (invalidAnswerIndex >= 0) issue("error", "invalid-accepted-answer", `Question "${question.id}" contains an empty or non-string accepted answer at index ${invalidAnswerIndex}.`, location);
  for (const answer of findDuplicates(question.acceptedAnswers.map((value) => (typeof value === "string" ? value.trim().toLowerCase() : String(value))))) {
    issue("warning", "duplicate-accepted-answer", `Question "${question.id}" repeats accepted answer "${answer}".`, location);
  }
  if (question.correctAnswer.trim() && !question.acceptedAnswers.some((answer) => typeof answer === "string" && answer.trim() === question.correctAnswer.trim())) {
    issue("warning", "canonical-answer-not-accepted", `Question "${question.id}" correctAnswer is not present verbatim in acceptedAnswers.`, location);
  }
  if (question.answerType === "multiple_choice") {
    if (!question.options?.length) issue("error", "missing-options", `Multiple-choice question "${question.id}" has no options.`, location);
    else if (!question.options.some((option) => question.acceptedAnswers.includes(option.value))) {
      issue("error", "unanswerable-multiple-choice", `Multiple-choice question "${question.id}" has no option value in acceptedAnswers.`, location);
    }
  }
  validateGraphQuestion(question, location, issue);
  validateMarkingContract(question, location, issue);
  if (question.curriculum && question.skillPathId) {
    const metadataReport = validateQuestionCurriculumMetadataReferences(question.curriculum, question.skillPathId, knownSkillIds);
    for (const metadataIssue of metadataReport.issues) issue(metadataIssue.severity, metadataIssue.code, metadataIssue.message, location);
    const conditionalDependencies = higherMathematicsSkillPackageById.get(question.skillPathId)?.questionLevelRequirements.map((requirement) => requirement.requiredSkillId) ?? [];
    const dependencyReport = validateRequiredSkillsWithinPrerequisiteClosure(question.curriculum, higherMathematicsCalculusPrerequisites, conditionalDependencies);
    for (const metadataIssue of dependencyReport.issues) issue(metadataIssue.severity, metadataIssue.code, metadataIssue.message, location);
  }
}

function validateMarkingContract(question: Question, location: string, issue: IssueWriter) {
  const contract = question.marking;
  if (!contract || !MARKING_STRATEGIES.includes(contract.strategy)) {
    issue("error", "invalid-marking-strategy", `Question "${question.id}" must declare an implemented Alpha marking strategy.`, location);
    return;
  }
  const allowedStrategyVersions = contract.strategy === "composite_algebraic_equivalence" ? [1, 2] : [1];
  if (!allowedStrategyVersions.includes(contract.strategyVersion)) {
    issue("error", "invalid-marking-strategy-version", `Question "${question.id}" must declare an implemented marking strategy version (${allowedStrategyVersions.join(" or ")}).`, location);
  }
  if (question.unit?.trim()) {
    issue("error", "alpha-units-deferred", `Question "${question.id}" cannot declare active unit marking during Alpha.`, location);
  }
  const legalStrategies: readonly string[] = question.answerType === "numerical" ? ["numeric"]
    : question.answerType === "algebraic" ? ["polynomial_form", "composite_algebraic_equivalence", "elementary_expression_equivalence", "linear_equation_equivalence", "coordinate_pair"]
      : question.answerType === "multiple_choice" ? ["multiple_choice"]
        : question.answerType === "written" ? ["guided_self_check", "closed_vocabulary_text_answer"]
          : question.answerType === "multi_step" ? ["guided_self_check", "closed_vocabulary_text_answer", "multipart"]
          : ["structured_graph"];
  if (!legalStrategies.includes(contract.strategy)) {
    issue("error", "marking-answer-type-mismatch", `Question "${question.id}" answer type requires one of strategies: ${legalStrategies.join(", ")}.`, location);
    return;
  }
  if (contract.strategy === "multipart") {
    const fields = contract.fields;
    if (fields.length < 2 || fields.length > 32 || new Set(fields.map((field) => field.id)).size !== fields.length) {
      issue("error", "invalid-multipart-contract", `Question "${question.id}" must declare between 2 and 32 uniquely identified assessed fields.`, location);
      return;
    }
    if (!question.answerFields || JSON.stringify(question.answerFields) !== JSON.stringify(fields)) {
      issue("error", "invalid-multipart-contract", `Question "${question.id}" answerFields must exactly match its multipart marking fields.`, location);
    }
    for (const field of fields) {
      if (!/^[a-z][a-z0-9_]*$/.test(field.id) || !field.label.trim()) {
        issue("error", "invalid-multipart-field", `Question "${question.id}" has an invalid multipart field identity.`, location);
        continue;
      }
      const expectedInput = field.marking.strategy === "numeric" ? "numeric"
        : field.marking.strategy === "coordinate_pair" ? "coordinate"
        : field.marking.strategy === "linear_equation_equivalence" ? "line_equation"
        : field.marking.strategy === "closed_vocabulary_text_answer" ? "text" : "algebraic";
      if (field.inputType !== expectedInput) issue("error", "invalid-multipart-field", `Question "${question.id}" field "${field.id}" has an input type that does not match its marker.`, location);
      const fixtures = field.marking.fixtures;
      const fieldQuestion: Question = {
        ...question,
        answerType: field.marking.strategy === "numeric" ? "numerical" : field.marking.strategy === "closed_vocabulary_text_answer" ? "written" : "algebraic",
        marking: field.marking,
        answerFields: undefined,
        correctAnswer: fixtures.correct[0]?.input ?? "",
        acceptedAnswers: fixtures.correct.map((fixture) => fixture.input),
      };
      validateMarkingContract(fieldQuestion, `${location}/answerFields/${field.id}`, issue);
    }
    const target = markQuestionAnswer(question, question.correctAnswer);
    if (target.outcomeKind !== "graded" || target.isCorrect !== true) {
      issue("error", "invalid-multipart-target", `Question "${question.id}" canonical multipart answer must grade correct.`, location);
    }
    return;
  }
  if (contract.strategy === "numeric") {
    if (parseNumericLiteral(contract.target).status !== "parsed") issue("error", "invalid-numeric-target", `Question "${question.id}" has an invalid numeric target.`, location);
    const comparison = contract.comparison;
    if (!comparison || !["exact", "absolute_tolerance", "relative_tolerance", "decimal_places_rounded", "significant_figures_rounded"].includes(comparison.type)) {
      issue("error", "invalid-numeric-comparison", `Question "${question.id}" has an unsupported numeric comparison policy.`, location);
      return;
    }
    if ((comparison.type === "absolute_tolerance" || comparison.type === "relative_tolerance")) {
      const amount = parseNumericLiteral(comparison.amount);
      if (amount.status !== "parsed" || amount.value.numerator < BigInt(0)) issue("error", "invalid-numeric-tolerance", `Question "${question.id}" has an invalid tolerance.`, location);
      const target = parseNumericLiteral(contract.target);
      if (comparison.type === "relative_tolerance" && target.status === "parsed" && target.value.numerator === BigInt(0)) {
        issue("error", "relative-tolerance-zero-target", `Question "${question.id}" cannot use relative tolerance with a zero target.`, location);
      }
    }
    if ((comparison.type === "decimal_places_rounded" && (!Number.isInteger(comparison.places) || comparison.places < 0)) ||
        (comparison.type === "significant_figures_rounded" && (!Number.isInteger(comparison.figures) || comparison.figures <= 0))) {
      issue("error", "invalid-numeric-precision", `Question "${question.id}" has an invalid rounded precision.`, location);
    }
    if ((comparison.type === "decimal_places_rounded" || comparison.type === "significant_figures_rounded") && contract.presentation) {
      issue("error", "contradictory-numeric-presentation", `Question "${question.id}" cannot combine rounded comparison and presentation policies.`, location);
    }
    if (contract.presentation?.type === "decimal_places" &&
        (!Number.isInteger(contract.presentation.places) || contract.presentation.places < 0)) {
      issue("error", "invalid-numeric-presentation", `Question "${question.id}" has an invalid decimal-place presentation policy.`, location);
    }
    if (contract.presentation?.type === "significant_figures" &&
        (!Number.isInteger(contract.presentation.figures) || contract.presentation.figures <= 0)) {
      issue("error", "invalid-numeric-presentation", `Question "${question.id}" has an invalid significant-figure presentation policy.`, location);
    }
    if (contract.presentation &&
        !["integer", "fraction", "simplified_fraction", "decimal", "percentage", "decimal_places", "significant_figures"].includes(contract.presentation.type)) {
      issue("error", "invalid-numeric-presentation", `Question "${question.id}" has an unsupported numeric presentation policy.`, location);
    }
    validateFixtures(question, contract.fixtures, location, issue);
  } else if (contract.strategy === "polynomial_form") {
    if (contract.variable === "e" || !/^[a-z]$/i.test(contract.variable)) issue("error", "invalid-polynomial-variable", `Question "${question.id}" has an invalid polynomial variable.`, location);
    if (parsePolynomial(contract.target, contract.variable).status !== "parsed") issue("error", "invalid-polynomial-target", `Question "${question.id}" has an invalid polynomial target.`, location);
    validateFixtures(question, contract.fixtures, location, issue);
  } else if (contract.strategy === "composite_algebraic_equivalence") {
    if (contract.variable === "e" || !/^[a-z]$/i.test(contract.variable)) issue("error", "invalid-composite-variable", `Question "${question.id}" has an invalid composite algebraic variable.`, location);
    const targetParse = parseCompositeAlgebraicExpression(contract.target, contract.variable, contract.strategyVersion as 1 | 2);
    if (targetParse.status !== "v1" && targetParse.status !== "v2") issue("error", "invalid-composite-target", `Question "${question.id}" has an invalid composite algebraic target.`, location);
    validateFixtures(question, contract.fixtures, location, issue);
  } else if (contract.strategy === "elementary_expression_equivalence") {
    if (!validateElementaryExpressionContract(contract)) issue("error", "invalid-elementary-expression-contract", `Question "${question.id}" has an invalid elementary-expression target or capability subset.`, location);
    validateFixtures(question, contract.fixtures, location, issue);
  } else if (contract.strategy === "linear_equation_equivalence") {
    if (contract.variables[0] !== "x" || contract.variables[1] !== "y" || parseLinearEquation(contract.target).status !== "parsed") {
      issue("error", "invalid-linear-equation-contract", `Question "${question.id}" has an invalid affine x/y equation target.`, location);
    }
    validateFixtures(question, contract.fixtures, location, issue);
  } else if (contract.strategy === "coordinate_pair") {
    const target = markQuestionAnswer(question, contract.target);
    if (target.outcomeKind !== "graded" || target.isCorrect !== true) issue("error", "invalid-coordinate-pair-contract", `Question "${question.id}" has an invalid exact coordinate-pair target.`, location);
    validateFixtures(question, contract.fixtures, location, issue);
  } else if (contract.strategy === "closed_vocabulary_text_answer") {
    const vocabulary = buildVocabulary({ target: contract.target, acceptedAnswers: contract.acceptedAnswers });
    if (vocabulary.status !== "valid") issue("error", "invalid-closed-vocabulary-contract", `Question "${question.id}" has an invalid closed-vocabulary contract (${vocabulary.reason}).`, location);
    validateFixtures(question, contract.fixtures, location, issue);
  } else if (contract.strategy === "multiple_choice") {
    const optionValues = new Set(question.options?.map((option) => option.value) ?? []);
    if (!contract.correctOptionId || !optionValues.has(contract.correctOptionId)) {
      issue("error", "invalid-multiple-choice-contract", `Question "${question.id}" marking target is not a declared option value.`, location);
    }
    if (question.correctAnswer !== contract.correctOptionId) {
      issue("error", "contradictory-multiple-choice-authority", `Question "${question.id}" correctAnswer must agree with marking.correctOptionId.`, location);
    }
    if (!question.acceptedAnswers.length || question.acceptedAnswers.some((answer) => answer !== contract.correctOptionId)) {
      issue("error", "contradictory-multiple-choice-authority", `Question "${question.id}" acceptedAnswers must identify only marking.correctOptionId.`, location);
    }
  }
}

function validateFixtures(question: Question, fixtures: MarkingFixtures | undefined, location: string, issue: IssueWriter) {
  if (!fixtures || typeof fixtures !== "object") {
    issue("error", "missing-marking-fixtures", `Question "${question.id}" must declare outcome-specific marking fixtures.`, location);
    return;
  }
  const seen = new Set<string>();
  const expectedBuckets: Array<keyof MarkingFixtures> = ["correct", "incorrect", "malformed", "unmarkable"];
  for (const unknown of Object.keys(fixtures).filter((key) => !expectedBuckets.includes(key as keyof MarkingFixtures))) {
    issue("error", "unknown-marking-fixture-bucket", `Question "${question.id}" has unknown marking fixture bucket "${unknown}".`, location);
  }
  for (const bucket of expectedBuckets) {
    const entries = fixtures[bucket];
    if (!Array.isArray(entries)) {
      issue("error", "missing-marking-fixture-bucket", `Question "${question.id}" has no ${bucket} marking fixture bucket.`, location);
      continue;
    }
    if (!entries.length) issue("error", "empty-marking-fixture-bucket", `Question "${question.id}" has no ${bucket} marking fixture.`, location);
    for (const fixture of entries) {
      if (!fixture || typeof fixture.input !== "string") {
        issue("error", "invalid-marking-fixture", `Question "${question.id}" has an invalid ${bucket} marking fixture.`, location);
        continue;
      }
      if ((bucket === "correct" && fixture.reason !== undefined) || (bucket !== "correct" && fixture.reason === undefined)) {
        issue("error", "invalid-marking-fixture-reason", `Question "${question.id}" has an invalid reason contract in its ${bucket} fixtures.`, location);
      }
      if (seen.has(fixture.input)) issue("error", "duplicate-marking-fixture", `Question "${question.id}" repeats fixture "${fixture.input}" across outcome buckets.`, location);
      seen.add(fixture.input);
      const result = markQuestionAnswer(question, fixture.input);
      const valid = bucket === "correct" ? result.outcomeKind === "graded" && result.isCorrect === true
        : bucket === "incorrect" ? result.outcomeKind === "graded" && result.isCorrect === false && result.outcomeReason === fixture.reason
          : bucket === "malformed" ? result.outcomeKind === "malformed" && result.outcomeReason === fixture.reason
            : result.outcomeKind === "unmarkable" && result.outcomeReason === fixture.reason;
      if (!valid) issue("error", "marking-fixture-mismatch", `Question "${question.id}" fixture "${fixture.input}" does not produce its declared ${bucket} outcome.`, location);
    }
  }
  for (const alias of question.acceptedAnswers) {
    const result = markQuestionAnswer(question, alias);
    if (result.outcomeKind !== "graded" || result.isCorrect !== true) issue("error", "legacy-alias-regression", `Question "${question.id}" no longer accepts legacy alias "${alias}".`, location);
  }
}

function validateGraphQuestion(question: Question, location: string, issue: IssueWriter) {
  if ((question.answerType === "graph_structured" || question.answerType === "nature_table") && !question.structuredAnswer) {
    issue("error", "missing-structured-answer", `Structured graph question "${question.id}" must declare structuredAnswer.`, location);
  }
  if (question.answerType === "nature_table" && !question.natureTableConfig) {
    issue("error", "missing-nature-table", `Nature-table question "${question.id}" must declare natureTableConfig.`, location);
  }
  if (question.graphConfig) {
    const graphLocation = `${location}/graphConfig`;
    if (question.graphConfig.version !== 1) issue("error", "unsupported-graph-config-version", `Question "${question.id}" graphConfig version must be 1.`, graphLocation);
    for (const graphIssue of validateGraphDefinition({
      viewport: question.graphConfig.viewport,
      functions: question.graphConfig.functions,
      linkedDerivative: question.graphConfig.linkedDerivative,
      axes: question.graphConfig.axes,
      boundaries: question.graphConfig.boundaries,
      regions: question.graphConfig.regions,
      keyPoints: question.graphConfig.keyPoints,
    })) issue("error", graphIssue.code, `Question "${question.id}": ${graphIssue.message}`, graphLocation);
  }
  if (question.natureTableConfig) {
    for (const row of question.natureTableConfig.rows) {
      if (!row.id || !row.label) issue("error", "invalid-nature-table-row", `Question "${question.id}" has an invalid nature-table row.`, location);
    }
    if (Object.keys(question.natureTableConfig.expectedAnswers).length === 0) {
      issue("error", "empty-nature-table-answers", `Question "${question.id}" nature table has no expected answers.`, location);
    }
  }
}

function validateStageShape(
  stage: LearningStage,
  location: string,
  validateId: (id: unknown, kind: string, location: string, uniquenessKey?: string) => void,
  issue: IssueWriter,
  kind: string,
) {
  validateId(stage.id, kind, location, `declared-stage:${stage.id}:v${String(stage.stageVersion)}`);
  validatePositiveInteger(stage.stageVersion, "stageVersion", kind, stage.id, location, issue, "invalid-stage-version");
  validateContentStatus(stage.contentStatus, kind, stage.id, location, issue);
  validateRequiredText(stage.title, `${kind} title`, location, issue);
  validateRequiredText(stage.label, `${kind} label`, location, issue);
  validateRequiredText(stage.name, `${kind} name`, location, issue);
  const stageHasLearnerContent = stage.status === "available" || stage.questionIds.length > 0;
  if (stageHasLearnerContent && (!Number.isInteger(stage.estimatedMinutes) || stage.estimatedMinutes <= 0)) issue("error", "invalid-stage-estimated-minutes", `${kind} "${stage.id}" estimatedMinutes must be a positive whole number when the stage contains learner content.`, location);
  if (!new Set(["available", "coming-soon", "locked"]).has(stage.status)) issue("error", "invalid-stage-availability", `${kind} "${stage.id}" has an unsupported availability status.`, location);
  if (!Array.isArray(stage.questionIds)) issue("error", "invalid-stage-question-list", `${kind} "${stage.id}" questionIds must be an array.`, location);
  if (stage.questions !== stage.questionIds.length) issue("error", "stage-question-count-mismatch", `${kind} "${stage.id}" declares ${stage.questions} questions but references ${stage.questionIds.length}.`, location);
}

function validatePlaceholderHonesty(skillPath: SkillPath, location: string, issue: IssueWriter) {
  if (skillPath.isAvailable) {
    const referencedQuestions = canonicalPathQuestionIds(skillPath).length;
    if (skillPath.questions === 0 || referencedQuestions === 0) {
      issue("error", "empty-path-marked-available", `Skill path "${skillPath.slug}" cannot be available without published questions.`, location);
    }
    if (skillPath.status !== "available") {
      issue("error", "available-path-status-mismatch", `Available skill path "${skillPath.slug}" must have available status.`, location);
    }
    return;
  }

  if (skillPath.status === "available") {
    issue("error", "unavailable-placeholder-marked-available", `Placeholder "${skillPath.slug}" cannot have available status.`, location);
  }
  const installedPractice = Boolean(
    skillPath.practiceCompatibilityStageId && (skillPath.practiceQuestionIds?.length ?? 0) > 0,
  );
  if (installedPractice) {
    if (skillPath.completed !== 0 || skillPath.progress !== 0) {
      issue("error", "unpublished-content-enters-progress", `Unpublished Practice content for "${skillPath.slug}" must contribute zero completions and progress.`, location);
    }
    if ((skillPath.learningStages?.length ?? 0) > 0) {
      issue("error", "unpublished-practice-has-learner-stages", `Unpublished Practice content for "${skillPath.slug}" must not introduce learner stages.`, location);
    }
    if (skillPath.recommendedAction || (skillPath.sidebarLinks?.length ?? 0) > 0) {
      issue("error", "unpublished-content-has-active-action", `Unpublished Practice content for "${skillPath.slug}" cannot expose an active learning action.`, location);
    }
    return;
  }
  if (skillPath.questions !== 0 || skillPath.completed !== 0 || skillPath.progress !== 0) {
    issue("error", "placeholder-enters-progress", `Placeholder "${skillPath.slug}" must contribute zero questions, completions and progress.`, location);
  }
  const stages = skillPath.learningStages ?? [];
  if (stages.length > 0 || stages.some((stage) => stage.questionIds.length > 0 || stage.questions > 0)) {
    issue("error", "placeholder-has-learning-stages", `Placeholder "${skillPath.slug}" cannot contain learning stages or question references.`, location);
  }
  if (countResources(skillPath) > 0 || skillPath.lessonDocument) {
    issue("error", "placeholder-has-resources", `Placeholder "${skillPath.slug}" cannot expose resources or practice sets.`, location);
  }
  if (skillPath.recommendedAction || (skillPath.sidebarLinks?.length ?? 0) > 0) {
    issue("error", "placeholder-has-active-action", `Placeholder "${skillPath.slug}" cannot expose an active learning action.`, location);
  }
}

function canonicalPathQuestionIds(skillPath: SkillPath) {
  const stageQuestionIds = (skillPath.learningStages ?? [])
    .filter((stage) => stage.contentStatus === "active")
    .flatMap((stage) => stage.questionIds);
  if (stageQuestionIds.length > 0 || (skillPath.learningStages?.length ?? 0) > 0) return stageQuestionIds;
  if (skillPath.practiceCompatibilityStageId) return skillPath.practiceQuestionIds ?? [];
  return stageQuestionIds;
}

function validateResources(
  skillPath: SkillPath,
  pathLocation: string,
  validateId: (id: unknown, kind: string, location: string, uniquenessKey?: string) => void,
  issue: IssueWriter,
) {
  if ((skillPath.flashcards?.length ?? 0) > 0) {
    issue("error", "legacy-static-flashcards", `Skill path "${skillPath.slug}" uses the retired static Flashcard contract.`, pathLocation);
  }
  const resources: Array<{ resource: ContentResource; kind: string }> = [
    ...(skillPath.notes ?? []).map((resource) => ({ resource, kind: "Note" })),
    ...(skillPath.formulaCards ?? []).map((resource) => ({ resource, kind: "Formula card" })),
    ...(skillPath.workedExamples ?? []).map((resource) => ({ resource, kind: "Worked example" })),
    ...(skillPath.flashcards ?? []).map((resource) => ({ resource, kind: "Flashcard" })),
    ...(skillPath.practiceSets ?? []).map((resource) => ({ resource, kind: "Practice set" })),
  ];
  for (const { resource, kind } of resources) {
    const location = `${pathLocation}/resource:${resource.id}`;
    validateId(resource.id, kind, location, `resource:${resource.id}`);
    validatePositiveInteger(resource.contentRevision, "contentRevision", kind, resource.id, location, issue, "invalid-content-revision");
    validateContentStatus(resource.contentStatus, kind, resource.id, location, issue);
    validateRequiredText(resource.title ?? (resource as Flashcard).front, `${kind} title`, location, issue);
    if (kind === "Note") validateRequiredText((resource as NoteBlock).body, "Note body", location, issue, "warning");
    if (kind === "Formula card") validateRequiredText((resource as FormulaCard).formula, "Formula", location, issue, "warning");
    if (kind === "Worked example") validateRequiredText((resource as WorkedExample).finalAnswer, "Worked example final answer", location, issue, "warning");
    if (kind === "Flashcard") validateRequiredText((resource as Flashcard).back, "Flashcard answer", location, issue, "warning");
    if (kind === "Practice set") {
      if ((resource as PracticeSet).questionCount <= 0) issue("warning", "empty-practice-set", `Practice set "${resource.id}" has no questions.`, location);
      if (!Number.isInteger((resource as PracticeSet).estimatedMinutes) || (resource as PracticeSet).estimatedMinutes <= 0) issue("error", "invalid-practice-set-estimated-minutes", `Practice set "${resource.id}" estimatedMinutes must be a positive whole number.`, location);
    }
  }
}

function validateLesson(skillPath: SkillPath, pathLocation: string, issue: IssueWriter) {
  if (!skillPath.lessonDocument) return;
  const location = `${pathLocation}/lesson:${skillPath.lessonDocument.lessonId}`;
  const result = validateLessonDocument(skillPath.lessonDocument);
  for (const lessonIssue of result.issues) {
    issue("error", `lesson-${lessonIssue.code}`, lessonIssue.message, `${location}/${lessonIssue.path}`);
  }
  if (skillPath.lessonDocument.skillPathId !== skillPath.slug) {
    issue("error", "lesson-skill-path-mismatch", `Lesson skillPathId must match owning skill path "${skillPath.slug}".`, location, pathLocation);
  }
  if (skillPath.lessonDocument.contentStatus !== skillPath.contentStatus) {
    issue("error", "lesson-content-status-mismatch", "Lesson contentStatus must match its owning skill path during schema V1.", location, pathLocation);
  }
}

function validateLegacyQuestions(questions: StemForgeQuestion[], issue: IssueWriter) {
  const seen = new Map<string, string>();
  for (const question of questions) {
    const location = `data/questions.ts#${question.id}`;
    if (!question.id || !ID_PATTERN.test(question.id) || RESERVED_IDS.has(question.id)) issue("error", "invalid-legacy-question-id", `Legacy question has invalid ID "${question.id}".`, location);
    const existing = seen.get(question.id);
    if (existing) issue("error", "duplicate-legacy-question-id", `Duplicate legacy question ID "${question.id}".`, existing, location);
    else seen.set(question.id, location);
    if (!question.question.trim()) issue("error", "empty-legacy-question", `Legacy question "${question.id}" has empty question text.`, location);
    if (!question.answer.trim()) issue("error", "empty-legacy-answer", `Legacy question "${question.id}" has an empty answer.`, location);
    if (!Number.isInteger(question.marks) || question.marks <= 0) issue("error", "invalid-legacy-marks", `Legacy question "${question.id}" has invalid marks.`, location);
    if (!question.solution.length) issue("warning", "empty-legacy-solution", `Legacy question "${question.id}" has no solution steps.`, location);
  }
}

function validateRequiredText(value: unknown, label: string, location: string, issue: IssueWriter, severity: ContentValidationIssue["severity"] = "error") {
  if (typeof value !== "string" || !value.trim()) issue(severity, `empty-${slugify(label)}`, `${label} must not be empty.`, location);
}

function validateSiblingSlugs(slugs: string[], kind: string, location: string, issue: IssueWriter) {
  for (const slug of findDuplicates(slugs)) issue("error", "duplicate-sibling-slug", `Duplicate ${kind} slug "${slug}" within the same parent.`, location);
}

function compareReference(actual: string, expected: string, field: string, questionId: string, location: string, issue: IssueWriter) {
  if (actual !== expected) issue("error", "hierarchy-mismatch", `Question "${questionId}" ${field} is "${actual}" but its referenced path uses "${expected}".`, location);
}

function countResources(skillPath: SkillPath) {
  return (skillPath.notes?.length ?? 0) + (skillPath.formulaCards?.length ?? 0) + (skillPath.workedExamples?.length ?? 0) + (skillPath.flashcards?.length ?? 0) + (skillPath.practiceSets?.length ?? 0);
}

function countResourceLifecycle(skillPath: SkillPath, counts: ContentValidationCounts) {
  const resources: ContentResource[] = [
    ...(skillPath.notes ?? []),
    ...(skillPath.formulaCards ?? []),
    ...(skillPath.workedExamples ?? []),
    ...(skillPath.flashcards ?? []),
    ...(skillPath.practiceSets ?? []),
  ];
  for (const resource of resources) {
    if (resource.contentStatus === "active") counts.activeResources += 1;
    else if (resource.contentStatus === "archived") counts.archivedResources += 1;
  }
}

function countLifecycle(status: unknown, kind: "path" | "stage", counts: ContentValidationCounts) {
  if (kind === "path") {
    if (status === "active") counts.activeSkillPaths += 1;
    else if (status === "archived") counts.archivedSkillPaths += 1;
  } else {
    if (status === "active") counts.activeStages += 1;
    else if (status === "archived") counts.archivedStages += 1;
  }
}

function validatePositiveInteger(
  value: unknown,
  field: string,
  kind: string,
  id: string,
  location: string,
  issue: IssueWriter,
  code: string,
) {
  if (!Number.isInteger(value) || (value as number) <= 0) {
    issue("error", code, `${kind} "${id}" ${field} must be a positive whole number.`, location);
  }
}

function validateContentStatus(
  value: unknown,
  kind: string,
  id: string,
  location: string,
  issue: IssueWriter,
) {
  if (value !== "active" && value !== "archived") {
    issue("error", "invalid-content-status", `${kind} "${id}" contentStatus must be "active" or "archived".`, location);
  }
}

function validateParentLifecycle(
  parentStatus: unknown,
  childStatus: unknown,
  parentKind: string,
  parentId: string,
  childKind: string,
  childId: string,
  parentLocation: string,
  childLocation: string,
  issue: IssueWriter,
) {
  if (parentStatus === "archived" && childStatus === "active") {
    issue("error", "archived-parent-active-child", `Archived ${parentKind} "${parentId}" contains active ${childKind} "${childId}".`, parentLocation, childLocation);
  }
}

function questionLocation(question: Question) {
  return question.subject === "Higher Maths" && question.skillPathId
    ? `content/questions/higher-maths/${question.skillPathId}.ts#${question.id}`
    : `content/questions#${question.id}`;
}

function normalizeQuestionPrompt(value: string) {
  return value.toLowerCase()
    .replace(/\\(?:left|right|,|;|!)/g, "")
    .replace(/[\s$`*_{}()[\]]+/g, " ")
    .replace(/[^a-z0-9+\-=\/^. ]+/g, "")
    .trim();
}

function findDuplicates(values: string[]) {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) duplicates.add(value);
    seen.add(value);
  }
  return [...duplicates];
}

function slugify(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}
