/**
 * The page the smoke tests save (dev/smoke.ts, dev/smoke-firefox.ts), served on the test
 * server's origin (the extension has access to its server): an article between navigation and a
 * footer, and what its description must and mustn't have.
 */
export const ARTICLE_TITLE = 'Why owls sleep in the day';

export const ARTICLE = `<!doctype html><html><head><title>${ARTICLE_TITLE}</title></head><body>
<nav><a href="/">Home</a> · <a href="/about">About</a></nav>
<article><h1>${ARTICLE_TITLE}</h1>
${Array.from(
  { length: 6 },
  (_, i) =>
    `<p>Paragraph ${i + 1}: owls hunt at night, when their prey is about and their hearing ` +
    `gives them the edge over everything else in the dark wood. <em>Barn owls</em> in ` +
    `particular find mice by sound alone, even under snow.</p>`,
).join('\n')}
<h2>What they eat</h2><ul><li>Mice</li><li>Voles</li></ul>
<p><img src="/owl.jpg" alt="An owl"> More at <a href="https://example.org/owls">example.org</a>.</p>
</article><footer>© Owl Weekly</footer></body></html>`;

/** Throws unless `body` is the article as Markdown, without the page around it or images. */
export function checkDescription(body: string) {
  for (const part of [
    'owls hunt at night',
    '## What they eat',
    '- Mice',
    '_Barn owls_',
    '[example.org](https://example.org/owls)',
  ])
    if (!body.includes(part)) throw new Error(`The description lacks ${part}:\n${body}`);
  for (const part of ['Owl Weekly', 'owl.jpg', 'About'])
    if (body.includes(part)) throw new Error(`The description has ${part}:\n${body}`);
}
