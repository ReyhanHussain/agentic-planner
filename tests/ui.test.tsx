// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, afterEach, beforeAll } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TaskEditor, RoutineEditor, EventEditor } from "../src/client/editors";
import { Settings } from "../src/client/Settings";
import { emptyState, TaskSchema, type Snapshot } from "../src/shared/domain";
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});
afterEach(cleanup);
describe("editable interface workflows", () => {
  it("creates user-entered task data with a real save operation", async () => {
    const save = vi.fn().mockResolvedValue(undefined),
      close = vi.fn();
    render(<TaskEditor state={emptyState()} save={save} close={close} />);
    await userEvent.type(
      screen.getByLabelText("Task"),
      "Write my database report",
    );
    fireEvent.change(screen.getByLabelText("Estimated minutes"), {
      target: { value: "90" },
    });
    await userEvent.click(screen.getByRole("button", { name: "Save task" }));
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "task.save",
        task: expect.objectContaining({
          title: "Write my database report",
          estimate: 90,
          remaining: 90,
        }),
      }),
    );
    expect(close).toHaveBeenCalled();
  });
  it("shows backend failures without closing or losing user text", async () => {
    const close = vi.fn();
    render(
      <TaskEditor
        state={emptyState()}
        save={vi
          .fn()
          .mockRejectedValue(new Error("Plans changed in another window"))}
        close={close}
      />,
    );
    await userEvent.type(screen.getByLabelText("Task"), "Keep this text");
    await userEvent.click(screen.getByRole("button", { name: "Save task" }));
    expect(screen.getByRole("alert").textContent).toContain("Plans changed");
    expect((screen.getByLabelText("Task") as HTMLInputElement).value).toBe(
      "Keep this text",
    );
    expect(close).not.toHaveBeenCalled();
  });
  it("supports recurring weekday selection and overnight protection", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    render(<RoutineEditor save={save} close={() => {}} />);
    await userEvent.type(screen.getByLabelText("Routine"), "Sleep");
    fireEvent.change(screen.getByLabelText("From"), {
      target: { value: "23:00" },
    });
    fireEvent.change(screen.getByLabelText("Until"), {
      target: { value: "07:00" },
    });
    await userEvent.click(screen.getByRole("button", { name: "Sunday" }));
    await userEvent.click(screen.getByRole("button", { name: "Save routine" }));
    expect(save.mock.calls[0][0].routine.days).toContain(7);
    expect(save.mock.calls[0][0].routine.end).toBe("07:00");
  });
  it("keeps invalid event times visible for correction", async () => {
    const save = vi.fn();
    render(
      <EventEditor
        day="2026-12-10"
        state={emptyState()}
        save={save}
        close={() => {}}
      />,
    );
    await userEvent.type(screen.getByLabelText("Title"), "Exam");
    fireEvent.change(screen.getByLabelText("Ends"), {
      target: { value: "2026-12-10T08:00" },
    });
    await userEvent.click(screen.getByRole("button", { name: "Save event" }));
    expect(screen.getByRole("alert").textContent).toContain(
      "End must follow start",
    );
    expect(save).not.toHaveBeenCalled();
  });
  it("infers category on new tasks and deletes tasks immediately without confirmation", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const close = vi.fn();
    render(<TaskEditor state={emptyState()} save={save} close={close} />);
    await userEvent.type(screen.getByLabelText("Task"), "Practice React hooks");
    await userEvent.click(screen.getByRole("button", { name: "Save task" }));
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "task.save",
        task: expect.objectContaining({
          title: "Practice React hooks",
          category: "Learning",
        }),
      }),
    );

    cleanup();
    const existing = TaskSchema.parse({
      id: crypto.randomUUID(),
      title: "Delete me",
      createdAt: "2026-12-08T10:00:00.000Z",
    });
    const saveDelete = vi.fn().mockResolvedValue(undefined);
    render(
      <TaskEditor
        task={existing}
        state={emptyState()}
        save={saveDelete}
        close={close}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Delete task" }));
    expect(saveDelete).toHaveBeenCalledWith({
      type: "task.delete",
      id: existing.id,
    });
  });
  it("supports switching between one-time activity and weekly routine", async () => {
    const onSwitchToRoutine = vi.fn();
    render(
      <EventEditor
        day="2026-12-10"
        state={emptyState()}
        save={vi.fn()}
        close={() => {}}
        onSwitchToRoutine={onSwitchToRoutine}
      />,
    );
    await userEvent.click(screen.getByRole("tab", { name: "Weekly routine" }));
    expect(onSwitchToRoutine).toHaveBeenCalled();
  });
  it("renders simplified Settings with auto-schedule toggle and no Routines tab", async () => {
    const state = emptyState();
    const snapshot: Snapshot = {
      state,
      revision: 1,
      actions: [],
      proposals: [],
      notifications: [],
      aiConfigured: false,
      user: { name: "Test User", email: "test@example.com" },
    };
    const save = vi.fn().mockResolvedValue(undefined);
    render(
      <Settings
        snapshot={snapshot}
        save={save}
        close={() => {}}
        refresh={vi.fn().mockResolvedValue(undefined)}
        logout={() => {}}
      />,
    );
    expect(screen.queryByRole("button", { name: "Routines" })).toBeNull();
    const toggle = screen.getByLabelText(
      "Automatically schedule tasks into free time",
    ) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    await userEvent.click(toggle);
    await userEvent.click(
      screen.getByRole("button", { name: "Save preferences" }),
    );
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "preferences.save",
        preferences: expect.objectContaining({ autoSchedule: false }),
      }),
    );
  });
});
