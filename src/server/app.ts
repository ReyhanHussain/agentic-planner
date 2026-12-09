import express from "express";
import session from "express-session";
import MongoStore from "connect-mongo";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import {
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
  randomUUID,
} from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import { User, Planner, Job } from "./db";
import { emptyState, OperationSchema } from "../shared/domain";
import { AppError, getPlanner, mutate, undo } from "./service";
import { runAgent, type AgentMetrics } from "./agent";
function formatServerTiming(m: AgentMetrics) {
  return `api;dur=${m.apiLatencyMs}, ttft;dur=${m.timeToFirstTokenMs}, tool;dur=${m.toolExecutionMs}, total;dur=${m.totalDurationMs}`;
}
const scrypt = promisify(scryptCallback);
declare module "express-session" {
  interface SessionData {
    userId: string;
  }
}
const Credentials = z.object({
  email: z
    .string()
    .email()
    .max(254)
    .transform((s) => s.toLowerCase()),
  password: z.string().min(10).max(128),
  name: z.string().trim().min(1).max(80).optional(),
});
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${((await scrypt(password, salt, 64)) as Buffer).toString("hex")}`;
}
export function createApp(uri: string, secret: string) {
  const app = express();
  app.disable("x-powered-by");
  if (process.env.NODE_ENV === "production") app.set("trust proxy", 1);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          "script-src": ["'self'"],
          "style-src": ["'self'", "'unsafe-inline'"],
          "img-src": ["'self'", "data:"],
          "connect-src": ["'self'"],
        },
      },
    }),
  );
  app.use(express.json({ limit: "128kb" }));
  app.use("/api", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  app.use(
    "/api",
    rateLimit({
      windowMs: 60000,
      limit: 200,
      standardHeaders: "draft-7",
      legacyHeaders: false,
    }),
  );
  app.use("/api", (req, res, next) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      const origin = req.get("origin");
      const allowed = process.env.APP_ORIGIN || "http://localhost:5173";
      if (
        origin &&
        origin !== allowed &&
        !(
          process.env.NODE_ENV !== "production" &&
          ["http://127.0.0.1:5173", "http://localhost:5173"].includes(origin)
        )
      )
        return res
          .status(403)
          .json({ error: "Request origin is not allowed." });
      if (req.get("x-orbit-request") !== "1")
        return res
          .status(403)
          .json({ error: "Missing request protection header." });
    }
    next();
  });
  app.use(
    session({
      name: "orbit.sid",
      secret,
      resave: false,
      saveUninitialized: false,
      store: MongoStore.create({
        mongoUrl: uri,
        collectionName: "sessions",
        ttl: 60 * 60 * 24 * 30,
      }),
      cookie: {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: 30 * 86400000,
      },
    }),
  );
  app.get("/api/health", (_req, res) => res.json({ ok: true }));
  app.use(
    "/api/auth",
    rateLimit({
      windowMs: 15 * 60000,
      limit: 30,
      standardHeaders: "draft-7",
      legacyHeaders: false,
    }),
  );
  app.post("/api/auth/:mode", async (req, res) => {
    const mode = z.enum(["login", "register"]).parse(req.params.mode);
    const input = Credentials.parse(req.body);
    let user = await User.findOne({ email: input.email });
    if (mode === "register") {
      if (user)
        throw new AppError(409, "An account with that email already exists.");
      user = await User.create({
        email: input.email,
        name: input.name || input.email.split("@")[0],
        passwordHash: await hashPassword(input.password),
      });
      try {
        await Planner.create({ userId: user.id, state: emptyState() });
        await Job.create({ userId: user.id, runAt: new Date() });
      } catch (e) {
        await User.deleteOne({ _id: user._id });
        throw e;
      }
    } else {
      if (!user) {
        await scrypt(input.password, "orbit-dummy-salt", 64);
        throw new AppError(401, "Email or password is incorrect.");
      }
      const [salt, hash] = user.passwordHash.split(":");
      const supplied = (await scrypt(input.password, salt, 64)) as Buffer;
      if (!timingSafeEqual(Buffer.from(hash, "hex"), supplied))
        throw new AppError(401, "Email or password is incorrect.");
    }
    await new Promise<void>((resolve, reject) =>
      req.session.regenerate((e) => (e ? reject(e) : resolve())),
    );
    req.session.userId = user.id;
    await new Promise<void>((resolve, reject) =>
      req.session.save((e) => (e ? reject(e) : resolve())),
    );
    res.json({ ok: true });
  });
  app.post("/api/logout", (req, res, next) => {
    req.session.destroy((e) => {
      if (e) return next(e);
      res.clearCookie("orbit.sid");
      res.json({ ok: true });
    });
  });
  app.use("/api", (req, _res, next) => {
    if (!req.session.userId) throw new AppError(401, "Please sign in.");
    next();
  });
  app.get("/api/state", async (req, res) => {
    const p = await getPlanner(req.session.userId!);
    const user = await User.findById(p.userId).lean();
    res.json({
      state: p.state,
      revision: p.revision,
      actions: p.actions.map(({ before, ...a }) => a),
      proposals: p.proposals,
      notifications: p.notifications,
      aiConfigured: !!process.env.OPENROUTER_API_KEY,
      user: { name: user?.name, email: user?.email },
    });
  });
  app.post("/api/operations", async (req, res) => {
    const body = z
      .object({
        revision: z.number().int().nonnegative(),
        requestId: z.string().uuid(),
        operation: OperationSchema,
      })
      .parse(req.body);
    res.json(
      await mutate(
        req.session.userId!,
        body.revision,
        body.operation,
        body.requestId,
      ),
    );
  });
  app.post("/api/undo", async (req, res) =>
    res.json(
      await undo(req.session.userId!, z.string().uuid().parse(req.body.id)),
    ),
  );
  app.post("/api/proposals/:id/:decision", async (req, res) => {
    const userId = req.session.userId!;
    const p = await getPlanner(userId);
    const proposal = p.proposals.find((x) => x.id === req.params.id);
    if (!proposal) throw new AppError(404, "Suggestion no longer exists.");
    let applied:
      | { label: string; revision: number; actionId?: string }
      | undefined;
    if (req.params.decision === "approve") {
      applied = await mutate(
        userId,
        proposal.baseRevision,
        proposal.operation,
        proposal.id,
        "user",
      );
    } else if (req.params.decision !== "dismiss")
      throw new AppError(400, "Invalid decision.");
    await Planner.updateOne(
      { userId },
      { $pull: { proposals: { id: proposal.id } } },
    );
    res.json({
      label:
        req.params.decision === "approve"
          ? applied?.label || "Change applied."
          : "Cancelled.",
      ...(applied?.actionId ? { actionId: applied.actionId } : {}),
      ...(applied?.revision !== undefined ? { revision: applied.revision } : {}),
    });
  });
  app.post(
    "/api/agent",
    rateLimit({ windowMs: 60000, limit: 8 }),
    async (req, res) => {
      const body = z
        .object({
          message: z.string().trim().min(1).max(3000),
          context: z
            .array(
              z.object({
                role: z.enum(["user", "assistant"]),
                content: z.string().max(4000),
              }),
            )
            .max(4)
            .default([]),
          stream: z.boolean().optional(),
        })
        .parse(req.body);
      const wantsStream =
        body.stream === true ||
        (req.get("accept") || "").includes("text/event-stream");
      if (!wantsStream) {
        const result = await runAgent(
          req.session.userId!,
          body.message,
          body.context,
        );
        res.setHeader("Server-Timing", formatServerTiming(result.metrics));
        return res.json(result);
      }
      let streamStarted = false;
      const startStream = () => {
        if (streamStarted) return;
        streamStarted = true;
        res.status(200);
        res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-transform");
        res.setHeader("Connection", "keep-alive");
        res.setHeader("X-Accel-Buffering", "no");
        res.flushHeaders?.();
      };
      try {
        const result = await runAgent(
          req.session.userId!,
          body.message,
          body.context,
          {
            onStreamStart: startStream,
            onDelta: (text) => {
              startStream();
              res.write(`event: delta\ndata: ${JSON.stringify({ text })}\n\n`);
            },
          },
        );
        if (!streamStarted) {
          res.setHeader("Server-Timing", formatServerTiming(result.metrics));
          return res.json(result);
        }
        res.write(`event: done\ndata: ${JSON.stringify(result)}\n\n`);
        res.end();
      } catch (err) {
        if (!streamStarted) throw err;
        const status = err instanceof AppError ? err.status : 500;
        const error =
          err instanceof AppError
            ? err.message
            : "This change could not be saved. Please try again.";
        res.write(`event: error\ndata: ${JSON.stringify({ status, error })}\n\n`);
        res.end();
      }
    },
  );
  app.post("/api/notifications/dismiss", async (req, res) => {
    await Planner.updateOne(
      { userId: req.session.userId },
      {
        $pull: {
          notifications: { id: z.string().max(150).parse(req.body.id) },
        },
      },
    );
    res.json({ ok: true });
  });
  app.get("/api/export", async (req, res) => {
    const p = await getPlanner(req.session.userId!);
    res.attachment("orbit-data.json").json(p.state);
  });
  app.delete("/api/account", async (req, res) => {
    if (req.body.confirm !== "DELETE")
      throw new AppError(400, "Type DELETE to confirm.");
    const userId = req.session.userId!;
    await Promise.all([
      Planner.deleteOne({ userId }),
      Job.deleteOne({ userId }),
      User.deleteOne({ _id: userId }),
    ]);
    req.session.destroy(() => {});
    res.clearCookie("orbit.sid");
    res.json({ ok: true });
  });
  app.use("/api", (_req, res) =>
    res.status(404).json({ error: "Endpoint not found." }),
  );
  app.use(
    (
      error: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      if (error instanceof z.ZodError)
        return res
          .status(400)
          .json({
            error: error.issues
              .map((i) => `${i.path.join(".")}: ${i.message}`)
              .join("; "),
          });
      if (error instanceof AppError)
        return res.status(error.status).json({ error: error.message });
      if ((error as any)?.code === 11000)
        return res.status(409).json({ error: "This record already exists." });
      console.error(
        "Request failed:",
        error instanceof Error ? error.name : "Unknown error",
      );
      res
        .status(500)
        .json({ error: "This change could not be saved. Please try again." });
    },
  );
  return app;
}
