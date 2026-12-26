/**
 * DesiAkhaada multiplayer Worker.
 *
 * Routes:
 *   GET  /health  -> { ok: true } (also wakes a hibernating room on use)
 *   WS   /ws?mode=create        -> new room (Worker generates the 6-char code)
 *   WS   /ws?code=ABC123        -> existing room Durable Object
 *
 * All room logic lives in RoomDO (src/room.ts). This Worker only:
 * - validates the WebSocket Origin against the allowlist,
 * - generates room codes for creates,
 * - routes the upgrade to the right Durable Object instance.
 *
 * Environment:
 *   ALLOWED_ORIGINS  comma-separated exact origins (default: localhost +
 *                    *.github.io). Set this to your GitHub Pages origin.
 */
import { RoomDO } from './room';

export { RoomDO };

export interface Env {
  ROOMS: DurableObjectNamespace;
  ALLOWED_ORIGINS?: string;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateRoomCode(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < 6; i++) code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return code;
}

export function isOriginAllowed(origin: string | null, env: Env): boolean {
  if (!origin) return false;
  let host = '';
  try { host = new URL(origin).hostname; } catch { return false; }
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') return true;
  if (host.endsWith('.github.io')) return true;
  const list = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean);
  return list.includes(origin.replace(/\/$/, ''));
}

function corsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get('Origin');
  const headers: Record<string, string> = { Vary: 'Origin' };
  if (origin && isOriginAllowed(origin, env)) {
    headers['Access-Control-Allow-Origin'] = origin;
  } else if (!origin) {
    headers['Access-Control-Allow-Origin'] = '*';
  }
  return headers;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/health') {
      return Response.json(
        { ok: true, service: 'desiakhaada-multiplayer', protocol: 1 },
        { headers: corsHeaders(request, env) },
      );
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          ...corsHeaders(request, env),
          'Access-Control-Allow-Methods': 'GET,OPTIONS',
          'Access-Control-Allow-Headers': 'Upgrade,Connection,Sec-WebSocket-Key,Sec-WebSocket-Version,Sec-WebSocket-Protocol',
          'Access-Control-Max-Age': '86400',
        },
      });
    }

    if (url.pathname !== '/ws') {
      return new Response('Not found', { status: 404, headers: corsHeaders(request, env) });
    }

    if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426, headers: corsHeaders(request, env) });
    }

    const origin = request.headers.get('Origin');
    if (origin && !isOriginAllowed(origin, env)) {
      return new Response('Origin not allowed', { status: 403, headers: corsHeaders(request, env) });
    }

    let code = (url.searchParams.get('code') || '').toUpperCase();
    const mode = url.searchParams.get('mode') || '';
    if (mode === 'create' || !code) {
      // The client always appends ?mode=create for a fresh room; a bare
      // /ws without a code is treated as a create for convenience.
      code = generateRoomCode();
      url.searchParams.set('code', code);
      url.searchParams.set('mode', 'create');
    }
    if (!/^[A-Z2-9]{6}$/.test(code)) {
      return new Response('Invalid room code', { status: 400, headers: corsHeaders(request, env) });
    }

    const id = env.ROOMS.idFromName(code);
    const stub = env.ROOMS.get(id);
    // Forward with the (possibly generated) code in the URL so the DO
    // knows which room this socket belongs to before its first message.
    const forwarded = new Request(url.toString(), request);
    return stub.fetch(forwarded);
  },
};
