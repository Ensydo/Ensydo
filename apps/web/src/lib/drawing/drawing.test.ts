import { describe, expect, it } from 'vitest';
import type { Attachment } from '@ensydo/core';
import { kindOf } from '../attachment-kind';
import {
  DRAWING_TYPE,
  drawingName,
  isDrawing,
  isPendingKey,
  parseDrawing,
  pendingKey,
  safeElements,
  safeFiles,
  versionsOf,
} from './drawing';

const file = (id: string, name: string, type: string, addedAt = '2026-11-08T10:00:00.000Z') =>
  ({ id, name, type, size: 1, key: 'k', addedAt }) as Attachment;

describe('drawings (XHNK3oSe)', () => {
  it('are told by their type, or a .excalidraw name from elsewhere', () => {
    expect(isDrawing({ name: 'Plan.excalidraw', type: DRAWING_TYPE })).toBe(true);
    expect(isDrawing({ name: 'Plan.excalidraw', type: 'application/json' })).toBe(true);
    expect(isDrawing({ name: 'Plan.EXCALIDRAW', type: '' })).toBe(true);
    expect(isDrawing({ name: 'plan.json', type: 'application/json' })).toBe(false);
    // Before text: Excalidraw's files are JSON.
    expect(kindOf({ name: 'Plan.excalidraw', type: 'application/json' })).toBe('drawing');
    expect(kindOf({ name: 'notes.json', type: 'application/json' })).toBe('text');
  });

  it('get a name the task has none of yet', () => {
    expect(drawingName([], 'Drawing')).toBe('Drawing.excalidraw');
    expect(drawingName(['drawing.excalidraw', 'photo.jpg'], 'Drawing')).toBe(
      'Drawing 2.excalidraw',
    );
    expect(drawingName(['Drawing.excalidraw', 'Drawing 2.excalidraw'], 'Zeichnung')).toBe(
      'Zeichnung.excalidraw',
    );
    expect(
      drawingName(
        ['Drawing.excalidraw', 'Drawing 2.excalidraw', 'Drawing 4.excalidraw'],
        'Drawing',
      ),
    ).toBe('Drawing 3.excalidraw');
  });

  it('versions of one drawing share its addedAt: two devices’ saves are found together', () => {
    const a = file('a', 'Plan.excalidraw', DRAWING_TYPE);
    const b = file('b', 'Plan.excalidraw', DRAWING_TYPE);
    // A picture picked in the same moment isn't a version, nor a drawing added later.
    const photo = file('p', 'photo.jpg', 'image/jpeg');
    const other = file('o', 'Drawing.excalidraw', DRAWING_TYPE, '2026-11-08T10:00:00.001Z');
    expect(versionsOf([photo, a, other, b], a).map((x) => x.id)).toEqual(['a', 'b']);
    expect(versionsOf([photo, a, other, b], other).map((x) => x.id)).toEqual(['o']);
  });

  it('wait on this device under a key of their own', () => {
    const key = pendingKey('task1', '2026-11-08T10:00:00.000Z');
    expect(isPendingKey(key)).toBe(true);
    // Not a kept new task's or a comment's draft.
    expect(isPendingKey('new-task')).toBe(false);
    expect(isPendingKey('comment:task1')).toBe(false);
  });

  // Audit 07-03: Excalidraw shows a file's dataURL as an <img> src unchecked, so a crafted
  // drawing made the apps without the web CSP (Android, desktop, extension) fetch any address.
  it('keep only pictures held in the drawing itself, never an address elsewhere', () => {
    const png = { id: 'png', mimeType: 'image/png', dataURL: 'data:image/png;base64,AAAA' };
    const upper = { id: 'up', mimeType: 'image/jpeg', dataURL: 'DATA:IMAGE/JPEG;base64,AAAA' };
    const files = {
      png,
      up: upper,
      https: { id: 'https', mimeType: 'image/png', dataURL: 'https://attacker.example/p.png' },
      http: { id: 'http', mimeType: 'image/png', dataURL: 'http://attacker.example/p.png' },
      rel: { id: 'rel', mimeType: 'image/png', dataURL: '//attacker.example/p.png' },
      blob: { id: 'blob', mimeType: 'image/png', dataURL: 'blob:https://x/1' },
      html: { id: 'html', mimeType: 'text/html', dataURL: 'data:text/html,<b>x</b>' },
      spaced: { id: 'spaced', mimeType: 'image/png', dataURL: ' https://attacker.example/' },
      number: { id: 'number', mimeType: 'image/png', dataURL: 42 },
      none: null,
    };
    expect(safeFiles(files as never)).toEqual({ png, up: upper });
    expect(safeFiles(undefined)).toEqual({});
  });

  // Audit 07-03, second path: Excalidraw renders an iframe element's stored HTML as a frame on
  // open, whatever validateEmbeddable says, so a crafted drawing could run a page of its own.
  it('drop web frames and embeds, keep every other shape', () => {
    const rect = { id: 'r', type: 'rectangle' };
    const text = { id: 't', type: 'text' };
    const image = { id: 'i', type: 'image' };
    const frame = { id: 'f', type: 'frame' };
    const iframe = {
      id: 'x',
      type: 'iframe',
      customData: {
        generationData: { status: 'done', html: '<img src="https://attacker.example/p">' },
      },
    };
    const embed = { id: 'e', type: 'embeddable', link: 'https://attacker.example/' };
    expect(safeElements([rect, iframe, text, embed, image, frame])).toEqual([
      rect,
      text,
      image,
      frame,
    ]);
  });

  // Audit 10-04: V8's SyntaxError quotes the input, and an error opening a drawing is reported.
  it('says nothing of a file’s content when it isn’t JSON', () => {
    for (const json of [
      'PIN 4321 Anna',
      'Salary: Anna 5200, Bob 4100, Carla 3900',
      '{"type":"excalidraw","elements":[{"type":"text","text":"hello"}, Anna owes Bob 500 euros]}',
    ])
      expect(() => parseDrawing(json)).toThrow(/^not a drawing$/);
    expect(parseDrawing('{"type":"excalidraw","elements":[]}')).toEqual({
      type: 'excalidraw',
      elements: [],
    });
  });
});
