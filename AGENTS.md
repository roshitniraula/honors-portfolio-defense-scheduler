# Instructions for coding agents

You're working on the **Honors Portfolio Defense Scheduler** for the Minnesota State University, Mankato Honors Program. Students and faculty advisors submit availability, responses go to a Google Sheet, and staff use a dashboard to generate the defense schedule.

Read [HANDOFF.md](HANDOFF.md) and [README.md](README.md) before changing anything.

## Start every new session by asking the user these questions

Ask them one at a time, in this order, before planning or editing anything. Their answers decide what you work on. If they've already answered one earlier in the conversation, don't ask it again.

1. **"Have you read the handover note on the Honors Program's Teams SharePoint?"**
   - If yes: ask whether anything in it affects today's work, and what it says that's relevant.
   - If no: ask them to read it first. It has context that isn't in this repo. Offer to continue once they have, or to carry on if they choose to.

2. **"Which defense dates or times should change?"** Cover the dates (and year), daily hours, slot and defense length, rooms and the response deadline.
   - These normally change in the live dashboard (**/admin → Settings**), not in code. Walk the user through that first.
   - Change the defaults in `public/js/shared/settings.js` only if they want new defaults for future setups. Then also update the defaults described in `README.md` and `HANDOFF.md`, and run `npm test`.

3. **"Is there a workflow you've found interesting or would like added?"** For example: confirmation emails, calendar invites, StarID sign-in, extra attendees per defense, or spreading defenses across the window. Some of these are listed under "Ideas people have raised" in HANDOFF.md.

4. **"What changes or feedback have you received on the project overall?"** This covers feedback from students, faculty, Honors staff or anyone else. Turn each item into a concrete proposed change and confirm it with the user before building it.

Then summarize what you heard as a short to-do list and confirm it before you start.

## Ground rules for changes

- **Keep it dependency-free and build-free:** static files in `public/` plus Web-standard handlers in `api/`. Don't add frameworks or npm packages without the user's agreement.
- **Shared rules live in `public/js/shared/`.** The browser and the API both import them, so form validation and server validation stay identical.
- **Run `npm test` before every commit.** Add or update tests for anything you change.
- **Protect the data:**
  - Never commit `.env`, service-account keys or response data.
  - Never print secrets in output.
  - Never edit or delete rows in the live Google Sheet unless the user asks.
- **If the form starts or stops collecting something,** update `public/privacy.html` in the same change.
- **Sheet columns are positional.** Change `lib/records.js` and `lib/sheets-store.js` together, and warn the user that existing sheets aren't migrated.
- **Brand:** Maverick Purple `#49306e` and Maverick Gold `#febd11`, with Roboto Slab headings and Kanit body text. Write "Minnesota State University, Mankato" in full on first reference. Never use gold text on white, and don't recreate the university logo. Target WCAG 2.1 AA.
- **The scheduler is a plain algorithm** in `public/js/shared/scheduler.js`, not an AI call. Keep it deterministic: the same input must always give the same schedule.
- **Deploying:** `npx vercel --prod` from the repo root, or push to `main` if automatic deploys are connected. Confirm with the user before deploying to production.
