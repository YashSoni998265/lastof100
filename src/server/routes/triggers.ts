import { Hono } from 'hono';
import type { TriggerResponse } from '@devvit/web/shared';
import { ensureDayPost, today } from '../core/game';

export const triggers = new Hono();

/** When the app is installed, post today's island straight away. */
triggers.post('/on-app-install', async (c) => {
  try {
    await ensureDayPost(today());
  } catch (error) {
    console.error(`Error creating post on install: ${String(error)}`);
  }
  return c.json<TriggerResponse>({}, 200);
});

/** When a new version is installed, make sure today's post exists. */
triggers.post('/on-app-upgrade', async (c) => {
  try {
    await ensureDayPost(today());
  } catch (error) {
    console.error(`Error creating post on upgrade: ${String(error)}`);
  }
  return c.json<TriggerResponse>({}, 200);
});
