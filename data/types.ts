export type AvailabilityStatus = "available" | "coming-soon" | "locked";
export type ProgressStatus = "not_started" | "in_progress" | "completed" | "mastered" | "locked";
export type ContentStatus = "active" | "archived";
export type QuestionVersion = number;
export type ContentRevision = number;
export type StageVersion = number;
export type PathVersion = number;

export type LearningStageName = "Foundations" | "Applications" | "Past Paper-style Questions";
export type QuestionStageName = LearningStageName | "Practice";
export type ContentVariant = "default" | "tip" | "warning" | "exam";

export type ContentBase = {
  id: string;
  title: string;
  contentRevision: ContentRevision;
  contentStatus: ContentStatus;
  status?: AvailabilityStatus;
  progressStatus?: ProgressStatus;
  displayOrder?: number;
};

export type NoteBlock = ContentBase & {
  body: string;
  mathContent?: string;
  variant?: ContentVariant;
};

export type FormulaCard = ContentBase & {
  formula: string;
  description: string;
  example?: string;
};

export type WorkedExample = ContentBase & {
  prompt: string;
  steps: string[];
  finalAnswer: string;
  explanation: string;
  commonMistake?: string;
  solution?: string;
};

export type Flashcard = {
  id: string;
  front: string;
  back: string;
  contentRevision: ContentRevision;
  contentStatus: ContentStatus;
  hint?: string;
  title?: string;
  status?: AvailabilityStatus;
  progressStatus?: ProgressStatus;
  displayOrder?: number;
};

export type PracticeSet = ContentBase & {
  description: string;
  stage: LearningStageName;
  questionCount: number;
  estimatedMinutes: number;
  href: string;
};

export type LearningStage = {
  id: string;
  stageVersion: StageVersion;
  contentStatus: ContentStatus;
  title: string;
  label: LearningStageName;
  name: LearningStageName;
  description: string;
  questionIds: string[];
  questions: number;
  completed: number;
  button: string;
  accent: "green" | "blue" | "orange";
  status: AvailabilityStatus;
  estimatedMinutes: number;
  progressStatus?: ProgressStatus;
  href?: string;
};

export type SpecificationStrand = {
  id: string;
  contentStatus: ContentStatus;
  name: string;
  description: string;
  displayOrder: number;
  href: string;
};

export type RecommendedAction = {
  title: string;
  copy: string;
  href: string;
  label: string;
};

export type SidebarLink = {
  label: string;
  href: string;
};

// Learning content should be added through data using this hierarchy: Subject -> Course Area -> Topic/Spec Area -> Skill Path -> Stage -> Question.
export type SkillPath = {
  slug: string;
  specificationStrandId?: string;
  displayOrder?: number;
  pathVersion: PathVersion;
  contentStatus: ContentStatus;
  name: string;
  description: string;
  href: string;
  status: AvailabilityStatus;
  isAvailable: boolean;
  progress: number;
  completed: number;
  questions: number;
  progressStatus?: ProgressStatus;
  masteryStatus?: string;
  recommendedAction?: RecommendedAction;
  sidebarLinks?: SidebarLink[];
  notes?: NoteBlock[];
  formulaCards?: FormulaCard[];
  workedExamples?: WorkedExample[];
  /** @deprecated Static path Flashcards are not the canonical Flashcard contract. */
  flashcards?: Flashcard[];
  practiceSets?: PracticeSet[];
  /**
   * Ordered learner-facing Practice projection for this canonical skill.
   *
   * During the Practice-model compatibility phase, questions retain their
   * legacy learning-stage membership for evidence, mastery and persisted
   * session provenance. This list is the stable skill-level order only; it
   * must not be inferred from question ID prefixes.
   */
  practiceQuestionIds?: string[];
  /**
   * Hidden provenance used by Practice-authored questions while persisted
   * evidence and sessions still require a stageId. This is not a learner stage
   * and must not participate in legacy mastery or completion calculations.
   */
  practiceCompatibilityStageId?: string;
  learningStages?: LearningStage[];
  lessonDocument?: import("@/lib/lessons/types").LessonDocument;
};

export type Topic = {
  slug: string;
  contentStatus: ContentStatus;
  name: string;
  description: string;
  href: string;
  progress: number;
  completed: number;
  questions: number;
  status?: AvailabilityStatus;
  isAvailable?: boolean;
  progressStatus?: ProgressStatus;
  skillPaths?: SkillPath[];
};

export type SpecArea = Topic;

export type CourseArea = {
  slug: string;
  contentStatus: ContentStatus;
  name: string;
  description: string;
  href: string;
  available: boolean;
  progress: number;
  questionsCompleted: number;
  progressStatus?: ProgressStatus;
  specificationStrands?: SpecificationStrand[];
  specAreas: SpecArea[];
  topics?: Topic[];
};

export type Subject = {
  subjectSlug: string;
  contentStatus: ContentStatus;
  subjectName: string;
  subject: string;
  level: string;
  status: AvailabilityStatus;
  isAvailable: boolean;
  description: string;
  longDescription: string;
  href: string;
  topicCount: number;
  progress: number;
  questionsCompleted: number;
  progressStatus?: ProgressStatus;
  courseAreas: CourseArea[];
  learningStages: LearningStage[];
};

import type {
  GraphAxisConfig,
  GraphBoundary,
  GraphFunctionDefinition,
  GraphPoint,
  GraphRegion,
  GraphTransformation,
  GraphViewport,
  NatureTableConfig,
} from "@/lib/maths/expression-types";
import type { MultipartFieldMarkingContract, QuestionMarkingContract } from "@/lib/marking/types";
import type { QuestionCurriculumMetadata } from "@/lib/curriculum/question-curriculum-metadata";

export type AnswerType = "multiple_choice" | "numerical" | "algebraic" | "written" | "multi_step" | "graph_structured" | "nature_table";

export type QuestionOption = {
  label: string;
  value: string;
};

export type QuestionRole = "diagnostic" | "foundation" | "bridge" | "authentic_exam" | "mastery";
export type QuestionDifficulty = 1 | 2 | 3 | 4 | 5;
export type QuestionSupportLevel = "scaffolded" | "partial" | "independent";
export type QuestionLicenceStatus = "owned" | "qualifications_scotland_owned" | "third_party_present" | "cleared" | "excluded";

export type QuestionProvenance = {
  origin: "orthic_original" | "qualifications_scotland" | "third_party";
  licenceStatus: QuestionLicenceStatus;
  year?: number;
  paper?: string;
  questionIdentifier?: string;
  sourceReference?: string;
};

export type Question = {
  id: string;
  questionVersion: QuestionVersion;
  contentRevision: ContentRevision;
  contentStatus: ContentStatus;
  subject: string;
  courseArea: string;
  specArea: string;
  specificationStrandId?: string;
  skillPath?: string;
  skillPathId?: string;
  stageId?: string;
  stage: QuestionStageName;
  skill: string;
  title: string;
  questionText: string;
  marks: number;
  answerType: AnswerType;
  marking: QuestionMarkingContract;
  answerFields?: MultipartFieldMarkingContract[];
  /** Optional per-question dependencies that do not become universal SkillPath prerequisites. */
  curriculum?: QuestionCurriculumMetadata;
  /** Optional Practice V2 pedagogy. Legacy questions receive safe runtime defaults. */
  role?: QuestionRole;
  difficulty?: QuestionDifficulty;
  supportLevel?: QuestionSupportLevel;
  provenance?: QuestionProvenance;
  correctAnswer: string;
  acceptedAnswers: string[];
  options?: QuestionOption[];
  graphConfig?: GraphQuestionConfig;
  natureTableConfig?: NatureTableConfig;
  structuredAnswer?: StructuredQuestionAnswerConfig;
  unit?: string;
  workedSolution: string;
  finalAnswer: string;
  hint: string;
  commonMistake: string;
  calculatorAllowed: boolean;
  source: string;
  status: "draft" | "ready";
  progressStatus?: ProgressStatus;
  displayOrder: number;
};

export type GraphQuestionConfig = {
  version: 1;
  title: string;
  description: string;
  viewport: GraphViewport;
  functions: GraphFunctionDefinition[];
  derivativeOf?: string;
  linkedDerivative?: {
    originalFunctionId: string;
    derivativeFunctionId: string;
    initialX: number;
    showTangent: boolean;
  };
  keyPoints?: GraphPoint[];
  axes?: GraphAxisConfig;
  boundaries?: GraphBoundary[];
  regions?: GraphRegion[];
  transformations?: GraphTransformation[];
};

export type StructuredQuestionAnswerConfig =
  | {
      type: "point-placement";
      expectedPoints: Array<{ id: string; x: number; y: number; tolerance?: number }>;
    }
  | {
      type: "interval-signs";
      expectedSigns: Record<string, "positive" | "zero" | "negative">;
    }
  | {
      type: "candidate-match";
      expectedId: string;
    }
  | {
      type: "transformation-sequence";
      expectedTransformations: GraphTransformation[];
    }
  | {
      type: "nature-table";
      tableId: string;
    };

export type QuestionProgress = {
  questionId: string;
  status: ProgressStatus;
};

export type ContentResource = NoteBlock | FormulaCard | WorkedExample | Flashcard | PracticeSet;




