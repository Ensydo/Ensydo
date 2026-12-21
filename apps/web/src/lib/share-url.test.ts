import { afterEach, describe, expect, it, vi } from 'vitest';
import { LinkIndex } from '@ensydo/kernel';

const server = vi.hoisted(() => ({ url: '' }));
vi.mock('./native/platform.js', () => ({ serverUrl: () => server.url }));
const { shareUrl } = await import('./routes');

describe('shareUrl', () => {
  const list = '00000000-0000-4000-8000-0000000000bb';
  const task = '00000000-0000-4000-8000-0000000000c1';
  const links = new LinkIndex([{ id: task, listId: list }], [{ id: list }]);
  afterEach(() => vi.unstubAllGlobals());

  it('links to the page the app runs on, in the browser', () => {
    vi.stubGlobal('location', { origin: 'https://ensydo.example' });
    expect(shareUrl(links, list, task)).toMatch(/^https:\/\/ensydo\.example\/t\/\w+$/);
  });
  it('links to the server from the Android app, not its https://localhost', () => {
    server.url = 'https://ensydo.example';
    vi.stubGlobal('location', { origin: 'https://localhost' });
    expect(shareUrl(links, list)).toMatch(/^https:\/\/ensydo\.example\/l\/\w+$/);
    server.url = '';
  });
});
