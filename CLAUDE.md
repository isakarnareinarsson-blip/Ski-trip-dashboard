# Trysil trip app: notes for Claude

Read `docs/BUILD.md` before changing code.

- Vanilla HTML/CSS/JS, no build step, hosted on GitHub Pages from `main`. A push to `main` goes live, so ask first.
- **Public repo.** Never commit the cabin address, key box code, Wi-Fi, group code, session tokens or the Airbnb booking link. They live only in the Supabase schema `trip`.
- The browser reaches data only through `public.trip_*` functions that check a session token. Never expose the `trip` schema or add open policies.
- Database changes are SQL files in `supabase/migrations/`; server functions are in `supabase/functions/`.
- After changing any app file run `node tools/version.mjs`, or phones will not get the update (a test checks this).
- Test with `node --test tests/` and at a 375 px wide screen.
- Say when something is an estimate. Drivers rely on the charging plan.
