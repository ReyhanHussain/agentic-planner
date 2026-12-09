import { z } from "zod";
import { DateTime } from "luxon";
export const id = z.string().uuid();
const text = z.string().trim().min(1).max(180);
const date = z
  .string()
  .refine(
    (v) => DateTime.fromISO(v, { setZone: true }).isValid,
    "Invalid ISO date",
  );
export const TaskSchema = z.object({
  id,
  title: text,
  description: z.string().max(4000).default(""),
  status: z.enum(["todo", "active", "done"]).default("todo"),
  category: z.string().max(40).default("Personal"),
  priority: z.number().int().min(1).max(3).default(2),
  estimate: z.number().int().min(5).max(14400).default(30),
  remaining: z.number().int().min(0).max(14400).default(30),
  deadline: date.nullable().default(null),
  deadlineType: z.enum(["hard", "preferred"]).default("hard"),
  notBefore: date.nullable().default(null),
  splittable: z.boolean().default(false),
  dependencies: z.array(id).max(30).default([]),
  subtasks: z
    .array(z.object({ title: text, done: z.boolean() }))
    .max(40)
    .default([]),
  createdAt: date,
  actualMinutes: z.number().min(0).max(100000).default(0),
  focusStartedAt: date.nullable().default(null),
  notes: z.string().max(8000).default(""),
});
export const EventSchema = z
  .object({
    id,
    title: text,
    start: date,
    end: date,
    kind: z.enum(["fixed", "protected", "task"]),
    taskId: id.nullable().default(null),
    locked: z.boolean().default(false),
    source: z.enum(["user", "agent", "scheduler"]).default("user"),
  })
  .refine(
    (e) => DateTime.fromISO(e.end) > DateTime.fromISO(e.start),
    "End must follow start",
  );
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const RoutineSchema = z
  .object({
    id,
    title: text,
    days: z.array(z.number().int().min(1).max(7)).min(1).max(7),
    start: time,
    end: time,
    kind: z.enum(["fixed", "protected"]).default("protected"),
    exceptions: z
      .array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
      .max(366)
      .default([]),
  })
  .refine((r) => r.start !== r.end, "Routine needs a nonzero duration");
export const PreferencesSchema = z
  .object({
    timezone: z
      .string()
      .refine((v) => DateTime.now().setZone(v).isValid, "Invalid timezone")
      .default("Asia/Kolkata"),
    workStart: time.default("09:00"),
    workEnd: time.default("21:00"),
    workDays: z
      .array(z.number().int().min(1).max(7))
      .max(7)
      .default([1, 2, 3, 4, 5, 6]),
    maxDailyMinutes: z.number().int().min(15).max(960).default(240),
    breakMinutes: z.number().int().min(0).max(60).default(10),
    autoSchedule: z.boolean().default(true),
    aiConsent: z.boolean().default(false),
    onboarded: z.boolean().default(false),
  })
  .refine(
    (p) => p.workEnd > p.workStart,
    "Work end must follow start; use routines for overnight protection",
  );
export const MemorySchema = z.object({
  id,
  text: z.string().trim().min(1).max(1000),
  source: z.enum(["user", "agent", "observation"]),
  confirmed: z.boolean(),
  scope: z.enum(["permanent", "temporary"]),
  expiresAt: date.nullable(),
  updatedAt: date,
});
export const StateSchema = z.object({
  planningNotes: z
    .array(z.object({ taskId: id, minutes: z.number(), reason: z.string() }))
    .max(500)
    .default([]),
  tasks: z.array(TaskSchema).max(500),
  events: z.array(EventSchema).max(1500),
  routines: z.array(RoutineSchema).max(80),
  memories: z.array(MemorySchema).max(100),
  preferences: PreferencesSchema,
  history: z
    .array(
      z.object({
        taskId: id,
        category: z.string(),
        estimate: z.number(),
        actual: z.number(),
        completedAt: date,
      }),
    )
    .max(300),
});
export type Task = z.infer<typeof TaskSchema>;
export type CalendarEvent = z.infer<typeof EventSchema>;
export type Routine = z.infer<typeof RoutineSchema>;
export type Preferences = z.infer<typeof PreferencesSchema>;
export type PlannerState = z.infer<typeof StateSchema>;
export type Memory = z.infer<typeof MemorySchema>;
export const emptyState = (): PlannerState => ({
  planningNotes: [],
  tasks: [],
  events: [],
  routines: [],
  memories: [],
  preferences: PreferencesSchema.parse({}),
  history: [],
});
export type Action = {
  id: string;
  label: string;
  at: string;
  afterRevision: number;
  undone?: boolean;
  source: string;
};
export type Proposal = {
  id: string;
  label: string;
  baseRevision: number;
  createdAt: string;
  operation: Operation;
};
const SingleOperationSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("task.save"), task: TaskSchema }),
  z.object({ type: z.literal("task.delete"), id }),
  z.object({
    type: z.literal("task.complete"),
    id,
    actualMinutes: z.number().min(0).max(14400).optional(),
  }),
  z.object({
    type: z.literal("task.focus"),
    id,
    stop: z.boolean().default(false),
  }),
  z.object({ type: z.literal("event.save"), event: EventSchema }),
  z.object({ type: z.literal("event.delete"), id }),
  z.object({ type: z.literal("routine.save"), routine: RoutineSchema }),
  z.object({ type: z.literal("routine.delete"), id }),
  z.object({
    type: z.literal("preferences.save"),
    preferences: PreferencesSchema,
  }),
  z.object({ type: z.literal("memory.save"), memory: MemorySchema }),
  z.object({ type: z.literal("memory.delete"), id }),
  z.object({ type: z.literal("memory.reset") }),
  z.object({
    type: z.literal("planner.clear"),
    tasks: z.boolean().default(false),
    events: z.boolean().default(false),
    routines: z.boolean().default(false),
    memories: z.boolean().default(false),
  }),
  z.object({
    type: z.literal("schedule"),
    days: z.number().int().min(1).max(30).default(14),
  }),
]);
export const OperationSchema = z.union([
  SingleOperationSchema,
  z.object({
    type: z.literal("batch"),
    operations: z.array(SingleOperationSchema).min(1).max(30),
  }),
]);
export type Operation = z.infer<typeof OperationSchema>;
export type Snapshot = {
  state: PlannerState;
  revision: number;
  actions: Action[];
  proposals: Proposal[];
  notifications: { id: string; text: string; at: string }[];
  aiConfigured: boolean;
  user: { name: string; email: string };
};
