export function formatDuration(ms) {
  const value = Math.max(0, Number(ms) || 0);
  if (value < 1000) return `${Math.round(value)} ms`;
  const tenths = Math.round(value / 100) / 10;
  if (tenths < 60) return `${tenths.toFixed(1)} s`;
  const totalSeconds = Math.round(value / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const rest = totalSeconds % 60;
  return `${minutes} min ${rest} s`;
}

export async function timePhase(phases, id, label, fn) {
  const start = Date.now();
  try {
    return await fn();
  } finally {
    const ms = Date.now() - start;
    phases.push({ id, label, ms });
    console.log(`Tijd ${label}: ${formatDuration(ms)}`);
  }
}
