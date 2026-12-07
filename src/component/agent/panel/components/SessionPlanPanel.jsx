/* eslint-disable react/prop-types */
import { useState } from "react";
import { Button, Card } from "@sunwu51/camel-ui";
import { formatPlanStatus } from "../utils/sessionPlans";

const STEP_MARKS = {
  completed: "✓",
  in_progress: "",
  blocked: "!",
  skipped: "–"
};

function PlanStepMarker({ status }) {
  const normalized = status || "pending";
  return (
    <span className={`session-plan-step-marker is-${normalized}`} aria-hidden="true">
      {STEP_MARKS[normalized] ?? ""}
    </span>
  );
}

export function SessionPlanPanel({ plan, collapsed = false, onToggleCollapsed }) {
  if (!plan) return null;
  const steps = plan.steps || [];
  const completedCount = steps.filter(step => step.status === "completed" || step.status === "skipped").length;
  const currentStep = steps.find(step => step.status === "in_progress") || steps.find(step => step.status === "blocked");
  const progress = steps.length > 0 ? Math.round((completedCount / steps.length) * 100) : 0;
  const status = plan.status || "draft";
  return (
    <div className={`session-plan-panel session-plan-${status} ${collapsed ? "session-plan-collapsed" : ""}`}>
      <button
        type="button"
        className="session-plan-header"
        onClick={onToggleCollapsed}
        aria-expanded={!collapsed}
        title={collapsed ? "展开计划" : "收起计划"}
      >
        <span className="session-plan-status">{formatPlanStatus(status)}</span>
        <span className="session-plan-title">{plan.title || "执行计划"}</span>
        <span className="session-plan-summary">
          {currentStep && collapsed ? `${currentStep.title} · ` : ""}{completedCount}/{steps.length}
        </span>
        <span className="session-plan-toggle" aria-hidden="true">{collapsed ? "▾" : "▴"}</span>
      </button>
      <div
        className="session-plan-progress"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={steps.length}
        aria-valuenow={completedCount}
        aria-label="计划进度"
      >
        <span style={{ width: `${progress}%` }} />
      </div>
      {!collapsed && (
        <ol className="session-plan-steps">
          {steps.map((step, index) => (
            <li key={step.id || index} className={`session-plan-step session-plan-step-${step.status || "pending"}`}>
              <PlanStepMarker status={step.status} />
              <span className="session-plan-step-body">
                <span className="session-plan-step-title">{step.title}</span>
                {step.note && <span className="session-plan-step-note">{step.note}</span>}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function PlanApprovalCard({ plan, onResolve }) {
  const [showFeedback, setShowFeedback] = useState(false);
  const [feedback, setFeedback] = useState("");
  return (
    <Card className="!p-2 !mb-1 plan-approval-card">
      <div className="plan-approval-head">
        <span className="plan-approval-title">执行计划待确认</span>
        <span className="plan-approval-plan-title">{plan?.title || "执行计划"}</span>
      </div>
      <ol className="plan-approval-steps">
        {(plan?.steps || []).map((step, index) => (
          <li key={step.id || index}>
            <span className="plan-approval-step-index">{index + 1}</span>
            <span className="plan-approval-step-body">
              <span className="plan-approval-step-title">{step.title}</span>
              {step.description && <span className="plan-approval-step-desc">{step.description}</span>}
            </span>
          </li>
        ))}
      </ol>
      {showFeedback && (
        <textarea
          className="plan-approval-feedback"
          value={feedback}
          onChange={(event) => setFeedback(event.target.value)}
          placeholder="你希望怎么修改这个计划？"
          rows={2}
          autoFocus
        />
      )}
      <div className="chat-input-actions" style={{ justifyContent: "flex-end", gap: "8px" }}>
        {showFeedback ? (
          <>
            <Button variant="neutral" className="!text-xs" onPress={() => setShowFeedback(false)}>返回</Button>
            <Button className="!text-xs" onPress={() => onResolve(false, feedback)}>提交修改意见</Button>
          </>
        ) : (
          <>
            <Button variant="neutral" className="!text-xs" onPress={() => setShowFeedback(true)}>不 OK，补充要求</Button>
            <Button variant="success" className="!text-xs" onPress={() => onResolve(true)}>OK，开始实施</Button>
          </>
        )}
      </div>
    </Card>
  );
}
