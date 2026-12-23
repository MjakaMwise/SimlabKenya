# Mail inbound Worker

Receives all mail for `@simlabkenya.co.ke` through Cloudflare Email Routing and posts it to the API
(`POST /api/mail/inbound`). The API stores it for the Mail app (`mail.simlabkenya.co.ke`) and tells the Worker
which outside addresses (set per mailbox in Mail → Settings) should still get a forwarded copy.

## One-time setup

1. Generate a shared secret and put it in the server's `.env`:
   ```
   MAIL_INBOUND_SECRET=<output of: openssl rand -hex 32>
   ```
   then restart the API (`docker compose up -d api`).
2. Deploy the Worker (from this folder, on any machine with Node):
   ```
   npm install
   npx wrangler login
   npx wrangler secret put MAIL_INBOUND_SECRET     # same value as the server
   npx wrangler secret put FALLBACK_FORWARD        # optional, e.g. simlabkenya@gmail.com
   npx wrangler deploy
   ```
3. Cloudflare dashboard → simlabkenya.co.ke → Email → Email Routing → Routing rules:
   - **Catch-all address** → Action **Send to a Worker** → `simlab-mail-inbound`.
   - Change any existing custom-address rules (e.g. `info@` → Gmail) to **Send to a Worker** as well, and add
     the Gmail address under that mailbox's "Forward a copy to" in the Mail app, so it keeps getting copies.
   - Every forwarding address (and FALLBACK_FORWARD) must be listed and verified under **Destination addresses**.

## Checking it

`npx wrangler tail` shows each delivery. "store failed" means the API rejected or could not be reached
(check `MAIL_INBOUND_SECRET` matches and `docker compose logs api`).
