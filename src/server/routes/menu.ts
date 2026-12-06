import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context } from '@devvit/web/server';
import { ensureDayPost, ensureHubPost, today } from '../core/game';
import { getStats } from '../core/stats';

export const menu = new Hono();

/** Moderator tool: make sure today's island post exists and open it. */
menu.post('/post-create', async (c) => {
  try {
    const postId = await ensureDayPost(today());
    return c.json<UiResponse>({ navigateTo: `https://reddit.com/r/${context.subredditName}/comments/${postId.replace('t3_', '')}` }, 200);
  } catch (error) {
    console.error(`Error creating post: ${String(error)}`);
    return c.json<UiResponse>({ showToast: 'Could not create the island post' }, 400);
  }
});

/** Moderator tool: make sure the pinned "always today" post exists and open it. */
menu.post('/post-hub', async (c) => {
  try {
    const postId = await ensureHubPost();
    return c.json<UiResponse>({ navigateTo: `https://reddit.com/r/${context.subredditName}/comments/${postId.replace('t3_', '')}` }, 200);
  } catch (error) {
    console.error(`Error creating the always-today post: ${String(error)}`);
    return c.json<UiResponse>({ showToast: 'Could not create the always-today post' }, 400);
  }
});

/** Moderator tool: a quick summary of who has been playing. */
menu.post('/stats', async (c) => {
  try {
    const st = await getStats(today(), 1);
    const d = st.days[0];
    const a = st.allTime;
    const text = `Today: ${d.opens} opens, ${d.players} players, ${d.ranked + d.practice} matches. All time: ${a.players} players, ${a.matches} matches, ${a.wins} wins. Open the game > Player log for details.`;
    return c.json<UiResponse>({ showToast: text }, 200);
  } catch (error) {
    console.error(`stats menu failed: ${String(error)}`);
    return c.json<UiResponse>({ showToast: 'Could not load the player stats' }, 400);
  }
});
