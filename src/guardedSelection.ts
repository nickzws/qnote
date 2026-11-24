/** Wait for a note to load, then verify that navigation is still safe. */
export async function guardedSelection<T>(
  read: () => Promise<T>,
  isCurrent: () => boolean,
  isSaved: () => boolean,
): Promise<
  { kind: "ready"; value: T } | { kind: "cancelled" } | { kind: "dirty" }
> {
  const value = await read();
  if (!isCurrent()) return { kind: "cancelled" };
  if (!isSaved()) return { kind: "dirty" };
  return { kind: "ready", value };
}
