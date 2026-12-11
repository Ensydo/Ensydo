import { describe, expect, it } from 'vitest';
import { clock, groupOf, kindOf, peaks, typeLabel } from './attachment-kind';

const f = (name: string, type = '') => ({ name, type });

describe('kindOf', () => {
  it('tells the kinds apart by type, else by the name', () => {
    expect(kindOf(f('a.jpg', 'image/jpeg'))).toBe('image');
    expect(kindOf(f('a.heic', 'image/heic'))).toBe('other');
    expect(kindOf(f('a.mp4', 'video/mp4'))).toBe('video');
    expect(kindOf(f('a.pdf', 'application/pdf'))).toBe('pdf');
    expect(kindOf(f('a.pdf'))).toBe('pdf');
    // Stored without a type (the CLI before vTZ504EZ): by the ending, as with one.
    expect(kindOf(f('1-home-peek.mp4'))).toBe('video');
    expect(kindOf(f('shot.PNG'))).toBe('image');
    expect(kindOf(f('memo.m4a'))).toBe('audio');
    expect(kindOf(f('frames.json'))).toBe('text');
    expect(kindOf(f('memo.m4a', 'audio/mp4'))).toBe('audio');
    expect(kindOf(f('notes.txt', 'text/plain'))).toBe('text');
    expect(kindOf(f('costs.csv', 'text/csv'))).toBe('sheet');
    expect(kindOf(f('Costs 2026.xlsx', 'application/octet-stream'))).toBe('sheet');
    expect(
      kindOf(
        f('Letter.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
      ),
    ).toBe('doc');
    expect(kindOf(f('deck.pptx'))).toBe('slides');
    expect(kindOf(f('backup.zip', 'application/zip'))).toBe('zip');
    expect(kindOf(f('track.gpx', 'application/gpx+xml'))).toBe('other');
  });

  it('groups them for the list', () => {
    expect(groupOf('image')).toBe('media');
    expect(groupOf('video')).toBe('media');
    expect(groupOf('pdf')).toBe('page');
    expect(groupOf('sheet')).toBe('page');
    expect(groupOf('audio')).toBe('audio');
    expect(groupOf('zip')).toBe('row');
    expect(groupOf('other')).toBe('row');
  });
});

describe('typeLabel', () => {
  it('is the extension, the subtype or FILE', () => {
    expect(typeLabel(f('Costs.xlsx'))).toBe('XLSX');
    expect(typeLabel(f('archive.tar.gz'))).toBe('GZ');
    expect(typeLabel(f('README', 'text/plain'))).toBe('FILE');
    expect(typeLabel(f('clip', 'video/mp4'))).toBe('MP4');
    expect(typeLabel(f('data.geojson'))).toBe('FILE');
  });
});

describe('clock', () => {
  it('writes lengths as m:ss or h:mm:ss', () => {
    expect(clock(0)).toBe('0:00');
    expect(clock(72.9)).toBe('1:12');
    expect(clock(3723)).toBe('1:02:03');
    expect(clock(-3)).toBe('0:00');
  });
});

describe('peaks', () => {
  it('gives each bar the loudest sample of its stretch, the loudest bar 1', () => {
    const s = new Float32Array([0.1, -0.5, 0.2, 0.25, 0, -0.1]);
    expect(peaks(s, 3)).toEqual([1, 0.5, 0.2]);
  });
  it('is flat for silence and empty input', () => {
    expect(peaks(new Float32Array(10), 2)).toEqual([0, 0]);
    expect(peaks(new Float32Array(0), 3)).toEqual([0, 0, 0]);
  });
  it('looks at a strided sample of long input', () => {
    const s = new Float32Array(1_000_000).fill(0.5);
    const out = peaks(s, 10, 1000);
    expect(out).toHaveLength(10);
    expect(out.every((v) => v === 1)).toBe(true);
  });
});
