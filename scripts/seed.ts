import "dotenv/config";
import mongoose from "mongoose";
import { DateTime } from "luxon";
import { randomUUID } from "node:crypto";
import { connect, User, Planner, Job } from "../src/server/db";
import { hashPassword } from "../src/server/app";
import { emptyState, TaskSchema } from "../src/shared/domain";
if (!process.env.MONGODB_URI)
  throw new Error("Set MONGODB_URI to the database you want to seed.");
if (!process.env.DEMO_PASSWORD || process.env.DEMO_PASSWORD.length < 10)
  throw new Error("Set DEMO_PASSWORD (at least 10 characters).");
await connect(process.env.MONGODB_URI);
const email = "demo@orbit.local";
if (await User.exists({ email }))
  throw new Error("Demo account already exists. No data was changed.");
const user = await User.create({
  email,
  name: "Alex Reed",
  passwordHash: await hashPassword(process.env.DEMO_PASSWORD),
});
const state = emptyState();
state.preferences = {
  ...state.preferences,
  workStart: "18:00",
  workEnd: "23:00",
  onboarded: true,
};
const date = DateTime.now().setZone(state.preferences.timezone).startOf("day");
state.routines = [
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
    title: "Personal time",
    days: [1, 2, 3, 4, 5],
    start: "17:00",
    end: "18:00",
    kind: "protected",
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
  {
    id: randomUUID(),
    title: "Evening wind-down",
    days: [1, 2, 3, 4, 5, 6, 7],
    start: "21:30",
    end: "23:00",
    kind: "protected",
    exceptions: [],
  },
];
for (const [title, category, start, minutes] of [
  ["Complete DBMS assignment", "Academic", 18, 60],
  ["Practice TypeScript", "Learning", 19, 60],
  ["Solve DSA problems", "Learning", 21, 30],
] as const) {
  const t = TaskSchema.parse({
    id: randomUUID(),
    title,
    category,
    estimate: minutes,
    remaining: minutes,
    createdAt: date.toISO(),
    deadline: title.includes("DBMS")
      ? date.plus({ days: 1 }).endOf("day").toISO()
      : null,
  });
  state.tasks.push(t);
  state.events.push({
    id: randomUUID(),
    title,
    start: date.plus({ hours: start }).toISO()!,
    end: date.plus({ hours: start, minutes }).toISO()!,
    kind: "task",
    taskId: t.id,
    locked: false,
    source: "scheduler",
  });
}
state.tasks.push(
  TaskSchema.parse({
    id: randomUUID(),
    title: "React practice",
    category: "Learning",
    createdAt: date.toISO(),
    estimate: 60,
    remaining: 60,
    notBefore: date.plus({ days: 1 }).toISO(),
  }),
);
state.memories = [
  {
    id: randomUUID(),
    text: "I prefer practical exercises and manageable evening workloads.",
    source: "user",
    confirmed: true,
    scope: "permanent",
    expiresAt: null,
    updatedAt: date.toISO()!,
  },
];
await Planner.create({ userId: user.id, state });
await Job.create({ userId: user.id, runAt: new Date(Date.now() + 3600000) });
console.log(
  "Synthetic demonstration account created: demo@orbit.local. No existing accounts were modified.",
);
await mongoose.disconnect();
process.exit(0);
