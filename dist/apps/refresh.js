// Keeping an app's data fresh without being asked. An app may say how often
// its sources should be read again, or at what time of day; the extension
// does the reading in the background, so the page opens with fresh data. It
// only happens while the browser is running.
export const REFRESH_LIMITS = { minMinutes: 15, maxMinutes: 24 * 60 };
const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
/** The plan as it may be stored, or the reasons it may not. No plan at all is fine. */
export function readRefreshPlan(input) {
    if (input === undefined || input === null)
        return { errors: [] };
    if (!isRecord(input))
        return { errors: ['"refresh" must be {"everyMinutes": 60} or {"at": "07:30"}.'] };
    const errors = [];
    const plan = {};
    if (input.everyMinutes !== undefined) {
        const minutes = Number(input.everyMinutes);
        if (!Number.isInteger(minutes) || minutes < REFRESH_LIMITS.minMinutes || minutes > REFRESH_LIMITS.maxMinutes) {
            errors.push(`"refresh.everyMinutes" must be a whole number from ${REFRESH_LIMITS.minMinutes} to ${REFRESH_LIMITS.maxMinutes}.`);
        }
        else
            plan.everyMinutes = minutes;
    }
    if (input.at !== undefined) {
        if (typeof input.at !== 'string' || !CLOCK.test(input.at))
            errors.push('"refresh.at" must be a time of day like "07:30".');
        else
            plan.at = input.at;
    }
    if (plan.everyMinutes !== undefined && plan.at !== undefined)
        errors.push('"refresh" takes "everyMinutes" or "at", not both.');
    if (errors.length === 0 && plan.everyMinutes === undefined && plan.at === undefined) {
        errors.push('"refresh" must be {"everyMinutes": 60} or {"at": "07:30"}.');
    }
    return errors.length ? { errors } : { plan, errors };
}
export const samePlan = (a, b) => (a?.everyMinutes ?? 0) === (b?.everyMinutes ?? 0) && (a?.at ?? '') === (b?.at ?? '');
/** When the next reading is due, in ms since the epoch, by the local clock of `now`. */
export function nextRefresh(plan, now) {
    if (plan.at) {
        const [hours, minutes] = plan.at.split(':').map(Number);
        const due = new Date(now);
        due.setHours(hours, minutes, 0, 0);
        if (due.getTime() <= now.getTime())
            due.setDate(due.getDate() + 1);
        return due.getTime();
    }
    return now.getTime() + (plan.everyMinutes ?? REFRESH_LIMITS.maxMinutes) * 60_000;
}
export const REFRESH_ALARM = 'oa-app-refresh:';
export const refreshAlarmName = (appId) => `${REFRESH_ALARM}${appId}`;
export const appIdFromAlarm = (name) => name.startsWith(REFRESH_ALARM) ? name.slice(REFRESH_ALARM.length) : null;
