// Cloudflare Email Worker for @simlabkenya.co.ke.
//
// For every delivered message: sign it and POST the raw RFC 822 bytes to the SIM-Lab API, which stores it in
// the right mailbox (or the admins' catch-all) and answers with the outside addresses that should still get
// a copy. Those must be verified destination addresses in Cloudflare Email Routing.
//
// If the API cannot be reached, the message goes to FALLBACK_FORWARD so nothing is lost; with no fallback set,
// the delivery fails and the sending server retries later.

export interface Env {
  API_URL: string;
  MAIL_INBOUND_SECRET: string;
  FALLBACK_FORWARD?: string;
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

// HMAC-SHA256 over "<timestamp>.<to>.<from>." followed by the raw message (checked by the server).
const sign = async (secret: string, prefix: string, raw: ArrayBuffer) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const head = new TextEncoder().encode(prefix);
  const data = new Uint8Array(head.length + raw.byteLength);
  data.set(head, 0);
  data.set(new Uint8Array(raw), head.length);
  return hex(await crypto.subtle.sign('HMAC', key, data));
};

const forwardAll = async (message: ForwardableEmailMessage, list: string[]) => {
  for (const addr of list) {
    try {
      await message.forward(addr);
    } catch (e) {
      console.error(`forward to ${addr} failed:`, (e as Error).message);
    }
  }
};

export default {
  async email(message: ForwardableEmailMessage, env: Env): Promise<void> {
    const raw = await new Response(message.raw).arrayBuffer();
    const ts = String(Math.floor(Date.now() / 1000));
    let forward: string[] | null = null;
    try {
      const res = await fetch(env.API_URL, {
        method: 'POST',
        headers: {
          'content-type': 'message/rfc822',
          'x-mail-to': message.to,
          'x-mail-from': message.from,
          'x-mail-timestamp': ts,
          'x-mail-signature': await sign(env.MAIL_INBOUND_SECRET, `${ts}.${message.to}.${message.from}.`, raw),
        },
        body: raw,
      });
      if (!res.ok) throw new Error(`API answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
      forward = ((await res.json()) as { forward?: string[] }).forward ?? [];
    } catch (e) {
      console.error('store failed:', (e as Error).message);
    }

    if (forward) return forwardAll(message, forward);

    const fallback = (env.FALLBACK_FORWARD ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (fallback.length) return forwardAll(message, fallback);
    // No fallback: fail the delivery so the sender's server retries later instead of losing the message.
    throw new Error('Mail API unavailable');
  },
};
