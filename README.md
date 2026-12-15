# CodeDuet

**One mentor. One student. One screen.** CodeDuet is a 1-on-1 coding mentorship platform: a live shared code editor, a
video call and a chat in one private room, with code that **runs in the browser**, sessions you can **replay**, and
**homework, mock interviews and progress** for the days in between.

**Live:** https://codeduet.vercel.app · **API:** https://codeduet-api.onrender.com/api/health ·
**Every feature:** [docs/FEATURES.md](docs/FEATURES.md) · **Architecture:** [docs/architecture.md](docs/architecture.md) ·
**Deployment notes:** [DEPLOY.md](DEPLOY.md)

[![A live session in CodeDuet: the student types, they chat, the code runs](docs/media/live-room.gif)](docs/media/live-room.mp4)

---

## 1. Introduction

Learning to code with a mentor online usually means three apps at once: a video call, a chat, and a screen share where
only one person can type. When the call ends, the code, the advice and the "aha" moments are gone. CodeDuet puts the
whole lesson in one room. Both people type in the same file and see each other's cursor, run the code, talk face to
face and draw on a whiteboard; afterwards the session can be replayed, summarised and searched.

It started from a student brief: a 1-on-1 mentorship platform with a shared code editor, video and chat, built with
Next.js, Express, WebRTC and Supabase. It then grew, one tested step at a time ([PLAN.md](PLAN.md)), into a complete
product with over 30 screens: several files with tests and review comments, a step-through view of running code, mock interviews,
homework graded by hidden tests, mentor profiles and booking, an AI practice interviewer, Hindi, and an installable
app. Nothing in it is simulated: the numbers come from real sessions, and features that need a key say so until they
have one.

**Highlights**

- One editor, two cursors: edits merge without conflicts, even after a dropped connection.
- JavaScript and Python run in the browser, with test cases and a step-through view of variables and the call stack.
- Peer-to-peer video with screen share, which falls back to voice by itself when the connection is weak.
- Every session can be replayed, the code changing beside its chat, and searched by meaning.
- Mock interviews with a hidden problem and a scoring rubric, and homework with hidden tests.
- Safe by default: waiting room, session passwords, two-step sign-in, report and block, and an audit log.

---

## 2. Tech stack and why

| Layer | Choice | Why this one |
|---|---|---|
| Web app | **Next.js 16 + React 19**, TypeScript | Required by the brief, and a good fit: server-rendered public pages, protected routes checked before they load, and a client-side room. |
| Styling | **Tailwind CSS v3** + own design tokens | One set of colours, type and motion for the dark, light and high-contrast themes ([DESIGN.md](DESIGN.md)). v3 rather than v4: v4's native engine is blocked by Windows Smart App Control on the dev machine, v3 is pure JavaScript. |
| Editor | **Monaco** | The editor behind VS Code, so shortcuts, highlighting and multiple files feel familiar. Served by the app, not a CDN. |
| Shared editing | **Yjs** (CRDT) | Two people can type in the same line and both edits survive, offline included. The same document carries cursors, files and the whiteboard. |
| Real time | **Socket.IO 4** | One connection per tab for editor updates, chat, presence and call setup, with reconnection built in. |
| Video | **WebRTC**, peer to peer | Audio and video go straight between the two browsers, so calls cost nothing to host and never pass through the server. |
| Running code | **Web Workers + Pyodide** | JavaScript and real CPython (WebAssembly) run on the person's own machine with no network access, so there is no server sandbox to pay for or break into. |
| Code tools | **Prettier, ESLint, Ruff** | Formatting and lint as you type, all in the browser; Ruff is its WebAssembly build. |
| Whiteboard | **Excalidraw** | Free and open source (MIT); its shapes sync through the session's Yjs document. |
| API | **Node.js 24 + Express 5**, TypeScript | One language across client and server; Node runs the TypeScript directly, with no build step. Requests validated with **zod**. |
| Database, sign-in, files | **Supabase** (Postgres, Auth, Storage) | One free project for accounts, two-step sign-in, relational data, private files, full-text search, and search by meaning with **pgvector**. |
| AI | **Google Gemini API, free tier** | Recaps, hints, practice interviews and embeddings under one free key, with a fallback to the next model when one is busy. |
| Notifications | **Web Push (VAPID)** + **Brevo** | Free push with no third-party account, and 300 free emails a day over HTTPS. |
| Hosting | **Vercel** (web) + **Render** (API) | Free tiers that deploy automatically on every push to `main`. |
| Tests | **node:test**, **Playwright**, **axe-core**, **Lighthouse** | 271 API tests, 16 browser tests that drive a mentor and a student side by side, and accessibility and performance audits. |

---

## 3. Use cases

| Who | What they do with CodeDuet |
|---|---|
| **A student stuck on a problem** | Joins from an invite link, as a guest if they like, presses "I'm stuck", and works through the code with the mentor in the same editor. |
| **A mentor teaching data structures** | Starts from a template with an agenda and starter code, uses "Watch me" and "Your turn" to pass the keyboard, steps through the code to show the call stack, and draws the tree on the whiteboard. |
| **Someone preparing for interviews** | Gets a hidden problem revealed as the clock starts, then a report scored on problem solving, communication, code quality and edge cases. With no mentor free, the AI interviewer does the same. |
| **A mentor between sessions** | Sets homework with visible examples and hidden tests, comments on lines of the hand-in, asks for changes, and pins resources for that student. |
| **A student looking for a mentor** | Filters by skill, spoken language, rating and day, reads reviews, and asks for a free time shown in their own time zone. |
| **Someone revising** | Asks "when did we cover two pointers?" and lands in the replay at that minute. |
| **The person running CodeDuet** | Answers reports, suspends accounts, reads the audit log, and watches live sessions, latency and call quality. |

---

## 4. Research

Each main choice started from how the free tools and real networks behave.

- **Merging two people's typing.** The brief suggested both last-write-wins and Yjs. Last-write-wins loses a keystroke
  whenever two people type at once; a CRDT keeps both and gives live cursors too, so Yjs won.
- **Where to run strangers' code.** Running it on a server needs isolated, paid hosting. Pyodide and Web Workers run it
  in the browser instead: network access is switched off before the program starts, and an endless loop is stopped after
  5 seconds (JavaScript) or 10 (Python). It is also why C++, Java and Go were left out.
- **Grading without leaking answers.** Because code runs in the student's browser, hidden tests could be read there. So
  the browser receives only the inputs, and the server compares the output; expected answers never reach the student.
- **Weak connections.** The call reads the browser's own statistics every 2 seconds (round trip, loss, bandwidth), sends
  less video when they drop, then voice only, and turns video back on when they recover.
- **Step-through.** Inspired by Python Tutor. Python is traced with `sys.settrace`; JavaScript has no equivalent, so each
  statement is instrumented using ESLint's scope analysis, without moving any line numbers.
- **Gemini's free tier.** Models often answer 503 "high demand" at busy times. Requests move on to the next model, limits
  are per person, and practice still works without the AI, using problems checked by tests.
- **Free hosting limits.** Render sleeps after 15 idle minutes, so the app shows "Waking up the server" instead of
  looking broken. Render also has three proxies in front of the app: until that was set correctly, rate limits never
  triggered on the live site.
- **Accessibility and speed.** axe found no WCAG A or AA violations in 372 scans (31 pages, three themes, two languages,
  phone and desktop). Lighthouse on desktop scores 99 for performance; on a slow phone the landing page scores 85 to 86.

---

## 5. How it works

> The pictures come from the real app with two made-up people, "Meera Iyer" and "Aarav Sharma", whose test accounts are
> now deleted. The recap and the admin charts show sample data, and the green picture in the call is the test browser's
> fake camera. No real person's data is shown. Every page at four widths is in [`docs/redesign/`](docs/redesign/README.md).

### Architecture

```mermaid
flowchart LR
  M[Mentor's browser] -->|HTTPS| V[Vercel: Next.js app]
  S[Student's browser] -->|HTTPS| V
  M <-->|REST + Socket.IO, JWT| R[Render: Express API]
  S <-->|REST + Socket.IO, JWT| R
  M <-.->|WebRTC: video and audio| S
  M -->|sign in| A
  S -->|sign in| A
  R --> A[(Supabase: Auth, Postgres, files)]
  R -->|HTTPS| G[Google Gemini: recaps, hints, search]
  R -->|HTTPS| B[Brevo: email]
  R --> P[Browser push services]
```

Supabase signs people in, and the API checks their token on every request and socket connection. The API holds one
shared document per open session, passes each edit to the other person and saves it about two seconds after typing
stops; those saves are what the replay is built from. It also passes on the messages that set up a call, but the video
itself goes directly between the two browsers. Code never runs on the server. The full diagram, the data model and the
design decisions are in [docs/architecture.md](docs/architecture.md).

### 5.1 Front page and sign-in

Visitors see a recording of a real session, demos of the main features and real counts from the database. Sign up as a
mentor or a student; two-step sign-in with an authenticator app is optional, and required for admins. A student can also
join a session as a guest with just a name, and save the account later.

![Front page](docs/media/landing-light.webp)

### 5.2 Dashboard

What is coming up, recent sessions, booking requests and homework to review, with sessions, hours and streaks on top.
Schedule a session or start one now, from a template or empty, then share its invite link.

![Dashboard](docs/media/dashboard-dark.webp)

### 5.3 The live room

Code, video and chat on one screen. The mentor decides who types (both, "Watch me", "Your turn"), and can point with a
laser, run a timer and bookmark a moment. The student can raise a hand or say they are stuck. Before the call, a lobby
checks the camera, microphone and network. If the connection drops, keep typing: the edits sync when it returns.

![The live room](docs/media/room-dark.webp)

### 5.4 Writing, running and reviewing code

Up to 20 files in tabs, in JavaScript or Python. Run them with input, check them against test cases, format them, and
step through them one line at a time with the variables, the call stack and the objects drawn. The mentor leaves review
threads that stay on their line as the code moves, and can compare or restore any version. Code can come in from a
public GitHub repository. A shared whiteboard opens beside the code.

### 5.5 After the session: replay, recap and search

Replay how the code and the chat went, at up to 60 times the speed, skipping the quiet parts. The AI recap lists what
was covered, where it got hard and what to do next, and can write practice problems from it. Search past sessions in
your own words, and export a session as Markdown or PDF.

![AI recap, sample data](docs/media/recap-dark.webp)

### 5.6 Homework

A mentor sets a problem with examples the student sees and hidden tests that grade it. The student solves it in the
browser, where the draft saves itself, and hands it in. The mentor compares versions, comments on lines, and asks for
changes or marks it done.

![Homework with a hand-in](docs/media/homework-dark.webp)

### 5.7 Interviews, with a mentor or the AI

In a mock interview the mentor picks a problem from their own question bank; the student sees it only when it is
revealed. Practice interviews work without a mentor: Gemini writes a question, gives up to three hints, and scores the
code and the explanation on the same rubric. There are five a day, to stay inside the free quota.

![Practice interview](docs/media/practice-dark.webp)

### 5.8 Mentors, booking and reviews

Mentors choose whether to be listed, and set weekly hours. Students filter, read reviews and ask for a time; when the
mentor accepts, the session is created with both people in it. Notifications arrive in the app, by push and by email,
and sessions can be added to any calendar app.

![A mentor's page](docs/media/mentor-page-dark.webp)

### 5.9 Progress

Sessions over the past year, weekly streaks, topics covered, skill ratings from the mentor, and badges earned from real
activity. A mentor sees a student's page with only the sessions they had together.

![A student's progress, as the mentor sees it](docs/media/progress-dark.webp)

### 5.10 Safety and admin

Anyone can report or block someone. Admins handle reports, suspend accounts and read an audit log the API can only add
to. The Health tab shows connections, live sessions, latency, errors and call quality.

![Admin health, sample data](docs/media/admin-health-dark.webp)

### 5.11 Phone, themes and Hindi

On a phone the room becomes three tabs (Code, Call, Chat) and the call keeps running between them. Dark, light and
high-contrast themes, the whole interface in English or Hindi, and an installable app with push notifications.

<p>
  <img src="docs/media/phone-dashboard-dark.webp" alt="The dashboard on a phone, dark" width="300" />
  <img src="docs/media/phone-landing-hindi-light.webp" alt="The front page on a phone in Hindi, light" width="300" />
</p>

---

## 6. Running it yourself

Requires Node.js 23.6 or newer and a free Supabase project.

1. In the Supabase SQL Editor, run `db/001_init.sql` to `db/018_security.sql` once, in order.
2. Start the API and the web app:

```bash
# API on http://localhost:8780
cd server
cp .env.example .env            # fill in the Supabase values
npm install
npm run dev

# Web app on http://localhost:5250, in a second terminal
cd client
cp .env.example .env.local      # fill in the Supabase values
npm install
npm run dev
```

Only the Supabase values are needed to start. AI, email, push and Gists each switch on when their free key is added;
[docs/FEATURES.md](docs/FEATURES.md#running-it-locally) explains each one, and how to make yourself an admin.

Tests: `npm test` in `server/` (271 tests, no real database needed) and `npm run e2e` in `client/` (16 browser tests;
they use your own Supabase project and delete the accounts they make).

```
codeduet/
├── client/              Next.js app (pages, components, Hindi strings) and browser tests
├── server/              Express + Socket.IO API, TypeScript, and its tests
├── db/                  SQL to run in Supabase, in order
├── docs/FEATURES.md     every feature, setup and testing
├── docs/architecture.md system diagram, data model and design decisions
├── DESIGN.md            colours, type, motion and components
├── DEPLOY.md            how the live site is set up (Vercel, Render, Supabase)
├── PLAN.md              the step-by-step build plan
└── render.yaml          Render blueprint for the API
```

---

## 7. Conclusion

CodeDuet shows that a whole mentoring relationship, not just a call, can live in one place: the lesson itself, a replay
of it, the homework after it, the interview practice and the progress over months. Keeping the heavy work in the browser
(running code, video, formatting) is what lets it run end to end on free services: Vercel, Render, Supabase, Gemini and
Brevo.

**Known limits.** The free API server sleeps after 15 idle minutes, so the first visit after that can take up to a
minute. Calls use STUN only, so on some company and mobile networks two people can't connect by video; the editor and
chat still work. The AI features work locally but are not confirmed on the live site yet, because Google refuses Gemini
requests from some hosting regions. Password reset emails need an SMTP provider set up in Supabase. The app is tested in
Chrome and Edge, not yet in Firefox or Safari. The privacy policy and terms are drafts that need a legal review before
real users sign up.

**What's next.** A "Delete my account" button, a lighter landing page for slow phones, browser tests in Firefox and
Safari's engine, and a TURN server for strict networks.
