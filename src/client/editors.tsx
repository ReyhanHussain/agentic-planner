import { useState } from "react";
import { DateTime } from "luxon";
import { Plus, Trash2 } from "lucide-react";
import {
  TaskSchema,
  EventSchema,
  RoutineSchema,
  type Task,
  type CalendarEvent,
  type Routine,
  type PlannerState,
  type Operation,
} from "../shared/domain";
import { durationSuggestion } from "../shared/scheduler";
import { Modal, Field } from "./components";

export type Save = (op: Operation) => Promise<void>;

const local = (s: string | null, zone: string) =>
  s ? DateTime.fromISO(s).setZone(zone).toFormat("yyyy-MM-dd'T'HH:mm") : "";

function inferCategory(title: string): string {
  const lower = title.toLowerCase();
  if (
    /\b(exam|homework|assignment|lecture|quiz|thesis|course|semester|syllabus|college|class)\b/.test(
      lower,
    )
  )
    return "Academic";
  if (
    /\b(learn|study|practice|dsa|leetcode|react|typescript|rust|python|read|tutorial|book)\b/.test(
      lower,
    )
  )
    return "Learning";
  if (
    /\b(meeting|report|project|deploy|email|client|review|presentation|slides|pr|bug|sprint|standup|deck)\b/.test(
      lower,
    )
  )
    return "Work";
  return "Personal";
}

export function TaskEditor({
  task,
  state,
  save,
  close,
}: {
  task?: Task;
  state: PlannerState;
  save: Save;
  close: () => void;
}) {
  const [draft, set] = useState<Task>(
    task ||
      TaskSchema.parse({
        id: crypto.randomUUID(),
        title: "Untitled task",
        createdAt: new Date().toISOString(),
      }),
  );
  const [title, setTitle] = useState(task?.title || "");
  const [categoryEdited, setCategoryEdited] = useState(!!task);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [subtask, setSubtask] = useState("");
  const zone = state.preferences.timezone;
  const activeCategory = categoryEdited
    ? draft.category
    : inferCategory(title);
  const suggestion = !task ? durationSuggestion(state, activeCategory) : null;
  const patch = (p: Partial<Task>) => set({ ...draft, ...p });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await save({
        type: "task.save",
        task: TaskSchema.parse({
          ...draft,
          title,
          category: activeCategory,
        }),
      });
      close();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={task ? "Edit task" : "New task"} close={close}>
      <form onSubmit={submit} className="form">
        <Field label="Task">
          <input
            autoFocus
            required
            value={title}
            placeholder="What do you need to do?"
            onChange={(e) => setTitle(e.target.value)}
            maxLength={180}
          />
        </Field>
        <div className="form-grid">
          <Field label="Estimated minutes">
            <input
              type="number"
              min="5"
              max="14400"
              value={draft.estimate}
              onChange={(e) => {
                const val = +e.target.value;
                patch({
                  estimate: val,
                  ...(!task || draft.remaining === draft.estimate
                    ? { remaining: val }
                    : {}),
                });
              }}
            />
          </Field>
          <Field label="Priority">
            <select
              value={draft.priority}
              onChange={(e) => patch({ priority: +e.target.value })}
            >
              <option value="1">High</option>
              <option value="2">Normal</option>
              <option value="3">Low</option>
            </select>
          </Field>
        </div>
        {suggestion && suggestion !== draft.estimate && (
          <p className="hint">
            Similar {activeCategory.toLowerCase()} tasks take ~{suggestion} min.{" "}
            <button
              type="button"
              className="text-button"
              onClick={() =>
                patch({ estimate: suggestion, remaining: suggestion })
              }
            >
              Use {suggestion} min
            </button>
          </p>
        )}
        <Field label="Deadline" hint={`Optional · ${zone}`}>
          <input
            type="datetime-local"
            value={local(draft.deadline, zone)}
            onChange={(e) =>
              patch({
                deadline: e.target.value
                  ? DateTime.fromISO(e.target.value, { zone }).toISO()
                  : null,
              })
            }
          />
        </Field>
        <details>
          <summary>More options</summary>
          <div className="details-content">
            {task && (
              <Field label="Remaining minutes">
                <input
                  type="number"
                  min="0"
                  max="14400"
                  value={draft.remaining}
                  onChange={(e) => patch({ remaining: +e.target.value })}
                />
              </Field>
            )}
            <div className="form-grid">
              <Field label="Category">
                <input
                  value={activeCategory}
                  onChange={(e) => {
                    setCategoryEdited(true);
                    patch({ category: e.target.value });
                  }}
                  list="categories"
                />
                <datalist id="categories">
                  <option>Personal</option>
                  <option>Academic</option>
                  <option>Work</option>
                  <option>Learning</option>
                </datalist>
              </Field>
              <Field label="Deadline flexibility">
                <select
                  value={draft.deadlineType}
                  onChange={(e) =>
                    patch({
                      deadlineType: e.target.value as Task["deadlineType"],
                    })
                  }
                >
                  <option value="hard">Must finish by then</option>
                  <option value="preferred">Target date (flexible)</option>
                </select>
              </Field>
            </div>
            <Field label="Start no earlier than">
              <input
                type="datetime-local"
                value={local(draft.notBefore, zone)}
                onChange={(e) =>
                  patch({
                    notBefore: e.target.value
                      ? DateTime.fromISO(e.target.value, { zone }).toISO()
                      : null,
                  })
                }
              />
            </Field>
            <label className="check-label">
              <input
                type="checkbox"
                checked={draft.splittable}
                onChange={(e) => patch({ splittable: e.target.checked })}
              />{" "}
              Split into smaller work sessions
            </label>
            <Field label="Description">
              <textarea
                value={draft.description}
                onChange={(e) => patch({ description: e.target.value })}
                placeholder="Optional details"
                rows={2}
              />
            </Field>
            {draft.subtasks.map((s, i) => (
              <label className="check-label" key={i}>
                <input
                  type="checkbox"
                  checked={s.done}
                  onChange={(e) =>
                    patch({
                      subtasks: draft.subtasks.map((a, j) =>
                        j === i ? { ...a, done: e.target.checked } : a,
                      ),
                    })
                  }
                />
                {s.title}
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Remove ${s.title}`}
                  onClick={() =>
                    patch({
                      subtasks: draft.subtasks.filter((_, j) => j !== i),
                    })
                  }
                >
                  <Trash2 size={14} />
                </button>
              </label>
            ))}
            <div className="inline-input">
              <input
                value={subtask}
                onChange={(e) => setSubtask(e.target.value)}
                placeholder="Add a checklist item"
              />
              <button
                type="button"
                aria-label="Add checklist item"
                onClick={() => {
                  if (subtask.trim()) {
                    patch({
                      subtasks: [
                        ...draft.subtasks,
                        { title: subtask.trim(), done: false },
                      ],
                    });
                    setSubtask("");
                  }
                }}
              >
                <Plus size={16} />
              </button>
            </div>
            {state.tasks.some((t) => t.id !== draft.id && t.status !== "done") && (
              <Field label="Depends on">
                <select
                  multiple
                  value={draft.dependencies}
                  onChange={(e) =>
                    patch({
                      dependencies: Array.from(e.target.selectedOptions).map(
                        (o) => o.value,
                      ),
                    })
                  }
                >
                  {state.tasks
                    .filter((t) => t.id !== draft.id && t.status !== "done")
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                      </option>
                    ))}
                </select>
              </Field>
            )}
            <Field label="Notes">
              <textarea
                rows={2}
                value={draft.notes}
                onChange={(e) => patch({ notes: e.target.value })}
              />
            </Field>
          </div>
        </details>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          {task && (
            <button
              type="button"
              className="danger text-button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await save({ type: "task.delete", id: task.id });
                  close();
                } catch (err) {
                  setError((err as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Delete task
            </button>
          )}
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            {busy ? "Saving…" : "Save task"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function EventEditor({
  event,
  day,
  state,
  save,
  close,
  onSwitchToRoutine,
}: {
  event?: CalendarEvent;
  day: string;
  state: PlannerState;
  save: Save;
  close: () => void;
  onSwitchToRoutine?: () => void;
}) {
  const zone = state.preferences.timezone;
  const [draft, set] = useState<CalendarEvent>(
    event || {
      id: crypto.randomUUID(),
      title: "",
      start: DateTime.fromISO(day + "T09:00", { zone }).toISO()!,
      end: DateTime.fromISO(day + "T10:00", { zone }).toISO()!,
      kind: "fixed",
      locked: true,
      source: "user",
      taskId: null,
    },
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const patch = (p: Partial<CalendarEvent>) => set({ ...draft, ...p });

  return (
    <Modal title={event ? "Edit event" : "New activity"} close={close}>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            await save({ type: "event.save", event: EventSchema.parse(draft) });
            close();
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {!event && onSwitchToRoutine && (
          <div className="segmented" role="tablist" aria-label="Activity frequency">
            <button type="button" role="tab" aria-selected="true" className="selected">
              One-time
            </button>
            <button
              type="button"
              role="tab"
              aria-selected="false"
              onClick={onSwitchToRoutine}
            >
              Weekly routine
            </button>
          </div>
        )}
        <Field label="Title">
          <input
            autoFocus
            required
            placeholder="Meeting, dinner, class…"
            value={draft.title}
            onChange={(e) => patch({ title: e.target.value })}
          />
        </Field>
        <div className="form-grid">
          <Field label="Starts">
            <input
              required
              type="datetime-local"
              value={local(draft.start, zone)}
              onChange={(e) =>
                patch({
                  start:
                    DateTime.fromISO(e.target.value, { zone }).toISO() || "",
                })
              }
            />
          </Field>
          <Field label="Ends">
            <input
              required
              type="datetime-local"
              value={local(draft.end, zone)}
              onChange={(e) =>
                patch({
                  end: DateTime.fromISO(e.target.value, { zone }).toISO() || "",
                })
              }
            />
          </Field>
        </div>
        <Field label="Kind">
          <select
            value={draft.kind}
            onChange={(e) =>
              patch({
                kind: e.target.value as CalendarEvent["kind"],
                locked: e.target.value !== "task",
                taskId: null,
              })
            }
          >
            <option value="fixed">Fixed commitment (locked)</option>
            <option value="protected">Protected personal time (locked)</option>
            <option value="task">Task session</option>
          </select>
        </Field>
        {draft.kind === "task" && (
          <Field label="Task">
            <select
              required
              value={draft.taskId || ""}
              onChange={(e) =>
                patch({
                  taskId: e.target.value,
                  title:
                    state.tasks.find((t) => t.id === e.target.value)?.title ||
                    draft.title,
                })
              }
            >
              <option value="">Choose a task</option>
              {state.tasks
                .filter((t) => t.status !== "done")
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
            </select>
          </Field>
        )}
        {draft.kind === "task" && (
          <label className="check-label">
            <input
              type="checkbox"
              checked={draft.locked}
              onChange={(e) => patch({ locked: e.target.checked })}
            />{" "}
            Lock this session to its time
          </label>
        )}
        <p className="hint">
          {zone}. Fixed and locked items are never moved automatically.
        </p>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="form-actions">
          {event && (
            <button
              type="button"
              className="text-button danger"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await save({ type: "event.delete", id: event.id });
                  close();
                } catch (err) {
                  setError((err as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Remove event
            </button>
          )}
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            {busy ? "Saving…" : "Save event"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function RoutineEditor({
  routine,
  save,
  close,
  onSwitchToEvent,
}: {
  routine?: Routine;
  save: Save;
  close: () => void;
  onSwitchToEvent?: () => void;
}) {
  const [draft, set] = useState<Routine>(
    routine || {
      id: crypto.randomUUID(),
      title: "",
      days: [1, 2, 3, 4, 5],
      start: "08:00",
      end: "17:00",
      kind: "fixed",
      exceptions: [],
    },
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [exception, setException] = useState("");

  return (
    <Modal title={routine ? "Edit routine" : "Weekly routine"} close={close}>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            await save({
              type: "routine.save",
              routine: RoutineSchema.parse(draft),
            });
            close();
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {!routine && onSwitchToEvent && (
          <div className="segmented" role="tablist" aria-label="Activity frequency">
            <button
              type="button"
              role="tab"
              aria-selected="false"
              onClick={onSwitchToEvent}
            >
              One-time
            </button>
            <button type="button" role="tab" aria-selected="true" className="selected">
              Weekly routine
            </button>
          </div>
        )}
        <Field label="Routine">
          <input
            required
            autoFocus
            value={draft.title}
            onChange={(e) => set({ ...draft, title: e.target.value })}
            placeholder="Work, classes, dinner, sleep…"
          />
        </Field>
        <div className="day-picker">
          {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => (
            <button
              aria-label={
                [
                  "Monday",
                  "Tuesday",
                  "Wednesday",
                  "Thursday",
                  "Friday",
                  "Saturday",
                  "Sunday",
                ][i]
              }
              aria-pressed={draft.days.includes(i + 1)}
              type="button"
              key={i}
              className={draft.days.includes(i + 1) ? "selected" : ""}
              onClick={() =>
                set({
                  ...draft,
                  days: draft.days.includes(i + 1)
                    ? draft.days.filter((x) => x !== i + 1)
                    : [...draft.days, i + 1],
                })
              }
            >
              {d}
            </button>
          ))}
        </div>
        <div className="form-grid">
          <Field label="From">
            <input
              type="time"
              required
              value={draft.start}
              onChange={(e) => set({ ...draft, start: e.target.value })}
            />
          </Field>
          <Field label="Until">
            <input
              type="time"
              required
              value={draft.end}
              onChange={(e) => set({ ...draft, end: e.target.value })}
            />
          </Field>
        </div>
        <Field label="Kind">
          <select
            value={draft.kind}
            onChange={(e) =>
              set({ ...draft, kind: e.target.value as Routine["kind"] })
            }
          >
            <option value="fixed">Fixed commitment</option>
            <option value="protected">Protected personal time</option>
          </select>
        </Field>
        <p className="hint">
          End times earlier than the start time continue into the next day (e.g.
          sleep 23:00–07:00).
        </p>
        <details>
          <summary>Skip dates ({draft.exceptions.length})</summary>
          <div className="details-content">
            <Field label="Skip on a date">
              <div className="inline-input">
                <input
                  type="date"
                  value={exception}
                  onChange={(e) => setException(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => {
                    if (exception) {
                      set({
                        ...draft,
                        exceptions: [
                          ...new Set([...draft.exceptions, exception]),
                        ],
                      });
                      setException("");
                    }
                  }}
                >
                  Add exception
                </button>
              </div>
            </Field>
            {draft.exceptions.map((d) => (
              <button
                type="button"
                className="text-button"
                key={d}
                onClick={() =>
                  set({
                    ...draft,
                    exceptions: draft.exceptions.filter((x) => x !== d),
                  })
                }
              >
                {d} ×
              </button>
            ))}
          </div>
        </details>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          {routine && (
            <button
              type="button"
              className="danger text-button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await save({ type: "routine.delete", id: routine.id });
                  close();
                } catch (err) {
                  setError((err as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Delete routine
            </button>
          )}
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            {busy ? "Saving…" : "Save routine"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
