import { describe, it, expect, vi, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import { emptyState, TaskSchema } from "../src/shared/domain";
const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  getPlanner: vi.fn(),
  mutate: vi.fn(),
  undo: vi.fn(),
}));
vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create: mocks.create } };
  },
}));
vi.mock("../src/server/service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/server/service")>();
  return {
    ...actual,
    getPlanner: mocks.getPlanner,
    mutate: mocks.mutate,
    undo: mocks.undo,
  };
});
import {
  buildContext,
  chooseTier,
  parseFastPathOperation,
  runAgent,
  selectHistory,
  TOOLS,
} from "../src/server/agent";
import {
  applyOperation,
  isOperationalMemory,
  needsApproval,
  pruneMemories,
} from "../src/server/service";

function makeStream(chunks: any[]) {
  return {
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) {
        await new Promise((r) => setTimeout(r, 2));
        yield chunk;
      }
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.create.mockReset();
  process.env.OPENROUTER_API_KEY = "synthetic-test-key";
  const state = emptyState();
  state.preferences.aiConsent = true;
  mocks.getPlanner.mockResolvedValue({
    userId: "test",
    state,
    revision: 4,
    actions: [],
  });
  mocks.mutate.mockResolvedValue({
    label: "Added “Prepare dinner”.",
    revision: 5,
    actionId: "11111111-1111-4111-8111-111111111111",
  });
  mocks.undo.mockResolvedValue({
    label: "Undid: Added “Prepare dinner”.",
    revision: 6,
  });
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: ["particle-ai/particle-1:free", "liquid/lfm-3-1.7b:free"].map(
          (id) => ({
            id,
            pricing: { prompt: "0", completion: "0" },
            supported_parameters: ["tools"],
          }),
        ),
      }),
    }),
  );
});

describe("consolidated tools & deterministic fast-path", () => {
  it("exposes 6 compact, multifunctional tools", () => {
    const fnTools = TOOLS.filter((t) => t.type === "function");
    expect(fnTools.map((t) => t.function.name)).toEqual([
      "saveTask",
      "scheduleTasks",
      "saveEvent",
      "saveRoutine",
      "saveMemory",
      "deleteItems",
    ]);
    for (const tool of fnTools) {
      const schema = JSON.stringify(tool.function.parameters);
      expect(schema).not.toContain("$schema");
      expect(schema).not.toContain("additionalProperties");
    }
  });

  it("executes unambiguous commands via fast-path without calling the LLM", async () => {
    const taskId = randomUUID();
    const state = emptyState();
    state.preferences.aiConsent = true;
    state.tasks = [
      TaskSchema.parse({
        id: taskId,
        title: "Buy milk",
        createdAt: "2026-12-01T10:00:00.000Z",
      }),
    ];
    mocks.getPlanner.mockResolvedValue({
      userId: "test",
      state,
      revision: 4,
      actions: [
        {
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          label: "Added “Buy milk”.",
          at: new Date().toISOString(),
          afterRevision: 4,
          source: "agent",
          before: emptyState(),
        },
      ],
    });

    const addRes = await runAgent("test", "Add prepare dinner 45m");
    expect(mocks.create).not.toHaveBeenCalled();
    expect(addRes.fastPath).toBe(true);
    expect(addRes.metrics.apiLatencyMs).toBe(0);
    expect(mocks.mutate.mock.calls[0][2]).toMatchObject({
      type: "task.save",
      task: { title: "prepare dinner", estimate: 45, remaining: 45 },
    });

    const completeRes = await runAgent("test", "Complete buy milk");
    expect(mocks.create).not.toHaveBeenCalled();
    expect(completeRes.fastPath).toBe(true);
    expect(mocks.mutate.mock.calls[1][2]).toEqual({
      type: "task.complete",
      id: taskId,
    });

    const deleteRes = await runAgent("test", "Delete buy milk");
    expect(mocks.create).not.toHaveBeenCalled();
    expect(deleteRes.fastPath).toBe(true);
    expect(mocks.mutate.mock.calls[2][2]).toEqual({
      type: "task.delete",
      id: taskId,
    });

    const planRes = await runAgent("test", "Plan my time");
    expect(mocks.create).not.toHaveBeenCalled();
    expect(planRes.fastPath).toBe(true);
    expect(mocks.mutate.mock.calls[3][2]).toEqual({
      type: "schedule",
      days: 14,
    });

    const undoRes = await runAgent("test", "undo");
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.undo).toHaveBeenCalledWith(
      "test",
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    );
    expect(undoRes.fastPath).toBe(true);
  });

  it("defers ambiguous, multi-clause, or bulk requests to the LLM", () => {
    const state = emptyState();
    state.tasks = [
      TaskSchema.parse({
        id: randomUUID(),
        title: "Read chapter 1",
        createdAt: "2026-12-01T10:00:00.000Z",
      }),
      TaskSchema.parse({
        id: randomUUID(),
        title: "Read chapter 2",
        createdAt: "2026-12-01T10:00:00.000Z",
      }),
    ];
    expect(
      parseFastPathOperation(state, "Add prepare dinner tomorrow evening"),
    ).toBeNull();
    expect(
      parseFastPathOperation(state, "Add study math and revise physics"),
    ).toBeNull();
    expect(parseFastPathOperation(state, "Delete all tasks")).toBeNull();
    expect(parseFastPathOperation(state, "Complete read")).toBeNull();
    expect(parseFastPathOperation(state, "How should I study?")).toBeNull();
  });
});

describe("bounded tool-calling agent (mock inference)", () => {
  it("routes simple and complex requests to one tier", () => {
    expect(chooseTier("Add buy milk")).toBe("light");
    expect(chooseTier("Plan my week")).toBe("heavy");
  });

  it("excludes account data, task notes, expired/operational memories and completed tasks from context", () => {
    const state = emptyState();
    state.tasks = [
      TaskSchema.parse({
        id: randomUUID(),
        title: "Active task",
        createdAt: new Date().toISOString(),
        notes: "Secret note",
      }),
      TaskSchema.parse({
        id: randomUUID(),
        title: "Done",
        status: "done",
        createdAt: new Date().toISOString(),
      }),
    ];
    state.memories = [
      {
        id: randomUUID(),
        text: "Expired circumstance",
        confirmed: true,
        source: "user",
        scope: "temporary",
        expiresAt: "2020-01-01T00:00:00Z",
        updatedAt: "2020-01-01T00:00:00Z",
      },
      {
        id: randomUUID(),
        text: "User requested to delete all tasks yesterday",
        confirmed: true,
        source: "agent",
        scope: "permanent",
        expiresAt: null,
        updatedAt: "2026-12-01T00:00:00Z",
      },
      {
        id: randomUUID(),
        text: "Prefer practical exercises over passive reading",
        confirmed: true,
        source: "user",
        scope: "permanent",
        expiresAt: null,
        updatedAt: "2026-12-01T00:00:00Z",
      },
    ];
    const context = JSON.stringify(buildContext(state, "Active task"));
    expect(context).not.toContain("Secret note");
    expect(context).not.toContain("Expired circumstance");
    expect(context).not.toContain("User requested to delete all tasks");
    expect(context).toContain("Prefer practical exercises");
    expect(context).not.toContain('"Done"');
  });

  it("stages validated actions and commits in one LLM call without redundant follow-up", async () => {
    mocks.create.mockResolvedValueOnce({
      choices: [
        {
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "call1",
                type: "function",
                function: {
                  name: "saveTask",
                  arguments: JSON.stringify({
                    title: "Prepare dinner",
                    estimate: 30,
                    remaining: 30,
                  }),
                },
              },
            ],
          },
        },
      ],
    });
    const result = await runAgent(
      "test",
      "Add prepare dinner before tomorrow evening",
    );
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.mutate.mock.calls[0][2].type).toBe("task.save");
    expect(mocks.mutate.mock.calls[0][2].task.title).toBe("Prepare dinner");
    expect(result.message).toBe("Added “Prepare dinner”.");
    expect(result.actionId).toBe("11111111-1111-4111-8111-111111111111");
    expect(result.metrics).toEqual({
      apiLatencyMs: expect.any(Number),
      timeToFirstTokenMs: expect.any(Number),
      toolExecutionMs: expect.any(Number),
      totalDurationMs: expect.any(Number),
    });
    const request = mocks.create.mock.calls[0][0];
    expect(request.model).toBe("liquid/lfm-3-1.7b:free");
    expect(request.stream).toBe(true);
    expect(request.provider.allow_fallbacks).toBe(false);
    expect(request.reasoning).toBeUndefined();
  });

  it("rejects malformed arguments and operational memory logs without a database write", async () => {
    mocks.create
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: "call2",
                  type: "function",
                  function: {
                    name: "saveTask",
                    arguments: '{"title":"Bad","estimate":-10}',
                  },
                },
              ],
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        choices: [
          {
            message: { role: "assistant", content: "How long will this take?" },
          },
        ],
      });
    const result = await runAgent("test", "Add a task");
    expect(mocks.create).toHaveBeenCalledTimes(2);
    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(result.message).toBe("How long will this take?");
    expect(result.actionId).toBeUndefined();

    expect(
      isOperationalMemory("User asked to clear schedule and delete tasks"),
    ).toBe(true);
    expect(isOperationalMemory("I prefer mornings for deep study")).toBe(false);
  });

  it("does not save partially prepared actions on provider failure", async () => {
    mocks.create
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: "call3",
                  type: "function",
                  function: {
                    name: "saveTask",
                    arguments: JSON.stringify({
                      title: "Learn Rust",
                      estimate: 45,
                    }),
                  },
                },
              ],
            },
          },
        ],
      })
      .mockRejectedValueOnce(new Error("Unavailable"));
    await expect(runAgent("test", "Goal: learn Rust")).rejects.toThrow(
      "No AI changes were saved",
    );
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("requires explicit AI consent before any inference", async () => {
    const state = emptyState();
    mocks.getPlanner.mockResolvedValue({ state, revision: 0, actions: [] });
    await expect(runAgent("test", "Plan my day")).rejects.toThrow("Enable AI");
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("uses custom OPENROUTER_HEAVY_MODEL and OPENROUTER_LIGHT_MODEL from env without hardcoded provider pins", async () => {
    const prevHeavy = process.env.OPENROUTER_HEAVY_MODEL;
    const prevLight = process.env.OPENROUTER_LIGHT_MODEL;
    process.env.OPENROUTER_HEAVY_MODEL = "nvidia/nemotron-custom:free";
    process.env.OPENROUTER_LIGHT_MODEL = "nvidia/nemotron-custom:free";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          data: [
            {
              id: "nvidia/nemotron-custom:free",
              pricing: { prompt: "0", completion: "0" },
              supported_parameters: ["tools", "reasoning"],
            },
          ],
        }),
      }),
    );
    mocks.create.mockResolvedValueOnce({
      choices: [{ message: { role: "assistant", content: "Planned." } }],
    });
    try {
      const result = await runAgent("test", "Plan my week");
      expect(result.model).toBe("nvidia/nemotron-custom:free");
      const request = mocks.create.mock.calls[0][0];
      expect(request.model).toBe("nvidia/nemotron-custom:free");
      expect(request.provider.only).toBeUndefined();
      expect(request.provider.zdr).toBeUndefined();
      expect(request.provider.max_price).toEqual({ prompt: 0, completion: 0 });
      expect(request.reasoning).toEqual({ enabled: false, exclude: true });
    } finally {
      if (prevHeavy === undefined) delete process.env.OPENROUTER_HEAVY_MODEL;
      else process.env.OPENROUTER_HEAVY_MODEL = prevHeavy;
      if (prevLight === undefined) delete process.env.OPENROUTER_LIGHT_MODEL;
      else process.env.OPENROUTER_LIGHT_MODEL = prevLight;
    }
  });

  it("streams text deltas and measures TTFT, API latency, tool execution and total duration separately", async () => {
    const deltas: string[] = [];
    mocks.create.mockResolvedValueOnce(
      makeStream([
        { choices: [{ delta: { role: "assistant", content: "" } }] },
        { choices: [{ delta: { content: "Break it " } }] },
        { choices: [{ delta: { content: "into three steps." } }] },
      ]),
    );
    const result = await runAgent("test", "How should I study?", [], {
      onDelta: (t) => deltas.push(t),
    });
    expect(deltas).toEqual(["Break it ", "into three steps."]);
    expect(result.message).toBe("Break it into three steps.");
    expect(result.metrics.timeToFirstTokenMs).toBeGreaterThan(0);
    expect(result.metrics.apiLatencyMs).toBeGreaterThanOrEqual(
      result.metrics.timeToFirstTokenMs,
    );
    expect(result.metrics.toolExecutionMs).toBe(0);
    expect(result.metrics.totalDurationMs).toBeGreaterThanOrEqual(
      result.metrics.apiLatencyMs,
    );
  });

  it("assembles streamed tool call chunks and executes directly without a second LLM call", async () => {
    mocks.create.mockResolvedValueOnce(
      makeStream([
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: "stream_call_1",
                    type: "function",
                    function: { name: "saveTask", arguments: '{"title":' },
                  },
                ],
              },
            },
          ],
        },
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    function: { arguments: '"Buy coffee","estimate":15}' },
                  },
                ],
              },
            },
          ],
        },
      ]),
    );
    const result = await runAgent("test", "Add buy coffee before noon");
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.mutate.mock.calls[0][2].task.title).toBe("Buy coffee");
    expect(mocks.mutate.mock.calls[0][2].task.remaining).toBe(15);
    expect(result.metrics.toolExecutionMs).toBeGreaterThan(0);
    expect(result.metrics.timeToFirstTokenMs).toBeGreaterThan(0);
  });

  it("preserves existing task fields during partial saveTask updates and supports completion via saveTask", async () => {
    const taskId = randomUUID();
    const state = emptyState();
    state.preferences.aiConsent = true;
    state.tasks = [
      TaskSchema.parse({
        id: taskId,
        title: "Old title",
        notes: "Important private notes",
        description: "Keep this description",
        estimate: 45,
        remaining: 45,
        createdAt: "2026-12-01T10:00:00.000Z",
      }),
    ];
    mocks.getPlanner.mockResolvedValue({
      userId: "test",
      state,
      revision: 2,
      actions: [],
    });
    mocks.mutate.mockResolvedValue({
      label: "Updated “New title”.",
      revision: 3,
      actionId: "22222222-2222-4222-8222-222222222222",
    });
    mocks.create.mockResolvedValueOnce({
      choices: [
        {
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "call_upd",
                type: "function",
                function: {
                  name: "saveTask",
                  arguments: JSON.stringify({
                    id: taskId,
                    title: "New title",
                  }),
                },
              },
            ],
          },
        },
      ],
    });
    await runAgent("test", "Rename old title to new title");
    const savedTask = mocks.mutate.mock.calls[0][2].task;
    expect(savedTask.title).toBe("New title");
    expect(savedTask.notes).toBe("Important private notes");
    expect(savedTask.description).toBe("Keep this description");
    expect(savedTask.estimate).toBe(45);

    mocks.create.mockResolvedValueOnce({
      choices: [
        {
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "call_done",
                type: "function",
                function: {
                  name: "saveTask",
                  arguments: JSON.stringify({
                    id: taskId,
                    status: "done",
                    actualMinutes: 40,
                  }),
                },
              },
            ],
          },
        },
      ],
    });
    await runAgent("test", "Mark old title complete with 40 minutes");
    expect(mocks.mutate.mock.calls[1][2]).toEqual({
      type: "task.complete",
      id: taskId,
      actualMinutes: 40,
    });
  });

  it("minimizes conversation history for standalone commands while keeping clarification context", () => {
    const history = [
      { role: "user" as const, content: "Add buy milk" },
      { role: "assistant" as const, content: "Added “Buy milk”." },
    ];
    expect(selectHistory(history, "Schedule my tasks for tomorrow")).toEqual(
      [],
    );
    const questionHistory = [
      { role: "user" as const, content: "Add a task" },
      {
        role: "assistant" as const,
        content: "What task would you like to add?",
      },
    ];
    expect(selectHistory(questionHistory, "Buy groceries for 20 min")).toEqual(
      questionHistory,
    );
    expect(selectHistory(history, "Make it 45 minutes instead")).toEqual(
      history,
    );
  });

  it("supports deleteItems for single deletes (undo-first) and bulk clears (confirmation)", async () => {
    const taskId = randomUUID();
    const state = emptyState();
    state.preferences.aiConsent = true;
    state.tasks = [
      TaskSchema.parse({
        id: taskId,
        title: "Buy milk",
        createdAt: "2026-12-01T10:00:00.000Z",
      }),
    ];
    mocks.getPlanner.mockResolvedValue({
      userId: "test",
      state,
      revision: 3,
      actions: [],
    });
    mocks.mutate.mockResolvedValueOnce({
      label: "Deleted “Buy milk”.",
      revision: 4,
      actionId: "33333333-3333-4333-8333-333333333333",
    });
    mocks.create.mockResolvedValueOnce({
      choices: [
        {
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "call_del",
                type: "function",
                function: {
                  name: "deleteItems",
                  arguments: JSON.stringify({ kind: "task", id: taskId }),
                },
              },
            ],
          },
        },
      ],
    });
    const delResult = await runAgent(
      "test",
      "Remove the grocery item from my list please",
    );
    expect(delResult.message).toContain("Deleted “Buy milk”.");
    expect(mocks.mutate.mock.calls[0][2]).toEqual({
      type: "task.delete",
      id: taskId,
    });

    mocks.mutate.mockResolvedValueOnce({
      label: "Approval needed: Cleared tasks, events, routines.",
      proposalId: "44444444-4444-4444-8444-444444444444",
      revision: 3,
    });
    mocks.create.mockResolvedValueOnce({
      choices: [
        {
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "call_clr",
                type: "function",
                function: {
                  name: "deleteItems",
                  arguments: JSON.stringify({
                    clear: ["tasks", "events", "routines"],
                  }),
                },
              },
            ],
          },
        },
      ],
    });
    const clrResult = await runAgent("test", "Clear my entire schedule");
    expect(clrResult.message).toContain(
      "Cleared tasks, events, routines.",
    );
    expect(clrResult.proposalId).toBe("44444444-4444-4444-8444-444444444444");
    expect(mocks.mutate.mock.calls[1][2]).toEqual({
      type: "planner.clear",
      tasks: true,
      events: true,
      routines: true,
      memories: false,
    });
  });

  it("strips <think> reasoning tags across streamed chunks", async () => {
    const deltas: string[] = [];
    mocks.create.mockResolvedValueOnce(
      makeStream([
        { choices: [{ delta: { content: "<thi" } }] },
        { choices: [{ delta: { content: "nk>internal reasoning" } }] },
        { choices: [{ delta: { content: " here</thi" } }] },
        { choices: [{ delta: { content: "nk>Ready to " } }] },
        { choices: [{ delta: { content: "help." } }] },
      ]),
    );
    const result = await runAgent("test", "Hi", [], {
      onDelta: (t) => deltas.push(t),
    });
    expect(deltas.join("")).toBe("Ready to help.");
    expect(result.message).toBe("Ready to help.");
  });

  it("enforces undo-first for ordinary actions and confirmation only for bulk/irreversible actions", () => {
    const state = emptyState();
    const taskId1 = randomUUID();
    const taskId2 = randomUUID();
    state.tasks = [
      TaskSchema.parse({
        id: taskId1,
        title: "Task 1",
        createdAt: "2026-12-01T10:00:00.000Z",
      }),
      TaskSchema.parse({
        id: taskId2,
        title: "Task 2",
        createdAt: "2026-12-01T10:00:00.000Z",
      }),
    ];

    expect(
      needsApproval(state, { type: "task.delete", id: taskId1 }),
    ).toBe(false);
    expect(
      needsApproval(state, { type: "task.complete", id: taskId1 }),
    ).toBe(false);
    expect(needsApproval(state, { type: "schedule", days: 14 })).toBe(false);
    expect(
      needsApproval(state, {
        type: "batch",
        operations: [
          { type: "task.delete", id: taskId1 },
          { type: "task.delete", id: taskId2 },
        ],
      }),
    ).toBe(true);
    expect(needsApproval(state, { type: "memory.reset" })).toBe(true);
    expect(
      needsApproval(state, { type: "memory.delete", id: randomUUID() }),
    ).toBe(true);

    const op = {
      type: "planner.clear" as const,
      tasks: true,
      events: true,
      routines: true,
      memories: false,
    };
    expect(needsApproval(state, op)).toBe(true);
    const applied = applyOperation(state, op, "user");
    expect(applied.state.tasks).toHaveLength(0);
    expect(applied.label).toBe("Cleared tasks, events, routines.");
    expect(pruneMemories([], new Date().toISOString(), true)).toEqual([]);
  });

  it("completes multi-step heavy planning requests across multiple turns before committing", async () => {
    mocks.create
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: "m1",
                  type: "function",
                  function: {
                    name: "saveTask",
                    arguments: JSON.stringify({
                      title: "Practice React",
                      estimate: 45,
                    }),
                  },
                },
                {
                  id: "m2",
                  type: "function",
                  function: {
                    name: "saveTask",
                    arguments: JSON.stringify({
                      title: "Prepare presentation",
                      estimate: 60,
                      priority: 1,
                      deadline: "2026-12-09T18:00:00+05:30",
                    }),
                  },
                },
              ],
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: "m3",
                  type: "function",
                  function: {
                    name: "saveRoutine",
                    arguments: JSON.stringify({
                      title: "Sleep",
                      days: [1, 2, 3, 4, 5, 6, 7],
                      start: "23:30",
                      end: "07:00",
                      kind: "protected",
                    }),
                  },
                },
                {
                  id: "m4",
                  type: "function",
                  function: {
                    name: "scheduleTasks",
                    arguments: JSON.stringify({ days: 14 }),
                  },
                },
              ],
            },
          },
        ],
      });

    const result = await runAgent(
      "test",
      "I need to practice React for 45 minutes, prepare my presentation for tomorrow, sleep by 11:30 PM, and prioritize important tasks.",
    );
    expect(mocks.create).toHaveBeenCalledTimes(2);
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    const batch = mocks.mutate.mock.calls[0][2];
    expect(batch.type).toBe("batch");
    expect(batch.operations).toHaveLength(4);
    expect(batch.operations[1].task.deadlineType).toBe("preferred");
    expect(batch.operations[2].type).toBe("routine.save");
    expect(batch.operations[3].type).toBe("schedule");
    expect(result.outcomes).toHaveLength(1);
  });
});
