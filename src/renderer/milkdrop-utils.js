export const MILKDROP_CYCLE_MS = 15000;
export const MILKDROP_TRANSITION_SECONDS = Object.freeze({ default: 2.7, immediate: 0, user: 5.7 });

export function centeredPresetRange(length, maxRows, selectedIndex) {
  const rangeSize = Math.max(0, Math.min(length, maxRows));
  const half = Math.floor(rangeSize / 2);
  const start = Math.max(0, Math.min(selectedIndex - half, length - rangeSize));
  return [start, start + rangeSize - 1];
}
