import { defineConfig } from 'drizzle-kit';

import { envConfigs } from '@/config';

type Dialect = 'postgresql' | 'sqlite' | 'mysql' | 'turso' | 'singlestore' | 'gel';

/** drizzle-kit configuration; values come from the environment (see .env.example). */
const provider = envConfigs.database_provider;
const dialect = (provider === 'd1' ? 'sqlite' : provider) as Dialect;

export default defineConfig({
  dialect,
  schema: envConfigs.db_schema_file,
  out: envConfigs.db_migrations_out,
  dbCredentials: {
    url: envConfigs.database_url ?? '',
    ...(envConfigs.database_auth_token ? { authToken: envConfigs.database_auth_token } : {}),
  },
  // Where drizzle-kit records applied migrations (Postgres only).
  ...(provider === 'postgresql'
    ? {
        migrations: {
          schema: envConfigs.db_migrations_schema,
          table: envConfigs.db_migrations_table,
        },
      }
    : {}),
});
