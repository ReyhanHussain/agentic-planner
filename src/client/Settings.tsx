import { useState } from "react";
import { Pencil, Trash2, Download, LogOut, Check, X } from "lucide-react";
import { DateTime } from "luxon";
import {
  type Snapshot,
  type Preferences,
  PreferencesSchema,
} from "../shared/domain";
import { Modal, Field } from "./components";
import { type Save } from "./editors";
import { api } from "./api";

export function Settings({
  snapshot,
  save,
  close,
  refresh,
  logout,
}: {
  snapshot: Snapshot;
  save: Save;
  close: () => void;
  refresh: () => Promise<void>;
  logout: () => void;
}) {
  const [tab, setTab] = useState("Preferences");
  const [prefs, setPrefs] = useState(snapshot.state.preferences);
  const [memory, setMemory] = useState("");
  const [editingMemoryId, setEditingMemoryId] = useState<string | null>(null);
  const [editingMemoryText, setEditingMemoryText] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [deleteText, setDeleteText] = useState("");
  const patch = (p: Partial<Preferences>) => setPrefs({ ...prefs, ...p });

  const run = async (fn: () => Promise<unknown>) => {
    setError("");
    try {
      await fn();
      setNotice("Saved.");
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <Modal title="Settings" close={close} wide>
      <nav className="settings-tabs" aria-label="Settings sections">
        {["Preferences", "Memory", "Activity", "Account"].map((t) => (
          <button
            className={tab === t ? "active" : ""}
            key={t}
            onClick={() => {
              setTab(t);
              setNotice("");
              setError("");
            }}
          >
            {t}
          </button>
        ))}
      </nav>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="hint" role="status">
          {notice}
        </p>
      )}
      {tab === "Preferences" && (
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            run(() =>
              save({
                type: "preferences.save",
                preferences: PreferencesSchema.parse(prefs),
              }),
            );
          }}
        >
          <Field label="Timezone">
            <input
              value={prefs.timezone}
              onChange={(e) => patch({ timezone: e.target.value })}
              list="zones"
            />
            <datalist id="zones">
              {[
                "Asia/Kolkata",
                "Europe/London",
                "America/New_York",
                "America/Los_Angeles",
                "Asia/Tokyo",
                "Australia/Sydney",
                "UTC",
              ].map((z) => (
                <option key={z}>{z}</option>
              ))}
            </datalist>
          </Field>
          <div className="form-grid">
            <Field label="Available from">
              <input
                type="time"
                value={prefs.workStart}
                onChange={(e) => patch({ workStart: e.target.value })}
              />
            </Field>
            <Field label="Until">
              <input
                type="time"
                value={prefs.workEnd}
                onChange={(e) => patch({ workEnd: e.target.value })}
              />
            </Field>
          </div>
          <Field label="Working days">
            <div className="day-picker">
              {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d, i) => (
                <button
                  type="button"
                  key={d}
                  aria-pressed={prefs.workDays.includes(i + 1)}
                  className={prefs.workDays.includes(i + 1) ? "selected" : ""}
                  onClick={() =>
                    patch({
                      workDays: prefs.workDays.includes(i + 1)
                        ? prefs.workDays.filter((x) => x !== i + 1)
                        : [...prefs.workDays, i + 1],
                    })
                  }
                >
                  {d}
                </button>
              ))}
            </div>
          </Field>
          <div className="form-grid">
            <Field label="Daily work limit (minutes)">
              <input
                type="number"
                min="15"
                max="960"
                value={prefs.maxDailyMinutes}
                onChange={(e) => patch({ maxDailyMinutes: +e.target.value })}
              />
            </Field>
            <Field label="Break between tasks (minutes)">
              <input
                type="number"
                min="0"
                max="60"
                value={prefs.breakMinutes}
                onChange={(e) => patch({ breakMinutes: +e.target.value })}
              />
            </Field>
          </div>
          <label className="check-label">
            <input
              type="checkbox"
              checked={prefs.autoSchedule}
              onChange={(e) => patch({ autoSchedule: e.target.checked })}
            />
            Automatically schedule tasks into free time
          </label>
          <p className="hint">
            When enabled, Orbit places tasks automatically around your fixed
            events and weekly routines whenever your plans change.
          </p>
          <div className="privacy-note">
            <h3>AI assistant</h3>
            <p>
              With AI enabled, your command and relevant tasks, routines, and
              memories are processed via OpenRouter. Passwords and account
              details are never sent. Complex planning uses Particle-1 (zero
              data retention); simple requests use Liquid LFM3 (free tier may
              retain prompts for training—avoid sharing sensitive personal data).
            </p>
            <p>
              <a
                href="https://particle.ai/privacy"
                target="_blank"
                rel="noreferrer"
              >
                Particle privacy
              </a>{" "}
              ·{" "}
              <a
                href="https://www.liquid.ai/terms-conditions"
                target="_blank"
                rel="noreferrer"
              >
                Liquid terms
              </a>{" "}
              ·{" "}
              <a
                href="https://openrouter.ai/privacy"
                target="_blank"
                rel="noreferrer"
              >
                OpenRouter privacy
              </a>
            </p>
            <label className="check-label">
              <input
                type="checkbox"
                checked={prefs.aiConsent}
                onChange={(e) => patch({ aiConsent: e.target.checked })}
              />{" "}
              I’m 18 or older and agree to this processing. Enable AI.
            </label>
          </div>
          <div className="form-actions">
            <button className="primary">Save preferences</button>
          </div>
        </form>
      )}
      {tab === "Memory" && (
        <div className="settings-body">
          <p className="muted">
            Preferences and habits Orbit keeps in mind when organizing your day.
          </p>
          {snapshot.state.memories.map((m) => (
            <div className="setting-row" key={m.id}>
              {editingMemoryId === m.id ? (
                <form
                  className="inline-input"
                  style={{ flex: 1 }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!editingMemoryText.trim()) return;
                    run(async () => {
                      await save({
                        type: "memory.save",
                        memory: {
                          ...m,
                          text: editingMemoryText.trim(),
                          source: "user",
                          confirmed: true,
                          updatedAt: new Date().toISOString(),
                        },
                      });
                      setEditingMemoryId(null);
                    });
                  }}
                >
                  <input
                    autoFocus
                    value={editingMemoryText}
                    onChange={(e) => setEditingMemoryText(e.target.value)}
                    maxLength={1000}
                  />
                  <button
                    type="submit"
                    className="icon-button"
                    aria-label="Save memory"
                  >
                    <Check size={16} />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Cancel editing memory"
                    onClick={() => setEditingMemoryId(null)}
                  >
                    <X size={16} />
                  </button>
                </form>
              ) : (
                <>
                  <div>
                    <p>{m.text}</p>
                    <small>
                      {m.scope === "temporary" && m.expiresAt
                        ? `Expires ${DateTime.fromISO(m.expiresAt).toLocaleString()}`
                        : "Saved preference"}
                    </small>
                  </div>
                  <div className="button-row">
                    <button
                      aria-label="Edit memory"
                      className="icon-button"
                      onClick={() => {
                        setEditingMemoryId(m.id);
                        setEditingMemoryText(m.text);
                      }}
                    >
                      <Pencil size={16} />
                    </button>
                    <button
                      aria-label="Forget memory"
                      className="icon-button"
                      onClick={() =>
                        run(() => save({ type: "memory.delete", id: m.id }))
                      }
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </>
              )}
            </div>
          ))}
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                await save({
                  type: "memory.save",
                  memory: {
                    id: crypto.randomUUID(),
                    text: memory,
                    source: "user",
                    confirmed: true,
                    scope: "permanent",
                    expiresAt: null,
                    updatedAt: new Date().toISOString(),
                  },
                });
                setMemory("");
              });
            }}
          >
            <Field label="Add a preference">
              <textarea
                required
                maxLength={1000}
                value={memory}
                onChange={(e) => setMemory(e.target.value)}
                placeholder="e.g. Keep mornings for deep work, or never schedule study after 10 PM."
              />
            </Field>
            <button className="primary">Save memory</button>
          </form>
          {snapshot.state.memories.length > 0 && (
            <button
              className="text-button danger"
              onClick={() => {
                if (
                  confirm(
                    "Clear all saved memories? This cannot be undone.",
                  )
                )
                  run(() => save({ type: "memory.reset" }));
              }}
            >
              Clear all memories
            </button>
          )}
        </div>
      )}
      {tab === "Activity" && (
        <div className="settings-body">
          <p className="muted">
            Recent changes. You can undo your latest change directly.
          </p>
          {[...snapshot.actions].reverse().map((a) => (
            <div className="setting-row" key={a.id}>
              <div>
                <p>{a.label}</p>
                <small>
                  {DateTime.fromISO(a.at).toLocaleString(DateTime.DATETIME_MED)}
                  {a.undone ? " · Undone" : ""}
                </small>
              </div>
              {a.afterRevision === snapshot.revision && !a.undone && (
                <button onClick={() => run(() => api("/undo", { id: a.id }))}>
                  Undo
                </button>
              )}
            </div>
          ))}
          {!snapshot.actions.length && (
            <p className="muted">Your recent changes will appear here.</p>
          )}
        </div>
      )}
      {tab === "Account" && (
        <div className="settings-body">
          <h3>{snapshot.user.name}</h3>
          <p className="muted">{snapshot.user.email}</p>
          <div className="button-row">
            <a className="button" href="/api/export" download>
              <Download size={16} /> Export data
            </a>
            <button onClick={logout}>
              <LogOut size={16} /> Sign out
            </button>
          </div>
          <h3 className="subheading">Delete account</h3>
          <p className="muted">
            Permanently delete your tasks, schedule, memories, and account. Type
            DELETE to confirm.
          </p>
          <div className="inline-input">
            <input
              aria-label="Confirm account deletion"
              value={deleteText}
              onChange={(e) => setDeleteText(e.target.value)}
            />
            <button
              className="danger"
              disabled={deleteText !== "DELETE"}
              onClick={() =>
                run(async () => {
                  await api("/account", { confirm: "DELETE" }, "DELETE");
                  logout();
                })
              }
            >
              Delete account
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
