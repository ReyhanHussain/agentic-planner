# Architecture

Orbit is a TypeScript modular monolith. React renders the planner; Express owns authentication, authorization and all writes; MongoDB stores accounts, sessions, planner state and durable jobs. OpenRouter is the only inference API.

## Source map

| Location | Responsibility |
| --- | --- |
| `src/client/main.tsx` | Today, calendar, task list, onboarding and focus view |
| `src/client/editors.tsx` | Task, calendar event and routine forms |
| `src/client/Settings.tsx` | Availability, autonomy, memory, activity and account controls |
| `src/client/styles.css` | Reference-inspired visual system and responsive layout |
| `src/shared/domain.ts` | Shared Zod schemas and TypeScript types |
| `src/shared/scheduler.ts` | Pure scheduling algorithm, recurrence and learned durations |
| `src/server/app.ts` | HTTP routes, sessions, request protection and auth |
| `src/server/service.ts` | Validated mutation service, permissions, approvals and undo |
| `src/server/db.ts` | Mongoose collections and indexes |
| `src/server/agent.ts` | Two-tier model selection, relevant context and tool execution |
| `src/server/jobs.ts` | Durable job claiming, retries and proactive checks |
| `scripts/dev.ts` | Development servers and optional persistent local MongoDB |

## Data model and atomic changes

Each user has one `planners` document. It embeds tasks, events, routines, preferences, memory paragraphs, goal records and confirmed duration history. This is deliberate: a personal planner is small, and MongoDB can atomically update one document without requiring a multi-document transaction or replica set in development.

Every mutation includes the expected planner revision. The service reads the state, validates a proposed change, then commits only if the revision still matches. A stale request receives HTTP 409 and must refresh. A bounded list of request IDs prevents replaying an already committed request.

AI tools first operate on a draft in memory. Once the bounded reasoning loop finishes, its operations form a single batch. The same service validates the complete batch and saves it atomically, or stores an approval proposal. An API failure during planning discards the draft. No partial tool changes are committed.

This design has explicit bounds: 500 tasks, 1,500 stored events, 80 routines, 100 contextual memories, 50 goals and 300 duration observations. Serialized active state is capped at 1 MB so eight undo snapshots stay below MongoDB’s document limit. This is a personal planner, not a team-scale task database.

## Scheduling

All arithmetic uses Luxon and the user’s IANA timezone. Events have offset-aware ISO timestamps. Routines store local wall-clock times and weekdays, with dated exclusions. Overnight routines expand into the following day; daylight saving follows the timezone database.

The scheduler expands commitments, retains fixed/protected/locked blocks, orders eligible tasks by deadline and priority, respects dependency order, preserves valid existing slots, and allocates remaining work in five-minute increments. Splitting is opt-in. Availability, daily workload, breaks, not-before dates and hard deadlines constrain placement. Preferred deadlines influence ordering without pretending they are hard constraints.

The default horizon is 14 days, with a maximum of 30. The algorithm is greedy and bounded. Failure to place work is reported as “no placement found,” not a mathematical proof of infeasibility. Unscheduled work remains visible. A past scheduled block does not automatically complete its task.

## Permission model

Assistant is the default. AI mutations become proposals. Copilot and Autopilot allow automatic flexible task changes and scheduling; strict routines, deleting tasks, changing an existing real deadline and persistent memory changes still require approval. Both currently share this conservative permission scope.

Manual actions count as explicit authorization for that action, but still pass validation. The LLM cannot supply a user ID, run a database query, modify its permissions or grant itself consent. Fixed/locked events cannot be moved by an automatic mutation.

## Undo and deletion

Each saved mutation records a bounded before-state and the resulting revision. Undo is allowed only while that action is the latest compatible revision. Later changes cause a refusal rather than a dangerous whole-state rollback. Undo itself increments the revision.

Deleting contextual memory clears undo snapshots and pending proposals so forgotten text is not retained there. A memory reset also clears duration-learning history. Natural-language context is reconstructed from current, confirmed, unexpired memory records; there is no stale hidden summary or vector database.

## Background work

The `jobs` collection has one durable job per user, indexed by due time. A worker atomically claims a due job using an expiring lock, checks schedules, deduplicates notifications and proposes or performs scheduling within permissions. Jobs retry with bounded exponential backoff and recover after a process restart. Normal checks do not call an LLM.

The backend polls due work every ten seconds; routine checks recur roughly every fifteen minutes. Mutation-triggered checks are scheduled sooner. Background work continues with the browser closed only while the Node backend is running.

## Security and privacy

Passwords are salted and hashed with Node’s scrypt. Sessions use MongoDB storage and HTTP-only, SameSite=Lax cookies; production cookies require HTTPS. Mutations require JSON, a custom request header and an allowed Origin. Rate limits apply to auth, API and AI routes. Helmet supplies security headers. Account ownership is taken from the server session, never the request body.

The OpenRouter key stays server-side. The client never receives it. AI context excludes account profile fields, task notes and descriptions by default and is bounded to relevant active tasks, near-term events and confirmed memories. Model-produced arguments are validated again before any write.

## Deliberate limits

There is no email verification, password-reset email, external calendar sync, push/email notification service, drag-and-drop calendar, or offline synchronization. Manual calendar editing uses the event form. Goal decomposition uses the AI goal/task tools; the UI shows goal progress rather than a separate goal dashboard. Focus timing reflects elapsed time since the persisted start timestamp, not surveillance of activity outside Orbit.

For a public multi-user launch, add an email delivery and account recovery flow, operational backups, monitoring, and a deployment-specific privacy notice. Those need external service configuration and were not simulated here.
