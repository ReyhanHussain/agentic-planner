import "dotenv/config";
import express from "express";
import path from "node:path";
import { connect } from "./db";
import { createApp } from "./app";
import { startWorker } from "./jobs";
import { warmModels } from "./agent";
export async function start() {
  const uri = process.env.MONGODB_URI;
  if (!uri)
    throw new Error(
      "MONGODB_URI is required. Run npm run dev for a persistent local development database.",
    );
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32 || secret.includes("REPLACE_"))
    throw new Error("SESSION_SECRET must contain at least 32 characters.");
  await connect(uri);
  const app = createApp(uri, secret);
  if (process.env.NODE_ENV === "production") {
    app.use(express.static(path.resolve("dist/client")));
    app.get("/{*path}", (_req, res) =>
      res.sendFile(path.resolve("dist/client/index.html")),
    );
  }
  const stopWorker = startWorker();
  if (process.env.OPENROUTER_API_KEY) void warmModels().catch(() => {});
  const server = app.listen(
    Number(process.env.PORT || 3001),
    process.env.HOST || "127.0.0.1",
    () =>
      console.log(`Orbit API: http://127.0.0.1:${process.env.PORT || 3001}`),
  );
  return { server, stopWorker };
}
if (!process.env.ORBIT_DEV_LAUNCHER)
  start().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
