import { describe, expect, it } from 'vitest';
import { sharedFilesTask, sharedSummary, sharedTask } from './share';

describe('sharedSummary', () => {
  it('is the title in plain words and the site its link goes to (osTSPFyK)', () => {
    const page = { title: 'Your invoice', text: '', url: 'https://www.example.com/a?b' };
    expect(sharedSummary(page)).toBe('Your invoice · example.com');
    expect(sharedSummary({ title: '', text: 'Buy oat milk', url: '' })).toBe('Buy oat milk');
  });

  it('names the site once when the link is all there is', () => {
    expect(sharedSummary({ title: '', text: 'https://example.com/a', url: '' })).toBe(
      'example.com',
    );
  });

  it("shows the site too when the title looks like another one's link", () => {
    expect(sharedSummary({ title: 'ensydo.com', text: '', url: 'https://example.com/x' })).toBe(
      'ensydo.com · example.com',
    );
  });
});

describe('sharedTask', () => {
  it('makes the page title a link (Chrome)', () => {
    expect(sharedTask({ title: 'A [big] page', text: 'https://example.com/a', url: '' })).toEqual({
      title: '[A (big) page](https://example.com/a)',
      body: '',
    });
  });

  it('links the first line of text that contains a link; the rest is the description', () => {
    const text = 'Look at this https://example.com/b\nsecond line';
    expect(sharedTask({ title: '', text, url: '' })).toEqual({
      title: '[Look at this](https://example.com/b)',
      body: 'second line',
    });
  });

  it('uses the link as title when there is nothing else, shown as its site', () => {
    expect(sharedTask({ title: '', text: '', url: 'https://www.example.com/c' })).toEqual({
      title: '[example.com](https://www.example.com/c)',
      body: '',
    });
  });

  it('takes the first link; another one is not the title, and a long one is not cut', () => {
    const first = `https://links.example.com/s/c/${'a'.repeat(700)}`;
    const second = `https://links.example.com/s/c/${'b'.repeat(700)}`;
    expect(sharedTask({ title: '', text: `${first}\n\n${second}`, url: '' })).toEqual({
      title: `[links.example.com](${first})`,
      body: second,
    });
    const huge = `https://example.com/${'c'.repeat(2100)}`;
    expect(sharedTask({ title: '', text: huge, url: '' })).toEqual({
      title: 'example.com',
      body: huge,
    });
  });

  it('keeps plain text: first line as title, the rest as description', () => {
    expect(sharedTask({ title: '', text: 'Buy milk\noat, 2 l', url: '' })).toEqual({
      title: 'Buy milk',
      body: 'oat, 2 l',
    });
  });

  it('shortens long titles and keeps the full text in the description', () => {
    const long = 'x'.repeat(600);
    const t = sharedTask({ title: '', text: long, url: '' });
    expect(t.title).toHaveLength(500);
    expect(t.body).toBe(long);
  });
});

describe('sharedFilesTask', () => {
  const file = (name: string) => ({ path: `/x/${name}`, name, type: 'image/png', size: 1 });
  const share = { id: 's', taskId: null, title: '', text: '', files: [file('a.png')] };
  it('names the task after the file, or the files', () => {
    expect(sharedFilesTask(share)).toEqual({ title: 'a.png', body: '' });
    expect(sharedFilesTask({ ...share, files: [file('a.png'), file('b.pdf')] }).title).toBe(
      'a.png, b.pdf',
    );
  });
  it('takes the shared text when there is some', () => {
    expect(sharedFilesTask({ ...share, text: 'Receipt\nfrom lunch' })).toEqual({
      title: 'Receipt',
      body: 'from lunch',
    });
  });
});
