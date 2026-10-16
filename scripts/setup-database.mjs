import { NeonAccountStorage, UNAVAILABLE } from '../server/account-storage.mjs';

try {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) throw new Error(UNAVAILABLE);
  await new NeonAccountStorage(url).available();
  console.log('Neon PostgreSQL is connected. Account and rate-limit tables are ready.');
} catch {
  console.error(UNAVAILABLE);
  process.exitCode = 1;
}
