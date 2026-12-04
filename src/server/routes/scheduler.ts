import { Hono } from 'hono';
import { crownChampion, ensureDayPost, today } from '../core/game';

export const scheduler = new Hono();

/** Runs just after 00:00 UTC: crowns yesterday's champion and posts the new island. */
scheduler.post('/daily', async (c) => {
  const d = today();
  try {
    await crownChampion(d - 1);
  } catch (error) {
    console.error(`crown failed: ${String(error)}`);
  }
  try {
    await ensureDayPost(d);
  } catch (error) {
    console.error(`daily post failed: ${String(error)}`);
  }
  return c.json({}, 200);
});
