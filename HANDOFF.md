# Handoff: Honors Portfolio Defense Scheduler

For whoever takes over this project next: Honors Program staff, a student developer, or a coding agent. Read this first, then [README.md](README.md) for the technical details.

**Also read the handover note on the Honors Program's Teams SharePoint.** It has context that doesn't belong in a public-facing repo.

## Where things stand

The site is live and working:

| | |
|---|---|
| Form | https://honors-portfolio-defense-scheduler.vercel.app |
| Staff dashboard | https://honors-portfolio-defense-scheduler.vercel.app/admin |
| What data is collected | https://honors-portfolio-defense-scheduler.vercel.app/privacy |
| Code | https://github.com/roshitniraula/honors-portfolio-defense-scheduler (private) |

- Students and faculty advisors submit availability. Responses go to a Google Sheet.
- Staff use the dashboard to see who has responded, generate a schedule, adjust it and save it back to the sheet.
- Current defense window: **weekdays, Apr 19 – Apr 30, 2027**, 9:00 AM – 5:00 PM, 30-minute defenses, one room.

## What needs changing right away

Work through these before the form is shared widely.

### Accounts

**1. Move ownership to Honors Program accounts.** Everything currently belongs to the original developer's personal accounts. If those accounts go away, the site stops working.

| Piece | Where | Action |
|---|---|---|
| Code | GitHub repo | Settings → Transfer, to a university or Honors Program GitHub organization (or add a staff collaborator) |
| Hosting | Vercel project `honors-portfolio-defense-scheduler` | Settings → Transfer project, to a program-owned Vercel team |
| Data | The Google Sheet | Share → make an Honors Program Google account the Owner |
| Sign-in for the app | Google Cloud project (service account) | IAM → add a program-owned Owner, or create a new service account under a program account and replace `GOOGLE_SERVICE_ACCOUNT_JSON` in Vercel |

**2. Turn on automatic deploys.** The Vercel GitHub app doesn't have access to the private repo yet, so pushes don't deploy. Go to https://github.com/apps/vercel → Configure → add this repository, then connect it in Vercel → project → Settings → Git.

**3. Change the dashboard passcode after the handover.** It's the `ADMIN_PASSCODE` environment variable in Vercel. After changing it, redeploy.

### Data and content

**4. Clean up test data.** Delete any test rows in the sheet's **Submissions** and **Log** tabs, and clear the **Schedule** tab.

**5. Confirm the defense window**, including the year (2027), in the dashboard's **Settings** tab. Also set the **response deadline** and **contact email** there, so they appear on the form and on the data page.

**6. Have staff approve the "What data is collected" page** (`public/privacy.html`), especially the retention sentence: "kept only as long as the Honors Program needs them…". It was written as a reasonable default, not taken from university policy.

**7. Logo (optional).** The header uses a text lockup. For the official mark, request an Honors Program lockup from University Marketing and Communications (brand@mnsu.edu). Don't recreate the logo yourself; brand rules forbid it.

## Every term (no coding needed)

1. Clear last term's rows from the **Submissions**, **Log** and **Schedule** tabs. Keep the header rows.
2. In the dashboard → **Settings**, set the term name, dates, hours, defense length, rooms and deadline.
3. Share the form link with Honors students and their faculty advisors.
4. Use **Responses → Still waiting on → Copy emails** to send reminders.
5. **Schedule → Generate schedule**, adjust anything by hand (moved defenses lock automatically), then **Save**.
6. Email everyone their times from the **Schedule** tab. The app doesn't send emails.

## Making code changes

- Work locally: `npm run dev`, with a `.env` copied from `.env.example`. With no Google settings, responses save to `./data/`.
- Run `npm test` before every push. The 32 tests cover the scheduler, validation, the API and the Google Sheets client.
- Deploy with `npx vercel --prod`, or by pushing to `main` once automatic deploys are on.
- Keep the project dependency-free and build-free unless there's a strong reason to change that.
- If you change what the form collects, update `public/privacy.html` in the same change.
- If you change the sheet columns, change them in `lib/records.js` and `lib/sheets-store.js` together. Existing sheets won't be migrated automatically.
- Never commit `.env`, service-account JSON keys or exported response data.

## Ideas people have raised

- Confirmation emails after someone submits, and emailing defense times.
- Calendar (.ics) invites for scheduled defenses.
- StarID single sign-on, so nobody can overwrite another person's response by typing their email.
- More required attendees per defense, such as a second reader or Honors staff. The scheduler already supports it; see "Known limits" in the README.
- Spreading defenses evenly across the window, or honoring morning/afternoon preferences.

## Where to look

| Need to… | File |
|---|---|
| Change form fields or wording | `public/index.html`, `public/js/form.js`, `public/js/shared/validate.js` |
| Change dashboard behavior | `public/js/admin.js` |
| Change scheduling rules | `public/js/shared/scheduler.js` |
| Change default settings | `public/js/shared/settings.js` |
| Change how data maps to the sheet | `lib/records.js`, `lib/sheets-store.js` |
| Change colors or layout | `public/css/styles.css` |
