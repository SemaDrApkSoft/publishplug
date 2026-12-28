## Project setup

- Use the standard Vite, TanStack Start, Nitro, and Supabase tooling.
- Treat the existing Drizzle migrations as historical database changes. Apply the numbered SQL upgrades under `supabase/upgrades` in order, and verify existing database state before applying pending files.
- Keep server-only credentials in the environment. Regenerate Supabase types after schema changes.
- Avoid rewriting published Git history.

<!-- AGENT-MEMORY:BEGIN -->
- Quote math lives only in `src/lib/pricing.ts` (pure, tested in `pricing.test.ts`); UI and pages call it — never duplicate price formulas.
- The services table is the price source of truth (`base_price` = Standard, `premium_price` = Premium for `tiered` services); a DB trigger re-prices author-inserted order lines from service code + quantity + tier.
- Packages are single tiered service lines (`pkg_*`); the services they include are listed in `PACKAGES[...].includes` and are not charged separately.
- Project stage rules are enforced by a DB trigger, not just UI: authors may go draft→quoted→ordered (payment only), ordered→content ("Start my book") and review→publishing (only when every team file is approved); staff move all other stages. Hand-over/approval rules live in `src/lib/writing.ts` (tested).
- Orders are placed only through the `pay_for_book` DB function (test-mode card checkout; card checks in `src/lib/test-card.ts`); it sums order prices server-side.
- Signed-in pages live under `src/routes/_authenticated/` and read data with the browser client + RLS via query options in `src/lib/books.ts` / `src/lib/workspace.ts`.
- Staff UI is gated by `useIsStaff` (reads `user_roles`) only as a hint; RLS and triggers enforce staff permissions.
- Public pages read the catalog through the `listServices` server function (publishable key), so SSR works signed-out.
- Logos are CDN assets (`src/assets/*.asset.json`), rendered by `components/brand/logo.tsx`; theme tokens use `brand`, `flame`, `sun` names in `src/styles.css`.
- The in-app manuscript (TipTap JSON in `manuscripts`) and book brief (`book_briefs.answers`) autosave via the browser client; Word import/export lives in `src/lib/docx.ts` and is loaded with dynamic import only (browser-only libs).
<!-- AGENT-MEMORY:END -->

- Print specs (trim, paper, binding, pages, checklist) live in `print_specs`, one row per book; cover maths only in `src/lib/print.ts` (tested).
- Design samples, covers, interiors and EPUBs live in the dedicated Design tab using existing project files and RLS; signed-URL previews share the same files for team and author, and availability rules live in `src/lib/design.ts` so navigation follows sent designs without changing project stages.
- Launch dates and website links live on projects; shared tasks and marketing requests live in launch_items with owner/staff RLS, so launch planning never changes book stages or places service orders. URL and overdue rules live in the tested src/lib/launch.ts.
- Publishing uses isbn_requests (author request, staff updates), store_submissions (staff writes, owner reads), and projects.publishing_checks (shared); barcode references use existing private project_files and signed previews, so publishing records neither charge orders nor bypass stage approval.

- Audio/interview transcripts live in `transcripts`; a DB trigger lets only staff edit and approve (authors read approved/added only), and only the `add_transcript_to_manuscript` function appends approved text (once) to the manuscript. UI rules mirror it in tested `src/lib/transcripts.ts`.
