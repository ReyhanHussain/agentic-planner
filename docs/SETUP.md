# Set up Orbit with MongoDB Atlas

Everything you change is in `/home/rhm/Desktop/orbit.in/.env`. You do not need to replace values in the React or backend source files.

## 1. Create your Atlas database

1. Sign in to [MongoDB Atlas](https://cloud.mongodb.com/).
2. Create or select a project, for example `Orbit`.
3. Create a database deployment. Select the free option if available for your account, choose a nearby region, and name the cluster `OrbitCluster` or keep Atlas’s default name. Wait until it is ready.
4. Under **Database Access**, create a **database user**. Suggested username: `orbit_app`. This is separate from your Atlas website login and from the account you later create in Orbit.
5. Choose password authentication and generate a strong password. Save it privately. Grant `readWrite` on the `orbit` database using a specific privilege. This allows Orbit to create its collections and indexes without giving it Atlas administration rights.
6. Under **Network Access**, add your current public IP address. When your network changes, update this entry. For a hosted deployment later, add the backend host’s outbound IP instead. Prefer specific IPs rather than allowing all addresses.
7. Open your cluster’s **Connect** dialog, choose **Drivers**, and select **Node.js**. Copy the connection string supplied by Atlas.

Atlas requires both a database user and an allowed connecting IP. See the [official connection guide](https://www.mongodb.com/docs/atlas/connect-to-database-deployment/).

You do not have to create the database or collections manually. Orbit creates them when you register your first account.

## 2. Paste the complete connection string

Open this file in your editor:

```text
/home/rhm/Desktop/orbit.in/.env
```

Find:

```dotenv
MONGODB_URI=
```

Paste your full Atlas string after `=`. It should have this structure:

```dotenv
MONGODB_URI=mongodb+srv://orbit_app:YOUR_ENCODED_PASSWORD@YOUR_ACTUAL_CLUSTER_HOST/orbit?retryWrites=true&w=majority&authSource=admin
```

Replace these exact parts:

| Part | What belongs there |
| --- | --- |
| `orbit_app` | The database username you created in Atlas |
| `YOUR_ENCODED_PASSWORD` | That database user’s password, URL-encoded if needed |
| `YOUR_ACTUAL_CLUSTER_HOST` | The exact host from Atlas, such as `orbitcluster.ab123.mongodb.net` |
| `/orbit` | Keep this: it selects Orbit’s database |
| `authSource=admin` | Keep this for Atlas database-user authentication |

Keep any extra query options Atlas supplies, such as `appName=OrbitCluster`. If the copied string contains `/?`, insert `orbit` between `/` and `?`. If it already has a database name, replace that database name with `orbit`.

Remove placeholder brackets such as `<db_password>`; do not keep `<` or `>` around the real value. Use the database user password, not your Atlas website password.

If a password contains special characters, percent-encode them in the URI. For example, `@` becomes `%40`, `#` becomes `%23`, `:` becomes `%3A`, and `/` becomes `%2F`. The official [connection string reference](https://www.mongodb.com/docs/manual/reference/connection-string/) explains this requirement. Do not send your password to an online encoding website.

## 3. Add the OpenRouter key

1. Open [OpenRouter API keys](https://openrouter.ai/settings/keys).
2. Create a key for Orbit and copy it privately.
3. In the same `.env` file, find `OPENROUTER_API_KEY=` and paste the key after `=`.

```dotenv
OPENROUTER_API_KEY=YOUR_OPENROUTER_KEY
```

Replace `YOUR_OPENROUTER_KEY` with the actual key. Do not paste it into this chat, a screenshot, frontend code, or a `VITE_` variable.

You can leave the key blank while testing manual task creation, calendar events, routines and deterministic scheduling. AI will show an honest setup message until a key is supplied.

Keep these model values as provided:

```dotenv
OPENROUTER_HEAVY_MODEL=particle-ai/particle-1:free
OPENROUTER_LIGHT_MODEL=liquid/lfm-3-1.7b:free
```

Both were listed as free with tool calling when checked on December 8, 2026. Free endpoints have rate limits and may change. Orbit verifies free pricing and tool support before sending requests and does not silently substitute another model.

The lightweight endpoint may use submitted content for training. Review the disclosure under **Settings → Preferences → AI & your information** before enabling it. If your OpenRouter privacy settings block training-enabled endpoints, the lightweight request will fail; it will not bypass your account settings or switch providers.

## 4. Leave the other settings alone for local testing

The prepared `.env` already contains a generated `SESSION_SECRET`. Keep it private and keep the same value across restarts so your login sessions remain valid.

These local settings need no changes:

```dotenv
APP_ORIGIN=http://localhost:5173
PORT=3001
NODE_ENV=development
```

`SESSION_SECRET` is not your password or an API key. `npm run setup` generates it. The setup command never overwrites an existing `.env` file.

## 5. Start Orbit

Open a terminal and run:

```bash
cd /home/rhm/Desktop/orbit.in
npm run doctor
```

Expected successful output includes:

```text
MongoDB connected successfully. Database: orbit
Session secret: configured.
```

Then run:

```bash
npm run dev
```

Open **http://localhost:5173** in your browser. Leave this terminal running while you use Orbit. Press `Ctrl+C` to stop it.

The project already has dependencies installed. On a fresh copy, install Node 22.22.2 or newer and run `npm ci` first. On this workstation, npm scripts use the installed project-local Node 22 even though plain `node -v` may show the older system version.

After changing `.env`, stop the server and run `npm run dev` again. Environment changes do not take effect in an already running backend.

## 6. First browser test

1. Create an Orbit account with your name, email and a password of at least 10 characters. This is an app account, separate from Atlas and OpenRouter.
2. Choose your timezone and available hours in onboarding.
3. Go to **Settings → Routines → Add routine**. Add your college/work hours and dinner or rest periods.
4. Go to **Tasks → Add task**. Enter a title, duration and optional deadline.
5. On **Today**, click **Plan my time**. The scheduler should find an allowed slot. If it cannot, the task remains visible for you to adjust.
6. Open **Calendar** and switch among Day, Week and Month. Click an event to edit it.
7. Reload the page, then sign out and back in. Your data should remain.
8. To test AI, enable it after reviewing the disclosure in Settings. Try “Add a 45-minute task to practice TypeScript tomorrow.” In Assistant mode, review the proposed change and click **Apply**.
9. Try “I’m unavailable tomorrow from 6 PM to 8 PM.” Review the proposal, then replan if needed.
10. Open **Settings → Activity** to inspect saved actions and try undoing the latest one.

In Atlas, use your cluster’s collection browser to inspect `orbit.users`, `orbit.planners`, `orbit.jobs` and `orbit.sessions`. Tasks, calendar events, routines and memory are embedded inside your user’s planner document so related changes can be committed atomically.

## Common problems

| What you see | What to check |
| --- | --- |
| `MONGODB_URI is empty` | Paste the complete Atlas URI into `.env`, save, then restart |
| Authentication failure | Use the database user’s username/password, encode special characters, include `authSource=admin` |
| Connection timeout / server selection error | Add your current IP in Atlas Network Access and confirm the cluster is ready |
| DNS / `querySrv` error | Check the exact hostname from Atlas, your internet/DNS connection, and whether the cluster is paused |
| `EADDRINUSE` | Stop an older Orbit terminal with `Ctrl+C`; do not run two copies on port 3001 |
| AI is not connected | Add the OpenRouter key to `.env` and restart the backend |
| AI is rate-limited or unavailable | Check OpenRouter usage/privacy settings and model availability; manual planning still works |
| AI says approval needed | Click **Apply** in the suggestion shown below the command bar |
| Suggestion says plans changed | Dismiss it and ask Orbit again, so it uses current data |
| No tasks fit | Check available workdays/hours, routines, task duration, hard deadlines and the daily work limit |
| A new empty account appears | Confirm you are using the same Atlas URI and the same Orbit account as before |

MongoDB’s [connection troubleshooting guide](https://www.mongodb.com/docs/atlas/troubleshoot-connection/) covers Atlas-specific network and authentication errors.

## Optional synthetic demo account

Use this only if you want the reference-like sample schedule in addition to your own account:

```bash
DEMO_PASSWORD='choose-a-long-demo-password' npm run seed
```

Sign in as `demo@orbit.local` using the password you chose. This creates a separate synthetic account in the database selected by `.env`. It refuses to overwrite an existing demo account. It does not replace your real data.
