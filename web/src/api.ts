import type { User } from '../../src/auth.js';

export interface Session { token: string; user: User }

/** The server said no. `message` is written for fans, so it can go straight on the screen. */
export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

/** GET, or POST when there is a body. */
export async function api<T>(path: string, options: { token?: string; body?: object } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body) headers['Content-Type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: options.body ? 'POST' : 'GET',
      headers,
      body: options.body && JSON.stringify(options.body),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new ApiError(0, "We can't reach the server. Check your connection and try again.");
  }
  const reply = res.status === 204 ? null : await res.json().catch(() => null); // a proxy error page is not JSON
  if (!res.ok) throw new ApiError(res.status, reply?.error ?? 'Something went wrong. Please try again.');
  return reply as T;
}
