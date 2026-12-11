<p align="center"><img src="icon.svg" alt="QuizPilot emblem" width="84" height="84" /></p>
<h1 align="center">QuizPilot</h1>
<p align="center"><strong>Turn any PDF, study note, or topic into a high-energy multiplayer party quiz, timed exam, or self-paced practice arena.</strong></p>

<p align="center">
  <a href="https://quizpilot-2419.web.app"><strong>🚀 Launch Live App (Firebase)</strong></a> ·
  <a href="https://coder-2419.github.io/QuizPilot/"><strong>🌐 GitHub Pages Mirror</strong></a>
</p>

---

## ✨ Why QuizPilot?

QuizPilot combines a **joyful, console-inspired party-game interface** with a **serious assessment & question-bank engine**—running 100% free-first in the browser with zero build step.

### 🎮 Joyful Party-Game Experience
- **Choose Your Entry:** Launch straight into **Enter a Quiz** (sign in or jump in as a **Guest** with a Room PIN) or sign in to **Create a Quiz** with full studio tools unlocked.
- **Custom Stylized Human Avatars (`avatarEngine.js`):** 100% local, offline-ready layered SVG characters with natural eye blinking, 8 skin tones, 8 hairstyles, 6 expressions, 8 outfits, accessories, and interactive tap-to-jump speech bubbles.
- **Squad Ready Room & Victory Podium:** Pre-match multiplayer lobby with live player avatars on pedestals, `READY!` status badges, quick lobby emotes (`👋`, `🔥`, `🎉`, `😎`), `3-2-1-GO!` launch countdown, `2x / 3x COMBO` streaks, 2×2 color-coded keyboard-bound answer tiles (`1–4` / `A–D`), confetti bursts, and a Top 3 Gold/Silver/Bronze Podium.
- **Auto Light & Dark Themes:** Automatically matches your device's Light (*Sunny Playground*) or Dark (*Cozy Game Night*) preference with a bouncy Sun/Moon toggle, Comfort Reading (`Lexend`) font mode, synthesized Web Audio sound effects (`soundEngine.js`), and a clean scrollbar-free responsive layout on desktop, tablet, and mobile.

### 📥 Smart Question Bank Import & AI Studio
- **MCQ-Only Document Extractor (`parser.js`):** Drop PDFs (multi-column text or scanned OCR via Tesseract.js), Word `.docx` (with `<m:oMath>` equations converted to LaTeX), PNG/JPG/WEBP images, CSV, or JSON. Automatically filters out lecture-note prose so only genuine MCQs enter review.
- **Auto-Answer Missing Keys:** Extracted MCQs without an explicit answer key are automatically solved using your built-in **Cloudflare Workers AI / Gemini edge proxy** (`workers/ai-proxy`), Wikipedia public knowledge lookup, and local PDF-notes grounding—plus a **1-click `🔍 Google`** verify button and **`+ Add Question`** right inside the review queue.
- **Diagram Cropper & Clickable Bank Vault:** Drag-crop figures straight from PDF/image pages, organize into combined or per-file banks, and tap any **Bank Tile** to inspect, search, filter, deduplicate, export (CSV/JSON), or edit questions.
- **Notes-to-Quiz & Optional BYOK (`ai-studio.js`):** Works offline without any user API key (`Generate MCQs From Notes`), or connects to the built-in Cloudflare Worker proxy (`quizpilot-ai-proxy`), Gemini, OpenAI, Groq, OpenRouter, or local Ollama.

### ⚡ Quiz Creation, Live Hosting & Exam Integrity
- **Manual Quiz Creator & Auto-Select by Difficulty:** Type questions (`Single MCQ`, `Multi-Select`, `True/False`) from scratch or pull from your banks with **Easy / Medium / Hard** automatic question selection.
- **Three Modes:** Live Multiplayer Party Show, Fullscreen Timed Examination (with autosave crash recovery, scientific calculator, and negative marking), and Self-Paced Practice.
- **Integrity & Analytics:** Protected server-side answer keys (`quizzes/{id}/private/answerKeys`), tab-switch & fullscreen-exit monitoring, manual regrading, and CSV, Excel (`.xlsx`), and print PDF reports.

---

## 🧱 Architecture

- **`index.html`, `theme.css`, `styles.css`**: Zero-build PWA (`Fredoka` + `Plus Jakarta Sans` + `JetBrains Mono`) with responsive breakpoints and Service Worker (`sw.js`).
- **`avatarEngine.js` & `soundEngine.js`**: Local inline SVG human avatar generator + Web Audio API cue synthesizer (zero external media dependencies).
- **`parser.js`**: PDF.js multi-column layout reconstruction, Mammoth DOCX + OMML-to-LaTeX, Tesseract.js OCR, SHA-256 + n-gram duplicate detection, and deterministic grading.
- **`ai-studio.js` & `workers/ai-proxy/`**: Built-in Cloudflare Worker AI proxy (Firebase ID token verification + Gemini / Groq / Workers AI Llama 3.3 70B failover), Wikipedia fallback, and local NLP MCQ generator.
- **`firebase-sync.js`, `script.js`, `arena-runner.js`, `firestore.rules`**: Firebase Auth, Cloud Firestore real-time room & bank sync, and strict owner/host security rules.

---

## 💻 Local Development

No bundler or build step is required. Open the folder in VS Code and serve statically on **`http://localhost:<port>`** (required for Google OAuth; `localhost` is authorized by Firebase):

```powershell
# Using Node serve
npx serve . -l 5000

# Or using Firebase Hosting Emulator
npx -y firebase-tools@latest emulators:start --only hosting
```

Run the automated test suite:

```powershell
node --test tests/core.test.mjs
```

---

## 📄 License

MIT
