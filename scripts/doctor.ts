import 'dotenv/config';
import mongoose from 'mongoose';
const uri=process.env.MONGODB_URI;
if(!uri){console.error('MONGODB_URI is empty. Paste your Atlas connection string into .env. See docs/SETUP.md.');process.exit(1);}
if(!process.env.SESSION_SECRET||process.env.SESSION_SECRET.length<32||process.env.SESSION_SECRET.includes('REPLACE_')){console.error('SESSION_SECRET is missing or still a placeholder. Run npm run setup before editing .env.');process.exit(1);}
try {await mongoose.connect(uri,{serverSelectionTimeoutMS:10000});await mongoose.connection.db!.admin().ping();console.log('MongoDB connected successfully. Database:',mongoose.connection.name);console.log('Session secret: configured.');console.log('OpenRouter key:',process.env.OPENROUTER_API_KEY?'configured (live inference not tested)':'not set — manual planning works; AI will show a setup message.');}catch(e){console.error('MongoDB connection failed:',e instanceof Error?e.name:'Unknown error');console.error('Check the database username/password, encoded password characters, Atlas IP access list, and your cluster hostname. See docs/SETUP.md.');process.exitCode=1;}finally{await mongoose.disconnect();}
