# QuizPilot

Free-first, open-source interactive quiz game show, examination, and universal question-bank platform built with React, Vite, Tailwind CSS, KaTeX, Hono, Cloudflare Workers, D1, and Durable Objects.

## Key Capabilities

- **Wayground-Inspired Game UI:** 4-color tactile 3D answer tiles, live streak multipliers, countdown bars, synthesized Web Audio sound effects (with mute toggle), celebration podiums, and Comfort Reading (`Lexend`) font mode.
- **Universal Question Bank Import:** Client-side Web Workers (`pdfjs-dist`, `mammoth` + OMML math, `tesseract.js` OCR) + visual bounding-box diagram cropper + mandatory human review workspace + combined or separate bank creation.
- **Optional AI Studio:** Works 100% manually with AI disabled. Supports optional Cloud BYOK (AES-GCM ephemeral cookie or encrypted D1) and browser-direct local Ollama.
- **Three Quiz Modes:** Live multiplayer game rooms (`LiveQuizRoom` Durable Object with WebSocket Hibernation + DO SQLite buffering), Scheduled Examinations, and Self-Paced Practice (`IndexedDB` offline autosave).
- **Analytics & Exports:** Pool-aware `servedCount` question accuracy, topic breakdowns, badges, client-side Excel (`.xlsx`) & PDF reports, and streaming CSV export.
- **GitHub Pages + Cloudflare Ready:** Deploys directly to GitHub Pages with an automatic browser Demo Engine (no backend needed), or connects to a Cloudflare Worker API via `VITE_API_BASE_URL`.

## Local Development

```powershell
npm install
npm run db:migrate:local
npm run dev
```

- **Dev UI:** `http://localhost:5173` (proxies `/api` and `/ws` to Wrangler on `:8787`)
- **Single Worker Preview:** `npm run dev:api` → `http://localhost:8787`
- Visit `/login` and use **Local Development Login** (`Quick Sign In`) to sign in locally.

## Deploying to GitHub Pages

The repository includes [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml):

1. Push to `main` on GitHub and enable **Settings → Pages → Source: GitHub Actions**.
2. The workflow automatically builds `apps/web` with `VITE_BASE_PATH=/<repo>/` and `VITE_ROUTER_MODE=hash` and deploys `apps/web/dist`.
3. **Standalone Static Demo Mode (Default):** Without a backend configured, visitors can immediately test Question Banks, Quiz Builder, Practice/Exam grading, and the Live Game Arena (`SPACE24`, `CALC101`, `EXAM99`) using browser storage and simulated bot opponents.
4. **Optional Cloud Backend:** To connect a deployed Cloudflare Worker API, set repository variable `VITE_API_BASE_URL` in **Settings → Secrets and variables → Actions → Variables** (or configure it in **Settings** inside the app).

## Verification Commands

```powershell
npm run typecheck
npm run test
npm run build
npm run test:e2e
```
