import { beforeAll, afterAll, describe, it, expect } from "vitest";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { connect, Planner } from "../src/server/db";
import { createApp } from "../src/server/app";
import { TaskSchema } from "../src/shared/domain";
let mongo: MongoMemoryServer;
let app: ReturnType<typeof createApp>;
let alice: ReturnType<typeof request.agent>;
let bob: ReturnType<typeof request.agent>;
const header = { "X-Orbit-Request": "1" };
beforeAll(async () => {
  mongo = await MongoMemoryServer.create({
    binary: { version: "7.0.14", downloadDir: ".orbit-data/bin" },
  });
  await connect(mongo.getUri());
  app = createApp(
    mongo.getUri(),
    "test-secret-that-has-more-than-thirty-two-characters",
  );
  alice = request.agent(app);
  bob = request.agent(app);
}, 120000);
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
describe("authenticated persistent workflows", () => {
  it("registers users and isolates their planners", async () => {
    for (const [agent, name] of [
      [alice, "alice"],
      [bob, "bob"],
    ] as const) {
      const r = await agent
        .post("/api/auth/register")
        .set(header)
        .send({
          name,
          email: `${name}@example.test`,
          password: "secure-test-password",
        });
      expect(r.status).toBe(200);
    }
    expect((await request(app).get("/api/state")).status).toBe(401);
  });
  it("creates a real task, rejects stale updates, and deduplicates retries", async () => {
    const op = {
      type: "task.save",
      task: TaskSchema.parse({
        id: randomUUID(),
        title: "My real task",
        createdAt: new Date().toISOString(),
      }),
    };
    const body = { revision: 0, requestId: randomUUID(), operation: op };
    expect(
      (await alice.post("/api/operations").set(header).send(body)).status,
    ).toBe(200);
    expect(
      (await alice.post("/api/operations").set(header).send(body)).status,
    ).toBe(200);
    expect(
      (
        await alice
          .post("/api/operations")
          .set(header)
          .send({ ...body, requestId: randomUUID() })
      ).status,
    ).toBe(409);
    expect((await alice.get("/api/state")).body.state.tasks).toHaveLength(1);
    expect((await bob.get("/api/state")).body.state.tasks).toHaveLength(0);
  });
  it("persists across logout and login", async () => {
    await alice.post("/api/logout").set(header).send({});
    expect((await alice.get("/api/state")).status).toBe(401);
    await alice
      .post("/api/auth/login")
      .set(header)
      .send({ email: "alice@example.test", password: "secure-test-password" });
    expect((await alice.get("/api/state")).body.state.tasks[0].title).toBe(
      "My real task",
    );
  });
  it("rejects unsafe undo and permits the latest action", async () => {
    const state = (await alice.get("/api/state")).body;
    const first = state.actions[0].id;
    await alice
      .post("/api/operations")
      .set(header)
      .send({
        revision: state.revision,
        requestId: randomUUID(),
        operation: { type: "schedule", days: 14 },
      });
    expect(
      (await alice.post("/api/undo").set(header).send({ id: first })).status,
    ).toBe(409);
    const latest = (await alice.get("/api/state")).body.actions.at(-1).id;
    expect(
      (await alice.post("/api/undo").set(header).send({ id: latest })).status,
    ).toBe(200);
  });
  it("rejects cross-origin mutations and missing request headers", async () => {
    expect((await alice.post("/api/operations").send({})).status).toBe(403);
    expect(
      (
        await alice
          .post("/api/operations")
          .set(header)
          .set("Origin", "https://evil.test")
          .send({})
      ).status,
    ).toBe(403);
  });
  it("degrades honestly when AI has no key", async () => {
    const saved = process.env.OPENROUTER_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    const r = await alice
      .post("/api/agent")
      .set(header)
      .send({ message: "Create a task" });
    expect(r.status).toBe(503);
    expect(r.body.error).toContain("not connected");
    process.env.OPENROUTER_API_KEY = saved || "";
  });
  it("removes deleted memories from undo history and proposals", async () => {
    let p = (await alice.get("/api/state")).body;
    const id = randomUUID();
    await alice
      .post("/api/operations")
      .set(header)
      .send({
        revision: p.revision,
        requestId: randomUUID(),
        operation: {
          type: "memory.save",
          memory: {
            id,
            text: "A preference to forget",
            source: "user",
            confirmed: true,
            scope: "permanent",
            expiresAt: null,
            updatedAt: new Date().toISOString(),
          },
        },
      });
    p = (await alice.get("/api/state")).body;
    await alice
      .post("/api/operations")
      .set(header)
      .send({
        revision: p.revision,
        requestId: randomUUID(),
        operation: { type: "memory.delete", id },
      });
    p = (await alice.get("/api/state")).body;
    expect(p.state.memories).toHaveLength(0);
    expect(p.actions).toHaveLength(0);
    expect(p.proposals).toHaveLength(0);
  });
  it("executes fast-path task add/delete immediately with reliable undo", async () => {
    let state = (await alice.get("/api/state")).body;
    await alice
      .post("/api/operations")
      .set(header)
      .send({
        revision: state.revision,
        requestId: randomUUID(),
        operation: {
          type: "preferences.save",
          preferences: { ...state.state.preferences, aiConsent: true },
        },
      });

    const addRes = await alice
      .post("/api/agent")
      .set(header)
      .set("Accept", "text/event-stream")
      .send({ message: "Add review notes 25m" });
    expect(addRes.status).toBe(200);
    expect(addRes.headers["content-type"]).toContain("application/json");
    expect(addRes.headers["server-timing"]).toContain("api;dur=0");
    expect(addRes.body.fastPath).toBe(true);
    expect(addRes.body.actionId).toBeTruthy();

    state = (await alice.get("/api/state")).body;
    const added = state.state.tasks.find((t: any) => t.title === "review notes");
    expect(added).toBeTruthy();
    expect(added.estimate).toBe(25);

    const delRes = await alice
      .post("/api/agent")
      .set(header)
      .send({ message: "Delete review notes" });
    expect(delRes.status).toBe(200);
    expect(delRes.body.fastPath).toBe(true);
    expect(delRes.body.actionId).toBeTruthy();

    state = (await alice.get("/api/state")).body;
    expect(
      state.state.tasks.find((t: any) => t.title === "review notes"),
    ).toBeUndefined();

    const undoRes = await alice
      .post("/api/agent")
      .set(header)
      .send({ message: "undo" });
    expect(undoRes.status).toBe(200);
    expect(undoRes.body.fastPath).toBe(true);

    state = (await alice.get("/api/state")).body;
    expect(
      state.state.tasks.find((t: any) => t.title === "review notes"),
    ).toBeTruthy();
  });
});
