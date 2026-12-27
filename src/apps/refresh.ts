// Keeping an app's data fresh without being asked. An app may say how often
// its sources should be read again, or at what time of day; the extension
// does the reading in the background, so the page opens with fresh data. It
// only happens while the browser is running.

export interface RefreshPlan {
  /** Read again this often. At least 15. */
  everyMinutes?: number;
  /** Read once a day at this local time, "07:30". */
  at?: string;
}

export const REFRESH_LIMITS = { minMinutes: 15, maxMinutes: 24 * 60 };
const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The plan as it may be stored, or the reasons it may not. No plan at all is fine. */
export function readRefreshPlan(input: unknown): { plan?: RefreshPlan; errors: string[] } {
  if (input === undefined || input === null) return { errors: [] };
  if (!isRecord(input)) return { errors: ['"refresh" must be {"everyMinutes": 60} or {"at": "07:30"}.'] };
  const errors: string[] = [];
  const plan: RefreshPlan = {};
  if (input.everyMinutes !== undefined) {
    const minutes = Number(input.everyMinutes);
    if (!Number.isInteger(minutes) || minutes < REFRESH_LIMITS.minMinutes || minutes > REFRESH_LIMITS.maxMinutes) {
      errors.push(`"refresh.everyMinutes" must be a whole number from ${REFRESH_LIMITS.minMinutes} to ${REFRESH_LIMITS.maxMinutes}.`);
    } else plan.everyMinutes = minutes;
  }
  if (input.at !== undefined) {
    if (typeof input.at !== 'string' || !CLOCK.test(input.at)) errors.push('"refresh.at" must be a time of day like "07:30".');
    else plan.at = input.at;
  }
  if (plan.everyMinutes !== undefined && plan.at !== undefined) errors.push('"refresh" takes "everyMinutes" or "at", not both.');
  if (errors.length === 0 && plan.everyMinutes === undefined && plan.at === undefined) {
    errors.push('"refresh" must be {"everyMinutes": 60} or {"at": "07:30"}.');
  }
  return errors.length ? { errors } : { plan, errors };
}

export const samePlan = (a?: RefreshPlan, b?: RefreshPlan): boolean =>
  (a?.everyMinutes ?? 0) === (b?.everyMinutes ?? 0) && (a?.at ?? '') === (b?.at ?? '');

/** When the next reading is due, in ms since the epoch, by the local clock of `now`. */
export function nextRefresh(plan: RefreshPlan, now: Date): number {
  if (plan.at) {
    const [hours, minutes] = plan.at.split(':').map(Number) as [number, number];
    const due = new Date(now);
    due.setHours(hours, minutes, 0, 0);
    if (due.getTime() <= now.getTime()) due.setDate(due.getDate() + 1);
    return due.getTime();
  }
  return now.getTime() + (plan.everyMinutes ?? REFRESH_LIMITS.maxMinutes) * 60_000;
}

export const REFRESH_ALARM = 'oa-app-refresh:';
export const refreshAlarmName = (appId: string): string => `${REFRESH_ALARM}${appId}`;
export const appIdFromAlarm = (name: string): string | null =>
  name.startsWith(REFRESH_ALARM) ? name.slice(REFRESH_ALARM.length) : null;
