# Stake — Personal Poker Staking Ledger

Track your poker tournament buy-ins, who owns a share, whether they've paid,
how much you owe them when you cash, and whether payouts have been sent.
Multi-user: owner has full access, investors have read-only access to their
own stakes only.

## Roles

- **Owner** (you): Full read/write. Manages tournaments, investors, stakes,
  payments. Can give each investor their own login credentials.
- **Investors**: Read-only. Sign in with a username + password you create for
  them, and see **only their own stakes**. They can't see other investors'
  names, amounts, or even the existence of other stakes in the same tournament.

## First-time setup

On first visit, you'll be asked to create the owner account with a username
and password. That's your master login — don't share it.

Then:
1. Add investors (Investors tab → Add Investor)
2. For each investor, click their card to set up a login username + password
3. Share those credentials with the investor — they log in at the same URL
4. Create tournaments and assign stakes

## The mechanics

$1,000 tournament. Mick buys 10% for $100 (face value).

- **If Mick hasn't paid** → he owes you $100 (shows in "Owed to me")
- **You cash $5,000** → Mick's share is $500
  - If Mick paid his $100 already → you owe him $500
  - If Mick hasn't paid → you net-pay him $400 ($500 minus his $100 debt)
- **You bust out** → Mick loses his stake

## Security

- Passwords are hashed server-side with SHA-256 + per-user salt before storage
- Sessions are bearer tokens stored in Netlify Blobs, auto-expire after 30 days
- Investor data is filtered server-side — the client for an investor session
  never receives other investors' data, so nothing is leaking in the network tab

## Run locally

```bash
npm install
npm run dev
```

The API function isn't available in plain `vite dev` mode. For the full stack:

```bash
npm install -g netlify-cli
netlify dev
```

## Deploy to Netlify

1. Push to GitHub
2. Netlify → **Add new site → Import from Git → GitHub** → pick repo
3. Hit **Deploy**

No env vars, no DB setup. First visit prompts for owner setup.

## Stack

- Vite 5 + React 18
- Tailwind CSS 3
- `lucide-react` icons
- Netlify Functions + Netlify Blobs for shared persistence & auth
- Web Crypto (SHA-256) for password hashing
- Playfair Display + Inter + JetBrains Mono fonts

## License

Yours.
