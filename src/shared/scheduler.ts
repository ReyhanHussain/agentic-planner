import { DateTime } from "luxon";
import type { PlannerState, CalendarEvent, Task } from "./domain";
const ms = (s: string) => DateTime.fromISO(s, { setZone: true }).toMillis();
export const overlaps = (
  a: { start: string; end: string },
  b: { start: string; end: string },
) => ms(a.start) < ms(b.end) && ms(b.start) < ms(a.end);
export function expandRoutines(
  state: PlannerState,
  start: DateTime,
  days: number,
): CalendarEvent[] {
  const out: CalendarEvent[] = [];
  const zone = state.preferences.timezone;
  for (let i = -1; i < days; i++) {
    const day = start.setZone(zone).startOf("day").plus({ days: i });
    for (const r of state.routines) {
      if (
        !r.days.includes(day.weekday) ||
        r.exceptions.includes(day.toISODate()!)
      )
        continue;
      const begin = DateTime.fromISO(`${day.toISODate()}T${r.start}`, { zone });
      let end = DateTime.fromISO(`${day.toISODate()}T${r.end}`, { zone });
      if (end <= begin) end = end.plus({ days: 1 });
      out.push({
        id: `routine:${r.id}:${day.toISODate()}`,
        title: r.title,
        start: begin.toISO()!,
        end: end.toISO()!,
        kind: r.kind,
        locked: true,
        taskId: null,
        source: "user",
      });
    }
  }
  return out;
}
export type ScheduleResult = {
  events: CalendarEvent[];
  unscheduled: { taskId: string; minutes: number; reason: string }[];
  moved: number;
};
export function schedule(
  state: PlannerState,
  nowISO = new Date().toISOString(),
  days = 14,
): ScheduleResult {
  const now = DateTime.fromISO(nowISO).setZone(state.preferences.timezone);
  const p = state.preferences;
  const until = now.startOf("day").plus({ days });
  const original = state.events;
  const retained = original.filter(
    (e) =>
      e.kind !== "task" ||
      e.locked ||
      ms(e.start) < now.toMillis() ||
      ms(e.start) >= until.toMillis(),
  );
  const busy = [...retained, ...expandRoutines(state, now, days)];
  const result = [...retained];
  const completed = new Map<string, number>();
  state.tasks
    .filter((t) => t.status === "done")
    .forEach((t) => completed.set(t.id, now.toMillis()));
  const workUsed = new Map<string, number>();
  for (const e of retained.filter((e) => e.kind === "task")) {
    const d = DateTime.fromISO(e.start).setZone(p.timezone).toISODate()!;
    workUsed.set(d, (workUsed.get(d) || 0) + (ms(e.end) - ms(e.start)) / 60000);
  }
  const unscheduled: ScheduleResult["unscheduled"] = [];
  const pending = state.tasks
    .filter((t) => t.status !== "done")
    .sort(
      (a, b) =>
        (a.deadline ? ms(a.deadline) : Infinity) -
          (b.deadline ? ms(b.deadline) : Infinity) ||
        a.priority - b.priority ||
        a.createdAt.localeCompare(b.createdAt),
    );
  const ready = (t: Task) => t.dependencies.every((id) => completed.has(id));
  function fits(start: number, end: number, t: Task) {
    const d = DateTime.fromMillis(start).setZone(p.timezone);
    const endD = DateTime.fromMillis(end).setZone(p.timezone);
    const key = d.toISODate()!;
    return (
      start >= now.toMillis() &&
      end <= until.toMillis() &&
      p.workDays.includes(d.weekday) &&
      d.toFormat("HH:mm") >= p.workStart &&
      endD.toISODate() === key &&
      endD.toFormat("HH:mm") <= p.workEnd &&
      (!t.deadline ||
        t.deadlineType === "preferred" ||
        end <= ms(t.deadline)) &&
      (!t.notBefore || start >= ms(t.notBefore)) &&
      t.dependencies.every((id) => start >= (completed.get(id) || Infinity)) &&
      (workUsed.get(key) || 0) + (end - start) / 60000 <= p.maxDailyMinutes &&
      !busy.some(
        (b) =>
          start <
            ms(b.end) + (b.kind === "task" ? p.breakMinutes * 60000 : 0) &&
          end + (b.kind === "task" ? p.breakMinutes * 60000 : 0) > ms(b.start),
      )
    );
  }
  function add(t: Task, start: number, end: number, eventId?: string) {
    const event: CalendarEvent = {
      id: eventId || crypto.randomUUID(),
      title: t.title,
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
      kind: "task",
      taskId: t.id,
      locked: false,
      source: "scheduler",
    };
    result.push(event);
    busy.push(event);
    const key = DateTime.fromMillis(start).setZone(p.timezone).toISODate()!;
    workUsed.set(key, (workUsed.get(key) || 0) + (end - start) / 60000);
  }
  while (pending.length) {
    const idx = pending.findIndex(ready);
    if (idx < 0) {
      for (const t of pending)
        unscheduled.push({
          taskId: t.id,
          minutes: t.remaining,
          reason:
            "A dependency is incomplete, missing, cyclic or could not be scheduled.",
        });
      break;
    }
    const t = pending.splice(idx, 1)[0];
    const reserved = retained.filter(
      (e) => e.taskId === t.id && ms(e.end) > now.toMillis(),
    );
    let remaining = Math.max(
      0,
      t.remaining -
        reserved.reduce(
          (n, e) =>
            n + (ms(e.end) - Math.max(ms(e.start), now.toMillis())) / 60000,
          0,
        ),
    );
    for (const old of original.filter(
      (e) => e.taskId === t.id && !retained.includes(e),
    )) {
      const duration = (ms(old.end) - ms(old.start)) / 60000;
      if (duration <= remaining && fits(ms(old.start), ms(old.end), t)) {
        add(t, ms(old.start), ms(old.end), old.id);
        remaining -= duration;
      }
    }
    for (let day = 0; day < days && remaining > 0; day++) {
      const d = now.startOf("day").plus({ days: day });
      if (!p.workDays.includes(d.weekday)) continue;
      const from = DateTime.fromISO(`${d.toISODate()}T${p.workStart}`, {
        zone: p.timezone,
      });
      const to = DateTime.fromISO(`${d.toISODate()}T${p.workEnd}`, {
        zone: p.timezone,
      });
      let cursor =
        Math.ceil(
          Math.max(
            from.toMillis(),
            now.toMillis(),
            t.notBefore ? ms(t.notBefore) : 0,
            ...t.dependencies.map((id) => completed.get(id) || 0),
          ) / 300000,
        ) * 300000;
      while (cursor < to.toMillis() && remaining > 0) {
        let duration = t.splittable ? Math.min(remaining, 60) : remaining;
        while (
          duration >= Math.min(15, remaining) &&
          !fits(cursor, cursor + duration * 60000, t)
        ) {
          if (!t.splittable) {
            duration = 0;
            break;
          }
          duration -= 5;
        }
        if (duration > 0 && fits(cursor, cursor + duration * 60000, t)) {
          add(t, cursor, cursor + duration * 60000);
          remaining -= duration;
          cursor += (duration + p.breakMinutes) * 60000;
        } else cursor += 300000;
      }
    }
    if (remaining > 0)
      unscheduled.push({
        taskId: t.id,
        minutes: Math.ceil(remaining),
        reason:
          t.deadlineType === "hard" && t.deadline
            ? "No placement found before the hard deadline within your availability."
            : "No placement found in this planning horizon. Extend availability or split the task.",
      });
    else
      completed.set(
        t.id,
        Math.max(
          now.toMillis(),
          ...result.filter((e) => e.taskId === t.id).map((e) => ms(e.end)),
        ),
      );
  }
  const moved = result.filter(
    (e) =>
      e.kind === "task" &&
      !original.some(
        (o) =>
          o.id === e.id &&
          ms(o.start) === ms(e.start) &&
          ms(o.end) === ms(e.end),
      ),
  ).length;
  return {
    events: result.sort((a, b) => ms(a.start) - ms(b.start)),
    unscheduled,
    moved,
  };
}
export function durationSuggestion(
  state: PlannerState,
  category: string,
): number | null {
  const samples = state.history
    .filter((h) => h.category === category && h.actual > 0)
    .map((h) => h.actual)
    .sort((a, b) => a - b);
  if (samples.length < 3) return null;
  return Math.ceil(samples[Math.floor(samples.length / 2)] / 5) * 5;
}
