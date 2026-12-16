/*
 * The page the native app's hidden WebView loads to draw a Mermaid diagram (AhwwSInz): the same
 * Mermaid the web ships (copied from the web's node_modules into the APK's assets at build time,
 * app/build.gradle `mermaidAsset`), set up as the web sets it up (apps/web/src/lib/diagram-source.ts,
 * diagram-render.ts; apps/web/src/lib/diagram-android-page.test.ts fails when they drift).
 *
 * `EnsydoDiagram.draw(id, source, theme, scale)` answers with `Android.done(id, json)`: the
 * diagram as a PNG (base64) and its size in CSS px, or an error. A PNG, not the SVG: the app
 * draws the picture as it is, with no SVG renderer of its own to match Mermaid's CSS, markers and
 * text layout. SVG shown as an image runs no script and loads nothing, so what Mermaid made
 * needs no cleaning beyond what the web does to the text.
 */
(function () {
  'use strict';

  /** Longest diagram text drawn; longer is an error (the web shows it as code). */
  var MAX_DIAGRAM_TEXT = 20000;
  var MAX_DIAGRAM_EDGES = 400;
  /** Largest side of the picture, in device px (a texture's limit is 4096 on most phones). */
  var MAX_SIDE = 4096;
  /** Most pixels in one picture (4 bytes each in the app's memory: 16 MB). */
  var MAX_PIXELS = 4000000;

  var DIRECTIVE = /%%\{(?:(?!\}%%)[\s\S])*(?:\}%%)?/g;
  var FRONT_MATTER = /^\s*---[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*---[ \t]*(?:\r?\n|$)/;

  /** The text with nothing that configures Mermaid (no directives; of front matter only a plain `title:`). */
  function cleanDiagramSource(source) {
    var text = source.replace(DIRECTIVE, '');
    var front = FRONT_MATTER.exec(text);
    if (front) {
      var t = /^title:[ \t]*([^\r\n]*)$/m.exec(front[1]);
      var title = t && t[1] ? t[1].trim() : '';
      var keep =
        title && /^[^{}[\]&*!|>'"%@`#:]+$/.test(title) ? '---\ntitle: ' + title + '\n---\n' : '';
      text = keep + text.slice(front[0].length);
    }
    return text.trim();
  }

  var MERMAID_SECURE = [
    'secure',
    'securityLevel',
    'startOnLoad',
    'maxTextSize',
    'maxEdges',
    'suppressErrorRendering',
    'dompurifyConfig',
    'htmlLabels',
    'markdownAutoWrap',
    'flowchart',
    'sequence',
    'theme',
    'themeCSS',
    'themeVariables',
    'darkMode',
    'fontFamily',
    'altFontFamily',
    'fontSize',
    'look',
    'layout',
    'elk',
    'arrowMarkerAbsolute',
    'deterministicIds',
    'deterministicIDSeed',
    'legacyMathML',
    'forceLegacyMathML',
  ];

  function mermaidConfig(themeVariables) {
    return {
      startOnLoad: false,
      securityLevel: 'strict',
      htmlLabels: false,
      markdownAutoWrap: true,
      maxTextSize: MAX_DIAGRAM_TEXT,
      maxEdges: MAX_DIAGRAM_EDGES,
      suppressErrorRendering: true,
      secure: MERMAID_SECURE,
      theme: 'base',
      themeVariables: themeVariables,
      fontFamily: String(themeVariables.fontFamily || 'sans-serif'),
      flowchart: { htmlLabels: false, curve: 'basis', padding: 12, wrappingWidth: 200 },
      sequence: { mirrorActors: false, messageAlign: 'center' },
    };
  }

  /** Mermaid's colours from the app's tokens (`t`: the app's colours as #rrggbb, sent by the app). */
  function themeVariables(t) {
    return {
      darkMode: !!t.dark,
      fontFamily: t.fontFamily || 'sans-serif',
      fontSize: '14px',
      background: t.background,
      primaryColor: t.card,
      primaryTextColor: t.foreground,
      primaryBorderColor: t.mutedForeground,
      secondaryColor: t.muted,
      tertiaryColor: t.muted,
      lineColor: t.mutedForeground,
      textColor: t.foreground,
      mainBkg: t.card,
      nodeBorder: t.mutedForeground,
      clusterBkg: t.muted,
      clusterBorder: t.border,
      edgeLabelBackground: t.background,
      titleColor: t.foreground,
      actorBkg: t.card,
      actorBorder: t.mutedForeground,
      actorTextColor: t.foreground,
      actorLineColor: t.border,
      signalColor: t.mutedForeground,
      signalTextColor: t.foreground,
      noteBkgColor: t.muted,
      noteBorderColor: t.border,
      noteTextColor: t.foreground,
    };
  }

  var SVG_NS = 'http://www.w3.org/2000/svg';
  var count = 0;
  var configured = null;

  /** Mermaid's markup as well-formed XML, links as plain groups (an <img> needs XML; nowhere to go anyway). */
  function toXml(svgText) {
    var doc = new DOMParser().parseFromString('<body>' + svgText + '</body>', 'text/html');
    var root = doc.body.querySelector('svg');
    if (!root) throw new Error('no drawing');
    var links = root.querySelectorAll('a');
    for (var i = 0; i < links.length; i++) {
      var a = links[i];
      var g = doc.createElementNS(SVG_NS, 'g');
      ['class', 'transform', 'id'].forEach(function (n) {
        if (a.hasAttribute(n)) g.setAttribute(n, a.getAttribute(n));
      });
      while (a.firstChild) g.appendChild(a.firstChild);
      a.replaceWith(g);
    }
    return root;
  }

  function toPng(root, scale) {
    var box = /^[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)$/.exec(root.getAttribute('viewBox') || '');
    if (!box) throw new Error('no size');
    var w = Number(box[1]);
    var h = Number(box[2]);
    if (!(w > 0 && h > 0)) throw new Error('no size');
    var k = Math.min(scale, MAX_SIDE / w, MAX_SIDE / h, Math.sqrt(MAX_PIXELS / (w * h)));
    var pw = Math.max(1, Math.round(w * k));
    var ph = Math.max(1, Math.round(h * k));
    root.setAttribute('width', String(pw));
    root.setAttribute('height', String(ph));
    root.removeAttribute('style');
    if (!root.getAttribute('xmlns')) root.setAttribute('xmlns', SVG_NS);
    var xml = new XMLSerializer().serializeToString(root);
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        var canvas = document.createElement('canvas');
        canvas.width = pw;
        canvas.height = ph;
        canvas.getContext('2d').drawImage(img, 0, 0, pw, ph);
        var url = canvas.toDataURL('image/png');
        resolve({ width: w, height: h, png: url.slice(url.indexOf(',') + 1) });
      };
      img.onerror = function () {
        reject(new Error('cannot draw'));
      };
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
    });
  }

  /** One at a time (Mermaid isn't reentrant). */
  var queue = Promise.resolve();

  function drawNow(source, theme, scale) {
    var text = cleanDiagramSource(source);
    if (!text) return Promise.reject(new Error('empty'));
    if (text.length > MAX_DIAGRAM_TEXT) return Promise.reject(new Error('too long'));
    var key = theme.dark ? 'dark' : 'light';
    if (configured !== key) {
      var config = mermaidConfig(themeVariables(theme));
      // Silent: Chromium would log Mermaid's messages, which carry the diagram's text, to logcat.
      config.logLevel = 5;
      window.mermaid.initialize(config);
      configured = key;
    }
    var id = 'diagram-' + ++count;
    return window.mermaid
      .render(id, text, document.getElementById('stage'))
      .then(function (r) {
        return toPng(toXml(r.svg), scale);
      })
      .finally(function () {
        var leftover = document.getElementById(id) || document.getElementById('d' + id);
        if (leftover) leftover.remove();
      });
  }

  function draw(id, source, theme, scale) {
    queue = queue
      .then(function () {
        // (A throw in here must not leave the queue rejected: every later diagram would wait on it.)
        return Promise.resolve()
          .then(function () {
            return drawNow(source, theme, scale);
          })
          .then(
            function (r) {
              r.id = id;
              window.Android.done(id, JSON.stringify(r));
            },
            function (e) {
              var m = e && e.message ? String(e.message).split('\n')[0] : 'cannot draw';
              window.Android.done(id, JSON.stringify({ id: id, error: m }));
            },
          );
      })
      .catch(function () {});
  }

  var api = {
    draw: draw,
    cleanDiagramSource: cleanDiagramSource,
    mermaidConfig: mermaidConfig,
    themeVariables: themeVariables,
    MERMAID_SECURE: MERMAID_SECURE,
    MAX_DIAGRAM_TEXT: MAX_DIAGRAM_TEXT,
    MAX_DIAGRAM_EDGES: MAX_DIAGRAM_EDGES,
  };
  if (typeof window !== 'undefined') window.EnsydoDiagram = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
