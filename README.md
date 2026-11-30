# Honors Portfolio Defense Scheduler

Availability form and defense scheduler for the Minnesota State University, Mankato Honors Program.

- **Students and faculty advisors** fill out one form. Students give their name, email, major and their faculty advisor's name and email. Faculty give only their email. Both mark the times they're free on a drag grid, then add an optional note.
- **Responses go to Google Sheets**, one row per person. Resubmitting with the same email replaces that person's earlier answer.
- **Staff use `/admin`** to see who has responded and who they're still waiting on, view each student's overlap with their advisor, auto-generate a defense schedule, adjust it, and save it back to the sheet.

There are no npm dependencies and no build step: static HTML/CSS/JS plus small serverless functions, hosted on Vercel.

## Live site

| Page | URL |
| --- | --- |
| Availability form | https://honors-portfolio-defense-scheduler.vercel.app |
| Staff dashboard | https://honors-portfolio-defense-scheduler.vercel.app/admin (passcode required) |
| What data is collected | https://honors-portfolio-defense-scheduler.vercel.app/privacy (linked in every page's footer) |

Responses are saved to the project's Google Sheet. The dashboard passcode is the `ADMIN_PASSCODE` environment variable in the Vercel project; ask the current maintainer for it.

## Working on the code

Requires Node 20.12 or newer.

```bash
cp .env.example .env     # then set ADMIN_PASSCODE
npm run dev              # local copy for development, restarts on file changes
npm test                 # 32 tests: scheduler, validation, API, Google Sheets client
```

If Google settings aren't filled in `.env`, the local copy saves responses as JSON in `./data/` (gitignored) instead of the sheet, and a thin bar on the form says so.

## How it's built

```
public/                 Static site (Vercel serves this folder)
  index.html            Availability form
  admin.html            Staff dashboard
  css/styles.css        Brand styles
  js/form.js            Form behavior: drafts, validation, submit
  js/admin.js           Dashboard: responses, schedule, settings
  js/grid.js            Drag-to-select availability grid (mouse, touch, keyboard)
  js/shared/            Used by BOTH the browser and the API
    slots.js            Time-slot math (zone-free "2027-04-12T09:00" keys)
    validate.js         Submission rules and messages
    settings.js         Defense window defaults and validation
    matching.js         Pairs students with advisors; finds shared times
    scheduler.js        Auto-scheduler
api/                    Serverless functions (Vercel's Web Request → Response format)
  config.js             GET  /api/config           defense window for the form
  submit.js             POST /api/submit           save one response
  admin/data.js         GET  /api/admin/data       everything for the dashboard
  admin/settings.js     PUT  /api/admin/settings   change the defense window
  admin/schedule.js     PUT  /api/admin/schedule   save the schedule
lib/
  google-sheets.js      Zero-dependency Sheets client (service-account JWT signed with node:crypto)
  sheets-store.js       Sheet tabs ↔ records
  store.js              Chooses Google Sheets or local files
  records.js            Row formats for each tab
  http.js               JSON responses, passcode check, rate limiting
server.js               Local dev server only (Vercel doesn't use it)
```

Because validation and slot math live in `public/js/shared/`, the browser gives instant feedback using exactly the same rules the server enforces.

### The Google Sheet

The app creates these tabs on first use:

| Tab | Contents |
| --- | --- |
| **Submissions** | One row per person: role, name, email, major, advisor name and email, hours free, readable availability ("Mon, Apr 19: 9:00 – 11:00 AM"), notes. Faculty rows only have an email. The last column holds machine-readable slot keys; don't edit it. |
| **Log** | Every submission ever received, append-only. If someone overwrites a response, the history is still here. |
| **Schedule** | The saved defense schedule, written by the dashboard. |
| **Settings** | The defense window. Normally edited from the dashboard; it can be edited here too. |

You can add your own columns to the right of the existing ones, but don't reorder the existing columns. All writes use Google's `RAW` mode, so text like `=SUM(...)` is stored as text and never runs as a formula.

### How scheduling works

A student is **ready** when their advisor has responded and the two share at least one block as long as a defense. Students are matched to advisors by the advisor email the student entered, so that field is required. Faculty don't give a name; the dashboard shows the name their student typed.

**Generate schedule** gives every ready student one defense slot. The rules:

- Both people must be free for the whole defense.
- No advisor is in two defenses at once, and the optional break after each defense is kept free.
- No more defenses run at once than there are rooms.

The scheduler places the hardest-to-fit defense first, at the time that blocks the fewest options for everyone else, and it prefers back-to-back slots for the same advisor. A repair pass then fits leftovers by moving one other defense, and the whole thing re-runs with a few seeded variations, keeping the best result. The same input always gives the same schedule. Anyone who can't be placed is listed with the reason.

Staff can move a defense to any other valid time; the dropdown only offers times that don't conflict. Moving a defense locks it. Locked defenses stay put when you generate again. If someone's availability changes after the schedule is saved, the affected rows are flagged.

## Connect Google Sheets

1. **Create the sheet.** Make a new blank Google Sheet. Copy its ID from the URL: `docs.google.com/spreadsheets/d/`**`THIS-PART`**`/edit`.
2. **Create a Google Cloud project.** Go to [console.cloud.google.com](https://console.cloud.google.com), create a project, then open **APIs & Services → Library**, search for **Google Sheets API** and select **Enable**.
3. **Create a service account.** In **IAM & Admin → Service Accounts**, select **Create service account**. Any name works, and it needs no roles. Open it, go to **Keys → Add key → Create new key → JSON**, and download the file.
4. **Share the sheet** with the service account's email (`…@….iam.gserviceaccount.com`, from the JSON file) as an **Editor**.
5. **Fill in `.env`:**
   ```bash
   GOOGLE_SHEET_ID=1AbC...xyz
   # Easiest: paste the whole JSON key as base64
   #   macOS:  base64 -i key.json | pbcopy
   GOOGLE_SERVICE_ACCOUNT_JSON=eyJ0eXBlIjoi...
   ```
   You can paste the raw JSON instead of base64, or set `GOOGLE_SERVICE_ACCOUNT_EMAIL` and `GOOGLE_PRIVATE_KEY` separately.
6. Restart `npm run dev`. The startup message should say **Storage: Google Sheets**.

Keep the JSON key out of git. `.env` is already gitignored. If your university Google account blocks service-account keys, create the project with a personal Google account and share the sheet the same way.

## Deploy to Vercel

The site is deployed as the Vercel project **honors-portfolio-defense-scheduler** at https://honors-portfolio-defense-scheduler.vercel.app. Its production environment variables are `ADMIN_PASSCODE`, `GOOGLE_SHEET_ID` and `GOOGLE_SERVICE_ACCOUNT_JSON` (Vercel → project → **Settings → Environment Variables**). After changing one, redeploy for it to take effect.

To redeploy after code changes, from this folder: `npx vercel --prod`. Once the Vercel GitHub app has access to this repository, every push to `main` deploys automatically.

To set it up from scratch under a different account:

1. In Vercel, select **Add New → Project** and import the GitHub repository. No framework or build settings are needed; `vercel.json` sets them.
2. Under **Settings → Environment Variables**, add the three variables above.
3. Deploy.

On Vercel the filesystem is read-only, so Google Sheets is required. If it's missing, the form shows a friendly "not connected yet" message and the logs say what's missing. Security headers (CSP, no framing, nosniff) are defined in `vercel.json`, and the local server reads the same file, so local and production behave the same.


## Default defense window

Defenses run **Mon, Apr 19 – Fri, Apr 30, 2027** (weekdays), 9:00 AM – 5:00 PM, in **30-minute slots with 30-minute defenses**. Change any of this in the dashboard's Settings tab.

## What data is collected page

`public/privacy.html` explains to students and faculty what the form collects, why, who can see it and how to change or remove a response. It shows the contact email from Settings if one is set. Before going live, have Honors Program staff confirm the retention sentence ("kept only as long as the Honors Program needs them…") matches their actual practice.

## Brand and accessibility

The design follows the [Minnesota State University, Mankato brand hub](https://mankato.mnsu.edu/brand-hub/) (2024 refresh):

- **Colors:** Maverick Purple `#49306e` and Maverick Gold `#febd11` dominate, with supporting colors from the official secondary palette. Gold is never used as text on white (1.7:1 contrast), so links, focus rings and borders are purple.
- **Type:** Roboto Slab for headings and Kanit for body text, the brand hub's web alternates for Quatro Slab and Quatro (which are Adobe-only).
- **Name:** "Minnesota State University, Mankato" in full, plus the required affirmative action and equal opportunity statement in the footer.
- **Logo:** The header uses a text lockup, because the brand rules say not to recreate the logo. To use the official mark, request an Honors Program lockup through the brand hub's lockup request form (questions: brand@mnsu.edu). Then add it to `public/` and swap it into the `.brand` link in both HTML files.

Accessibility targets WCAG 2.1 AA, the university's stated standard:

- Labeled fields, plus an error summary that links to each problem.
- A fully keyboard-operable grid: arrow keys move, Space marks, Shift+arrow extends.
- Screen-reader labels on every grid cell.
- Touch targets of at least 44 px.
- Respects reduced-motion settings.
- A text list of marked times alongside the grid, so color isn't the only cue.

## Known limits and next steps

- **No sign-in for respondents.** Anyone who knows someone's email could overwrite that person's response. The Log tab keeps every version, so nothing is lost. A future step is StarID single sign-on (Microsoft Entra ID).
- **Shared staff passcode** for `/admin`. Change it each term, and use Vercel's deployment protection if you want an extra layer.
- **Google API quota:** about 60 writes per minute for one service account, and each response uses 2. That's plenty for a program this size; brief bursts are retried automatically.
- **Possible additions:** confirmation emails, calendar (.ics) invites for scheduled defenses, and a second reader or Honors staff member as additional required attendees. The scheduler already supports more people per defense if `starts` comes from `commonStarts([...everyone])`.
