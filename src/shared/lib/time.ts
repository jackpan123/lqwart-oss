/** Current Unix time in whole seconds. */
export function getTimestamp(): number {
  return Math.floor(Date.now() / 1000);
}
