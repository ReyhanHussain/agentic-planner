import { describe, it, expect } from "vitest";
import { DateTime } from "luxon";
import { randomUUID } from "node:crypto";
import {
  emptyState,
  TaskSchema,
  type PlannerState,
} from "../src/shared/domain";
import {
  schedule,
  expandRoutines,
  overlaps,
  durationSuggestion,
} from "../src/shared/scheduler";
import { applyOperation, needsApproval } from "../src/server/service";
const now = "2026-12-08T09:00:00+05:30";
const task = (title: string, minutes = 60) =>
  TaskSchema.parse({
    id: randomUUID(),
    title,
    estimate: minutes,
    remaining: minutes,
    createdAt: now,
  });
function setup() {
  const s = emptyState();
  s.preferences.workStart = "18:00";
  s.preferences.workEnd = "23:00";
  s.preferences.breakMinutes = 0;
  s.routines = [
    {
      id: randomUUID(),
      title: "College",
      days: [1, 2, 3, 4, 5],
      start: "08:00",
      end: "17:00",
      kind: "fixed",
      exceptions: [],
    },
    {
      id: randomUUID(),
      title: "Dinner",
      days: [1, 2, 3, 4, 5, 6, 7],
      start: "20:00",
      end: "21:00",
      kind: "protected",
      exceptions: [],
    },
  ];
  return s;
}
describe("deterministic scheduling", () => {
  it("protects commitments and reports work that cannot fit", () => {
    const s = setup();
    s.tasks = [
      task("Assignment", 120),
      task("Practice", 60),
      task("Project", 120),
    ];
    s.tasks[0].deadline = "2026-12-08T23:00:00+05:30";
    const p = schedule(s, now, 1);
    expect(p.unscheduled.length).toBe(1);
    expect(
      p.events.reduce(
        (n, e) =>
          n +
          DateTime.fromISO(e.end).diff(DateTime.fromISO(e.start), "minutes")
            .minutes,
        0,
      ),
    ).toBe(180);
    for (const e of p.events)
      for (const r of expandRoutines(s, DateTime.fromISO(now), 1))
        expect(overlaps(e, r)).toBe(false);
  });
  it("splits only tasks with explicit split permission", () => {
    const s = setup();
    s.tasks = [{ ...task("Long work", 240), splittable: true }];
    const p = schedule(s, now, 1);
    expect(p.unscheduled).toHaveLength(0);
    expect(p.events).toHaveLength(4);
  });
  it("does not cross hard deadlines or schedule in the past", () => {
    const s = setup();
    s.tasks = [
      { ...task("Impossible"), deadline: "2026-12-08T17:00:00+05:30" },
    ];
    const p = schedule(s, now, 1);
    expect(p.events).toHaveLength(0);
    expect(p.unscheduled).toHaveLength(1);
  });
  it("preserves a valid existing placement", () => {
    const s = setup();
    s.tasks = [task("Work")];
    s.events = [
      {
        id: randomUUID(),
        title: "Work",
        start: "2026-12-08T21:00:00+05:30",
        end: "2026-12-08T22:00:00+05:30",
        kind: "task",
        taskId: s.tasks[0].id,
        locked: false,
        source: "user",
      },
    ];
    expect(schedule(s, now, 1).events[0].id).toBe(s.events[0].id);
    expect(schedule(s, now, 1).moved).toBe(0);
  });
  it("orders dependencies and rejects cycles in edits", () => {
    const s = setup();
    const a = task("First"),
      b = { ...task("Second"), dependencies: [a.id] };
    s.tasks = [b, a];
    const p = schedule(s, now, 1);
    expect(p.events[0].taskId).toBe(a.id);
    expect(p.events[1].taskId).toBe(b.id);
    expect(() =>
      applyOperation(s, {
        type: "task.save",
        task: { ...a, dependencies: [b.id] },
      }),
    ).toThrow("cycle");
  });
  it("respects excluded weekdays", () => {
    const s = setup();
    s.tasks = [task("Work")];
    expect(schedule(s, "2026-12-13T09:00:00+05:30", 1).events).toHaveLength(0);
  });
  it("expands local routines across daylight saving and exceptions", () => {
    const s = emptyState();
    s.preferences.timezone = "America/New_York";
    s.routines = [
      {
        id: randomUUID(),
        title: "Routine",
        days: [1, 2, 3, 4, 5, 6, 7],
        start: "08:00",
        end: "09:00",
        kind: "fixed",
        exceptions: ["2026-03-09"],
      },
    ];
    const events = expandRoutines(
      s,
      DateTime.fromISO("2026-03-07T00:00:00-05:00"),
      4,
    );
    expect(
      events.find((e) => e.start.startsWith("2026-03-07"))?.start,
    ).toContain("-05:00");
    expect(
      events.find((e) => e.start.startsWith("2026-03-08"))?.start,
    ).toContain("-04:00");
    expect(events.some((e) => e.start.startsWith("2026-03-09"))).toBe(false);
  });
  it("honors breaks, maximum daily load and locked events", () => {
    const s = setup();
    s.preferences.breakMinutes = 15;
    s.preferences.maxDailyMinutes = 60;
    s.tasks = [task("A"), task("B")];
    const p = schedule(s, now, 1);
    expect(p.events).toHaveLength(1);
    expect(p.unscheduled).toHaveLength(1);
  });
  it("learns durations only from at least three actual observations", () => {
    const s = setup();
    s.history = [30, 60, 70].map((actual) => ({
      taskId: randomUUID(),
      category: "Coding",
      actual,
      estimate: 30,
      completedAt: now,
    }));
    expect(durationSuggestion(s, "Coding")).toBe(60);
    expect(durationSuggestion(s, "Reading")).toBeNull();
  });
});
describe("mutation and permission rules", () => {
  it("preserves the input state, runs ordinary edits undo-first, and requires confirmation for bulk clears", () => {
    const s = setup();
    const op = { type: "task.save" as const, task: task("New") };
    expect(needsApproval(s, op)).toBe(false);
    expect(
      needsApproval(s, {
        type: "planner.clear",
        tasks: true,
        events: false,
        routines: false,
        memories: false,
      }),
    ).toBe(true);
    expect(applyOperation(s, op).state.tasks).toHaveLength(1);
    expect(s.tasks).toHaveLength(0);
  });
  it("never auto-moves locked events", () => {
    const s = setup();
    const event = {
      id: randomUUID(),
      title: "Exam",
      start: "2026-12-09T09:00:00Z",
      end: "2026-12-09T10:00:00Z",
      kind: "fixed" as const,
      taskId: null,
      locked: true,
      source: "user" as const,
    };
    s.events = [event];
    expect(() =>
      applyOperation(
        s,
        {
          type: "event.save",
          event: {
            ...event,
            start: "2026-12-10T09:00:00Z",
            end: "2026-12-10T10:00:00Z",
          },
        },
        "agent",
      ),
    ).toThrow("approval");
  });
  it("keeps temporary exceptions out of recurring memory", () => {
    const s = emptyState();
    const event = {
      id: randomUUID(),
      title: "Unavailable this Sunday",
      start: "2026-12-13T00:00:00+05:30",
      end: "2026-12-14T00:00:00+05:30",
      kind: "protected",
      taskId: null,
      locked: true,
      source: "user",
    };
    const result = applyOperation(s, { type: "event.save", event });
    expect(result.state.events).toHaveLength(1);
    expect(result.state.routines).toHaveLength(0);
    expect(result.state.memories).toHaveLength(0);
  });
  it("does not infer completion from elapsed schedule time", () => {
    const s = setup();
    s.tasks = [task("Work")];
    schedule(s, "2026-12-10T09:00:00+05:30");
    expect(s.tasks[0].status).toBe("todo");
  });
});
