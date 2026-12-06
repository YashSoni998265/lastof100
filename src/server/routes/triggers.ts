import { Hono } from 'hono';
import type { TriggerResponse } from '@devvit/web/shared';
import { ensureDayPost, ensureHubPost, today } from '../core/game';

export const triggers = new Hono();

/** Makes sure today's island post and the pinned "always today" post exist. */
const setUp = async (when: string) => {
  try {
    await ensureDayPost(today());
  } catch (error) {
    console.error(`Error creating post on ${when}: ${String(error)}`);
  }
  try {
    await ensureHubPost();
  } catch (error) {
    console.error(`Error creating the always-today post on ${when}: ${String(error)}`);
  }
};

/** When the app is installed, post today's island straight away. */
triggers.post('/on-app-install', async (c) => {
  await setUp('install');
  return c.json<TriggerResponse>({}, 200);
});

/** When a new version is installed, make sure today's post and the pinned post exist. */
triggers.post('/on-app-upgrade', async (c) => {
  await setUp('upgrade');
  return c.json<TriggerResponse>({}, 200);
});
