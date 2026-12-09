# Deploy Orbit

Orbit requires an always-running Node server and MongoDB Atlas. Static hosting alone cannot run authentication, AI tools or background jobs. No deployment has been created by this task.

## Node host with Atlas

1. Use Node 22.22.2 or newer and install with `npm ci`.
2. Run `npm run build`.
3. Set the host’s private environment variables:

```dotenv
MONGODB_URI=YOUR_COMPLETE_ATLAS_URI
SESSION_SECRET=YOUR_LONG_RANDOM_STABLE_SECRET
OPENROUTER_API_KEY=YOUR_KEY
OPENROUTER_HEAVY_MODEL=particle-ai/particle-1:free
OPENROUTER_LIGHT_MODEL=liquid/lfm-3-1.7b:free
NODE_ENV=production
HOST=0.0.0.0
PORT=3001
APP_ORIGIN=https://YOUR_ORBIT_DOMAIN
```

4. Start with `npm start`. The same process serves `dist/client`, the API and durable job checks.
5. Put it behind a trusted HTTPS reverse proxy. Production cookies are secure and will not work through plain HTTP. The app trusts one proxy hop; adjust that deliberately if your infrastructure differs.
6. Add the server’s outbound IP to Atlas Network Access and use a database user restricted to `readWrite` on `orbit`.
7. Set health checks to `/api/health`. Configure restart-on-failure, database backups and log monitoring. Avoid recording request bodies or `.env` values in logs.

Do not use a host that sleeps if you expect timely background checks. If it does sleep, durable jobs resume when it wakes, but reminders will be delayed.

## Docker

The Dockerfile builds the client and API and runs the production service as a non-root user. Supply Atlas credentials through an environment file or your host’s secret manager. Do not bake them into the image.

```bash
docker build -t orbit .
docker run --env-file .env.production -p 3001:3001 orbit
```

Use the production variables above in `.env.production` and keep that file out of version control. Terminate HTTPS in front of the container.

`compose.yaml` is an alternative self-hosted configuration with its own MongoDB volume. Since you plan to use Atlas, use the single application container and your Atlas URI instead of that MongoDB service. Docker deployment has been prepared but not executed in this environment.
