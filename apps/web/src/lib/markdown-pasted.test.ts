// @vitest-environment happy-dom
/**
 * What's pasted from a mail, Word or a web page into a description reads the same after saving,
 * reopening and another edit (6oMzaW6t). What's typed: markdown-typed.test.ts.
 */
import { Editor } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { MarkdownPaste, markdownSchema, ownMarkdown } from './markdown-schema.js';
import { SafeCodeBlock } from './safe-markdown.js';

const PASTES: Record<string, string> = {
  'a mail from Outlook': `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><style><!-- p.MsoNormal{margin:0cm} --></style></head><body lang=DE><!--StartFragment--><div class=WordSection1><p class=MsoNormal>Hallo Anna,<o:p></o:p></p><p class=MsoNormal><o:p>&nbsp;</o:p></p><p class=MsoNormal>Dr. Müller kommt am 24. Dez. um 18 Uhr.<br>Tel.: +49 30 123<o:p></o:p></p><p class=MsoNormal><b><span style='font-size:11pt'>Wichtig:</span></b>bitte <i>pünktlich</i>!<o:p></o:p></p><p class=MsoNormal>Mit freundlichen Grüßen<o:p></o:p></p></div><!--EndFragment--></body></html>`,
  Word: `<html xmlns:o="urn:schemas-microsoft-com:office:office"><body><!--StartFragment--><h1>Protokoll<o:p></o:p></h1><p class=MsoListParagraphCxSpFirst style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; </span></span></span><![endif]>erster Punkt<o:p></o:p></p><p class=MsoListParagraphCxSpLast style='text-indent:-18.0pt;mso-list:l1 level1 lfo2'><![if !supportLists]><span style='mso-list:Ignore'>1.<span>&nbsp;&nbsp; </span></span><![endif]>Nr. 5 kaufen<o:p></o:p></p><table class=MsoTableGrid border=1><tr><td><p class=MsoNormal>Posten</p></td><td><p class=MsoNormal>Betrag</p></td></tr><tr><td><p class=MsoNormal>z. B. Miete</p><p class=MsoNormal>warm</p></td><td><p class=MsoNormal>- 5 €</p></td></tr></table><p class=MsoNormal><u>Ende</u> § 5 Abs. 2</p><!--EndFragment--></body></html>`,
  'a mail from Gmail': `<div dir="ltr">Hi,<div><br></div><div>1. FC Köln spielt</div><div>- 3 Karten</div><div><br></div><div><a href="https://example.com/?a=1&amp;b=2">https://example.com/?a=1&amp;b=2</a></div><div>-- <br><div dir="ltr" class="gmail_signature"><div>A. Smith</div><div>Tel. 030 123</div></div></div><blockquote class="gmail_quote" style="margin:0"><div dir="ltr">Am Mo., 21. Dez. 2026 um 10:00 Uhr schrieb B. Jones &lt;<a href="mailto:b_j@example.com">b_j@example.com</a>&gt;:<br><ul><li>eins</li><li><b>zwei</b>drei</li></ul></div></blockquote></div>`,
  'Google Docs': `<b style="font-weight:normal;" id="docs-internal-guid-1"><h2 dir="ltr"><span style="font-size:16pt">Plan 2027</span></h2><p dir="ltr"><span style="font-weight:700">Fett:</span><span style="font-weight:400">weiter</span></p><br><ol><li dir="ltr"><p dir="ltr"><span>1. Mai frei</span></p></li><ol><li dir="ltr"><p dir="ltr"><span>innen</span></p></li></ol></ol><ul><li dir="ltr" role="checkbox" aria-checked="false"><img src="data:image/png;base64,x" alt="nicht angehakt"><p dir="ltr"><span>Milch</span></p></li></ul></b>`,
  'a web page': `<article><h1>Titel <small>Untertitel</small></h1><p>Von <a href="https://example.com/a_b">A. Autor</a> | 24.12.2026</p><figure><img src="https://example.com/x.png" alt="Bild"><figcaption>Bild: dpa</figcaption></figure><p>Text mit <code>a*b</code>, <kbd>Strg</kbd>+<kbd>C</kbd>, H<sub>2</sub>O und x<sup>2</sup>.</p><dl><dt>Preis</dt><dd>5,00 €</dd></dl><pre><code>if (a) {\n  b();\n}</code></pre><hr><ol start="3"><li>drei</li><li>vier<ul><li>innen</li></ul></li></ol><details><summary>Mehr</summary><p>Inhalt</p></details></article>`,
  'an encyclopedia': `<p><b>Berlin</b> (<span>[bɛʁˈliːn]</span>)<sup id="cite"><a href="#c1">[1]</a></sup> ist die <a href="/wiki/H" title="Hauptstadt">Hauptstadt</a>.</p><table><caption>Klima</caption><thead><tr><th>Monat</th><th>°C</th></tr></thead><tbody><tr><th>Jan.</th><td>-1</td></tr><tr><td colspan="2">Quelle | DWD</td></tr></tbody></table>`,
  'a chat': `<span>Hallo </span><b>Team</b><span>, </span><i>bitte</i><br><span>1) lesen</span><br><span>2) antworten</span><br><code>npm i</code>`,
};

// (ProseMirror reads a paste's own styles by the older name, which happy-dom doesn't have.)
if (!('rules' in CSSStyleSheet.prototype))
  Object.defineProperty(CSSStyleSheet.prototype, 'rules', {
    get(this: CSSStyleSheet) {
      return this.cssRules;
    },
  });

function open(content: string): Editor {
  const element = document.createElement('div');
  document.body.append(element);
  return new Editor({
    element,
    extensions: [
      ...markdownSchema({ readonly: false }),
      SafeCodeBlock,
      ownMarkdown(),
      MarkdownPaste,
    ],
    content,
    contentType: 'markdown',
  });
}

/** The lines on screen (spaces as one, and none at the ends, as they're drawn) */
function lines(editor: Editor): string[] {
  const all: string[] = [];
  editor.state.doc.descendants((node) => {
    if (!node.isTextblock) return true;
    const text = node.textBetween(0, node.content.size, '', (leaf) =>
      leaf.type.name === 'hardBreak' ? '\n' : `(${leaf.type.name})`,
    );
    all.push(...text.split('\n').map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim()));
    return false;
  });
  return all.filter(Boolean);
}

describe('what somebody pasted into a description', () => {
  it.each(
    Object.keys(PASTES).flatMap((from) => [
      [from, 'a paragraph', '', 1],
      [from, 'a list', '- x\n- y', 4],
    ]) as [string, string, string, number][],
  )('from %s into %s reads the same after saving', (from, _place, before, caret) => {
    const editor = open(before);
    editor.commands.setTextSelection(caret);
    editor.view.pasteHTML(PASTES[from]!);
    const pasted = lines(editor);
    expect(pasted.length).toBeGreaterThan(3);

    const again = open(editor.getMarkdown());
    expect(lines(again)).toEqual(pasted);
    again.commands.insertContentAt(0, {
      type: 'paragraph',
      content: [{ type: 'text', text: 'Edit' }],
    });
    expect(lines(open(again.getMarkdown()))).toEqual(['Edit', ...pasted]);
  });
});
