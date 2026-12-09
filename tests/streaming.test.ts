import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import session from "express-session";

const runAgentMock = vi.hoisted(() => vi.fn());

vi.mock("connect-mongo", () => ({
  default: {
    create: () => new session.MemoryStore(),
  },
}));

vi.mock("../src/server/agent", () => ({
  runAgent: runAgentMock,
  warmModels: vi.fn(),
}));

import { createApp } from "../src/server/app";
import { User, Planner, Job } from "../src/server/db";
import { AppError } from "../src/server/service";

describe("/api/agent streaming and timing headers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  async function authenticatedAgent() {
    vi.spyOn(User, "findOne").mockResolvedValueOnce(null as any);
    vi.spyOn(User, "create").mockResolvedValueOnce({
      id: "user-1",
      _id: "user-1",
      email: "stream@example.test",
      name: "Stream",
    } as any);
    vi.spyOn(Planner, "create").mockResolvedValueOnce({} as any);
    vi.spyOn(Job, "create").mockResolvedValueOnce({} as any);

    const app = createApp(
      "mongodb://127.0.0.1:27017/unused",
      "test-secret-that-has-more-than-thirty-two-characters",
    );
    const agent = request.agent(app);
    const reg = await agent
      .post("/api/auth/register")
      .set("X-Orbit-Request", "1")
      .send({
        name: "Stream",
        email: "stream@example.test",
        password: "secure-test-password",
      });
    expect(reg.status).toBe(200);
    return agent;
  }

  it("includes Server-Timing header on standard JSON responses", async () => {
    const agent = await authenticatedAgent();
    runAgentMock.mockResolvedValueOnce({
      message: "Added “Buy milk”.",
      outcomes: ["Added “Buy milk”."],
      model: "liquid/lfm-3-1.7b:free",
      metrics: {
        apiLatencyMs: 312.5,
        timeToFirstTokenMs: 140.2,
        toolExecutionMs: 4.1,
        totalDurationMs: 318.9,
      },
    });

    const res = await agent
      .post("/api/agent")
      .set("X-Orbit-Request", "1")
      .send({ message: "Add buy milk" });

    expect(res.status).toBe(200);
    expect(res.headers["server-timing"]).toBe(
      "api;dur=312.5, ttft;dur=140.2, tool;dur=4.1, total;dur=318.9",
    );
    expect(res.body.metrics.totalDurationMs).toBe(318.9);
  });

  it("streams SSE delta and done events when Accept: text/event-stream is sent", async () => {
    const agent = await authenticatedAgent();
    runAgentMock.mockImplementationOnce(
      async (_userId, _msg, _ctx, options) => {
        options?.onStreamStart?.();
        options?.onDelta?.("Hello ");
        options?.onDelta?.("world.");
        return {
          message: "Hello world.",
          outcomes: [],
          model: "liquid/lfm-3-1.7b:free",
          metrics: {
            apiLatencyMs: 120,
            timeToFirstTokenMs: 45,
            toolExecutionMs: 0,
            totalDurationMs: 122,
          },
        };
      },
    );

    const res = await agent
      .post("/api/agent")
      .set("X-Orbit-Request", "1")
      .set("Accept", "text/event-stream")
      .send({ message: "Hi" });

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/event-stream");
    expect(res.text).toContain('event: delta\ndata: {"text":"Hello "}');
    expect(res.text).toContain('event: delta\ndata: {"text":"world."}');
    expect(res.text).toContain('event: done\ndata: {"message":"Hello world."');
  });

  it("returns HTTP 403 JSON before starting stream on consent errors", async () => {
    const agent = await authenticatedAgent();
    runAgentMock.mockRejectedValueOnce(
      new AppError(403, "Enable AI in Settings."),
    );

    const res = await agent
      .post("/api/agent")
      .set("X-Orbit-Request", "1")
      .set("Accept", "text/event-stream")
      .send({ message: "Hi" });

    expect(res.status).toBe(403);
    expect(res.body.error).toContain("Enable AI");
  });
});
