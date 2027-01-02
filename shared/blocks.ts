export function moveBlock<T>(items: T[], from: number, to: number) {
  if (from < 0 || from >= items.length || to < 0 || to >= items.length || to === from) return false;
  items.splice(to, 0, items.splice(from, 1)[0]);
  return true;
}
