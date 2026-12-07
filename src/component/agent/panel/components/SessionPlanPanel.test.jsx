import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { SessionPlanPanel } from "./SessionPlanPanel";

vi.mock("@sunwu51/camel-ui", () => ({
  // eslint-disable-next-line react/prop-types
  Card: ({ children }) => <div>{children}</div>,
  // eslint-disable-next-line react/prop-types
  Button: ({ children, onPress }) => <button type="button" onClick={onPress}>{children}</button>
}));

const plan = {
  title: "整理标签页",
  status: "in_progress",
  steps: [
    { id: "1", title: "列出标签页", status: "completed" },
    { id: "2", title: "按站点分组", status: "in_progress" },
    { id: "3", title: "关闭重复页", status: "pending" },
    { id: "4", title: "导出清单", status: "skipped" }
  ]
};

describe("SessionPlanPanel", () => {
  it("shows progress and one drawn marker per step", () => {
    const { container } = render(<SessionPlanPanel plan={plan} />);
    const progress = screen.getByRole("progressbar");
    expect(progress.getAttribute("aria-valuenow")).toBe("2");
    expect(progress.getAttribute("aria-valuemax")).toBe("4");
    expect(progress.querySelector("span").style.width).toBe("50%");
    expect([...container.querySelectorAll(".session-plan-step-marker")].map(node => node.className))
      .toEqual([
        "session-plan-step-marker is-completed",
        "session-plan-step-marker is-in_progress",
        "session-plan-step-marker is-pending",
        "session-plan-step-marker is-skipped"
      ]);
  });

  it("shows the current step in the header only while collapsed", () => {
    const onToggle = vi.fn();
    const { rerender } = render(<SessionPlanPanel plan={plan} collapsed onToggleCollapsed={onToggle} />);
    expect(screen.getByText("按站点分组 · 2/4")).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
    fireEvent.click(screen.getByRole("button", { expanded: false }));
    expect(onToggle).toHaveBeenCalled();

    rerender(<SessionPlanPanel plan={plan} collapsed={false} onToggleCollapsed={onToggle} />);
    expect(screen.getByText("2/4")).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
  });
});
