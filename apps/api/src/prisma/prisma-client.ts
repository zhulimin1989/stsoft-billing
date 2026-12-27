import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import type { PoolConfig } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';

let prismaEnvFilesLoaded = false;

/**
 * Prisma 7 no longer loads .env files automatically. CLI/scripts/integration
 * helpers keep the previous Prisma behaviour by loading the same local env
 * candidates. `parseEnv` never overrides variables already exported by the
 * caller, so explicit process.env overrides remain authoritative.
 */
export function loadPrismaEnvFiles(): void {
  if (prismaEnvFilesLoaded) return;
  prismaEnvFilesLoaded = true;
  const envFiles = [
    resolve(process.cwd(), '.env'),
    resolve(process.cwd(), 'apps/api/.env'),
    resolve(__dirname, '../../.env'),
  ];
  for (const envFile of envFiles) {
    if (!existsSync(envFile)) continue;
    const parsed = parseEnv(readFileSync(envFile, 'utf8'));
    for (const [key, value] of Object.entries(parsed)) {
      if (process.env[key] === undefined) process.env[key] = value;
    }
    return;
  }
}

/**
 * Translate the Prisma pool query parameters used by this repository
 * (`connection_limit`, `pool_timeout`) into node-postgres Pool options.
 * Prisma's driver adapter delegates pooling to pg and does not interpret the
 * Prisma-specific query parameters itself.
 */
export function buildPgPoolConfig(connectionString: string): PoolConfig {
  const config: PoolConfig = { connectionString };
  try {
    const url = new URL(connectionString);
    const connectionLimit = url.searchParams.get('connection_limit');
    if (connectionLimit && /^\d+$/.test(connectionLimit)) {
      config.max = Number(connectionLimit);
    }
    const poolTimeout = url.searchParams.get('pool_timeout');
    if (poolTimeout && /^\d+$/.test(poolTimeout)) {
      config.connectionTimeoutMillis = Number(poolTimeout) * 1000;
    }
  } catch {
    // Let pg report malformed connection strings when the client connects.
  }
  return config;
}

export function createPrismaAdapter(connectionString: string): PrismaPg {
  return new PrismaPg(buildPgPoolConfig(connectionString));
}

export function createPrismaClientForUrl(
  connectionString: string,
  options: Omit<Prisma.PrismaClientOptions, 'adapter'> = {},
): PrismaClient {
  return new PrismaClient({
    ...options,
    adapter: createPrismaAdapter(connectionString),
  });
}

/**
 * Equivalent of the Prisma 6 implicit `new PrismaClient()` datasource lookup:
 * load .env if present and use DATABASE_URL.
 */
export function createPrismaClientFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): PrismaClient {
  loadPrismaEnvFiles();
  const connectionString = env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error('DATABASE_URL is required to create a Prisma client');
  }
  return createPrismaClientForUrl(connectionString);
}
