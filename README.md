# orbit

A personal planner built around a calm Today timeline, a self-contained calendar and a persistent agent. React + TypeScript, Express, MongoDB Atlas, and exactly two free OpenRouter models.

## Start here

**[MongoDB Atlas and OpenRouter setup — every field and command](docs/SETUP.md)**

An `.env` file has been prepared locally with a generated session secret. Fill in only `MONGODB_URI` and `OPENROUTER_API_KEY`. The API key is optional until you want AI. Never put either value in frontend code or a variable beginning with `VITE_`.

```bash
cd /home/rhm/Desktop/orbit.in
npm run doctor
npm run dev
```

Open **http://localhost:5173**, create your own account, and complete the short availability setup. Use Settings to add routines and enable AI after reading its data disclosure.

On a fresh checkout: install Node 22.22.2 or newer, run `npm ci`, then `npm run setup`. Existing `.env` files are never overwritten. A project-local Node 22 is installed for this workstation; npm scripts use it automatically.

## What works

- Registration, login, logout and persistent HTTP-only sessions.
- Real user-created tasks, deadlines, priorities, dependencies, checklists, notes and goal-linked tasks.
- Day, week and month calendar views; event editing; fixed commitments and protected time.
- Weekly routines, overnight routines and date-specific recurrence exceptions.
- Deterministic scheduling with deadlines, dependencies, breaks, task splitting and daily workload limits.
- Natural-language commands through real OpenRouter function calls. Operations are staged, validated, then saved atomically or proposed for approval.
- Persistent preferences and contextual memory, memory correction/deletion and duration learning from confirmed completions.
- Durable background scheduling checks, in-app deadline notifications, action history and conservative undo.
- Focus sessions with persisted timestamps, pause/resume, notes and checklists.
- Data export and account deletion.

New accounts have no fixture data. AI does not return canned or mock responses. Synthetic fixtures are optional and isolated to the seed command and tests.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run setup` | Create `.env` once and generate a session secret |
| `npm run doctor` | Check Atlas connectivity without printing credentials |
| `npm run dev` | Run the API and Vite with your Atlas database |
| `npm run dev:local` | Explicit alternative: real local MongoDB with persistent disk storage |
| `npm run check` | Strict TypeScript check |
| `npm test` | Scheduling, API, agent and UI tests |
| `npm run build` | Type-check and build production frontend/backend |
| `npm start` | Run the built backend; set `NODE_ENV=production` to serve the frontend |
| `npm run seed` | Create an optional synthetic demo account; requires `DEMO_PASSWORD` |

## AI choices and privacy

Complex requests use `particle-ai/particle-1:free`; routine requests use `liquid/lfm-3-1.7b:free`. Each request selects one tier. There are no model fallbacks, paid substitutions, local models or other inference APIs. The application pins one reviewed serving endpoint for each tier.

Liquid’s free endpoint may retain prompts and outputs for training. Orbit discloses that before users opt in. Particle requests are configured for no training and zero data retention. Only relevant planner context is sent; login credentials and account profile details are excluded. See [AI and privacy](docs/AI-PRIVACY.md) for sources, boundaries and model maintenance.

## Verification and practical limits

See [verification](docs/VERIFICATION.md) for the recorded results and a browser checklist. Live inference needs your OpenRouter key and has not been verified here. Atlas needs your connection string; API tests use a real isolated MongoDB process, not a fake database. You elected to do browser testing yourself.

The scheduler is a bounded heuristic, not an optimal solver. An unplaced task means it did not find a placement; it is not a proof that no arrangement exists. The initial horizon is 14 days and can be extended to 30 through AI tools. Calendar editing uses forms rather than drag-and-drop. Notifications are in-app, not email/push. The backend must remain running for background checks.

Copilot and Autopilot currently share the same conservative automatic scope: flexible task management. Strict rules, deletions and real deadline changes still require approval. This keeps permissions predictable; Autopilot does not grant hidden additional powers.

## Documentation

- [Exact setup steps](docs/SETUP.md)
- [Architecture and concurrency](docs/ARCHITECTURE.md)
- [AI endpoint decisions and privacy](docs/AI-PRIVACY.md)
- [Deployment](docs/DEPLOYMENT.md)
- [Verification and manual testing](docs/VERIFICATION.md)
