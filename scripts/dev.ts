import "dotenv/config";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { createServer } from "vite";
import { MongoMemoryServer } from "mongodb-memory-server";
process.env.ORBIT_DEV_LAUNCHER = "1";
await mkdir(".orbit-data/mongo", { recursive: true });
let mongo: MongoMemoryServer | undefined;
if (!process.env.MONGODB_URI && process.env.ORBIT_LOCAL_DB !== "1") {
  throw new Error("Paste your MongoDB Atlas URI into .env first. See docs/SETUP.md, or run npm run dev:local for an explicit local database.");
}
if (!process.env.MONGODB_URI) {
  mongo = await MongoMemoryServer.create({
    binary: { version: "7.0.14", downloadDir: ".orbit-data/bin" },
    instance: {
      dbPath: ".orbit-data/mongo",
      storageEngine: "wiredTiger",
      dbName: "orbit",
    },
  });
  process.env.MONGODB_URI = mongo.getUri("orbit");
  console.log(
    "Using real MongoDB with persistent storage in .orbit-data/mongo",
  );
}
if (!process.env.SESSION_SECRET) {
  try {
    process.env.SESSION_SECRET = await readFile(
      ".orbit-data/session-secret",
      "utf8",
    );
  } catch {
    process.env.SESSION_SECRET = randomBytes(48).toString("hex");
    await writeFile(".orbit-data/session-secret", process.env.SESSION_SECRET, {
      mode: 0o600,
    });
  }
}
const { start } = await import("../src/server/index");
const { server, stopWorker } = await start();
const vite = await createServer();
await vite.listen();
vite.printUrls();
let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  stopWorker();
  server.close();
  await vite.close();
  await mongo?.stop({ doCleanup: false });
  process.exit(0);
}
process.on("SIGINT", close);
process.on("SIGTERM", close);
