/**
 * 组织名 → 唯一 slug(better-auth 要求 unique)。单独成文件，避免组件之间互相引用成环。
 */
export function workspaceSlug(name: string) {
  const base =
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'workspace';
  return `${base}-${Math.random().toString(36).slice(2, 8)}`;
}
