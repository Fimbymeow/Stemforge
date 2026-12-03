import type {
  Question,
  QuestionDifficulty,
  QuestionProvenance,
  QuestionRole,
  QuestionSupportLevel,
} from "@/data/types";

export type ResolvedQuestionPedagogy = {
  role: QuestionRole;
  difficulty: QuestionDifficulty;
  supportLevel: QuestionSupportLevel;
  provenance: QuestionProvenance;
};

const ORTHIC_ORIGINAL: QuestionProvenance = {
  origin: "orthic_original",
  licenceStatus: "owned",
};

export function resolveQuestionPedagogy(question: Question): ResolvedQuestionPedagogy {
  return {
    role: question.role ?? legacyRole(question),
    difficulty: question.difficulty ?? legacyDifficulty(question),
    supportLevel: question.supportLevel ?? "independent",
    provenance: question.provenance ?? ORTHIC_ORIGINAL,
  };
}

export function isSystemControlledQuestion(question: Question) {
  const role = resolveQuestionPedagogy(question).role;
  return role === "diagnostic" || role === "mastery";
}

export function isOrdinaryLearnerSelectableQuestion(question: Question) {
  return !isSystemControlledQuestion(question);
}

function legacyRole(question: Question): QuestionRole {
  if (question.stage === "Foundations") return "foundation";
  if (question.stage === "Applications") return "bridge";
  if (question.stage === "Past Paper-style Questions") return "authentic_exam";
  return "foundation";
}

function legacyDifficulty(question: Question): QuestionDifficulty {
  if (question.marks >= 5) return 5;
  if (question.marks === 4) return 4;
  if (question.marks === 3) return 3;
  if (question.marks === 2) return 2;
  return 1;
}
