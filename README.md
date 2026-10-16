# Lumen — Biomedical imaging study room

A responsive study app built from the PDFs in `lecture_note/`. The question bank, lecture library, and browser saves work as before. A Vercel Function and optional Neon PostgreSQL database add anonymous access-code accounts that restore progress across devices. The backend uses the official Neon serverless driver over HTTPS.

## Study features

- Select one or several topics: **Signals & systems**, **Image quality**, **X-ray & CT**, and **Nuclear medicine**.
- **223 curated questions**: 65 definition matches, 65 matching typed terms, 82 concept checks, and 11 ordered procedures.
- Correct answers retain the original slide wording. Every answer includes a lecture PDF, a 1-based PDF page number, and an evidence excerpt. The original PDFs are available in the Slide library. After each practice answer is revealed, the cited slide appears immediately below it as a mobile-friendly image, with enlargement and a link to the exact page of the full PDF.
- Only definition-to-term questions require typing. Capitalization, surrounding/repeated spaces, and equivalent hyphen characters are flexible. Alternative terms/abbreviations are accepted only when listed on the cited slide.
- Practice gives immediate feedback. The mock exam offers 10, 20, or 40 questions and 15-, 30-, or 60-minute limits, balances selected topics, and avoids repeating the same concept in different question forms. Feedback appears after submission. Unanswered items count as incorrect.
- Sessions save automatically. Exams use an absolute deadline, so leaving or refreshing does not restart the timer. Expired saved exams submit when resumed or reloaded.
- Review missed questions, see topic progress, and export/import progress backups between devices.
- Choose **Save with a code** to generate a private access code without giving a name, email, or password. Enter it on another device to restore completed progress, the unfinished session (including exam deadlines), and study preferences. New accounts include existing browser progress; signing in to another account keeps guest browser progress separate.
- Account saves retry after reconnecting. If two devices edit concurrently, choose which progress copy to keep; outdated saves cannot silently replace newer progress.

Topic coverage: 41 signals and systems questions, 39 image quality questions, 83 X-ray and CT questions, and 60 nuclear medicine questions. Nine lecture decks (197 PDF pages) are included in the library. Questions are curated from readable text and selected procedures; they are not an exhaustive transcription or the lecturer's exam. Formula fragments that cannot be extracted reliably are excluded. Procedure sequences and representative source pages were checked visually.

## Run locally

Requires Node.js 20 or newer.

```sh
npm ci
npm run build
npm run dev
```

Open **http://localhost:4173**. The development server serves `public/`, handles `/api/account`, and listens on the local network. Local access-code accounts persist in the ignored `.local/accounts.json` file; keep that file to retain local test accounts. Local codes and production codes belong to their respective databases. If your phone and computer are on the same Wi-Fi, open `http://YOUR-COMPUTER-LAN-IP:4173` on your phone while the server is running.

The build validates the bank, assembles `public/data/`, and copies the original PDFs into `public/lecture_note/`. Run it after changing content or PDFs. Run `npm ci` after changing dependencies; no local database service is required. With no database connection string, development keeps using the local account file. To test with Neon instead, put `DATABASE_URL` in the ignored `.env.local` file and run `node --env-file=.env.local scripts/serve.mjs`.

## Deploy to Vercel

The root `vercel.json` configures a static deployment with:

| Setting | Value |
| --- | --- |
| Framework preset | Other |
| Build command | `npm run build` |
| Output directory | `public` |
| Node.js | 20 or newer |
| Environment variables | `DATABASE_URL` from Neon for access-code accounts; none for browser-only use |

### Option A: Import a Git repository

1. Put this project in your own GitHub repository, including `lecture_note/`, `content/`, `public/`, `api/`, `server/`, `scripts/`, `package.json`, `package-lock.json`, and `vercel.json`. Generated PDF copies inside `public/lecture_note/` are ignored because the build recreates them.
2. In Vercel, choose **Add New → Project** and import that repository.
3. Keep the project root at this directory. The configuration above is already in `vercel.json`.
4. Deploy and open the resulting HTTPS `.vercel.app` URL on your phone.

### Option B: Deploy this folder with the Vercel CLI

From this project directory:

```sh
npx vercel
```

Sign in and follow the prompts to create/link a Vercel project. For the production deployment:

```sh
npx vercel --prod
```

Official deployment configuration: https://vercel.com/docs/project-configuration/vercel-json

The deployed Slide library serves the lecture PDFs and checked-in slide previews alongside the question bank. Google Fonts is optional; system fonts take over if it cannot load.

### Enable access-code accounts on Vercel

1. Open your existing Vercel project's **Storage / Marketplace** area, choose **Neon PostgreSQL**, and create or select a database. Connect it to this project. Choose the provider plan and region that suit your account; the repository does not provision external resources.
2. In Vercel's environment-variable settings, confirm that the connection created a server-only **`DATABASE_URL`** variable for **Production**. The backend also accepts **`POSTGRES_URL`** if the integration supplies that name. Keep the complete connection string supplied by Neon, including its TLS options; keep it out of `public/` and Git. No Redis variables are needed. See `.env.example` for the variable name only.
3. Select any additional environments you want to enable. Use a separate Neon branch/database for Preview or Development if test accounts should stay isolated. Then deploy these repository changes, or redeploy if the deployment was created before the database connection. The existing `npm run build`, `public` output directory, framework preset, and Node.js requirement stay the same; Vercel installs the locked dependency and deploys `api/account.js` as a Node.js Function.
4. The first account-service request automatically creates the `lumen_accounts` and `lumen_rate_limits` tables and expiry index. Use the normal Neon database-owner role supplied by the integration, with permission to create tables in its schema. The build does not contact Neon, run migrations, or require database access. For an optional connection/schema check from your own machine, pull the variables into an ignored file and run:

   ```sh
   npx vercel env pull .env.local --environment=production
   node --env-file=.env.local scripts/setup-database.mjs
   ```

5. After deploying, open `/api/account` on your deployed domain. A response containing `"available":true` confirms that the running function can access the database and its tables. In the website, select **Save with a code → Get my access code**, copy the code, answer a practice question, and wait for **Progress saved**. Open the same live site in a different browser or device, enter the code, and confirm that **Resume** restores your session.

Official setup references: [Neon integration on Vercel](https://vercel.com/marketplace/neon/neon), [Vercel environment variables](https://vercel.com/docs/environment-variables), and [Neon's serverless driver](https://neon.com/docs/serverless/serverless-driver).

Until Neon is configured, practice, exams, slide review, browser saves, and backups remain available; account creation reports that cross-device saving is unavailable. Production and preview never substitute temporary server filesystem storage for PostgreSQL. Existing browser progress stays in place and can be attached to a newly generated account. Local development accounts remain in `.local/accounts.json` and are separate from live Neon accounts.

An access code is a bearer credential: anyone with the code can open and change that account's study progress. The website collects no account name, email, or password and cannot recover a lost code. The browser remembers the code until sign-out; the server stores only its SHA-256 digest as the account key. Study data and short-lived abuse-prevention counters are stored server-side. Requests have size limits, validation, same-origin checks, and rate limiting. Account responses are not cached, and access codes are not placed in URLs. Use HTTPS in production. Hosting and database providers may retain normal request logs according to their own policies.

Browser-only users can still use **My progress → Export progress / Import backup**. When signed in, restoring a backup or resetting progress changes the account's saved progress across devices; the confirmation dialog explains that scope.

## Content and validation

- `content/signals-quality.json`, `content/xray.json`, `content/nuclear.json`: hand-curated question bank.
- `content/sources.json`: extracted PDF text indexed by filename and PDF page.
- `content/extracted/`: readable per-deck text used during curation.
- `public/assets/core.js`: pure selection, grading, streak, and progress logic.
- `public/assets/app.js`: browser interface and guest/account persistence.
- `public/assets/account.js`: access-code sessions, local recovery cache, and conflict-aware synchronization.
- `api/account.js`, `server/`: Vercel account API, schema validation, and Neon PostgreSQL/local storage.
- `public/assets/slides.js`, `public/slides/`: inline source-slide review and 98 checked-in JPEG previews.
- `public/assets/style.css`: responsive layouts.

```sh
npm run validate
npm test
npm run build
```

Slide preview regeneration is a developer-only task: install Poppler (`pdftoppm`) and run `node scripts/render-slides.mjs`. The Vercel build uses the checked-in images, validates that every cited preview exists, and does not require Poppler or Python.

The validator fails the build if an answer, accepted alias, or source excerpt is absent from its cited PDF page after whitespace normalization. It also checks all distractors against the slide corpus, unique IDs/options, question types, and ordering structure. It does not replace semantic or visual review. Source PDF Symbol-font characters are retained in raw evidence and mapped to their visible Greek/arrow symbols only when displayed.

To add a question, follow the existing schema, include its exact evidence, and use the same `conceptId` for alternative question forms of the same concept. Rebuild after editing. If replacing the underlying PDFs, install Poppler (`pdftotext` and `pdfinfo`), run `python3 scripts/extract-pdfs.py`, and recheck affected questions before building.

## Verification

The account suites cover code creation/login, durable local storage, API authentication/validation, production configuration, parameterized PostgreSQL queries, schema initialization, atomic revision checks, rate-limit counters, offline recovery, in-flight edits, and cross-device conflicts. The HTTP integration tests start temporary loopback servers. Storage integration tests use a development-only embedded PostgreSQL engine (PGlite) without accessing a live Neon database; verify live connectivity with the deployed `/api/account` check above.

The core test suite covers exact grading, flexible term capitalization/spacing, rejection of paraphrases, ordering, topic balancing, filters, sparse question pools, mock-exam concept deduplication, cumulative statistics, and date boundaries. Browser QA covered desktop and 390px mobile rendering, all question controls, saved-session recovery, exam submission with unanswered questions, feedback timing, source references, and progress tracking.
