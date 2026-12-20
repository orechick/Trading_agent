/** Server-side fetch to the backend: adds the shared API key so the backend can refuse everyone else. */
export function backendFetch(url: string, init: RequestInit & { next?: { revalidate?: number } } = {}): Promise<Response> {
  const token = process.env.BACKEND_API_TOKEN;
  const headers = new Headers(init.headers);
  if (token) headers.set("x-api-key", token);
  return fetch(url, { ...init, headers });
}
