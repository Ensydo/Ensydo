import * as core from '@ensydo/kernel';
import type { ViewLinkInfo } from '@ensydo/kernel';
import * as api from './api';
import { app } from './app.svelte';
import { expiresAt, type Expiry } from './link-labels';
import { serverUrl } from './native/platform';

/**
 * A list's live read-only link (core view-links.ts) in the share dialog: made, copied, changed
 * and turned off by the list's owner, on this app's engine and API.
 */

/** The server's address (the apps' own origin isn't it) */
const origin = () => serverUrl() || location.origin;

const sharer = (): core.LinkSharer => ({
  engine: app.engine!,
  api: api.sharing,
  me: app.me!.id,
  links: api.viewLinks,
  people: async (id) => app.linkPeople(id),
});

/** The link as the owner copies it, or null (none on this account's devices, or turned off) */
export async function linkUrl(listId: string): Promise<string | null> {
  const engine = app.engine;
  if (!engine) return null;
  const kept = await core.viewLinkOf(engine, listId);
  if (!kept || kept.off || !kept.token || !kept.secret) return null;
  return core.viewLinkUrl(origin(), kept.token, kept.secret);
}

/** The list's link on the server (who opened it how often, its expiry), or null */
export const linkInfo = (listId: string): Promise<ViewLinkInfo | null> => api.viewLinks.get(listId);

/** Makes the list's link (the list must be on the server first): returns it to copy */
export async function createLink(
  listId: string,
  expiry: Expiry,
  layout: core.ViewLinkLayout,
): Promise<string> {
  await app.syncNow();
  const { token, secret } = await core.createViewLink(sharer(), listId, expiresAt(expiry), layout);
  app.changed();
  // The pull says the list has a link now (its mark in the header).
  void app.syncNow();
  return core.viewLinkUrl(origin(), token, secret);
}

export async function changeExpiry(listId: string, expiry: Expiry) {
  await core.setViewLinkExpiry(sharer(), listId, expiresAt(expiry));
  app.changed();
}

/** How the link shows the list as its owner picked it, or null (not picked: the list's layout) */
export async function linkLayout(listId: string): Promise<core.ViewLinkLayout | null> {
  const engine = app.engine;
  if (!engine) return null;
  return (await core.viewLinkOf(engine, listId))?.layout ?? null;
}

/** Shows the list on its link as a list or a board (sealed again: open pages switch) */
export async function changeLayout(listId: string, layout: core.ViewLinkLayout) {
  await core.setViewLinkLayout(sharer(), listId, layout);
  app.changed();
}

/** Turns the link off and gives the list a new key (core turnOffViewLink) */
export async function turnOff(listId: string) {
  await core.turnOffViewLink(sharer(), listId);
  app.changed();
  void app.syncNow();
}

/** Whether a list has a link (the last pull's word): its mark in the header, editors' row */
export const hasLink = (listId: string | null | undefined) =>
  !!listId && !!app.spaces.find((s) => s.id === listId)?.link;
