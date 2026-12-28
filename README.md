# Publishplug

I had started developing this, I want to complete the development, just scan thorugh and see where we are...

From where we stopped, let's make the following updates. By now it should be possible for us to like fake pay and continue to the parts of the web app...

* Audio to Book: ₦20,000 per audio hour

* Interview to book: ₦20,000 per interview hour

* Monograph to book: Up to ₦60,000 (All together, not calculated per word)

Packages:

* E-Book: ₦100,000 - ₦250,000

* Print Book: ₦300,000 - ₦500,000

* Audio-Ad On: ₦100,000 - ₦250,000

Essentially, these all in one packages, can either take two costs routes, which I've listed and in the order relate to each other...

Launch plan - ₦300,000 - ₦750,000

Book website - ₦300,000 - ₦750,000

Digital marketing - ₦100,000 - ₦250,000 (Excluding Ads)

I have uploaded our logo as promised, which has in it the identity and colour code for our brand. Let's get to work on this...

This are prizes updates in Naira... The two logos, are our logos, the white-like is the secondary, while the blue-like is the primary.. Essentially, that represents our brand identity color codes... The last there is my favicon.

Okay... For the other prizes...
Developmental editing - ₦2.5/word
Line editing - ₦2.5/word
Copy editing - ₦2.5/word
Proofreading - ₦2.5/word

Cover design - ₦150,000
Interior design - ₦150,000
Ebook file - ₦100,000

ISBN set up (per format) - ₦15,000
Distribution set-up (per store) - ₦10,000

Okay, Let's go. The pdf documents you have are just for reference purpose, incase you needed to understand how we came about the site... But, build on the existing zip file that I have uploaded.

## Run the app

The app uses TanStack Start, Vite, Nitro, and Supabase. Install with Node.js 22.12 or newer:

```sh
npm ci
npm run dev
```

Open the localhost URL printed by Vite. The local-run ZIP includes a `.env` file with the Publish Plug Supabase URL and publishable key. For a Git checkout or to use a different Supabase project, copy `.env.example` to `.env.local`, replace both placeholders, and restart Vite. If your existing `.env.local` contains placeholders, remove it from the extracted folder or fill in both values. `.env.local` takes precedence over `.env`.

For a Node.js deployment, run `npm run build` then `npm start`. The default build targets Node.js. Set `NITRO_PRESET=cloudflare-module` before building if your host runs Cloudflare Workers.

## Upgrade an existing Supabase database

1. Confirm the target project in the Supabase dashboard and check its current schema. The SQL files in [supabase/upgrades](supabase/upgrades) assume the original publishing schema under `drizzle/migrations` already exists. They are release upgrades, with one transaction per file.
2. Apply the pending upgrade files in numeric order through the Supabase SQL Editor or your team's PostgreSQL migration process. Apply files already present in your migration history only once. For the team ownership upgrade, follow the bootstrap SQL in its header if the database has no verified administrator. Use the verified account's UUID from Supabase Auth.
3. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` before building. SSR can use the same values or read `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` at runtime. Browser operations use the publishable key and Supabase row-level security. Never expose a service-role key in a `VITE_*` variable.
4. Set the Supabase Auth site URL and allowlist `/auth`, `/auth/reset`, and `/dashboard` for each deployed origin where you want sign-in, password recovery, and signup verification to return. Configure email delivery and sign-in providers in Supabase.
5. Run `npm test`, `npm exec -- tsc --noEmit`, and `npm run build`. Verify sign-in, author access, team assignments, private uploads, and the publishing journey with staging accounts before updating the hosted app.

### Checkout

Verified Paystack payments and manual receipt approvals use separate workflows. The production checkout guard blocks legacy test receipts by default. To use the legacy checkout in an isolated staging database, explicitly enable test payments as the database owner and build that staging app with `VITE_PUBLISHPLUG_TEST_CHECKOUT=true`:

```sql
INSERT INTO public.checkout_settings (id, allow_test_payments)
VALUES (true, true)
ON CONFLICT (id) DO UPDATE SET allow_test_payments = EXCLUDED.allow_test_payments;
```

Leave `VITE_PUBLISHPLUG_TEST_CHECKOUT` and `VITE_PUBLISHPLUG_PREVIEW` unset in a live build.

### Publishing workflows in this release

- **Editing:** Purchased editing services show progress on Next steps. Team members send Word or PDF versions, and authors approve or request changes on the latest version.
- **Additional services:** Eligible extras use a separate checkout and itemised receipt while retaining the original order.
- **Design choices:** The author saves one favourite per type and confirms all choices together. Staff can reopen a round.
- **Team ownership:** Administrators manage verified team accounts and assign book owners. Revoking team access clears the account’s assignments.

### Payment previews

Paystack card checkout and manual transfer proof are separate. Both preview routes are limited to explicitly enrolled test authors. The Sites Worker reads the Paystack test secret and database proof from server-side runtime secrets. Set `PAYSTACK_CONNECTION_KEY`, `PAYSTACK_DATABASE_PROOF`, and `PAYSTACK_CALLBACK_ORIGIN` as runtime variables. The hosted checkout does not require a browser Paystack key.

Apply the numbered payment migrations before enabling test accounts. Store the SHA-256 hash of the random database proof in `paystack_server_credentials` as the database owner. Keep the secret value in the hosting secret store. The two preview author allowlists are `paystack_preview_authors` and `manual_payment_preview_authors`. Leave `checkout_settings.allow_test_payments` disabled in the deployed database.

For a manual payment preview, upload a sample image or PDF as an enrolled author. In the team board, an administrator can view the private receipt and approve or request a replacement. The approval transaction checks the quote again before issuing a receipt. Keep real bank details out of this preview.

The Paystack preview verifies payment server-side when Paystack redirects the customer or when the author opens the book again. Authors can also select **Check payment status**. These checks settle the original checkout once. If a customer never returns, an administrator can open **Paystack reconciliation** on the team board and select **Check with Paystack** for the reference. The server verifies the provider record before issuing a receipt. Pending checks stay in the queue. Manual bank transfers use the separate receipt-review queue. Verify refunds, repeat notifications and interrupted checkout, and confirm the business bank details and review process for manual transfers.

Set the Paystack test account’s webhook URL to `<Sites origin>/api/paystack/webhook`. Paystack signs events with the configured test secret. Publish Plug verifies the signature and checks a successful card payment with Paystack before settling it. Webhook retries, customer returns and admin checks all settle the same checkout; the manual transfer queue uses its own receipt workflow.

### Activate live Paystack at launch

Use a production runtime and database for customer payments. Apply the numbered migrations. The Sites preview uses `PAYSTACK_MODE=test` (also the default), its existing test credentials, and the sandbox author allowlists.

1. Set `PAYSTACK_MODE=live`, `PAYSTACK_LIVE_CONNECTION_KEY` (a Paystack `sk_live_` key), `PAYSTACK_LIVE_DATABASE_PROOF` (a fresh random 64-character hex value), and `PAYSTACK_CALLBACK_ORIGIN` (the production app’s HTTPS origin) on the production runtime. Keep the key and proof in the server secret store.
2. In `paystack_server_credentials.live_proof_hash`, store the SHA-256 hash of that proof’s UTF-8 text. The existing `proof_hash` is reserved for sandbox requests and must be different. On a database without sandbox checkout, populate it with a separate, unused random hash. Leave `checkout_settings.allow_test_payments` off.
3. Register `<production origin>/api/paystack/webhook` for `charge.success` in the Paystack live account. At launch, set `checkout_settings.allow_live_paystack` to true. Verified live payments issue non-test Paystack receipts, and live add-ons require a live original receipt. Setting the flag back to false pauses new live checkouts and leaves verification of existing live checkouts available.
4. Verify a first order and add-on on the production origin, including webhook delivery, replay, and receipt amounts. Manual bank transfer receipt approval has its own sandbox workflow and requires separate production setup.

## Test book journeys

Run the database regression suite after applying the numbered upgrades. It uses isolated fixtures and rolls them back on success or failure. Use a direct PostgreSQL connection with a role that can create Auth fixtures and switch to `authenticated`.

```sh
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/book_journey.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/publishing_controls.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/draft_deletion.sql
# Run mode fixtures only on an isolated test database.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/paystack_modes.sql
```

For the browser smoke test, point `PUBLISHPLUG_QA_ORIGIN` at a sandbox deployment. Provide verified test accounts via `PUBLISHPLUG_QA_AUTHOR_EMAIL`, `PUBLISHPLUG_QA_AUTHOR_PASSWORD`, `PUBLISHPLUG_QA_ADMIN_EMAIL` and `PUBLISHPLUG_QA_ADMIN_PASSWORD`. Enroll the author in `manual_payment_preview_authors` and give the reviewer the administrator role. Keep the fixture credentials in an untracked environment file or CI secrets.

```sh
npx playwright install chromium
npm run test:journey
# Optional single starting point
npm run test:journey -- interview
```

The browser run creates uniquely titled F27 QA books, uploads fictional material, pays through the manual sandbox, and checks the Content handoff as author and admin. It prints fixture IDs for cleanup in the sandbox after the run.
