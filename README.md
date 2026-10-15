# Lumen — Biomedical imaging study room

A responsive, static study app built from the PDFs in `lecture_note/`. Open it on a laptop or phone after deploying to Vercel. No API keys, backend, database, or runtime dependencies are needed.

## Study features

- Select one or several topics: **Signals & systems**, **Image quality**, **X-ray & CT**, and **Nuclear medicine**.
- **223 curated questions**: 65 definition matches, 65 matching typed terms, 82 concept checks, and 11 ordered procedures.
- Correct answers retain the original slide wording. Every answer includes a lecture PDF, a 1-based PDF page number, and an evidence excerpt. The original PDFs are available in the Slide library.
- Only definition-to-term questions require typing. Capitalization, surrounding/repeated spaces, and equivalent hyphen characters are flexible. Alternative terms/abbreviations are accepted only when listed on the cited slide.
- Practice gives immediate feedback. The mock exam offers 10, 20, or 40 questions and 15-, 30-, or 60-minute limits, balances selected topics, and avoids repeating the same concept in different question forms. Feedback appears after submission. Unanswered items count as incorrect.
- Sessions save automatically. Exams use an absolute deadline, so leaving or refreshing does not restart the timer. Expired saved exams submit when resumed or reloaded.
- Review missed questions, see topic progress, and export/import progress backups between devices.

Topic coverage: 41 signals and systems questions, 39 image quality questions, 83 X-ray and CT questions, and 60 nuclear medicine questions. Nine lecture decks (197 PDF pages) are included in the library. Questions are curated from readable text and selected procedures; they are not an exhaustive transcription or the lecturer's exam. Formula fragments that cannot be extracted reliably are excluded. Procedure sequences and representative source pages were checked visually.

## Run locally

Requires Node.js 20 or newer.

```sh
npm run build
npm run dev
```

Open **http://localhost:4173**. The development server serves `public/` and listens on the local network. If your phone and computer are on the same Wi-Fi, open `http://YOUR-COMPUTER-LAN-IP:4173` on your phone while the server is running.

The build validates the bank, assembles `public/data/`, and copies the original PDFs into `public/lecture_note/`. Run it after changing content or PDFs. No dependency installation is required for local use.

## Deploy to Vercel

The root `vercel.json` configures a static deployment with:

| Setting | Value |
| --- | --- |
| Framework preset | Other |
| Build command | `npm run build` |
| Output directory | `public` |
| Node.js | 20 or newer |
| Environment variables | None |

### Option A: Import a Git repository

1. Put this project in your own GitHub repository, including `lecture_note/`, `content/`, `public/`, `scripts/`, `package.json`, and `vercel.json`. Generated PDF copies inside `public/lecture_note/` are ignored because the build recreates them.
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

The deployed Slide library serves the lecture PDFs as static files alongside the question bank. Progress stays in each visitor's browser; there is no automatic account or device synchronization. Use **My progress → Export progress / Import backup** to move it between devices. Google Fonts is optional; system fonts take over if it cannot load.

## Content and validation

- `content/signals-quality.json`, `content/xray.json`, `content/nuclear.json`: hand-curated question bank.
- `content/sources.json`: extracted PDF text indexed by filename and PDF page.
- `content/extracted/`: readable per-deck text used during curation.
- `public/assets/core.js`: pure selection, grading, streak, and progress logic.
- `public/assets/app.js`: browser interface and persistence.
- `public/assets/style.css`: responsive layouts.

```sh
npm run validate
npm test
npm run build
```

The validator fails the build if an answer, accepted alias, or source excerpt is absent from its cited PDF page after whitespace normalization. It also checks all distractors against the slide corpus, unique IDs/options, question types, and ordering structure. It does not replace semantic or visual review. Source PDF Symbol-font characters are retained in raw evidence and mapped to their visible Greek/arrow symbols only when displayed.

To add a question, follow the existing schema, include its exact evidence, and use the same `conceptId` for alternative question forms of the same concept. Rebuild after editing. If replacing the underlying PDFs, install Poppler (`pdftotext` and `pdfinfo`), run `python3 scripts/extract-pdfs.py`, and recheck affected questions before building.

## Verification

The core test suite covers exact grading, flexible term capitalization/spacing, rejection of paraphrases, ordering, topic balancing, filters, sparse question pools, mock-exam concept deduplication, cumulative statistics, and date boundaries. Browser QA covered desktop and 390px mobile rendering, all question controls, saved-session recovery, exam submission with unanswered questions, feedback timing, source references, and progress tracking.
