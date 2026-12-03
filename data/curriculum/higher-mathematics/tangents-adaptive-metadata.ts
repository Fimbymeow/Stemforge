import type { Question, QuestionDifficulty, QuestionRole, QuestionSupportLevel } from "@/data/types";

export type TangentsAdaptiveAuditEntry = {
  questionId: string;
  role: QuestionRole;
  difficulty: QuestionDifficulty;
  supportLevel: QuestionSupportLevel;
};

const entries = [
  ...range(1, 2, "diagnostic", 1, "independent"),
  { questionId: id(19), role: "diagnostic", difficulty: 3, supportLevel: "independent" },
  ...range(3, 7, "foundation", 1, "scaffolded"),
  ...range(8, 12, "foundation", 2, "partial"),
  ...range(13, 18, "bridge", 3, "partial"),
  { questionId: id(20), role: "bridge", difficulty: 3, supportLevel: "partial" },
  { questionId: id(21), role: "bridge", difficulty: 3, supportLevel: "partial" },
  { questionId: id(23), role: "bridge", difficulty: 4, supportLevel: "independent" },
  { questionId: id(24), role: "bridge", difficulty: 4, supportLevel: "independent" },
  { questionId: id(25), role: "authentic_exam", difficulty: 3, supportLevel: "independent" },
  { questionId: id(26), role: "authentic_exam", difficulty: 4, supportLevel: "independent" },
  { questionId: id(27), role: "authentic_exam", difficulty: 4, supportLevel: "independent" },
  { questionId: id(28), role: "authentic_exam", difficulty: 3, supportLevel: "independent" },
  { questionId: id(29), role: "authentic_exam", difficulty: 4, supportLevel: "independent" },
  { questionId: id(22), role: "mastery", difficulty: 4, supportLevel: "independent" },
  { questionId: id(30), role: "mastery", difficulty: 5, supportLevel: "independent" },
] satisfies TangentsAdaptiveAuditEntry[];

export const tangentsAdaptiveAudit = entries.sort((a, b) => a.questionId.localeCompare(b.questionId));
export const tangentsAdaptiveAuditById = new Map(tangentsAdaptiveAudit.map((entry) => [entry.questionId, entry]));

export function applyTangentsAdaptiveMetadata(questions: readonly Question[]): Question[] {
  return questions.map((question) => {
    const entry = tangentsAdaptiveAuditById.get(question.id);
    if (!entry) return question;
    return {
      ...question,
      role: entry.role,
      difficulty: entry.difficulty,
      supportLevel: entry.supportLevel,
      provenance: question.provenance ?? { origin: "orthic_original", licenceStatus: "owned" },
    };
  });
}

function id(number: number) {
  return `hm-calc-tangent-q-${String(number).padStart(3, "0")}`;
}

function range(
  start: number,
  end: number,
  role: QuestionRole,
  difficulty: QuestionDifficulty,
  supportLevel: QuestionSupportLevel,
): TangentsAdaptiveAuditEntry[] {
  return Array.from({ length: end - start + 1 }, (_, offset) => ({
    questionId: id(start + offset),
    role,
    difficulty,
    supportLevel,
  }));
}
