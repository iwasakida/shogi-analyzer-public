"use client";

import type { ReactNode } from "react";
import { ChoiceCard } from "./ChoiceCard";
import { PracticeHistoryToggle } from "./PracticeHistoryToggle";
import { ProblemSetupStart, ProblemSetupStep } from "./ProblemSetupWizard";
import { NEXT_STATUS_OPTIONS } from "../hooks/use-next-status-filter";

type NextStatusFilter = (typeof NEXT_STATUS_OPTIONS)[number]["value"];

/** 次の一手（棋譜からの問題・好手問題・必死問題）で共通のカード型ウィザード設定画面。 */
export function NextProblemSetup({
  selection,
  description,
  statusHeadingId,
  statusFilter,
  onStatusChange,
  availableCount,
  loading = false,
  loadError = false,
  historyCount,
  historyOpen,
  historyControlsId,
  onToggleHistory,
  onOpenLibrary,
  onStart,
  statusNotice,
  historyPanel,
  footerError,
  showPending = false,
}: {
  selection: ReactNode;
  description?: string;
  statusHeadingId: string;
  statusFilter: NextStatusFilter;
  onStatusChange: (value: NextStatusFilter) => void;
  availableCount: number;
  loading?: boolean;
  loadError?: boolean;
  historyCount: number;
  historyOpen: boolean;
  historyControlsId: string;
  onToggleHistory: () => void;
  onOpenLibrary: () => void;
  onStart: () => void;
  statusNotice?: ReactNode;
  historyPanel?: ReactNode;
  footerError?: ReactNode;
  showPending?: boolean;
}) {
  return (
    <>
      <header className="practice-setup-heading ui-page-heading">
        <h1>次の一手</h1>
        <div className="next-setup-actions">
          <button
            type="button"
            className="next-library-link"
            onClick={onOpenLibrary}
          >
            次の一手一覧
          </button>
          <PracticeHistoryToggle
            label="回答履歴"
            count={historyCount}
            open={historyOpen}
            controls={historyControlsId}
            onToggle={onToggleHistory}
          />
        </div>
      </header>
      <div
        aria-label="問題を解く"
        className="next-setup-section problem-wizard-surface ui-surface"
      >
        {selection}
        {description && <p className="next-setup-description">{description}</p>}
        <ProblemSetupStep
          step={2}
          title="挑戦状況"
          headingId={statusHeadingId}
          className="next-status-filter"
        >
          <div
            className={`tsume-mobile-status-options${showPending ? " has-pending" : ""}`}
            role="radiogroup"
            aria-labelledby={statusHeadingId}
          >
            {NEXT_STATUS_OPTIONS.filter(item => showPending || item.value !== "pending").map((item) => (
              <ChoiceCard
                key={item.value}
                selected={statusFilter === item.value}
                radio
                label={`挑戦状況：${item.label}`}
                onClick={() => onStatusChange(item.value)}
                className="tsume-status-choice"
              >
                <span>{item.label}</span>
              </ChoiceCard>
            ))}
          </div>
        </ProblemSetupStep>
        <ProblemSetupStart
          step={3}
          title="出題する"
          count={
            <span
              className="next-filters problem-wizard-count tsume-available-count"
              role="status"
            >
              <span>{loading ? "問題を読み込み中…" : loadError ? "件数を確認できません" : `出題可能件数: ${availableCount}`}</span>
            </span>
          }
          status={statusNotice}
          button={
            <button
              type="button"
              className="primary"
              disabled={loading || loadError || !availableCount}
              onClick={onStart}
            >
              この条件で出題
            </button>
          }
        />
        {historyPanel}
      </div>
      {footerError}
    </>
  );
}
