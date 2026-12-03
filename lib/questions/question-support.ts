export type QuestionSupportPresentation = {
  showHintPanel: boolean;
  showHintControl: boolean;
  showHintContent: boolean;
};

export function deriveQuestionSupportPresentation({
  hasHint,
  hintViewed,
  solutionViewed,
  supportRestricted = false,
}: {
  hasHint: boolean;
  hintViewed: boolean;
  solutionViewed: boolean;
  supportRestricted?: boolean;
}): QuestionSupportPresentation {
  if (supportRestricted || !hasHint || solutionViewed) {
    return {
      showHintPanel: false,
      showHintControl: false,
      showHintContent: false,
    };
  }
  return {
    showHintPanel: true,
    showHintControl: !hintViewed,
    showHintContent: hintViewed,
  };
}

