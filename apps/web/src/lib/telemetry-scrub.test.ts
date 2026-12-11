import { LinkIndex } from '@ensydo/core';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { describe, expect, it } from 'vitest';
import { viewPath } from './routes';
import { ScrubbingSpanProcessor, UNTRACED_URLS } from './telemetry-scrub';

/**
 * Nothing a user typed leaves in a span ("Always exclude task details",
 * https://app.ensydo.com/t/5QemksMo): a canary typed into a task (its tag, a link in its
 * description, a calendar's URL) goes into every URL attribute the SDK's instrumentations and
 * our own spans set, and must not come out of the exporter.
 */
const CANARY = 'Zebracanary';
const APP = 'https://ensydo.test';
const LIST = '7194f51f-a83b-447d-83f7-7534d1b4a35b';
const TASK = '0a1b2c3d-4e5f-4061-8a7b-9c8d7e6f5a4b';

function exported(attributes: Record<string, string>[]) {
  const exporter = new InMemorySpanExporter();
  const provider = new TracerProvider({
    spanProcessors: [new ScrubbingSpanProcessor(new SimpleSpanProcessor({ exporter }), [APP])],
  });
  const tracer = provider.getTracer('test');
  for (const a of attributes) {
    // Set at the start and while running, as the instrumentations do.
    const span = tracer.startSpan('span', { attributes: a });
    span.setAttributes(a);
    span.end();
  }
  return exporter.getFinishedSpans();
}

describe('telemetry canary', () => {
  it('sends no tag names, queries or other sites’ paths', () => {
    const tagPage = `${APP}${viewPath(`tag:${CANARY}`, null, new LinkIndex([], []))}`;
    expect(tagPage).toContain(CANARY);
    const spans = exported([
      // documentLoad / documentFetch of the tag view, with a share target's query
      { 'http.url': `${tagPage}?title=${CANARY}#${CANARY}`, 'url.path': `/tag/${CANARY}` },
      // A fetch to the API with a query
      { 'url.full': `${APP}/api/me?q=${CANARY}`, 'url.query': `q=${CANARY}` },
      // resourceFetch of an image in a description, a calendar feed fetched by the browser
      { 'http.url': `https://img.example/${CANARY}.png` },
      { 'url.full': `https://calendar.example/ical/${CANARY}/basic.ics` },
      { 'http.target': `/tag/${CANARY}/t/abcdefgh` },
    ]);
    expect(spans).toHaveLength(5);
    const sent = JSON.stringify(spans.map((s) => s.attributes));
    expect(sent).not.toContain(CANARY);
    expect(spans.map((s) => s.attributes)).toEqual([
      { 'http.url': `${APP}/tag/-`, 'url.path': '/tag/-' },
      { 'url.full': `${APP}/api/me`, 'url.query': '' },
      { 'http.url': 'https://img.example' },
      { 'url.full': 'https://calendar.example' },
      { 'http.target': '/tag/-/t/:id' },
    ]);
  });

  it('sends no list or task codes or IDs: spans carry the user’s ID (HS7FANsw)', () => {
    const links = new LinkIndex([{ id: TASK, listId: LIST }], [{ id: LIST }]);
    const list = viewPath(LIST, null, links);
    const task = `/today/t/${links.taskCode(TASK)}`;
    expect(list).toMatch(/^\/l\/\w{8}$/);
    const spans = exported([
      // documentLoad of a list with a task open, as the browser reopens a tab
      { 'http.url': `${APP}${list}/t/${links.taskCode(TASK)}`, 'url.path': list },
      // A fetch of a list's members and of an attachment
      { 'url.full': `${APP}/api/spaces/${LIST}/members` },
      { 'url.full': `${APP}/api/spaces/${LIST}/files/${TASK}` },
      { 'http.target': task },
    ]);
    expect(spans.map((s) => s.attributes)).toEqual([
      { 'http.url': `${APP}/l/:id/t/:id`, 'url.path': '/l/:id' },
      { 'url.full': `${APP}/api/spaces/:id/members` },
      { 'url.full': `${APP}/api/spaces/:id/files/:id` },
      { 'http.target': '/today/t/:id' },
    ]);
  });
});

describe('untraced requests', () => {
  // Error reports are sent without the account: a fetch span (tagged with the user) and its
  // traceparent would put them in a trace that names it (audit 10-01).
  it('leave error reports, exports, the change stream and feedback out of fetch spans', () => {
    for (const url of [
      `${APP}/api/client-errors`,
      `${APP}/api/telemetry/v1/traces`,
      `${APP}/api/sync/events`,
      // Feedback, here and on app.ensydo.com (ouzTWmji)
      `${APP}/api/feedback`,
      `https://app.ensydo.com/api/feedback/replies`,
      `${APP}/api/feedback/admin/0b5e6a4e-2f1c-4c55-9d7e-0123456789ab/draft`,
      // Anonymous usage statistics (pYYOGHqD)
      `${APP}/api/usage`,
      `https://app.ensydo.com/api/usage`,
    ])
      expect(UNTRACED_URLS.some((r) => r.test(url))).toBe(true);
    expect(UNTRACED_URLS.some((r) => r.test(`${APP}/api/sync/push`))).toBe(false);
  });
});
