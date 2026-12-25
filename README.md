# SIM-Lab Kenya website

The public website of SIM-Lab (Science in Motion), a science and innovation lab in Mombasa: programs, gallery,
FAQ, the shop, abstract submission, Ocean Shujaa registration and the school portal. Live at simlabkenya.co.ke.

Built with React, TypeScript, Vite and Tailwind. The website stores nothing itself. Everything it sends goes to
the API at `/api/*`, which lives in the private repo `simlab-api`, next to `simlab-admin`, `simlab-mail` and
`simlab-virtual-lab`.

## Run it on your computer

You need Node.js 22, the version the server uses.

```bash
npm ci
npm run dev
```

Open http://localhost:8080. There are no settings or keys to fill in. The shop, the forms and the school portal
need the API: run `simlab-api` on port 5000, and `npm run dev` passes `/api` on to it. Without it the other pages
still work.

The shop opens and closes with a switch in the admin. Products, prices and stock are managed there too.

## Check your changes

```bash
npm test         # cart, checkout, confirmation and the other tests
npm run lint
npx tsc -p tsconfig.app.json --noEmit
npm run build    # writes the finished website to dist/
```

The tests use a stand-in for the API (`src/test/fakeShop.ts`), so they need no server.

## Put it live

On the server, in the folder of this repo:

```bash
./deploy.sh
```

This pulls the branch that is checked out there and rebuilds the container on `127.0.0.1:8080`. The web server in
front of it (set up in `simlab-api`) handles HTTPS and `/api/*`.

## Where things are

| Place | What |
| --- | --- |
| `src/site/data.ts` | **The only place for phone, email and WhatsApp**, plus menus, FAQ and the open points of the legal pages (`LEGAL`) |
| `src/App.tsx` | Which page belongs to which address |
| `src/pages/` | The pages, including `Terms.tsx` and `Privacy.tsx` |
| `src/lib/cart.ts`, `src/lib/shop.ts` | The rules of the cart, and loading the products |
| `src/site/`, `src/site/site.css` | Header, footer, shared parts and the look |

This project is private and proprietary to SIM-Lab Kenya.
