# Boole Study — *The Laws of Thought* (1854)

An interactive reading, study, and AI research companion for George Boole's ***An Investigation of the Laws of Thought, on which are founded the Mathematical Theories of Logic and Probabilities* (1854)** — modeled after the *Three-Year Bible Plan* app in `g:\Bible`.

## Features

- **Unabridged Text & Math Reader** — All 24 chapters (Preface, Author's Note, Ch. I–XXII) and 319 numbered sections (144,378 words) parsed from Project Gutenberg EBook #15114 (`15114-t.tex`) with preserved LaTeX equations rendered via KaTeX.
- **22-Week Guided Study Plan (1 Chapter / Week)** — Week 1 covers the Preface, Author's Note, and Ch. I, followed by Ch. II–XXII at one chapter per week across 4 thematic parts, with focus summaries, key study questions, reading progress tracking, and Boole's optional *"First-Perusal" fast track* (omitting Ch. X, XIV, and XIX).
- **Full-Text Search (SQLite FTS5)** — Porter-stemmed instant search across all 319 sections with highlighted snippets and one-click jump to the exact passage.
- **Study Resources Hub**:
  - **Concordance & Lexicon** — 19 core Boole concepts with definitions and clickable section links.
  - **Formula & Theorem Sheet** — 13 foundational equations and theorems (Index Law, Law of Duality, Expansion, Canons of Interpretation, Elimination, Probability Laws).
  - **Interactive Boolean Algebra & Expansion Lab** — Evaluate expressions, inspect Boole's development into constituents, test the Law of Duality ($x(1-x)=0$), apply the Canons of Interpretation (`1`, `0`, `0/0`, `1/0`), and perform symbol elimination ($f(1)f(0)=0$).
  - **Historical Timeline & External Scholarship** — Key milestones from 1815 to 1938 plus curated external links.
  - **Bookmarks, Highlights & Personal Notes** — Saved per section in browser storage and synced with the local SQLite database.
- **Grounded AI Study Agent (`gemini-2.5-flash`)** — Multi-tool function-calling agent equipped with 6 tools (`search_book`, `get_section`, `list_chapters`, `lookup_concept`, `evaluate_boolean`, `search_web`). Every claim is grounded in verified clickable `[[Ch. X §Y]]` citation chips, transparent tool-trace badges, SQLite answer caching, and an automatic offline local-grounded fallback if no API key is configured.
- **Reading Customization** — Light, Sepia, and Dark themes; adjustable font size.

## Quick Start

Requires **Node.js >= 22.13** (uses built-in `node:sqlite`, zero external npm dependencies).

```powershell
cd g:\Bible\laws-of-thought-app
npm start
```

Then open **http://localhost:3010** in your browser.

> The `start` script automatically loads `GEMINI_API_KEY` from `.env` or `../.env` if present. Without a key, the app runs in local-grounded offline mode.

## Standalone Windows `.exe`

A self-contained, single-file Windows executable is located at `dist/BooleStudy.exe` (embeds the Node.js runtime, server, web UI, study resources, and full SQLite database):

- **Double-click `dist/BooleStudy.exe`** to launch the app and automatically open it in your default browser.
- User progress, bookmarks, notes, and AI cache are saved to `%LOCALAPPDATA%\BooleStudy\boole.db`.
- To enable the live Gemini AI agent when copying `BooleStudy.exe` to another folder or PC, place a `.env` file containing `GEMINI_API_KEY=your_key` next to `BooleStudy.exe` (or in `%LOCALAPPDATA%\BooleStudy\.env`).
- To rebuild the `.exe` after code or data changes:

```powershell
cd g:\Bible\laws-of-thought-app
npm run build:exe
```

## Sharing Online (Server-Side `GEMINI_API_KEY`)

To share the app with others via a public URL **without exposing your `GEMINI_API_KEY`**, deploy the container with your key stored as a server-side secret. The server includes per-IP rate limiting on `/v1/ask` (`ASK_RATE_LIMIT_PER_MIN=10`, `ASK_DAILY_LIMIT_PER_IP=60`).

### Option 1: Google Cloud Run (Recommended)

Uses Google Cloud Secret Manager so `GEMINI_API_KEY` is injected only on the server:

```powershell
cd g:\Bible\laws-of-thought-app
.\deploy-cloudrun.ps1 -ProjectId "your-gcp-project-id"
```

### Option 2: Render (One-Click Blueprint)

1. Push `laws-of-thought-app` to a GitHub repo.
2. In [Render](https://render.com), choose **New → Blueprint** and select the repo (`render.yaml` is included).
3. Enter your `GEMINI_API_KEY` when prompted — Render stores it encrypted on the server and never exposes it to browsers.

## REST API

- `GET /v1/health` — Server status, chapter/section counts, and AI mode
- `GET /v1/chapters` — List all 24 chapters
- `GET /v1/chapters/:id` — Full chapter with numbered sections
- `GET /v1/section?ref=Ch.+III+§15` — Resolve a citation reference
- `GET /v1/search?q=<query>` — Full-text FTS5 search
- `GET /v1/plan` — 22-week study plan (1 chapter per week)
- `GET /v1/resources` — Concordance, theorems, timeline, external links, starter prompts
- `GET /v1/progress` / `PUT /v1/progress` — Sync reading progress, bookmarks, and notes
- `POST /v1/boolean/evaluate` — Evaluate Boolean expressions, development, and elimination
- `POST /v1/ask` — Ask the grounded AI Study Agent
