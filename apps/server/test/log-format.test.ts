import { describe, expect, it } from 'vitest';
import { installLogFormat, logfmtLine } from '../src/log-format';

function capture(env: NodeJS.ProcessEnv = {}) {
  const lines: string[] = [];
  const target = { debug() {}, log() {}, info() {}, warn() {}, error() {} } as unknown as Console;
  installLogFormat(env, target, (stream, line) => lines.push(`${stream}: ${line}`));
  return { target, lines };
}

describe('log format', () => {
  it('gives every console line a level Grafana can read', () => {
    const { target, lines } = capture();
    target.log('server listening on http://0.0.0.0:8787');
    target.info('reminder emails sent: 2');
    target.warn('push failed:', 'gone');
    target.error(new Error('boom').message);
    expect(lines).toEqual([
      'stdout: level=info msg="server listening on http://0.0.0.0:8787"',
      'stdout: level=info msg="reminder emails sent: 2"',
      'stderr: level=warn msg="push failed: gone"',
      'stderr: level=error msg="boom"',
    ]);
  });

  it('keeps a multi-line message on one line', () => {
    expect(logfmtLine('error', ['a "b"\n  at c'])).toBe('level=error msg="a \\"b\\"\\n  at c"');
  });

  it('keeps the plain console with ENSYDO_LOG_FORMAT=text', () => {
    const { target, lines } = capture({ ENSYDO_LOG_FORMAT: 'text' });
    target.warn('x');
    expect(lines).toEqual([]);
  });
});
