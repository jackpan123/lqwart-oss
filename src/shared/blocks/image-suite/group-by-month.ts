/**
 * 按月分组 —— 资产网格的分组头。
 *
 * 分组**键**由服务端给(AssetLibraryItem.groupKey,UTC 的 'YYYY-MM'),这里只
 * 把键翻成人看的标签。这个分工不是随意的:游标分页下若让前端从 createdAt
 * 自己切分,跨页边界会把同一个月的组头渲染两次。
 */

export interface MonthGroup<T> {
  key: string;
  label: string;
  items: T[];
}

/** 'YYYY-MM' → `This Month` / `July` / `July 2025`(跨年才带年份)。 */
export function monthLabel(groupKey: string, now: Date = new Date()): string {
  const [year, month] = groupKey.split('-').map(Number);
  if (year === now.getUTCFullYear() && month === now.getUTCMonth() + 1) {
    return 'This Month';
  }

  const name = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString(
    'en-US',
    { month: 'long', timeZone: 'UTC' }
  );
  return year === now.getUTCFullYear() ? name : `${name} ${year}`;
}

/**
 * 假定 items 已按 createdAt 倒序到达(游标契约的前提)。同一个 key 不连续时
 * 会分成两组 —— 那说明后端排序出了问题,不该由这里吸收。
 */
export function groupByMonth<T extends { groupKey: string }>(
  items: readonly T[],
  now: Date = new Date()
): MonthGroup<T>[] {
  const groups: MonthGroup<T>[] = [];

  for (const item of items) {
    const current = groups.at(-1);
    if (current?.key === item.groupKey) {
      current.items.push(item);
      continue;
    }
    groups.push({
      key: item.groupKey,
      label: monthLabel(item.groupKey, now),
      items: [item],
    });
  }

  return groups;
}
