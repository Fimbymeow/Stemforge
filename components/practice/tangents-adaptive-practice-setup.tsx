"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { usePracticeActivation } from "@/components/practice/use-practice-activation";
import { Button, Card } from "@/components/ui";
import { getEmptyProgressEvidence, getProgressEvidence } from "@/lib/local-progress";
import { createCustomPracticeSession } from "@/lib/practice/custom-practice";
import {
  getTangentsAdaptiveProgress,
  selectRecommendedTangentsPractice,
  selectTangentsDiagnostic,
  selectTangentsManualPractice,
  shouldOfferTangentsDiagnostic,
  type TangentsPracticeMode,
} from "@/lib/practice/tangents-adaptive";
import { useHasMounted } from "@/lib/use-mounted";

const DIAGNOSTIC_STORAGE_KEY = "orthic.tangentsDiagnostic.v1";
const modes: Array<{ id: TangentsPracticeMode; label: string }> = [
  { id: "recommended", label: "Recommended" },
  { id: "foundations", label: "Foundations" },
  { id: "applications", label: "Applications" },
  { id: "exam_questions", label: "Exam Questions" },
  { id: "mixed", label: "Mixed" },
];

export function TangentsAdaptivePracticeSetup() {
  const hasMounted = useHasMounted();
  const activation = usePracticeActivation();
  const evidence = hasMounted ? getProgressEvidence() : getEmptyProgressEvidence();
  const [mode, setMode] = useState<TangentsPracticeMode>("recommended");
  const [diagnosticDismissed, setDiagnosticDismissed] = useState(() => false);
  const persistedDismissal = hasMounted && window.localStorage.getItem(DIAGNOSTIC_STORAGE_KEY) !== null;
  const showDiagnostic = shouldOfferTangentsDiagnostic({ evidence, dismissed: diagnosticDismissed || persistedDismissal });
  const selection = mode === "recommended"
    ? selectRecommendedTangentsPractice({ evidence })
    : selectTangentsManualPractice({ mode, evidence });
  const progress = getTangentsAdaptiveProgress(evidence);

  function rememberDiagnosticDecision(value: "started" | "skipped") {
    window.localStorage.setItem(DIAGNOSTIC_STORAGE_KEY, JSON.stringify({ value, recordedAt: new Date().toISOString() }));
    setDiagnosticDismissed(true);
  }

  function startSelection() {
    const liveEvidence = getProgressEvidence();
    const current = mode === "recommended"
      ? selectRecommendedTangentsPractice({ evidence: liveEvidence })
      : selectTangentsManualPractice({ mode, evidence: liveEvidence });
    const origin = current.kind === "mastery" ? "tangents_mastery" : current.kind === "manual" ? "adaptive_tangents" : "adaptive_tangents";
    const result = createCustomPracticeSession(current.questionIds, {
      origin,
      allowSystemControlledQuestions: current.kind === "mastery",
      adaptiveReason: current.reason,
      adaptiveKind: current.kind,
    });
    if (result.session) void activation.begin(result.session);
  }

  function startDiagnostic() {
    const diagnostic = selectTangentsDiagnostic();
    rememberDiagnosticDecision("started");
    const result = createCustomPracticeSession(diagnostic.questionIds, {
      origin: "tangents_diagnostic",
      allowSystemControlledQuestions: true,
      adaptiveReason: diagnostic.reason,
      adaptiveKind: "diagnostic",
    });
    if (result.session) void activation.begin(result.session);
  }

  return (
    <AppShell demo={false} active="Practice" workingContextPathId="tangents-and-normals" className="py-8 max-lg:pt-5">
      <main className="mx-auto grid max-w-[960px] gap-7" data-testid="tangents-adaptive-practice">
        <nav aria-label="Tangents Practice navigation">
          <Link href="/subjects/higher-maths/skills/tangents-and-normals" className="orthic-secondary-link inline-flex min-h-11 items-center gap-2 text-sm text-secondary"><ArrowLeft className="size-4" />Back to Tangents</Link>
        </nav>
        <header>
          <p className="text-xs font-semibold uppercase tracking-wide text-secondary">Higher Maths · Tangents</p>
          <h1 className="mt-2 text-[32px] font-bold leading-tight tracking-tight text-navy">Practice</h1>
          <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-secondary">Choose a focus, or let Orthic select the next useful question from your current evidence.</p>
        </header>

        {showDiagnostic ? (
          <Card className="!rounded !border-rule p-6 !shadow-none" data-testid="tangents-diagnostic-offer">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-6 max-sm:grid-cols-1">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-secondary">Optional quick check</p>
                <h2 className="mt-2 text-xl font-bold">Want Orthic to work out where to start?</h2>
                <p className="mt-2 text-sm leading-relaxed text-secondary">About 3 minutes. We&apos;ll use your answers to skip what you already know and focus on what needs work.</p>
              </div>
              <div className="flex flex-wrap gap-3 max-sm:grid">
                <Button onClick={startDiagnostic} disabled={activation.busy} className="orthic-primary-action !rounded !bg-navy">Start quick check <ArrowRight className="orthic-arrow size-4" /></Button>
                <button type="button" onClick={() => rememberDiagnosticDecision("skipped")} className="orthic-secondary-link min-h-11 text-sm text-secondary">Skip and start practising →</button>
              </div>
            </div>
          </Card>
        ) : null}

        <section aria-labelledby="practice-focus-heading">
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-rule pb-3">
            <div>
              <h2 id="practice-focus-heading" className="text-xl font-bold">Choose your focus</h2>
              <p className="mt-1 text-sm text-secondary">Diagnostic and mastery questions stay protected for Orthic-selected checks.</p>
            </div>
            <p className="text-sm font-semibold text-secondary" data-testid="tangents-adaptive-progress">{progressLabel(progress)}</p>
          </div>
          <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Tangents practice type">
            {modes.map((item) => (
              <button key={item.id} type="button" aria-pressed={mode === item.id} onClick={() => setMode(item.id)} className={`orthic-course-action min-h-11 rounded border px-4 text-sm font-semibold ${mode === item.id ? "border-navy bg-forge-soft text-navy" : "border-rule bg-white text-secondary"}`}>{item.label}</button>
            ))}
          </div>
          <div className="mt-5 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-5 border-y border-rule py-5 max-sm:grid-cols-1" data-testid="tangents-selection-explanation">
            <div>
              <h3 className="font-bold">{modeLabel(mode)}</h3>
              <p className="mt-1 text-sm leading-relaxed text-secondary">{selection.reason}</p>
              <p className="mt-2 text-xs text-muted">{selection.questionIds.length} question{selection.questionIds.length === 1 ? "" : "s"} selected</p>
            </div>
            <Button onClick={startSelection} disabled={activation.busy || selection.questionIds.length === 0} className="orthic-primary-action min-w-40 !rounded !bg-navy max-sm:w-full">Start Practice <ArrowRight className="orthic-arrow size-4" /></Button>
          </div>
        </section>
        {activation.error ? <p role="alert" className="text-sm font-semibold text-danger">{activation.error}</p> : null}
      </main>
      {activation.activationUi}
    </AppShell>
  );
}

function modeLabel(mode: TangentsPracticeMode) {
  return modes.find((item) => item.id === mode)?.label ?? "Recommended";
}

function progressLabel(progress: ReturnType<typeof getTangentsAdaptiveProgress>) {
  if (progress === "practice_complete") return "Practice complete";
  if (progress === "ready_for_mastery") return "Ready for mastery check";
  return "Practice in progress";
}
