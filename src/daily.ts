import { DAILY_DAYS } from "./constants.js";
import type { PlayerDoc } from "./db.js";

// Daily login streak (client DAILY in config.js, windows.js daily()): one reward per UTC day on
// the SERVER's clock, so a changed device clock can't skip ahead. Claiming on the day after the
// last claim moves the streak on (day 7 loops back to day 1); missing a day starts it over at
// day 1. The client never writes these fields: claims go through the `claimDaily` message
// (WorldRoom.ts) and only then does the client grant the reward.
export interface DailyState {
  day: number; // streak day claimed last (1..DAILY_DAYS), 0 = never
  last: number; // UTC day index (utcDay) of that claim, -1 = never
}

const DAY_MS = 86_400_000;
export const utcDay = (ms = Date.now()) => Math.floor(ms / DAY_MS);

// The saved state from a player's doc (null / missing fields = a new player), bounded.
export function readDaily(doc: Partial<PlayerDoc> | null): DailyState {
  const day = Number.isInteger(doc?.dailyDay) ? Math.min(DAILY_DAYS, Math.max(0, doc!.dailyDay!)) : 0;
  const last = Number.isInteger(doc?.dailyLast) ? doc!.dailyLast! : -1;
  return { day, last };
}

// Today's streak day (1..DAILY_DAYS) and whether it was claimed.
export function dailyStatus(s: DailyState, today = utcDay()): { today: number; claimed: boolean } {
  if (s.day > 0 && s.last >= today) return { today: s.day, claimed: true }; // (or the clock went back)
  if (s.day > 0 && s.last === today - 1) return { today: (s.day % DAILY_DAYS) + 1, claimed: false };
  return { today: 1, claimed: false };
}

// Claims today's reward. Returns the streak day claimed (1..DAILY_DAYS), or 0 when already claimed today.
export function claimDaily(s: DailyState, today = utcDay()): number {
  const st = dailyStatus(s, today);
  if (st.claimed) return 0;
  s.day = st.today;
  s.last = today;
  return st.today;
}

// What the client is sent: today's streak day, whether it is claimed and when the next UTC day starts.
export function dailyView(s: DailyState, now = Date.now()) {
  return { ...dailyStatus(s, utcDay(now)), nextAt: (utcDay(now) + 1) * DAY_MS, serverTime: now };
}

// The doc fields that store it.
export const dailyFields = (s: DailyState) => ({ dailyDay: s.day, dailyLast: s.last });
