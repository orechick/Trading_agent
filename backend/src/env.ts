/** On Google Cloud all secrets arrive as one mounted file. Imported first, so everything after it sees them. */
import { existsSync } from "node:fs";

const file = process.env.ENV_FILE ?? "/secrets/app.env";
if (existsSync(file)) process.loadEnvFile(file);   // what is already set wins
