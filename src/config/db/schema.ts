// Single-dialect schema entry. Production and local dev are both Supabase
// PostgreSQL (ADR 0005); the sqlite/mysql twins were retired on 2026-08-11.
export * from './schema.postgres';
