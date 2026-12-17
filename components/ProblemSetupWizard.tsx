"use client";

import type { ReactNode } from "react";

/** 問題系（詰将棋・次の一手・終盤道場）の設定画面で共通に使うウィザードの1ステップ。 */
export function ProblemSetupStep({
  step,
  title,
  hint,
  tools,
  headingId,
  className = "",
  children,
}: {
  step: number;
  title: string;
  hint?: string;
  tools?: ReactNode;
  headingId?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      className={`problem-wizard-step tsume-mobile-choice ${className}`.trim()}
      aria-labelledby={headingId}
    >
      <div className="problem-wizard-step-head tsume-mobile-choice-heading">
        <h2 id={headingId}>
          <span className="problem-wizard-step-num" aria-hidden="true">
            {step}
          </span>
          {title}
          {hint && <small>{hint}</small>}
        </h2>
        {tools && (
          <div className="problem-wizard-step-tools tsume-choice-tools">
            {tools}
          </div>
        )}
      </div>
      {children}
    </section>
  );
}

/** 問題系の設定画面で共通に使う最終ステップ（件数・状態表示・開始ボタン）。 */
export function ProblemSetupStart({
  step,
  title,
  headingId,
  count,
  status,
  actions,
  button,
  className = "",
}: {
  step: number;
  title: string;
  headingId?: string;
  count?: ReactNode;
  status?: ReactNode;
  actions?: ReactNode;
  button: ReactNode;
  className?: string;
}) {
  return (
    <footer
      className={`problem-wizard-step problem-wizard-start tsume-mobile-start ${className}`.trim()}
    >
      <div className="problem-wizard-step-head tsume-mobile-choice-heading">
        <h2 id={headingId}>
          <span className="problem-wizard-step-num" aria-hidden="true">
            {step}
          </span>
          {title}
        </h2>
        {count}
      </div>
      {status}
      {actions}
      {button}
    </footer>
  );
}
