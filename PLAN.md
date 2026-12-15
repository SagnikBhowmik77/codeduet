# CodeDuet build plan

Built step by step from the brief "1-on-1 Mentorship Platform with Shared Code Editor + Video + Chat".
Backend first in each step; every step ends with tests passing and a check in the browser.

| # | Step | Brief | Status |
|---|---|---|---|
| 0 | Setup: Express + Socket.IO API, Next.js + Tailwind app, architecture, ER diagram, SQL schema | Day 1–2 | ✅ done |
| 1 | Accounts: Supabase Auth, mentor/student roles, protected routes, JWT on sockets | Day 2–3 | ✅ done |
| 2 | Sessions: create, schedule, invite link, join, start/end, time limit, active tracking | Day 3–5 | ✅ done |
| 3 | Shared editor: Monaco + Yjs, live cursors and names, JS/Python, snapshots | Day 5–7 | ✅ done |
| 4 | Chat: session chat, timestamps, system messages, code snippets, saved in DB | Day 8–9 | ✅ done |
| 5 | Video: WebRTC 1-on-1, mic/camera toggles, screen share | Day 9–11 | ✅ done |
| 6 | Integration: one room screen, refresh/reconnect, leave mid-session, timeout, cleanup | Day 11–12 | ✅ done |
| 7 | Run code: JS in a Web Worker, Python in Pyodide (both in the browser) | Core feature | ✅ done |
| 8 | Extras: session replay timeline (code + chat over time) and AI session recap (Google Gemini, free tier) | New | ✅ done |
| 9A | Live room toolkit: "I'm stuck" / raise hand, floating reactions, editor control (lock "watch me" / "your turn"), laser pointer, countdown timer + Pomodoro breaks, shared agenda checklist, bookmarks that open the replay at that moment, keyboard shortcuts, picture-in-picture video | Feature list | ✅ done |
| 9B | Before the session: lobby with camera / mic / network check and self preview, session goals (set before, ticked at the end), session templates (DSA practice, code review, mock interview, debugging help), waiting room (mentor admits) + optional session password, guest join that converts to an account | Feature list | ✅ done |
| 9C | Code tools: test-case panel (inputs + expected outputs, run all), auto-format (Prettier; Ruff formatter for Python, self-hosted WebAssembly), inline lint (ESLint; Ruff for Python), diff view (first attempt vs final, any two versions), inline code comments (mentor review threads), restore any point of the version history | Feature list | ✅ done |
| 9D | Multi-file workspace: file tree, tabs, run the entry file; replay, recap and snapshots follow | Feature list | ✅ done |
| 9E | AI (Gemini free tier): hint mode the mentor turns on or off, "explain this code", Big-O hint, practice problems after the session; live captions and transcript (Web Speech API) | Feature list | ✅ done |
| 9F | Step-through visualiser (Python Tutor style): run step by step and watch variables and the call stack | Feature list | ✅ done |
| 9G | Mock interview mode: hidden problem revealed at start, timer, rubric scoring (problem solving, communication, code quality, edge cases) as a radar chart, report afterwards; own question bank tagged by topic and difficulty | Feature list | ✅ done |
| 9H | Learning and progress: progress tracker (topics, skills, streak heatmap), personal snippet library with search, per-student resource board, badges, session calendar + .ics export, export a session to Markdown / PDF | Feature list | ✅ done |
| 9I | Content: images and files in chat (Supabase Storage free tier), import from GitHub (public files and repos), push the final code to a GitHub Gist | Feature list | ✅ done |
| 9J | Platform and trust: mentor profiles, discovery and filters, ratings after a session, booking, mentor leaderboard, in-app + email notifications, report and block, admin panel, audit log | Feature list | ✅ done |
| 9K | Reliability: rate limits on every socket event and API, automatic voice-only fallback on a weak connection, health and analytics dashboard (active sessions, socket latency, call quality), Playwright end-to-end tests with two browser contexts | Feature list | ✅ done |
| 9L | Look and reach: dark / light theme and high-contrast mode, interface in English and Hindi (i18n), mobile watch-and-chat mode, screen-reader pass | Feature list | ✅ done |
| 9M | Homework: the mentor assigns a problem with visible examples and hidden test cases and a due date; the student solves it between sessions in the browser, submits, and the hidden tests grade it; the mentor reviews the submission with line comments and marks it done | Added 2026-12-10 | ✅ done |
| 9N | Shared whiteboard: Excalidraw (MIT) synced over the session's Yjs connection, as a panel beside the code (a tab on phones); saved with the session, shown in the replay and the export | Added 2026-12-10 | ✅ done (opens over the code from a switch in the code tools, on phones inside the Code tab; the replay shows the board as it was left, not drawn over time) |
| 9O | Search past sessions: "when did we cover two pointers?" over recaps, transcripts and chat, with pgvector (Supabase) and Gemini embeddings (free tier); each result opens the replay at that moment | Added 2026-12-10 | ✅ done |
| 9P | Installable app and push: a web app manifest and service worker (install on a phone), Web Push notifications (VAPID, no paid service) for booking answers, "session starts in 10 minutes" and "your mentor let you in" | Added 2026-12-10 | ✅ done |
| 9Q | Two-factor sign-in: authenticator-app codes (Supabase MFA, TOTP), required for admins, optional for everyone else | Added 2026-12-10 | ✅ done |
| 9R | AI practice interviewer: when no mentor is free, Gemini asks a question, gives hints and scores the attempt on the same rubric and radar chart; limited by the free tier's daily quota | Added 2026-12-10 | ✅ done |
| 9S | More languages (C++, Java, Go): needs a code runner on a server (Judge0, self-hosted); where it runs is decided before this batch, since Render's free tier is too small | Added 2026-12-10 | ✗ dropped 2026-12-11: running untrusted C++/Java/Go needs a server sandbox (Judge0 in Docker), and the only free host was the owner's PC, which the deployed site cannot rely on. JavaScript and Python keep running in the browser |
| 10 | Deploy: Vercel + Render, env vars, loading and error states, README, demo video | Day 13–14 | |

Already covered by earlier steps (from the same feature list): offline editing that syncs on reconnect
(6), session state recovery after a refresh: editor, chat, call and last run (3–7), auto-save with
snapshots and restore (3), a read-only shared output panel (7), chat rate limiting (4).

Left out on purpose: a real terminal in a container. Running other people's code on a server needs
isolated paid hosting; code runs in the browser instead (step 7), and its output is shared.

Keys and settings needed later (asked for before the batch that needs them): SQL files for new
tables (most batches), a free Brevo SMTP key for email notifications (9J), a free GitHub OAuth app
for "push to Gist" (9I), the pgvector extension (9O, enabled by SQL), VAPID keys for Web Push (9P,
generated locally, free).

Considered and left out (2026-12-10): group classes (a media server for many people on one call is a
rebuild), paid sessions (no paid services, and a payment test mode would be simulated), video
recording (would quickly outgrow free storage).

## Decisions

- Editor sync uses **Yjs (CRDT)**. The roadmap tab says last-write-wins; the editor tab recommends Yjs. Yjs wins because it also gives cursor sync.
- **Screen sharing is in** (the Core Features tab lists it; the roadmap's scope list left it out).
- Tailwind **v3** and Next.js **16.4.5 pinned**: on this PC Smart App Control blocks Tailwind v4's native binary and Next 16.5.1's SWC binary.
- Ports: API **8780**, web **5250**.
