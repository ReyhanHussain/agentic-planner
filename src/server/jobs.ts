import { randomUUID } from "node:crypto";
import { DateTime } from "luxon";
import { Job, Planner } from "./db";
import { getPlanner, mutate } from "./service";
import { schedule } from "../shared/scheduler";
export async function runJobs() {
  const now = new Date();
  const job = await Job.findOneAndUpdate(
    { runAt: { $lte: now }, lockedUntil: { $lte: now } },
    { $set: { lockedUntil: new Date(Date.now() + 60000) } },
    { new: true },
  );
  if (!job) return;
  try {
    const p = await getPlanner(job.userId);
    const plan = schedule(p.state);
    const notes: { id: string; text: string; at: string }[] = [];
    const date = DateTime.now()
      .setZone(p.state.preferences.timezone)
      .toISODate();
    for (const problem of plan.unscheduled) {
      const task = p.state.tasks.find((t) => t.id === problem.taskId);
      if (task?.deadline)
        notes.push({
          id: `deadline:${task.id}:${date}`,
          text: `“${task.title}” needs ${problem.minutes} more minutes. ${problem.reason}`,
          at: now.toISOString(),
        });
    }
    for (const task of p.state.tasks.filter(
      (t) => t.status !== "done" && !t.focusStartedAt,
    )) {
      if (
        p.state.events.some(
          (e) => e.taskId === task.id && new Date(e.end) < now,
        )
      )
        notes.push({
          id: `check:${task.id}:${date}`,
          text: `Did you finish “${task.title}”? Its scheduled time has ended.`,
          at: now.toISOString(),
        });
    }
    const activeIds = new Set(notes.map((n) => n.id));
    const prunedNotifications = p.notifications.filter(
      (n) =>
        (!n.id.startsWith("deadline:") && !n.id.startsWith("check:")) ||
        activeIds.has(n.id),
    );
    const fresh = notes.filter(
      (n) => !prunedNotifications.some((x) => x.id === n.id),
    );
    const nextNotifications = [...prunedNotifications, ...fresh].slice(-40);
    if (
      fresh.length ||
      nextNotifications.length !== p.notifications.length
    ) {
      await Planner.updateOne(
        { userId: p.userId },
        { $set: { notifications: nextNotifications } },
      );
    }
    // Never infer completion from a clock. Only auto-schedule when enabled and idle so fresh Undo actions remain valid.
    const latestActionAt = p.actions.at(-1)?.at
      ? Date.parse(p.actions.at(-1)!.at)
      : 0;
    const idleForUndo = !latestActionAt || Date.now() - latestActionAt > 5 * 60000;
    if (
      p.state.preferences.autoSchedule &&
      idleForUndo &&
      plan.moved > 0 &&
      !p.proposals.some(
        (x) => x.baseRevision === p.revision && x.operation.type === "schedule",
      )
    )
      await mutate(
        p.userId,
        p.revision,
        { type: "schedule", days: 14 },
        `job:${p.revision}`,
        "agent",
      );
    await Job.updateOne(
      { _id: job._id },
      {
        $set: {
          runAt: new Date(Date.now() + 15 * 60000),
          lockedUntil: new Date(0),
          attempts: 0,
          lastError: "",
        },
      },
    );
  } catch (error) {
    await Job.updateOne(
      { _id: job._id },
      {
        $set: {
          runAt: new Date(Date.now() + Math.min(60, 2 ** job.attempts) * 60000),
          lockedUntil: new Date(0),
          lastError: error instanceof Error ? error.message : "Job failed",
        },
        $inc: { attempts: 1 },
      },
    );
  }
}
export function startWorker() {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await runJobs();
    } catch {
      console.error("Background job check failed; will retry.");
    } finally {
      running = false;
    }
  }, 10000);
  timer.unref();
  return () => clearInterval(timer);
}
