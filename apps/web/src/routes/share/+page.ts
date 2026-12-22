import { redirect } from '@sveltejs/kit';
import { stashShare } from '#lib/share.js';
import type { PageLoad } from './$types';

// Web Share Target (see manifest.webmanifest): keep what was shared for the app, which opens it as
// a new task to add once unlocked (any page can link here, so it's never saved by itself), and
// drop it from the URL. The service worker answers this navigation
// from its cache, so the shared content never reaches the server.
export const load: PageLoad = ({ url }) => {
  stashShare(url.searchParams, true);
  redirect(307, '/');
};
