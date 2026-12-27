import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'prisma/config';

// Prisma 7 no longer loads .env automatically. Node's loadEnvFile keeps any
// already-exported variables (e.g. DATABASE_URL=BILLING_DATABASE_URL in deploy
// scripts) untouched, matching the previous dotenv/Prisma behavior.
const envCandidates = [
  resolve(process.cwd(), '.env'),
  resolve(process.cwd(), 'apps/api/.env'),
];
for (const envFile of envCandidates) {
  if (!existsSync(envFile)) continue;
  process.loadEnvFile(envFile);
  break;
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: process.env.DATABASE_URL,
  },
});
