import { access, readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
try { await access('.env'); console.log('.env already exists; nothing was overwritten.'); }
catch { const template=await readFile('.env.example','utf8'); await writeFile('.env',template.replace('REPLACE_WITH_GENERATED_SESSION_SECRET',randomBytes(48).toString('hex')),{mode:0o600}); console.log('Created .env with a secure session secret. Fill in MONGODB_URI and OPENROUTER_API_KEY. See docs/SETUP.md.'); }
