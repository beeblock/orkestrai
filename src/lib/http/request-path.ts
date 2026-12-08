/** Reject protocol-relative action paths before SvelteKit resolves or enhances a form action. */
export function rejectAmbiguousRequestPath(pathname: string): Response | null {
  return pathname.startsWith('//') ? new Response('Invalid request path', { status: 400 }) : null;
}
