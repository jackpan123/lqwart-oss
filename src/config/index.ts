import packageJson from '../../package.json';

/**
 * Static configuration read from environment variables at startup.
 * Admin-editable settings (sign-in providers, storage, …) live in the database
 * instead; see src/shared/services/settings.ts and .env.example.
 */
export type ConfigMap = Record<string, string>;

const env = process.env;

export const envConfigs: ConfigMap = {
  // Site identity
  app_url: env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000',
  app_name: env.NEXT_PUBLIC_APP_NAME ?? 'LQW Art',
  app_description: env.NEXT_PUBLIC_APP_DESCRIPTION ?? '',
  app_logo: env.NEXT_PUBLIC_APP_LOGO ?? '/logo.png',
  app_favicon: env.NEXT_PUBLIC_APP_FAVICON ?? '/favicon.ico',
  app_preview_image: env.NEXT_PUBLIC_APP_PREVIEW_IMAGE ?? '/preview.png',
  locale: env.NEXT_PUBLIC_DEFAULT_LOCALE ?? 'en',
  locale_detect_enabled: env.NEXT_PUBLIC_LOCALE_DETECT_ENABLED ?? 'false',
  version: packageJson.version,

  // Database (PostgreSQL via Drizzle)
  database_url: env.DATABASE_URL ?? '',
  database_auth_token: env.DATABASE_AUTH_TOKEN ?? '',
  database_provider: env.DATABASE_PROVIDER ?? 'postgresql',
  db_schema_file: env.DB_SCHEMA_FILE ?? './src/config/db/schema.ts',
  db_schema: env.DB_SCHEMA ?? 'public',
  db_migrations_table: env.DB_MIGRATIONS_TABLE ?? '__drizzle_migrations',
  db_migrations_schema: env.DB_MIGRATIONS_SCHEMA ?? 'drizzle',
  db_migrations_out: env.DB_MIGRATIONS_OUT ?? './src/config/db/migrations_postgres',
  db_singleton_enabled: env.DB_SINGLETON_ENABLED || 'false',
  db_max_connections: env.DB_MAX_CONNECTIONS || '1',

  // Auth (better-auth). Generate a secret with `openssl rand -base64 32`.
  auth_url: env.AUTH_URL || env.NEXT_PUBLIC_APP_URL || '',
  auth_secret: env.AUTH_SECRET ?? '',
};
