/** Tests' stand-in for GitHub's API (github.test.ts, pr.test.ts). */
import type { Fetch } from './github-api.ts';

/** A fetch that answers from a table of `METHOD path` → [status, json], and logs the calls. */
export function fakeFetch(
  routes: Record<string, [number, unknown] | ((body: unknown) => [number, unknown])>,
) {
  const calls: { method: string; path: string; body: unknown; auth: string }[] = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    const path = url.replace('https://api.github.com', '');
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({
      method,
      path,
      body,
      auth: (init.headers as Record<string, string>).authorization!,
    });
    const hit = routes[`${method} ${path}`] ?? routes[`${method} ${path.split('?')[0]}`];
    if (!hit) return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
    const [status, json] = typeof hit === 'function' ? hit(body) : hit;
    return new Response(json === null ? null : JSON.stringify(json), { status });
  }) as unknown as Fetch;
  return { f, calls };
}
