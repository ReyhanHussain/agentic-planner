import React, { useState, useEffect, useRef, useCallback } from "react";
import { createRoot } from "react-dom/client";
import { DateTime } from "luxon";
import {
  Plus,
  SlidersHorizontal,
  Sparkles,
  ChevronLeft,
  ChevronRight,
  Check,
  Search,
  Play,
  Pause,
  ArrowUp,
  LoaderCircle,
  X,
  Clock3,
  Lock,
  Trash2,
  Pencil,
  CalendarClock,
} from "lucide-react";
import {
  type Snapshot,
  type Task,
  type CalendarEvent,
  type Routine,
  type Operation,
  PreferencesSchema,
} from "../shared/domain";
import { expandRoutines } from "../shared/scheduler";
import { api, apiStream, ApiError } from "./api";
import { Logo, Modal, Field, Empty } from "./components";
import { TaskEditor, EventEditor, RoutineEditor } from "./editors";
import { Settings } from "./Settings";
import "./styles.css";

const formatTime = (iso: string, zone: string) =>
  DateTime.fromISO(iso).setZone(zone).toFormat("h:mm a");

const formatDuration = (minutes: number) =>
  minutes >= 60
    ? `${Math.round((minutes / 60) * 10) / 10}h`
    : `${minutes} min`;

const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function Auth({ done }: { done: () => void }) {
  const [mode, setMode] = useState<"login" | "register">("register");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <div className="auth-page">
      <header className="header">
        <Logo />
        <span className="muted">Calm, automatic time management.</span>
      </header>
      <main className="auth-main">
        <span className="eyebrow">TELL ORBIT WHAT YOU NEED TO DO</span>
        <h1>
          Less planning.
          <br />
          More focus.
        </h1>
        <p className="auth-intro">
          Tell Orbit your tasks, deadlines, and routines.
          <br />
          It organizes your schedule so you can focus on doing the work.
        </p>
        <form
          className="form auth-form"
          onSubmit={async (e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            setBusy(true);
            setError("");
            try {
              await api(`/auth/${mode}`, Object.fromEntries(form));
              done();
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <h2>{mode === "register" ? "Create an account" : "Welcome back"}</h2>
          {mode === "register" && (
            <Field label="Your name">
              <input
                name="name"
                autoComplete="given-name"
                placeholder="Your name"
                required
                maxLength={80}
              />
            </Field>
          )}
          <Field label="Email">
            <input
              name="email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              required
            />
          </Field>
          <Field
            label="Password"
            hint={
              mode === "register" ? "At least 10 characters." : undefined
            }
          >
            <input
              name="password"
              type="password"
              autoComplete={
                mode === "register" ? "new-password" : "current-password"
              }
              minLength={10}
              maxLength={128}
              required
            />
          </Field>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button className="primary" disabled={busy}>
            {busy
              ? "Please wait…"
              : mode === "register"
                ? "Create account"
                : "Sign in"}
          </button>
          <p className="auth-switch">
            {mode === "register" ? "Already have an account?" : "New here?"}{" "}
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setMode(mode === "register" ? "login" : "register");
                setError("");
              }}
            >
              {mode === "register" ? "Sign in" : "Create an account"}
            </button>
          </p>
        </form>
      </main>
      <footer className="auth-footer">Your tasks. Your schedule. Your pace.</footer>
    </div>
  );
}

function Onboarding({
  snapshot,
  save,
}: {
  snapshot: Snapshot;
  save: (op: Operation) => Promise<void>;
}) {
  const [prefs, set] = useState({
    ...snapshot.state.preferences,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  const [error, setError] = useState("");

  return (
    <Modal
      title={`Welcome, ${snapshot.user.name.split(" ")[0]}.`}
      close={() => {}}
    >
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await save({
              type: "preferences.save",
              preferences: PreferencesSchema.parse({
                ...prefs,
                onboarded: true,
              }),
            });
          } catch (err) {
            setError((err as Error).message);
          }
        }}
      >
        <p className="muted">
          Set your usual working hours and daily limit. Orbit automatically
          schedules tasks into your free time and works around your routines.
        </p>
        <Field label="Timezone">
          <input
            value={prefs.timezone}
            onChange={(e) => set({ ...prefs, timezone: e.target.value })}
          />
        </Field>
        <div className="form-grid">
          <Field label="Available from">
            <input
              type="time"
              value={prefs.workStart}
              onChange={(e) => set({ ...prefs, workStart: e.target.value })}
            />
          </Field>
          <Field label="Until">
            <input
              type="time"
              value={prefs.workEnd}
              onChange={(e) => set({ ...prefs, workEnd: e.target.value })}
            />
          </Field>
        </div>
        <Field label="Daily task limit (minutes)">
          <input
            type="number"
            min={15}
            max={960}
            value={prefs.maxDailyMinutes}
            onChange={(e) => set({ ...prefs, maxDailyMinutes: +e.target.value })}
          />
        </Field>
        <label className="check-label">
          <input
            type="checkbox"
            checked={prefs.autoSchedule}
            onChange={(e) => set({ ...prefs, autoSchedule: e.target.checked })}
          />
          Automatically schedule new tasks into free time
        </label>
        <p className="hint">
          Changes can be undone with one click. Optional AI assistance can be
          enabled anytime in Settings.
        </p>
        {error && <p className="error">{error}</p>}
        <button className="primary">Get started</button>
      </form>
    </Modal>
  );
}

function App() {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const snapRef = useRef<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState<"Today" | "Tasks" | "Calendar">("Today");
  const [error, setError] = useState("");
  const [toast, setToast] = useState<{
    text: string;
    actionId?: string;
    afterRevision?: number;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [command, setCommand] = useState("");
  const [reply, setReply] = useState<{
    text: string;
    actionId?: string;
    afterRevision?: number;
  } | null>(null);
  const [conversation, setConversation] = useState<
    { role: "user" | "assistant"; content: string }[]
  >([]);
  const [settings, setSettings] = useState(false);
  const [taskEditor, setTaskEditor] = useState<Task | null | undefined>();
  const [eventEditor, setEventEditor] = useState<
    CalendarEvent | null | undefined
  >();
  const [routineEditor, setRoutineEditor] = useState<
    Routine | null | undefined
  >();
  const [focus, setFocus] = useState<string | null>(null);
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("open");
  const [day, setDay] = useState(DateTime.local().toISODate()!);
  const [calendarView, setCalendarView] = useState<"Day" | "Week" | "Month">(
    "Week",
  );
  const [draggedEventId, setDraggedEventId] = useState<string | null>(null);
  const [dropTargetDay, setDropTargetDay] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const input = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      const data = await api<Snapshot>("/state");
      setSnap(data);
      snapRef.current = data;
      setError("");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setSnap(null);
        snapRef.current = null;
      } else setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const poll = setInterval(refresh, 20000);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [refresh]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey) {
        if (e.key.toLowerCase() === "k") {
          e.preventDefault();
          input.current?.focus();
        }
        if (["1", "2", "3"].includes(e.key)) {
          e.preventDefault();
          setPage(["Today", "Tasks", "Calendar"][+e.key - 1] as typeof page);
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 7000);
    return () => clearTimeout(timer);
  }, [toast]);

  async function save(op: Operation, shouldRefresh = true) {
    const current = snapRef.current;
    if (!current) return;
    const result = await api("/operations", {
      revision: current.revision,
      requestId: crypto.randomUUID(),
      operation: op,
    });
    setToast({
      text: result.label,
      actionId: result.actionId,
      afterRevision: result.revision,
    });
    if (shouldRefresh) await refresh();
  }

  async function action(fn: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await fn();
      await refresh();
    } catch (e) {
      await refresh();
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!command.trim()) return;
    const message = command;
    setBusy(true);
    setError("");
    let streamed = "";
    try {
      const result = await apiStream(
        "/agent",
        {
          message,
          context: conversation.slice(-4),
        },
        {
          onDelta: (chunk) => {
            streamed += chunk;
            setReply({ text: streamed });
          },
        },
      );
      if (result.proposalId) {
        setReply(null);
      } else {
        setReply({
          text: result.message,
          actionId: result.actionId,
          afterRevision: result.revision,
        });
      }
      setConversation(
        [
          ...conversation,
          { role: "user", content: message },
          { role: "assistant", content: result.message },
        ].slice(-4) as typeof conversation,
      );
      setCommand("");
      if (result.outcomes?.length || result.proposalId) await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    await api("/logout", {});
    setSnap(null);
    snapRef.current = null;
    setSettings(false);
    setConversation([]);
    setReply(null);
  }

  if (loading)
    return (
      <div className="loading">
        <Logo />
        <p>Loading your schedule…</p>
      </div>
    );

  if (!snap)
    return (
      <>
        <Auth done={refresh} />
        {error && (
          <div className="toast error">
            {error}
            <button onClick={refresh}>Retry</button>
          </div>
        )}
      </>
    );

  const state = snap.state;
  const zone = state.preferences.timezone;
  const today = DateTime.fromMillis(now).setZone(zone);
  const todayKey = today.toISODate()!;

  const allEvents = [
    ...state.events,
    ...expandRoutines(
      state,
      DateTime.fromISO(day, { zone }),
      calendarView === "Month" ? 42 : 8,
    ),
  ].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));

  const daily = [...state.events, ...expandRoutines(state, today, 1)]
    .filter(
      (e) => DateTime.fromISO(e.start).setZone(zone).toISODate() === todayKey,
    )
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));

  const nextEvent = daily.find(
    (e) =>
      e.kind === "task" &&
      Date.parse(e.end) > now &&
      state.tasks.some((t) => t.id === e.taskId && t.status !== "done"),
  );

  const current =
    state.tasks.find((t) => t.focusStartedAt) ||
    state.tasks.find((t) => t.id === nextEvent?.taskId) ||
    state.tasks
      .filter((t) => t.status !== "done")
      .sort((a, b) => a.priority - b.priority)[0];

  const open = state.tasks.filter((t) => t.status !== "done");
  const completed = state.tasks.filter((t) => t.status === "done");
  const focused = state.tasks.find((t) => t.id === focus);
  const unscheduled = open.filter(
    (t) =>
      !state.events.some((e) => e.taskId === t.id && Date.parse(e.end) > now),
  );
  const unscheduledIds = new Set(unscheduled.map((t) => t.id));

  // Avoid duplicate deadline banners when the task is already shown in Unscheduled.
  const visibleNotifications = snap.notifications
    .filter((n) => {
      if (n.id.startsWith("deadline:")) {
        const taskId = n.id.split(":")[1];
        return !unscheduledIds.has(taskId);
      }
      return true;
    })
    .slice(-2);

  const editEvent = (e: CalendarEvent) => {
    if (e.id.startsWith("routine:")) {
      setRoutineEditor(state.routines.find((r) => r.id === e.id.split(":")[1]));
    } else setEventEditor(e);
  };
  const showTask = (t: Task) => setTaskEditor(t);

  const moveTaskTomorrow = async (task: Task) => {
    const tomorrowStart = DateTime.fromISO(
      `${today.plus({ days: 1 }).toISODate()}T${state.preferences.workStart}`,
      { zone },
    );
    const nextTask: Task = {
      ...task,
      notBefore: tomorrowStart.toISO()!,
      ...(task.deadline &&
      task.deadlineType === "hard" &&
      DateTime.fromISO(task.deadline) <=
        tomorrowStart.plus({ minutes: task.remaining })
        ? { deadlineType: "preferred" }
        : {}),
    };
    const futureLocked = state.events.filter(
      (e) =>
        e.taskId === task.id &&
        e.locked &&
        DateTime.fromISO(e.end).toMillis() > now,
    );
    const op: Operation = futureLocked.length
      ? {
          type: "batch",
          operations: [
            ...futureLocked.map((e) => ({
              type: "event.delete" as const,
              id: e.id,
            })),
            { type: "task.save", task: nextTask },
          ],
        }
      : { type: "task.save", task: nextTask };
    await action(async () => {
      await save(op, false);
      setRescheduleOpen(false);
    });
  };

  const moveEventToDay = async (eventId: string, targetDay: string) => {
    const ev = state.events.find((x) => x.id === eventId);
    if (!ev) return;
    const origStart = DateTime.fromISO(ev.start).setZone(zone);
    const origEnd = DateTime.fromISO(ev.end).setZone(zone);
    if (origStart.toISODate() === targetDay) return;
    const durationMs = origEnd.toMillis() - origStart.toMillis();
    const targetDate = DateTime.fromISO(targetDay, { zone });
    const newStart = origStart.set({
      year: targetDate.year,
      month: targetDate.month,
      day: targetDate.day,
    });
    const newEnd = DateTime.fromMillis(newStart.toMillis() + durationMs, {
      zone,
    });
    await action(() =>
      save(
        {
          type: "event.save",
          event: {
            ...ev,
            start: newStart.toISO()!,
            end: newEnd.toISO()!,
            locked: ev.kind === "task" ? true : ev.locked,
          },
        },
        false,
      ),
    );
  };

  const nextScheduledForTask = (taskId: string) =>
    state.events
      .filter((e) => e.taskId === taskId && Date.parse(e.end) > now)
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0];

  const timeline = (events: CalendarEvent[], compact = false) => (
    <div className={`timeline ${compact ? "compact" : ""}`}>
      {events.map((e) => {
        const t = state.tasks.find((x) => x.id === e.taskId);
        const past = Date.parse(e.end) < now;
        const active = Date.parse(e.start) <= now && !past;
        const isDone = t?.status === "done" || (!t && past);
        const isProtected = e.kind !== "task" || e.locked;
        return (
          <div
            className={`timeline-row ${isDone ? "past" : ""} ${active ? "current" : ""}`}
            key={e.id}
          >
            <button
              type="button"
              className="time-label time-button"
              onClick={() => editEvent(e)}
              title="Adjust time"
            >
              {formatTime(e.start, zone)}
              <span> – {formatTime(e.end, zone)}</span>
            </button>
            <div className="timeline-axis">
              {t && t.status !== "done" ? (
                <button
                  type="button"
                  className="timeline-dot clickable"
                  aria-label={`Complete ${t.title}`}
                  disabled={busy}
                  onClick={() =>
                    action(() =>
                      save({ type: "task.complete", id: t.id }, false),
                    )
                  }
                />
              ) : (
                <span className={`timeline-dot ${isDone ? "done" : ""}`}>
                  {isDone && <Check size={10} />}
                </span>
              )}
            </div>
            <button
              type="button"
              className="timeline-title"
              onClick={() => (t ? showTask(t) : editEvent(e))}
            >
              {e.title}
            </button>
            <div className="timeline-meta">
              {active && <span className="now-pill">Now</span>}
              {isProtected && (
                <button
                  type="button"
                  className="icon-button lock-indicator"
                  aria-label="Protected commitment"
                  title={
                    e.id.startsWith("routine:")
                      ? "Weekly routine"
                      : "Protected / locked"
                  }
                  onClick={() => editEvent(e)}
                >
                  <Lock size={13} />
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );

  return (
    <>
      <header className="header">
        <a
          href="#"
          onClick={(e) => {
            e.preventDefault();
            setPage("Today");
          }}
          aria-label="Orbit Today"
        >
          <Logo />
        </a>
        <nav className="main-nav" aria-label="Main navigation">
          {(["Today", "Tasks", "Calendar"] as const).map((p) => (
            <button
              key={p}
              className={page === p ? "active" : ""}
              aria-current={page === p ? "page" : undefined}
              onClick={() => setPage(p)}
            >
              {p}
              {p === "Tasks" && open.length > 0 && (
                <span className="count">{open.length}</span>
              )}
            </button>
          ))}
        </nav>
        <div className="header-right">
          <span className="sync-status">{busy ? "Working…" : "Saved"}</span>
          <button
            className="icon-button"
            aria-label="Settings"
            onClick={() => setSettings(true)}
          >
            <SlidersHorizontal size={20} />
          </button>
          <button
            className="avatar"
            aria-label="Account and settings"
            onClick={() => setSettings(true)}
          >
            {snap.user.name
              .split(" ")
              .slice(0, 2)
              .map((w) => w[0])
              .join("")
              .toUpperCase()}
          </button>
        </div>
      </header>
      <main
        className={`workspace ${page === "Calendar" ? "calendar-workspace" : ""}`}
      >
        {page === "Today" && (
          <div className="page-heading">
            <h1>{today.toFormat("cccc, LLLL d")}</h1>
            <p>
              {open.length
                ? `${open.length} open ${open.length === 1 ? "task" : "tasks"}`
                : "All clear for today"}
            </p>
          </div>
        )}
        {page === "Tasks" && (
          <div className="page-heading heading-row">
            <div>
              <h1>Tasks</h1>
              <p>
                {open.length} open <span>·</span> {completed.length} completed
              </p>
            </div>
            <button onClick={() => setTaskEditor(null)}>
              <Plus size={16} /> Add task
            </button>
          </div>
        )}
        {page === "Calendar" && (
          <div className="page-heading heading-row">
            <div>
              <h1>Calendar</h1>
              <p>Scheduled tasks, fixed events, and weekly routines.</p>
            </div>
            <button onClick={() => setEventEditor(null)}>
              <Plus size={16} /> Add activity
            </button>
          </div>
        )}
        <form className="command-bar" onSubmit={submit}>
          <input
            ref={input}
            aria-label="Tell Orbit what you need"
            placeholder="Tell Orbit what you need to do, or ask to adjust your day…"
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            disabled={busy}
          />
          <kbd>⌘K</kbd>
          <button
            aria-label="Send to Orbit"
            className="icon-button"
            disabled={busy || !command.trim()}
          >
            {busy ? (
              <LoaderCircle className="spin" size={21} />
            ) : command.trim() ? (
              <ArrowUp size={21} />
            ) : (
              <Sparkles size={21} />
            )}
          </button>
        </form>
        {reply && (
          <div className="agent-reply" role="status">
            <Sparkles size={16} />
            <p>
              {reply.text}
              {reply.actionId &&
                reply.afterRevision === snap.revision &&
                snap.actions.some(
                  (a) => a.id === reply.actionId && !a.undone,
                ) && (
                  <button
                    className="text-button"
                    disabled={busy}
                    onClick={() =>
                      action(async () => {
                        const res = await api("/undo", { id: reply.actionId });
                        setReply({ text: res.label });
                      })
                    }
                  >
                    Undo
                  </button>
                )}
            </p>
            <button
              className="icon-button"
              aria-label="Dismiss response"
              onClick={() => {
                setReply(null);
                setConversation([]);
              }}
            >
              <X size={15} />
            </button>
          </div>
        )}
        {error && (
          <div className="error-banner" role="alert">
            <p>{error}</p>
            <button className="text-button" onClick={() => setError("")}>
              Dismiss
            </button>
          </div>
        )}
        {snap.proposals.map((p) => (
          <div className="suggestion" key={p.id}>
            <Sparkles size={17} />
            <div>
              <p>{p.label}</p>
              <small>
                {p.baseRevision === snap.revision
                  ? "Confirm this bulk or protected change"
                  : "Plans changed. Dismiss and try again."}
              </small>
            </div>
            <button
              className="primary"
              disabled={busy || p.baseRevision !== snap.revision}
              onClick={() =>
                action(async () => {
                  const res = await api(`/proposals/${p.id}/approve`, {});
                  setReply({
                    text: res.label,
                    actionId: res.actionId,
                    afterRevision: res.revision,
                  });
                })
              }
            >
              Confirm
            </button>
            <button
              className="text-button"
              disabled={busy}
              onClick={() =>
                action(async () => {
                  await api(`/proposals/${p.id}/dismiss`, {});
                  setReply({ text: "Cancelled." });
                })
              }
            >
              Cancel
            </button>
          </div>
        ))}

        {page === "Today" && (
          <>
            <section className="now-section">
              <div className="section-label">
                {current?.focusStartedAt ? "In focus" : "Up next"}
              </div>
              {current ? (
                <div className="current-task">
                  <button
                    className="task-heading"
                    onClick={() => showTask(current)}
                  >
                    {current.title}
                  </button>
                  <p className="task-meta">
                    {nextEvent && nextEvent.taskId === current.id
                      ? `${formatTime(nextEvent.start, zone)} – ${formatTime(nextEvent.end, zone)} · `
                      : ""}
                    {current.deadline
                      ? `Due ${DateTime.fromISO(current.deadline).setZone(zone).toRelativeCalendar({ base: today })} · `
                      : ""}
                    {formatDuration(current.remaining)}
                    {current.priority === 1 ? " · High priority" : ""}
                  </p>
                  <div className="button-row">
                    <button
                      className="primary"
                      disabled={busy}
                      onClick={() =>
                        action(async () => {
                          if (!current.focusStartedAt)
                            await save(
                              {
                                type: "task.focus",
                                id: current.id,
                                stop: false,
                              },
                              false,
                            );
                          setFocus(current.id);
                        })
                      }
                    >
                      {current.focusStartedAt ? "Resume focus" : "Start"}
                    </button>
                    <button
                      disabled={busy}
                      onClick={() =>
                        action(() =>
                          save({ type: "task.complete", id: current.id }, false),
                        )
                      }
                    >
                      Complete
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => showTask(current)}
                    >
                      Edit
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => setRescheduleOpen((v) => !v)}
                    >
                      <CalendarClock size={15} /> Reschedule
                    </button>
                  </div>
                  {rescheduleOpen && (
                    <div className="reschedule-bar">
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() => moveTaskTomorrow(current)}
                      >
                        Move to tomorrow
                      </button>
                      <span>·</span>
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() =>
                          action(async () => {
                            await save({ type: "schedule", days: 14 }, false);
                            setRescheduleOpen(false);
                          })
                        }
                      >
                        Find next slot
                      </button>
                      <span>·</span>
                      <button
                        className="text-button"
                        onClick={() => {
                          setRescheduleOpen(false);
                          showTask(current);
                        }}
                      >
                        Choose time…
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <Empty title="No open tasks">
                  Tell Orbit what you need to do above, or add a task directly.
                  <br />
                  <button
                    className="text-button"
                    onClick={() => setTaskEditor(null)}
                  >
                    Add a task
                  </button>
                </Empty>
              )}
            </section>

            {visibleNotifications.map((n) => {
              const checkTaskId = n.id.startsWith("check:")
                ? n.id.split(":")[1]
                : null;
              const checkTask = checkTaskId
                ? state.tasks.find(
                    (t) => t.id === checkTaskId && t.status !== "done",
                  )
                : null;
              return (
                <div className="notification" key={n.id}>
                  <Clock3 size={16} />
                  <p>{n.text}</p>
                  {checkTask && (
                    <div className="notification-actions">
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() =>
                          action(() =>
                            save(
                              { type: "task.complete", id: checkTask.id },
                              false,
                            ),
                          )
                        }
                      >
                        Complete
                      </button>
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() => moveTaskTomorrow(checkTask)}
                      >
                        Tomorrow
                      </button>
                    </div>
                  )}
                  <button
                    className="icon-button"
                    aria-label="Dismiss notification"
                    onClick={() =>
                      action(() => api("/notifications/dismiss", { id: n.id }))
                    }
                  >
                    <X size={14} />
                  </button>
                </div>
              );
            })}

            <section className="schedule-section">
              <div className="section-label section-row">
                <span>Today’s schedule</span>
                <div>
                  {!state.preferences.autoSchedule && unscheduled.length > 0 && (
                    <button
                      className="text-button"
                      disabled={busy}
                      onClick={() =>
                        action(() => save({ type: "schedule", days: 14 }, false))
                      }
                    >
                      Schedule tasks
                    </button>
                  )}
                  <button
                    className="icon-button"
                    aria-label="Add activity"
                    onClick={() => {
                      setDay(todayKey);
                      setEventEditor(null);
                    }}
                  >
                    <Plus size={17} />
                  </button>
                </div>
              </div>
              {daily.length ? (
                timeline(daily)
              ) : (
                <div className="empty-schedule">
                  <p>Nothing scheduled today.</p>
                  <span>
                    Add a task above or add an event to block out time.
                  </span>
                </div>
              )}
            </section>

            {unscheduled.length > 0 && (
              <section className="unscheduled">
                <div className="section-label">Unscheduled</div>
                {unscheduled.map((t) => {
                  const note = state.planningNotes.find(
                    (n) => n.taskId === t.id,
                  );
                  return (
                    <div className="unscheduled-row" key={t.id}>
                      <button
                        className="unscheduled-task-info"
                        onClick={() => showTask(t)}
                      >
                        <span>{t.title}</span>
                        <small>
                          {formatDuration(t.remaining)}
                          {t.deadline
                            ? ` · Due ${DateTime.fromISO(t.deadline).setZone(zone).toFormat("LLL d, h:mm a")}`
                            : ""}
                          {note ? ` · ${note.reason}` : ""}
                        </small>
                      </button>
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() => moveTaskTomorrow(t)}
                      >
                        Tomorrow
                      </button>
                    </div>
                  );
                })}
              </section>
            )}
          </>
        )}

        {page === "Tasks" && (
          <>
            <div className="list-toolbar">
              <div className="segmented">
                {["open", "done", "all"].map((f) => (
                  <button
                    key={f}
                    className={filter === f ? "selected" : ""}
                    onClick={() => setFilter(f)}
                  >
                    {f === "open"
                      ? "To do"
                      : f === "done"
                        ? "Completed"
                        : "All"}
                  </button>
                ))}
              </div>
              <div className="search">
                <Search size={16} />
                <input
                  aria-label="Search tasks"
                  placeholder="Search tasks"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </div>
            <div className="task-list">
              {state.tasks
                .filter(
                  (t) =>
                    (filter === "all" ||
                      (filter === "done"
                        ? t.status === "done"
                        : t.status !== "done")) &&
                    t.title.toLowerCase().includes(search.toLowerCase()),
                )
                .map((t) => {
                  const nextBlock =
                    t.status !== "done" ? nextScheduledForTask(t.id) : undefined;
                  return (
                    <div
                      className={`task-row ${t.status === "done" ? "completed" : ""}`}
                      key={t.id}
                    >
                      <button
                        className="complete-circle"
                        disabled={t.status === "done" || busy}
                        aria-label={`Complete ${t.title}`}
                        onClick={() =>
                          action(() =>
                            save({ type: "task.complete", id: t.id }, false),
                          )
                        }
                      >
                        {t.status === "done" && <Check size={13} />}
                      </button>
                      <button
                        className="task-list-title"
                        onClick={() => showTask(t)}
                      >
                        <strong>{t.title}</strong>
                        <small>
                          {formatDuration(
                            t.status === "done"
                              ? t.actualMinutes || t.estimate
                              : t.remaining,
                          )}
                          {nextBlock
                            ? ` · ${DateTime.fromISO(nextBlock.start).setZone(zone).toFormat("ccc h:mm a")}`
                            : t.status !== "done"
                              ? " · Unscheduled"
                              : ""}
                          {t.deadline
                            ? ` · Due ${DateTime.fromISO(t.deadline).setZone(zone).toFormat("LLL d, h:mm a")}`
                            : ""}
                        </small>
                      </button>
                      {t.priority === 1 && t.status !== "done" && (
                        <span className="priority">High</span>
                      )}
                      <button
                        className="icon-button"
                        aria-label={`Edit ${t.title}`}
                        onClick={() => showTask(t)}
                      >
                        <Pencil size={16} />
                      </button>
                      <button
                        className="icon-button"
                        aria-label={`Delete ${t.title}`}
                        disabled={busy}
                        onClick={() =>
                          action(() =>
                            save({ type: "task.delete", id: t.id }, false),
                          )
                        }
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  );
                })}
            </div>
            {!state.tasks.length && (
              <Empty title="No tasks yet">
                Add a task with a duration and optional deadline, or tell Orbit
                above.
              </Empty>
            )}
          </>
        )}

        {page === "Calendar" && (
          <>
            <div className="calendar-toolbar">
              <div className="button-row">
                <button
                  className="icon-button"
                  aria-label="Previous period"
                  onClick={() =>
                    setDay(
                      DateTime.fromISO(day)
                        .minus(
                          calendarView === "Month"
                            ? { months: 1 }
                            : calendarView === "Week"
                              ? { weeks: 1 }
                              : { days: 1 },
                        )
                        .toISODate()!,
                    )
                  }
                >
                  <ChevronLeft size={18} />
                </button>
                <button
                  className="icon-button"
                  aria-label="Next period"
                  onClick={() =>
                    setDay(
                      DateTime.fromISO(day)
                        .plus(
                          calendarView === "Month"
                            ? { months: 1 }
                            : calendarView === "Week"
                              ? { weeks: 1 }
                              : { days: 1 },
                        )
                        .toISODate()!,
                    )
                  }
                >
                  <ChevronRight size={18} />
                </button>
                <h2>{DateTime.fromISO(day).toFormat("LLLL yyyy")}</h2>
                <button
                  className="text-button"
                  onClick={() => setDay(todayKey)}
                >
                  Today
                </button>
              </div>
              <div className="segmented">
                {(["Day", "Week", "Month"] as const).map((v) => (
                  <button
                    className={calendarView === v ? "selected" : ""}
                    key={v}
                    onClick={() => setCalendarView(v)}
                  >
                    {v}
                  </button>
                ))}
              </div>
            </div>

            {calendarView === "Day" ? (
              <>
                <h3 className="calendar-date">
                  {DateTime.fromISO(day).toFormat("cccc, LLLL d")}
                </h3>
                {timeline(
                  allEvents.filter(
                    (e) =>
                      DateTime.fromISO(e.start).setZone(zone).toISODate() ===
                      day,
                  ),
                )}
                <button
                  className="text-button add-list"
                  onClick={() => setEventEditor(null)}
                >
                  <Plus size={16} /> Add activity
                </button>
              </>
            ) : (
              <div className={`calendar-grid ${calendarView.toLowerCase()}`}>
                {Array.from(
                  { length: calendarView === "Month" ? 42 : 7 },
                  (_, i) => {
                    const start = DateTime.fromISO(day, { zone })
                      .startOf(calendarView === "Month" ? "month" : "week")
                      .startOf("week");
                    const d = start.plus({ days: i });
                    const key = d.toISODate()!;
                    const events = [
                      ...state.events,
                      ...expandRoutines(state, d, 1),
                    ]
                      .filter(
                        (e) =>
                          DateTime.fromISO(e.start)
                            .setZone(zone)
                            .toISODate() === key,
                      )
                      .sort(
                        (a, b) => Date.parse(a.start) - Date.parse(b.start),
                      );
                    return (
                      <div
                        key={key}
                        className={`calendar-cell ${key === todayKey ? "is-today" : ""} ${d.month !== DateTime.fromISO(day).month ? "other-month" : ""} ${dropTargetDay === key ? "drop-target" : ""}`}
                        onDragOver={(ev) => {
                          if (!draggedEventId) return;
                          ev.preventDefault();
                          setDropTargetDay(key);
                        }}
                        onDragLeave={() => {
                          if (dropTargetDay === key) setDropTargetDay(null);
                        }}
                        onDrop={(ev) => {
                          ev.preventDefault();
                          setDropTargetDay(null);
                          if (draggedEventId) {
                            moveEventToDay(draggedEventId, key);
                            setDraggedEventId(null);
                          }
                        }}
                      >
                        <button
                          className="calendar-day"
                          onClick={() => {
                            setDay(key);
                            setCalendarView("Day");
                          }}
                        >
                          <small>{d.toFormat("ccc")}</small>
                          <span>{d.day}</span>
                        </button>
                        {events.map((e) => {
                          const t = state.tasks.find((x) => x.id === e.taskId);
                          const past = Date.parse(e.end) < now;
                          const active = Date.parse(e.start) <= now && !past;
                          const isDone = t?.status === "done" || (!t && past);
                          const isLocked = e.kind !== "task" || e.locked;
                          const isRoutine = e.id.startsWith("routine:");
                          return (
                            <button
                              key={e.id}
                              draggable={!isRoutine}
                              onDragStart={() => setDraggedEventId(e.id)}
                              onDragEnd={() => {
                                setDraggedEventId(null);
                                setDropTargetDay(null);
                              }}
                              className={`calendar-event ${e.kind} ${isDone ? "done" : ""} ${active ? "active" : ""}`}
                              onClick={() => editEvent(e)}
                            >
                              <div className="calendar-event-top">
                                <small>{formatTime(e.start, zone)}</small>
                                {isLocked && (
                                  <Lock
                                    size={11}
                                    aria-label="Protected"
                                    className="event-lock"
                                  />
                                )}
                              </div>
                              <span>{e.title}</span>
                            </button>
                          );
                        })}
                        <button
                          className="calendar-add"
                          aria-label={`Add activity on ${key}`}
                          onClick={() => {
                            setDay(key);
                            setEventEditor(null);
                          }}
                        >
                          <Plus size={14} />
                        </button>
                      </div>
                    );
                  },
                )}
              </div>
            )}

            <section className="routines-strip">
              <div className="section-label section-row">
                <span>Weekly routines</span>
                <button
                  className="text-button"
                  onClick={() => setRoutineEditor(null)}
                >
                  <Plus size={14} /> Add routine
                </button>
              </div>
              {state.routines.length > 0 ? (
                <div className="routine-chips">
                  {state.routines.map((r) => (
                    <button
                      key={r.id}
                      className="routine-chip"
                      onClick={() => setRoutineEditor(r)}
                    >
                      <Lock size={12} />
                      <strong>{r.title}</strong>
                      <span>
                        {r.days.length === 7
                          ? "Daily"
                          : r.days.map((d) => DAY_SHORT[d - 1]).join(", ")}{" "}
                        · {r.start}–{r.end}
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="hint">
                  No routines yet. Add recurring blocks like work, classes,
                  meals, or sleep.
                </p>
              )}
            </section>

            <p className="calendar-legend">
              <span>
                <Lock size={12} /> Protected / locked
              </span>
              <span>● Scheduled task</span>
              <span>{zone}</span>
            </p>
          </>
        )}
      </main>
      <footer className="footer">
        <span>
          ⌘K Ask Orbit <span>·</span> ⌘1 Today <span>·</span> ⌘2 Tasks{" "}
          <span>·</span> ⌘3 Calendar
        </span>
        <span>
          {state.preferences.autoSchedule
            ? "Auto-scheduling enabled"
            : "Manual scheduling"}
        </span>
      </footer>

      {toast && (
        <div className="toast" role="status">
          <Check size={17} />
          <span>{toast.text}</span>
          {toast.actionId &&
            toast.afterRevision === snap.revision &&
            snap.actions.some(
              (a) => a.id === toast.actionId && !a.undone,
            ) && (
              <button
                className="text-button toast-undo"
                disabled={busy}
                onClick={() =>
                  action(async () => {
                    const res = await api("/undo", { id: toast.actionId });
                    setToast({ text: res.label });
                  })
                }
              >
                Undo
              </button>
            )}
          <button
            className="icon-button"
            aria-label="Dismiss"
            onClick={() => setToast(null)}
          >
            <X size={15} />
          </button>
        </div>
      )}

      {!state.preferences.onboarded && (
        <Onboarding snapshot={snap} save={save} />
      )}
      {settings && (
        <Settings
          snapshot={snap}
          save={save}
          close={() => setSettings(false)}
          refresh={refresh}
          logout={logout}
        />
      )}
      {taskEditor !== undefined && (
        <TaskEditor
          task={taskEditor || undefined}
          state={state}
          save={save}
          close={() => setTaskEditor(undefined)}
        />
      )}
      {eventEditor !== undefined && (
        <EventEditor
          event={eventEditor || undefined}
          day={day}
          state={state}
          save={save}
          close={() => setEventEditor(undefined)}
          onSwitchToRoutine={
            eventEditor
              ? undefined
              : () => {
                  setEventEditor(undefined);
                  setRoutineEditor(null);
                }
          }
        />
      )}
      {routineEditor !== undefined && (
        <RoutineEditor
          routine={routineEditor || undefined}
          save={save}
          close={() => setRoutineEditor(undefined)}
          onSwitchToEvent={
            routineEditor
              ? undefined
              : () => {
                  setRoutineEditor(undefined);
                  setEventEditor(null);
                }
          }
        />
      )}
      {focused && (
        <div className="focus-screen">
          <header>
            <Logo />
            <button onClick={() => setFocus(null)}>Back to Today</button>
          </header>
          <div className="focus-content">
            <span className="eyebrow">IN FOCUS</span>
            <h1>{focused.title}</h1>
            <p>{focused.estimate} minute session</p>
            <div className="focus-clock">
              {Math.floor(
                (focused.actualMinutes * 60 +
                  (focused.focusStartedAt
                    ? Math.max(
                        0,
                        (now - Date.parse(focused.focusStartedAt)) / 1000,
                      )
                    : 0)) /
                  60,
              )
                .toString()
                .padStart(2, "0")}
              <span>:</span>
              {Math.floor(
                focused.focusStartedAt
                  ? Math.max(
                      0,
                      (now - Date.parse(focused.focusStartedAt)) / 1000,
                    ) % 60
                  : 0,
              )
                .toString()
                .padStart(2, "0")}
            </div>
            <div className="button-row">
              <button
                onClick={() =>
                  action(() =>
                    save(
                      {
                        type: "task.focus",
                        id: focused.id,
                        stop: !!focused.focusStartedAt,
                      },
                      false,
                    ),
                  )
                }
              >
                {focused.focusStartedAt ? (
                  <Pause size={16} />
                ) : (
                  <Play size={16} />
                )}{" "}
                {focused.focusStartedAt ? "Pause" : "Resume"}
              </button>
              <button
                className="primary"
                onClick={() =>
                  action(async () => {
                    await save(
                      { type: "task.complete", id: focused.id },
                      false,
                    );
                    setFocus(null);
                  })
                }
              >
                Complete
              </button>
            </div>
            {focused.subtasks.length > 0 && (
              <div className="focus-checklist">
                {focused.subtasks.map((s, i) => (
                  <label className="check-label" key={i}>
                    <input
                      type="checkbox"
                      checked={s.done}
                      onChange={(e) =>
                        action(() =>
                          save(
                            {
                              type: "task.save",
                              task: {
                                ...focused,
                                subtasks: focused.subtasks.map((a, j) =>
                                  j === i
                                    ? { ...a, done: e.target.checked }
                                    : a,
                                ),
                              },
                            },
                            false,
                          ),
                        )
                      }
                    />
                    {s.title}
                  </label>
                ))}
              </div>
            )}
            <Field label="Notes">
              <textarea
                defaultValue={focused.notes}
                placeholder="Keep notes here…"
                onBlur={(e) => {
                  if (e.target.value !== focused.notes)
                    action(() =>
                      save(
                        {
                          type: "task.save",
                          task: { ...focused, notes: e.target.value },
                        },
                        false,
                      ),
                    );
                }}
              />
            </Field>
          </div>
          <p className="focus-footer">One step at a time.</p>
        </div>
      )}
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
