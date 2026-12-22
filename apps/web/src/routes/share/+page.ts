import { redirect } from '@sveltejs/kit';
import { stashShare } from '#lib/share.js';
import type { PageLoad } from './$types';

// Web Share Target (see manifest.webmanifest): keep what was shared for the app, which saves it
// as a task once unlocked, and drop it from the URL. The service worker answers this navigation
// from its cache, so the shared content never reaches the server.
export const load: PageLoad = ({ url }) => {
  stashShare(url.searchParams, true);
  redirect(307, '/');
};
