<p align="center"><img src="icon.svg" alt="QuizPilot emblem" width="84" height="84" /></p>
<h1 align="center">QuizPilot</h1>
<p align="center"><strong>Turn any question paper or topic into a live game show, timed exam, or practice arena.</strong></p>

<p align="center">
  <a href="https://quizpilot-2419.web.app"><strong>🚀 Open Firebase App</strong></a> ·
  <a href="https://coder-2419.github.io/QuizPilot/"><strong>🌐 GitHub Pages Mirror</strong></a>
</p>

---

## Architecture

QuizPilot is a zero-build, offline-ready PWA written in **vanilla HTML5, CSS3, and modular JavaScript**, backed by **Firebase Authentication** and **Cloud Firestore** (`quizpilot-2419`):

- **`index.html` & `styles.css`**: Game-show interface inspired by modern interactive quiz platforms—Midnight & Daylight themes, `Outfit` + `Plus Jakarta Sans` typography, tactile 3D beveled answer tiles with custom SVG shape markers, circular countdown timers, celebratory confetti, and Comfort Reading (`Lexend`) mode.
- **`parser.js`**: Deterministic client-side Universal Question Bank extraction (`PDF.js` multi-column layout reconstruction, `Word DOCX` + `<m:oMath>` OMML-to-LaTeX equation converter, `Tesseract.js` OCR for scanned papers/images, CSV & JSON import, SHA-256 + n-gram duplicate scanner, seeded pool sampler, and deterministic auto-grading engine).
- **`ai-studio.js`**: Optional Bring-Your-Own-Key (Gemini, OpenAI, Groq, OpenRouter) + browser-direct Local Ollama integration, plus synthesized Web Audio arcade sound effects and canvas confetti. Works 100% manually with AI disabled.
- **`firebase-sync.js`**: Firebase Auth (Google Sign-In, Email/Password, and automatic Anonymous Auth for frictionless PIN joining) + Cloud Firestore persistence (`users`, `banks/{id}/questions`, `imports`, `quizzes/{id}/private/answerKeys`, `joinCodes`, `liveSessions/{code}`, `attempts`, `reports`).
- **`script.js` & `arena-runner.js`**: Arena Lobby, Question Bank Vault (paginated for 300+ questions), Split-Screen Interactive Diagram Cropper, Mandatory Extraction Review Workspace, Quiz Builder, Live Multiplayer Host Console, Fullscreen Live/Exam/Practice Runner with Crash Recovery & Scientific Calculator, Analytics, Manual Regrading, and CSV/Excel/Print PDF exports.
- **`firestore.rules`**: Strict owner/host-isolated Cloud Firestore Security Rules.

## Local Development in VS Code

Because there is no build step or bundler, open the project folder directly in VS Code and run any static server:

```powershell
# Using Node's built-in serve / npx
npx serve . -l 5000

# Or using Firebase Hosting Emulator
npx -y firebase-tools@latest emulators:start --only hosting
```

Then open **`http://localhost:5000`**.

To run the automated unit tests:

```powershell
node --test tests/core.test.mjs
```
