import { registerAs } from '@nestjs/config';

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export default registerAs('view', () => ({
  /** How many view snapshots to retain per agent (older rows are removed after updates). */
  keepHistory: parsePositiveInt(process.env.VIEW_KEEP_HISTORY, 1),
}));
