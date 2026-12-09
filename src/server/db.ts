import mongoose from "mongoose";
import type { PlannerState, Action, Proposal } from "../shared/domain";
const { Schema } = mongoose;
export const User = mongoose.model(
  "User",
  new Schema(
    {
      email: { type: String, required: true, unique: true },
      name: { type: String, required: true },
      passwordHash: { type: String, required: true },
    },
    { timestamps: true },
  ),
);
export interface PlannerDoc {
  userId: string;
  revision: number;
  state: PlannerState;
  actions: (Action & { before: PlannerState })[];
  proposals: Proposal[];
  notifications: { id: string; text: string; at: string }[];
  requestIds: string[];
}
const plannerSchema = new Schema<PlannerDoc>(
  {
    userId: { type: String, required: true, unique: true },
    revision: { type: Number, default: 0 },
    state: { type: Schema.Types.Mixed, required: true },
    actions: { type: Schema.Types.Mixed, default: [] },
    proposals: { type: Schema.Types.Mixed, default: [] },
    notifications: { type: Schema.Types.Mixed, default: [] },
    requestIds: { type: [String], default: [] },
  },
  { minimize: false },
);
export const Planner = mongoose.model("Planner", plannerSchema);
export const Job = mongoose.model(
  "Job",
  new Schema({
    userId: { type: String, required: true, unique: true },
    runAt: { type: Date, required: true, index: true },
    lockedUntil: { type: Date, default: new Date(0) },
    attempts: { type: Number, default: 0 },
    lastError: String,
  }),
);
export async function connect(uri: string) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  await Promise.all([User.init(), Planner.init(), Job.init()]);
}
