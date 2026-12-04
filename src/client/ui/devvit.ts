// Safe wrappers around Reddit's client APIs (they are unavailable when testing outside Reddit).
import { context, navigateTo, showLoginPrompt, showToast } from '@devvit/web/client';

export const ctx = () => {
  try {
    return context;
  } catch {
    return undefined;
  }
};

export const toast = (text: string) => {
  try {
    showToast(text);
  } catch {
    console.log('[toast]', text);
  }
};

export const openPost = (postId: string) => {
  try {
    const sub = ctx()?.subredditName;
    const id = postId.replace(/^t3_/, '');
    navigateTo(sub ? `https://www.reddit.com/r/${sub}/comments/${id}` : `https://www.reddit.com/comments/${id}`);
  } catch {
    console.log('[navigate]', postId);
  }
};

export const login = () => {
  try {
    showLoginPrompt();
  } catch {
    toast('Log in to Reddit to play ranked.');
  }
};

export const myAvatarUrl = (): string | null => {
  try {
    return ctx()?.snoovatar ?? null;
  } catch {
    return null;
  }
};
