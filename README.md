# Stake — Personal Poker Staking Ledger

Track your poker tournament buy-ins, who owns a share, whether they've paid
their stake, how much you owe them when you cash, and whether payouts have
been sent. Shared data across devices via Netlify Blobs, no database setup.

## The mechanics

You buy into a $1,000 tournament. You sell Mick 10% for $100 (face value).

- **If Mick hasn't paid yet** → he owes you $100 (tracked under "Owed to me")
- **You cash $5,000** → Mick's share is $500
  - If Mick already paid his $100 → you owe him the full $500
  - If Mick hasn't paid → you net-pay him $400 ($500 payout minus his $100 debt)
- **You bust out (no cash)** → Mick loses his stake. If he already paid, that
  $100 is gone for him. If he hasn't paid, he still owes you $100.

All of this is calculated automatically. You just:
1. Create a tournament
2. Add stakes (investor + percentage + whether they've paid)
3. When the tournament's done, enter Cashed or Busted, and the cashout
4. Tick off "Buy-in paid" and "Payout sent" as money moves

The **Open Ledger** tab shows everything outstanding in one glance — owed to
you, owed by you.

## Run locally

```bash
npm install
npm run dev
```

For the full stack with the API function:

```bash
npm install -g netlify-cli
netlify dev
```

## Deploy to Netlify

1. Push to GitHub
2. Netlify → **Add new site → Import from Git → GitHub** → pick the repo
3. Netlify auto-detects from `netlify.toml`. Hit **Deploy**.

No env vars, no DB setup. Netlify Blobs works automatically.

## Privacy

This is a single-user ledger. The data sits in your Netlify Blobs store,
accessible to anyone who knows the site URL. If you want to lock it down,
you can add Netlify's password protection (Site settings → Access & security)
or wrap the app in a simple passphrase check.

## Stack

- **Vite 5** + **React 18**
- **Tailwind CSS 3** for utilities
- **`lucide-react`** icons
- **Netlify Functions** + **Netlify Blobs** for shared persistence
- **localStorage** for offline cache + instant load
- **Playfair Display** (display) + **Inter** (body) + **JetBrains Mono** (numbers)

## License

Yours.
