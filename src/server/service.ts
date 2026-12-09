import { randomUUID } from "node:crypto";
import { DateTime } from "luxon";
import { Planner, Job, type PlannerDoc } from "./db";
import {
  OperationSchema,
  StateSchema,
  type Memory,
  type Operation,
  type PlannerState,
} from "../shared/domain";
import { schedule, overlaps, expandRoutines } from "../shared/scheduler";
const OPERATIONAL_MEMORY_RE =
  /\b(user\s+(?:asked|requested|wanted|tried|told)|deleted\s+(?:task|event|routine|goal)|cleared\s+(?:schedule|tasks|events|routines|goals|planner)|completed\s+task|added\s+task|approval\s+needed|pending\s+approval|cannot\s+be\s+undone|action\s+history|undo\s+(?:request|snapshot))\b/i;
export function isOperationalMemory(text: string): boolean {
  return OPERATIONAL_MEMORY_RE.test(text);
}
export function pruneMemories(
  memories: Memory[],
  nowISO = new Date().toISOString(),
  stripOperational = false,
): Memory[] {
  const nowMs = DateTime.fromISO(nowISO).toMillis();
  return memories.filter((m) => {
    if (m.expiresAt && DateTime.fromISO(m.expiresAt).toMillis() <= nowMs)
      return false;
    if (stripOperational && m.source !== "user" && isOperationalMemory(m.text))
      return false;
    return true;
  });
}
export class AppError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
const requireRecord = <T extends { id: string }>(list: T[], id: string) => {
  const value = list.find((x) => x.id === id);
  if (!value) throw new AppError(404, "This item no longer exists.");
  return value;
};
function put<T extends { id: string }>(list: T[], item: T) {
  const i = list.findIndex((x) => x.id === item.id);
  if (i < 0) list.push(item);
  else list[i] = item;
}
const SCHEDULING_TRIGGERS = new Set([
  "task.save",
  "task.complete",
  "task.delete",
  "event.save",
  "event.delete",
  "routine.save",
  "routine.delete",
  "preferences.save",
]);
type SingleOp = Exclude<Operation, { type: "batch" }>;
function applySingleOperation(
  s: PlannerState,
  op: SingleOp,
  source: string,
  now: string,
): string {
  let label = "Updated your plans.";
  switch (op.type) {
    case "task.save": {
      const old = s.tasks.find((t) => t.id === op.task.id);
      const changesPlacement = old && (old.remaining !== op.task.remaining || old.deadline !== op.task.deadline || old.notBefore !== op.task.notBefore || JSON.stringify(old.dependencies) !== JSON.stringify(op.task.dependencies));
      if (changesPlacement) {
        if (s.events.some(e => e.taskId === op.task.id && e.locked && DateTime.fromISO(e.end) > DateTime.fromISO(now)))
          throw new AppError(409, "Unlock this task’s future sessions before changing its timing constraints.");
        s.events = s.events.filter(e => e.taskId !== op.task.id || DateTime.fromISO(e.start) < DateTime.fromISO(now));
      }
      if (
        op.task.dependencies.includes(op.task.id) ||
        op.task.dependencies.some((id) => !s.tasks.some((t) => t.id === id))
      )
        throw new AppError(400, "Choose valid task dependencies.");
      put(s.tasks, op.task);
      const visiting = new Set<string>(),
        visited = new Set<string>();
      const visit = (id: string) => {
        if (visiting.has(id))
          throw new AppError(400, "Task dependencies cannot form a cycle.");
        if (visited.has(id)) return;
        visiting.add(id);
        s.tasks.find((t) => t.id === id)?.dependencies.forEach(visit);
        visiting.delete(id);
        visited.add(id);
      };
      s.tasks.forEach((t) => visit(t.id));
      s.events = s.events.map((e) =>
        e.taskId === op.task.id ? { ...e, title: op.task.title } : e,
      );
      label = old ? `Updated “${op.task.title}”.` : `Added “${op.task.title}”.`;
      break;
    }
    case "task.delete": {
      const task = requireRecord(s.tasks, op.id);
      if (s.tasks.some((t) => t.dependencies.includes(op.id)))
        throw new AppError(
          409,
          "Remove this task from its dependent tasks first.",
        );
      s.tasks = s.tasks.filter((t) => t.id !== op.id);
      s.events = s.events.filter((e) => e.taskId !== op.id);
      label = `Deleted “${task.title}”.`;
      break;
    }
    case "task.complete": {
      const t = requireRecord(s.tasks, op.id);
      if (t.status === "done")
        throw new AppError(409, "This task is already complete.");
      const elapsed = t.focusStartedAt
        ? Math.max(
            0,
            (DateTime.fromISO(now).toMillis() -
              DateTime.fromISO(t.focusStartedAt).toMillis()) /
              60000,
          )
        : 0;
      t.actualMinutes =
        op.actualMinutes ?? Math.round(t.actualMinutes + elapsed);
      t.status = "done";
      t.remaining = 0;
      t.focusStartedAt = null;
      s.history.push({
        taskId: t.id,
        category: t.category,
        estimate: t.estimate,
        actual: t.actualMinutes,
        completedAt: now,
      });
      s.history = s.history.slice(-300);
      s.events = s.events.filter(
        (e) =>
          e.taskId !== t.id ||
          DateTime.fromISO(e.start) < DateTime.fromISO(now),
      );
      label = `Completed “${t.title}”.`;
      break;
    }
    case "task.focus": {
      const t = requireRecord(s.tasks, op.id);
      if (t.status === "done")
        throw new AppError(400, "This task is already complete.");
      if (op.stop) {
        const minutes = t.focusStartedAt
          ? Math.max(
              0,
              Math.round(
                (DateTime.fromISO(now).toMillis() -
                  DateTime.fromISO(t.focusStartedAt).toMillis()) /
                  60000,
              ),
            )
          : 0;
        t.actualMinutes += minutes;
        t.remaining = Math.max(0, t.remaining - minutes);
        t.focusStartedAt = null;
        t.status = "todo";
      } else {
        if (s.tasks.some((x) => x.focusStartedAt && x.id !== t.id))
          throw new AppError(409, "Pause your current focus session first.");
        t.focusStartedAt = t.focusStartedAt || now;
        t.status = "active";
      }
      label = op.stop ? "Focus session paused." : `Started “${t.title}”.`;
      break;
    }
    case "event.save": {
      const e = op.event;
      const old = s.events.find((x) => x.id === e.id);
      if (source !== "user" && old?.locked)
        throw new AppError(403, "Fixed and protected events need approval.");
      if (e.kind === "task") {
        const t = requireRecord(s.tasks, e.taskId || "");
        if (t.status === "done")
          throw new AppError(400, "Completed tasks cannot be scheduled.");
        if (DateTime.fromISO(e.start) < DateTime.fromISO(now))
          throw new AppError(400, "Schedule tasks in the future.");
        if (
          t.deadline &&
          t.deadlineType === "hard" &&
          DateTime.fromISO(e.end) > DateTime.fromISO(t.deadline)
        )
          throw new AppError(400, "This block ends after the hard deadline.");
      }
      const conflicts = [
        ...s.events.filter((x) => x.id !== e.id),
        ...expandRoutines(
          s,
          DateTime.fromISO(e.start),
          Math.min(
            366,
            Math.ceil(
              DateTime.fromISO(e.end).diff(DateTime.fromISO(e.start), "days")
                .days,
            ) + 1,
          ),
        ),
      ].filter((x) => overlaps(x, e));
      if (
        conflicts.some((x) => x.kind !== "task" || x.locked) ||
        (e.kind === "task" && conflicts.length)
      )
        throw new AppError(409, "This time overlaps an existing commitment.");
      if (e.kind === "task") {
        const task = requireRecord(s.tasks, e.taskId!);
        const p = s.preferences;
        const start = DateTime.fromISO(e.start).setZone(p.timezone),
          end = DateTime.fromISO(e.end).setZone(p.timezone);
        const duration = end.diff(start, "minutes").minutes;
        if (
          !p.workDays.includes(start.weekday) ||
          start.toISODate() !== end.toISODate() ||
          start.toFormat("HH:mm") < p.workStart ||
          end.toFormat("HH:mm") > p.workEnd
        )
          throw new AppError(
            400,
            "This session falls outside your available working hours.",
          );
        if (task.notBefore && start < DateTime.fromISO(task.notBefore))
          throw new AppError(400, "This task cannot start that early.");
        const other = s.events.filter(
          (x) => x.id !== e.id && x.kind === "task",
        );
        const reserved = other
          .filter(
            (x) =>
              x.taskId === task.id &&
              DateTime.fromISO(x.end) > DateTime.fromISO(now),
          )
          .reduce(
            (n, x) =>
              n +
              DateTime.fromISO(x.end).diff(DateTime.fromISO(x.start), "minutes")
                .minutes,
            0,
          );
        if (duration + reserved > task.remaining)
          throw new AppError(
            400,
            "These sessions exceed the task’s remaining duration.",
          );
        if (!task.splittable && duration < task.remaining)
          throw new AppError(
            400,
            "Enable task splitting before creating a shorter session.",
          );
        const used = other
          .filter(
            (x) =>
              DateTime.fromISO(x.start).setZone(p.timezone).toISODate() ===
              start.toISODate(),
          )
          .reduce(
            (n, x) =>
              n +
              DateTime.fromISO(x.end).diff(DateTime.fromISO(x.start), "minutes")
                .minutes,
            0,
          );
        if (used + duration > p.maxDailyMinutes)
          throw new AppError(400, "This exceeds your daily work limit.");
        if (
          other.some(
            (x) =>
              start <
                DateTime.fromISO(x.end).plus({ minutes: p.breakMinutes }) &&
              end.plus({ minutes: p.breakMinutes }) > DateTime.fromISO(x.start),
          )
        )
          throw new AppError(400, "Leave your configured break between tasks.");
        for (const dependency of task.dependencies) {
          const parent = requireRecord(s.tasks, dependency);
          if (parent.status === "done") continue;
          const blocks = other.filter((x) => x.taskId === dependency);
          const allocated = blocks.reduce(
            (n, x) =>
              n +
              DateTime.fromISO(x.end).diff(DateTime.fromISO(x.start), "minutes")
                .minutes,
            0,
          );
          if (
            allocated < parent.remaining ||
            blocks.some((x) => DateTime.fromISO(x.end) > start)
          )
            throw new AppError(
              400,
              "Schedule this task after its dependencies.",
            );
        }
      }
      s.events = s.events.filter((x) => !conflicts.some((c) => c.id === x.id));
      put(s.events, { ...e, locked: e.kind === "task" ? e.locked : true });
      label = `Saved “${e.title}”${conflicts.length ? "; displaced flexible work needs replanning" : ""}.`;
      break;
    }
    case "event.delete": {
      const e = requireRecord(s.events, op.id);
      if (source !== "user" && e.locked)
        throw new AppError(403, "This event needs your approval.");
      s.events = s.events.filter((x) => x.id !== op.id);
      label = `Removed “${e.title}”.`;
      break;
    }
    case "routine.save":
      put(s.routines, op.routine);
      label = `Saved routine “${op.routine.title}”.`;
      break;
    case "routine.delete":
      requireRecord(s.routines, op.id);
      s.routines = s.routines.filter((x) => x.id !== op.id);
      label = "Removed routine.";
      break;
    case "preferences.save":
      s.preferences = op.preferences;
      label = "Updated your preferences.";
      break;
    case "memory.save":
      if (source !== "user" && isOperationalMemory(op.memory.text))
        throw new AppError(
          400,
          "Only meaningful user preferences and routines can be saved to memory.",
        );
      if (
        source !== "user" &&
        op.memory.scope === "temporary" &&
        !op.memory.expiresAt
      )
        throw new AppError(400, "Temporary memories need an expiry.");
      put(s.memories, op.memory);
      label = "Updated your personal memory.";
      break;
    case "memory.delete":
      requireRecord(s.memories, op.id);
      s.memories = s.memories.filter((x) => x.id !== op.id);
      label = "Forgot this memory.";
      break;
    case "memory.reset":
      s.memories = [];
      s.history = [];
      label = "Cleared personal memory.";
      break;
    case "planner.clear": {
      const cleared: string[] = [];
      if (op.tasks) {
        s.tasks = [];
        s.planningNotes = [];
        s.events = s.events.filter((e) => e.kind !== "task");
        cleared.push("tasks");
      }
      if (op.events) {
        s.events = [];
        cleared.push("events");
      }
      if (op.routines) {
        s.routines = [];
        cleared.push("routines");
      }
      if (op.memories) {
        s.memories = [];
        cleared.push("memories");
      }
      if (!cleared.length)
        throw new AppError(400, "Choose at least one planner section to clear.");
      label = `Cleared ${cleared.join(", ")}.`;
      break;
    }
    case "schedule": {
      const plan = schedule(s, now, op.days);
      s.events = plan.events;
      s.planningNotes = plan.unscheduled;
      label = `Scheduled the next ${op.days} days (${plan.moved} updated${plan.unscheduled.length ? `, ${plan.unscheduled.length} still need time` : ""}).`;
      break;
    }
  }
  // Changing availability removes invalid flexible placements, while fixed/locked items require explicit conflict resolution.
  if (["routine.save", "preferences.save"].includes(op.type)) {
    const begin = DateTime.fromISO(now);
    const blocks = expandRoutines(s, begin, 31);
    const conflict = s.events.find(
      (e) =>
        e.locked &&
        DateTime.fromISO(e.end) > begin &&
        blocks.some((b) => overlaps(e, b)),
    );
    if (conflict)
      throw new AppError(
        409,
        `This conflicts with locked event “${conflict.title}”. Edit that event first.`,
      );
    s.events = s.events.filter(
      (e) =>
        e.kind !== "task" ||
        e.locked ||
        DateTime.fromISO(e.start) < begin ||
        !blocks.some((b) => overlaps(e, b)),
    );
  }
  return label;
}
export function applyOperation(
  input: PlannerState,
  raw: unknown,
  source = "user",
  now = new Date().toISOString(),
): { state: PlannerState; label: string } {
  const op = OperationSchema.parse(raw),
    s = structuredClone(input);
  const ops: SingleOp[] = op.type === "batch" ? op.operations : [op];
  const labels = ops.map((item) => applySingleOperation(s, item, source, now));
  const shouldAutoSchedule =
    s.preferences.autoSchedule &&
    ops.some((o) => SCHEDULING_TRIGGERS.has(o.type)) &&
    !ops.some((o) => o.type === "schedule" || o.type === "planner.clear");
  if (shouldAutoSchedule) {
    const plan = schedule(s, now, 14);
    s.events = plan.events;
    s.planningNotes = plan.unscheduled;
  }
  s.memories = pruneMemories(s.memories, now, source !== "user");
  return { state: StateSchema.parse(s), label: labels.join(" ") };
}
export async function getPlanner(userId: string) {
  const p = (await Planner.findOne({ userId }).lean()) as PlannerDoc | null;
  if (!p) throw new AppError(404, "Planner not found.");
  const rawPrefs = (p.state?.preferences || {}) as Record<string, unknown>;
  const autoSchedule =
    typeof rawPrefs.autoSchedule === "boolean"
      ? rawPrefs.autoSchedule
      : rawPrefs.autonomy !== "assistant";
  p.state = StateSchema.parse({
    ...p.state,
    preferences: { ...rawPrefs, autoSchedule },
  });
  p.state.memories = pruneMemories(
    p.state.memories || [],
    new Date().toISOString(),
    true,
  );
  return p;
}
export function needsApproval(state: PlannerState, op: Operation): boolean {
  if (op.type === "batch") {
    const deleteCount = op.operations.filter((o) =>
      o.type.endsWith(".delete"),
    ).length;
    return (
      deleteCount >= 2 || op.operations.some((o) => needsApproval(state, o))
    );
  }
  if (
    op.type === "planner.clear" ||
    op.type === "memory.reset" ||
    op.type === "memory.delete"
  )
    return true;
  if (op.type === "event.save") {
    const old = state.events.find((x) => x.id === op.event.id);
    return !!old?.locked;
  }
  if (op.type === "event.delete")
    return state.events.some((e) => e.id === op.id && e.locked);
  return false;
}
export async function mutate(
  userId: string,
  revision: number,
  op: Operation,
  requestId: string,
  source = "user",
) {
  const p = await getPlanner(userId);
  if (p.requestIds.includes(requestId))
    return { label: "This change was already saved.", revision: p.revision };
  if (p.revision !== revision)
    throw new AppError(
      409,
      "Your plans changed in another window. Refresh and try again.",
    );
  if (source === "agent" && needsApproval(p.state, op)) {
    const preview = applyOperation(p.state, op, "user");
    const proposal = {
      id: randomUUID(),
      label: preview.label,
      baseRevision: revision,
      createdAt: new Date().toISOString(),
      operation: op,
    };
    const result = await Planner.updateOne(
      { userId, revision },
      {
        $push: {
          proposals: { $each: [proposal], $slice: -20 },
          requestIds: { $each: [requestId], $slice: -100 },
        },
      },
    );
    if (!result.modifiedCount)
      throw new AppError(409, "Your plans changed. Try again.");
    return {
      label: `Approval needed: ${preview.label}`,
      proposal: {
        id: proposal.id,
        label: preview.label,
        baseRevision: revision,
      },
      proposalId: proposal.id,
      revision,
    };
  }
  const next = applyOperation(p.state, op, source);
  const nextRevision = revision + 1;
  const action = {
    id: randomUUID(),
    label: next.label,
    at: new Date().toISOString(),
    afterRevision: nextRevision,
    source,
    before: p.state,
  };
  // Memory deletion must not survive inside undo snapshots or pending proposals.
  const isMemoryClear = (o: Operation) =>
    o.type === "memory.delete" ||
    o.type === "memory.reset" ||
    (o.type === "planner.clear" && o.memories);
  const forget =
    isMemoryClear(op) ||
    (op.type === "batch" && op.operations.some((o) => isMemoryClear(o)));
  if (Buffer.byteLength(JSON.stringify(next.state)) > 1000000)
    throw new AppError(
      400,
      "Your planner has reached its storage limit. Export and remove older records first.",
    );
  const openIds = new Set(
    next.state.tasks.filter((t) => t.status !== "done").map((t) => t.id),
  );
  const unscheduledIds = new Set(
    next.state.planningNotes.map((n) => n.taskId),
  );
  const nextNotifications = (p.notifications || []).filter((n) => {
    if (n.id.startsWith("deadline:")) {
      const taskId = n.id.split(":")[1];
      return openIds.has(taskId) && unscheduledIds.has(taskId);
    }
    if (n.id.startsWith("check:")) {
      const taskId = n.id.split(":")[1];
      return openIds.has(taskId);
    }
    return true;
  });
  const changes: any = {
    $set: { state: next.state, notifications: nextNotifications },
    $inc: { revision: 1 },
    $push: {
      requestIds: { $each: [requestId], $slice: -100 },
      actions: { $each: [action], $slice: -8 },
    },
  };
  if (forget) {
    changes.$set.actions = [];
    changes.$set.proposals = [];
    delete changes.$push.actions;
  }
  const result = await Planner.updateOne({ userId, revision }, changes);
  if (!result.modifiedCount)
    throw new AppError(409, "Your plans changed. Refresh and try again.");
  await Job.updateOne(
    { userId },
    {
      $set: { runAt: new Date(Date.now() + 3000) },
      $setOnInsert: { lockedUntil: new Date(0) },
    },
    { upsert: true },
  );
  return { label: next.label, revision: nextRevision, actionId: action.id };
}
export async function undo(userId: string, actionId: string) {
  const p = await getPlanner(userId);
  const action = p.actions.find((a) => a.id === actionId);
  if (!action || action.undone || action.afterRevision !== p.revision)
    throw new AppError(
      409,
      "Later changes depend on this action. Undo is no longer safe.",
    );
  const result = await Planner.updateOne(
    { userId, revision: p.revision },
    {
      $set: {
        state: action.before,
        "actions.$[a].undone": true,
        proposals: [],
      },
      $inc: { revision: 1 },
    },
    { arrayFilters: [{ "a.id": actionId }] },
  );
  if (!result.modifiedCount)
    throw new AppError(409, "Your plans changed. Refresh first.");
  return { label: `Undid: ${action.label}`, revision: p.revision + 1 };
}
