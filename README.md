# Cutback — digital barber loyalty

Responsive, Supabase-backed merchant and customer experience. The app uses
Space Grotesk for headings, DM Sans for text, and a warm paper/charcoal
palette with vermilion actions.

## Run locally

Open a terminal in this directory and run:

```sh
python3 -m http.server 8080 --directory dist
```

Open http://localhost:8080. The pinned Supabase browser bundle is already
included in `dist/vendor`. To reproduce the bundle, run `npm ci` and copy
`node_modules/@supabase/supabase-js/dist/umd/supabase.js` into `dist/vendor`.

## Source

- `dist/index.html` and `dist/styles.css` — responsive app shell and design system.
- `dist/app.js` — merchant dashboard and loyalty interactions.
- `dist/portal.js` — Supabase auth, data adapter, merchant onboarding, customer portal.
- `dist/config.js` — Supabase **publishable** API configuration. No secret key.
- `supabase/migrations/` — database schema, RLS, checked RPCs and idempotent actions.
- `tests/qa-flow.cjs` — integration test requiring two disposable confirmed accounts.

## Security and data

Merchant access comes from the business owner ID; customer access comes from
the authenticated membership user ID. Every customer-facing table has RLS.
All mutations use checked transactional RPCs, with privileged logic in a
non-exposed schema. The legacy demo storage remains on the original browser
and is not automatically uploaded to the database.

## Account setup

Register, verify your email, then sign in as Merchant to create a shop.
Invite customers from the dashboard. Customers sign in or register, then
join using the invitation or claim an existing card with a one-time code.

To run public email registration, configure Auth URL settings for the deployed
origin and a custom SMTP sender in the Supabase dashboard. The default Supabase
email sender has restrictions. Do not disable email verification to bypass
these restrictions.

## Remaining integrations

Apple/Google Wallet passes are not issued yet; the interface provides a
web-based loyalty pass. Visit reminders are prepared and copied manually;
automated messaging requires a dedicated sender and scheduler.

## Deploy to Vercel

Import this repository in Vercel. The included `vercel.json` selects the
static HTML app, runs the JavaScript syntax check, and publishes `dist/`.
The `main` branch should be the production branch. The frontend uses the
existing Supabase project via its browser-safe publishable key; no service-role
key is required. Configure your production URL and redirect allowlist in
Supabase Auth, and configure SMTP before inviting real customers.

Run `npm run check` to validate JavaScript source before pushing changes.

## Shop branding

Open Branding in the merchant sidebar to upload a PNG, JPEG or WebP logo (up to 2 MB), select a custom accent colour, and write an optional tagline. The preview shows the customer experience; saved changes appear on the merchant workspace, branded invitation and customer cards. Logo files are public branding assets hosted by Supabase Storage; only the shop owner may upload or remove files in their own shop directory. The second migration adds branding fields, validated RPCs and owner-scoped Storage policies. No customer records or private information are placed in the public bucket.
