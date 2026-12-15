# CodeDuet

**1-on-1 live coding mentorship.** A mentor and a student share one private room with a live code
editor, a video call and a chat.

> Status: steps 0–8 of [PLAN.md](PLAN.md) are done (accounts, sessions, shared editor, chat,
> video, integration, running JavaScript and Python in the browser, session replay and AI recap),
> plus batches 9A (the live room toolkit), 9B (before the session), 9C (code tools), 9D (several files), 9E (AI help and captions), 9F (step-through), 9G (mock interviews), 9H (learning and progress), 9I (files, GitHub import, Gists), 9J (mentors, booking, notifications, trust and safety) 9L (themes, Hindi, phones,
> screen readers), 9M (homework), 9N (whiteboard), 9O (session search), 9P (installable app and push), 9Q (two-step sign-in) and 9R (AI practice interviewer), and the redesign. Step 10, deploying, is under way
> (9S, more languages, was dropped: see PLAN.md).
>
> To try a call on one computer, sign in as the mentor on `http://localhost:5250` and as the
> student on `http://127.0.0.1:5250` (separate cookies), with
> `CLIENT_ORIGIN=http://localhost:5250,http://127.0.0.1:5250` in `server/.env`.

## Features

- Mentor and student accounts (Supabase Auth), protected pages
- Sessions: schedule, share an invite link, join, start/end, time limit
- Shared Monaco editor synced with Yjs: live cursors, JS/Python, run code
- 1-on-1 WebRTC video: mic and camera toggles, screen share
- Session chat: timestamps, system messages, code snippets, saved history
- After a session: replay how the code and chat went (play, speed, skip quiet parts, jump between
  changes), and an AI recap (summary, topics, struggles, next steps) written by Google Gemini
- Live room toolkit: "I'm stuck" / raise hand, floating reactions, editor control (both type,
  "watch me", "your turn"), laser pointer, countdown timer and break reminders, a shared agenda,
  bookmarks that open the replay at that moment, keyboard shortcuts (Alt + key, `?` lists them),
  picture-in-picture video and focus mode
- Before the session: templates (DSA practice, code review, mock interview, debugging help) that
  bring an agenda, goals and starter code; goals set before and ticked at the end; a waiting room
  (the mentor lets students in) and an optional session password; joining as a guest with just a
  name, then saving the account with an email; a lobby that checks the camera, microphone and
  network, with a self preview
- Code tools: test cases (input and expected output) that run all at once, with the results shown
  to both people; Format (Prettier for JavaScript, Ruff for Python); lint squiggles as you type
  (ESLint, Ruff); mentor review threads on lines of code that stay on their line as the code
  changes; a history view that compares any two versions side by side, and lets the mentor put
  an older version back for both people
- Several files: a file tree and tabs (folders by typing `utils/math.py`), up to 20 files; Run
  starts the file marked ▶, which can `import util` (Python) or `require('./util')` (JavaScript);
  each person opens their own file, with a dot showing where the other is; review threads,
  the laser pointer, history, snapshots, the replay and the AI recap all know which file
- AI help (Google Gemini, free tier): hints for the student at three levels (a nudge, the idea, an
  outline; never the finished code) while the mentor has them switched on; "explain this code" and
  a Big-O estimate for the selection or the open file (also on the right-click menu); every answer
  is shown to both people; practice problems written from the session once it has ended
- Live captions (Web Speech API, Chrome and Edge): each person turns on captions for their own
  speech, the other person sees the words as they are said, and the finished lines become a
  transcript that the recap and the practice problems also read
- Step-through for JavaScript and Python, in the style of Python Tutor: run the code one step at a
  time and see the line about to run, the call stack with each frame's variables (changed ones
  marked), the lists, dicts and objects they point to drawn with arrows, and what has been printed
  so far; play, scrub or use the arrow keys. In a live session the trace is shared and both people
  follow the same step (each can turn following off). Up to 1000 steps a trace
- Mock interviews: each mentor keeps a question bank (`/questions`) tagged by topic and
  difficulty, with optional starter code and private interviewer notes. In any session the mentor
  picks a problem from the bank (or writes one there and then); the student cannot see it until it
  is revealed, which starts the interview clock and puts the problem and starter code in the
  editor. Afterwards the mentor scores problem solving, communication, code quality and edge cases
  from 1 to 5, with notes, a recommendation and feedback; the student sees the report, with a
  radar chart, once the session has ended
- Progress (`/progress`): sessions over the past year as a heatmap, the weekly streak, the topics
  covered (from AI recaps, revealed interview problems and practice problems), skill ratings a
  mentor gives over time, and badges earned from real activity. A mentor sees each student's page,
  showing only their sessions together, and rates skills there
- Snippets (`/snippets`): your own code library. Save the selection or the open file from the
  room's editor, or add one by hand; Postgres full-text search matches the start of words in the
  title, tags, description and code
- Resource boards (`/resources`): a mentor pins articles, videos, courses, problems and docs for
  one student, who ticks them off
- Practice interviews with an AI interviewer (`/practice`, 9R): pick a language (Python or
  JavaScript), a difficulty and a topic; Gemini writes a fresh question with a runnable starter,
  gives up to three hints on request, and scores the code and written explanation on the mock
  interview rubric (radar chart, recommendation, feedback), then shows what a strong answer looks
  like. Five a day per person (`PRACTICE_PER_DAY`), to stay inside the free AI quota
- Two-step sign-in (`/security`, 9Q): a code from an authenticator app after the password
  (Supabase Auth MFA, TOTP, free). Optional for everyone, required for admins; an admin can
  turn it off for someone who lost their phone (kept in the audit log)
- Installable app and push (9P): "Install app" / "Add to Home Screen" (web app manifest and a
  service worker), and Web Push to each device that turns it on under Notifications: every
  notification, a reminder 10 minutes before a session, and "your mentor let you in" while you
  wait in another tab. No paid service: our own VAPID keys and the browsers' push services
- Search sessions (`/search`, 9O): ask in your own words ("when did we cover two pointers?").
  It looks through the recaps, live captions and chat of the finished sessions you were in, by
  meaning (Gemini embeddings, free tier, in pgvector), and each result opens the replay at that
  minute (or the recap). A session is indexed a few seconds after it ends and again when its
  recap is written; older sessions are added a few at a time as you search
- Whiteboard (9N): Excalidraw in the live room, from "🖊 Whiteboard" in the code tools. Both
  people draw on it at once and see each other's pointer; it is saved with the session, read-only
  once it ends, shown in the replay (as left at the end) and in the export (a picture, and an
  .svg to download). Excalidraw's fonts are served by the app (no CDN); pictures are left out
- Homework (`/homework`, 9M): a mentor sets a JavaScript or Python problem for a student they
  have had a session with: examples the student sees, hidden tests that grade it, starter code
  and a due date. The student writes it in the browser (the draft saves itself), tries the
  examples and hands it in; their browser runs every test and the server compares the output,
  so hidden answers never reach the student. The mentor can run a hand-in again in their own
  browser, comment on lines, ask for changes or mark it done; both are told by notification
- Calendar (`/calendar`): sessions in a month view, a `.ics` file for any session, and a private
  address calendar apps (Google, Outlook, Apple) can subscribe to
- Export: a finished session as Markdown (agenda, goals, recap, interview report, final code,
  bookmarks, chat), to download or print / save as PDF from the browser
- Files in chat: attach, paste or drop images, PDFs, text and code files and zips (up to 5 MB).
  They sit in a private Supabase Storage bucket; the server checks what each file really is from
  its bytes and hands the two people in the session links that work for 10 minutes. Images show
  in the chat; other files open or download
- GitHub import: paste a public repo, folder, file or Gist address in the editor's GitHub panel
  and the code files are added to the shared editor (up to the editor's 20 files)
- Push to Gist: link your GitHub account once (it may only make Gists), then push the session's
  code to a secret or public Gist of your own; pushing again updates the same Gist
- Mentor profiles (9J): a headline, skills, languages spoken, years of experience and a time zone;
  mentors choose whether to be listed. Students search and filter (skill, spoken language,
  rating, day of the week), open a mentor's page with reviews, and see free start times in their
  own time zone, taken from the mentor's weekly hours
- Booking: the student asks for a time with a topic and a note; the mentor accepts (a session is
  made with the student already in it) or declines with a reason; either side can cancel before
  the start. Overlapping requests are declined automatically when one is accepted
- Ratings: after a session ends, the student gives 1 to 5 stars and a comment (and may change it);
  the mentor's page shows the reviews by first name. A leaderboard ranks mentors by rating (a few
  ratings count less than many) or by sessions in the last 30 days
- Notifications: a bell on every page, updated live, for booking requests, answers, cancellations,
  new ratings and report outcomes; also by email through Brevo. Email can be turned off and each
  kind muted, and times are written in the reader's own time zone
- Trust and safety: report someone (from their mentor page or a session you shared) and block
  them (you stop seeing and booking each other, and cannot join each other's sessions). Admins
  get a reports queue, can suspend and unsuspend accounts (a suspended account is refused by the
  API), and read an audit log of reports, blocks, admin actions, bookings and ratings
- Reliability (9K): rate limits on every API route (per address) and every socket event (per
  person); too many in a burst are answered "slow down" and the browser catches up by itself.
  On a weak connection a call sends less video, then switches to voice only by itself, and turns
  video back on when the connection recovers (or switch by hand; the automatic switch can be
  turned off). Admins get a Health tab: open connections, live sessions, calls, socket latency,
  requests, errors and rate-limit hits now and over the last 30 days, and call quality reported
  by the browsers (round trip, packet loss, jitter, how often calls went voice only)
- Look and reach (9L): dark, light and high-contrast themes (or follow the device), and the whole
  interface in English or Hindi, chosen from the ◐ menu on every page and kept on the device.
  On a phone the room shows Code, Call and Chat as tabs; the code follows the other person's
  cursor and file until you press "Type here", and the call keeps running on the other tabs.
  A skip link, landmarks, announced errors and chat, and every page checked with axe in all
  three themes and both languages

## Stack

| Layer | Tech |
|---|---|
| Web | Next.js 16 (React 19, TypeScript), Tailwind CSS v3, Monaco Editor |
| Code tools | Prettier, ESLint (browser build), Ruff (WebAssembly, served by the app) |
| API | Node.js, Express 5, Socket.IO (presence, Yjs editor sync) |
| Data | Supabase (Auth + Postgres) |
| Calls | WebRTC with public STUN servers |
| AI | Google Gemini API, free tier (session recap) |
| Hosting | Vercel (web), Render (API): see [DEPLOY.md](DEPLOY.md) |

See [docs/architecture.md](docs/architecture.md) for the system diagram, ER diagram and design choices.
The interface is described in [DESIGN.md](DESIGN.md), its films and pictures in [MEDIA.md](MEDIA.md),
and the redesign, with before and after pictures, in [docs/redesign](docs/redesign/README.md).

## Run locally

Needs Node 23.6 or newer (the API runs TypeScript directly). In the Supabase SQL Editor, run
`db/001_init.sql` to `db/018_security.sql` once, in order (011 also makes the private `chat-files` storage bucket). For guest joining, turn on
Authentication → Sign In / Providers → **Allow anonymous sign-ins** (free; by default Supabase
allows 30 guest sign-ins per hour from one address). Without it, "Join as a guest" says so and
everything else works.

The AI recap needs a free Google Gemini key (aistudio.google.com, no card) as `GEMINI_API_KEY` in
`server/.env`; without it everything else works and the recap tab says it is not set up. On the
free tier Google may use what is sent to improve its products (here: the session's chat and code);
the recap screen says so before anyone presses the button. The same key gives search (9O) its
embeddings (`GEMINI_EMBED_MODEL`, default `gemini-embedding-2`); a session's recap, captions and
chat are sent to Google for that when it ends.

Push to Gist needs a free GitHub OAuth app (GitHub → Settings → Developer settings → OAuth Apps)
with the callback URL `<API_URL>/api/github/callback` (`http://localhost:8780/api/github/callback`
locally). Put its `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` in `server/.env`, plus
`GITHUB_TOKEN_KEY` (32 random bytes in base64; see `.env.example`), which encrypts the stored
tokens. Without them only that one button is off; importing public code needs nothing.

Email notifications use Brevo's free plan (300 emails a day). Make an API key with access to
**Transactional email** only, verify a sender address in Brevo, and set `BREVO_API_KEY`,
`EMAIL_FROM` (the verified sender) and `EMAIL_FROM_NAME` in `server/.env`. Without them
notifications are in-app only.

Web Push needs no account: make a key pair once with `npx web-push generate-vapid-keys` and set
`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (a `mailto:` or `https:` address of
yours) in `server/.env`. The server only sends to the real push services (Google, Mozilla, Apple,
Microsoft). On iPhone and iPad push works once CodeDuet is added to the Home Screen; private and
incognito windows cannot get push. Push text is in English for now.

Two-step sign-in uses Supabase Auth's TOTP factor, which every Supabase project has on by
default: nothing to set up. Admins must turn it on under Security before the admin pages work.

Admins are added by hand, never through the app. Sign up normally, then in the SQL Editor:

```sql
insert into public.admins (user_id)
select id from auth.users where email = '<your sign-in email>';
```

The Admin card then shows on that account's dashboard (`/admin`). The audit log can only be added
to by the API; clear it from the SQL Editor if you ever need to.

```bash
# API on http://localhost:8780
cd server
cp .env.example .env   # fill in Supabase values (step 1)
npm install
npm run dev

# Web app on http://localhost:5250
cd client
cp .env.example .env.local
npm install           # also copies Monaco (public/monaco) and Excalidraw's fonts (public/excalidraw), served by the app, no CDN
npm run dev
```

Tests: `cd server && npm test`. Type checks: `npm run typecheck` in either folder.

End-to-end tests (Playwright, 9K): `cd client && npm run e2e`. They use the Microsoft Edge
already installed (`E2E_CHANNEL=chrome` for Chrome, `E2E_HEADED=1` to watch), start the API and
web app if they are not running, and run against your real Supabase project: two throwaway users
(`cd.e2e.mentor` / `cd.e2e.student@example.com`, random passwords, email off) are created, sign
in through the login page in two separate browser contexts, share a session (presence, chat,
code, a video call with a fake camera, voice only, ending it) and are deleted afterwards.
`e2e/a11y.spec.ts` (9L) scans every page with axe-core (WCAG 2.1 A and AA) in each theme and
language, signed out, as the mentor and as the student, and the live room on a desktop and on a
phone. `e2e/homework.spec.ts` (9M) sets homework through the form, hands it in with a bug, reviews
it, hands in the fix and marks it done, scanning both homework pages with axe on the way.
`e2e/whiteboard.spec.ts` (9N) draws on the board in both browsers, deletes everything from one side
(which only works if the other side's shape arrived), and finds the board in the replay and the
export; the room's axe scan also opens the board in each theme. `e2e/search.spec.ts` (9O) ends a
session with a chat about two pointers, finds it from the search page and opens the replay at
that minute. `e2e/push.spec.ts` (9P) needs Google Chrome installed (Playwright's Chromium has no
push service): it checks the manifest, icons and service worker, turns push on in the settings,
gets a real test push through Google's push service, and turns it off. `e2e/twostep.spec.ts` (9Q)
makes a throwaway account, turns two-step sign-in on (it computes the codes the way an
authenticator app does), signs in again through `/mfa`, and turns it off; it waits up to 30
seconds for a fresh code. `e2e/practice.spec.ts` (9R) uses real Gemini: it starts an easy
Python practice interview, runs the starter, takes a hint, explains, hands it in and checks the
report (both screens are scanned with axe). It clears the e2e student's attempts before and after.

Rate limits can be changed with `API_RATE_PER_MINUTE` (300), `API_WRITES_PER_MINUTE` (90) and
`SOCKET_RATE_SCALE` (1; 2 doubles every socket limit) in `server/.env`.

## Project layout

```
server/   Express + Socket.IO API (TypeScript, run by Node directly)
client/   Next.js web app
db/       SQL to run in Supabase
docs/     Architecture and data model
```
