# Putting CodeDuet online (free plans)

| Part | Host | Settings |
|---|---|---|
| Web app (Next.js) | Vercel | `client/vercel.json`, headers in `client/next.config.ts` |
| API and live sockets | Render, free web service | `render.yaml` |
| Database, sign-in, files | Supabase (already running) | `db/*.sql`, all 18 applied |

## 1. API on Render

1. Render dashboard → **New → Blueprint** → pick this repository. It reads `render.yaml`.
2. Fill in what it asks for. Copy each value from `server/.env`, except these:

   | Name | Value |
   |---|---|
   | `API_URL` | this service's address, `https://<service>.onrender.com` |
   | `CLIENT_ORIGIN`, `APP_URL` | the Vercel address. Not known yet: enter `https://example.com`, then fix it in step 3 |
   | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | from a second GitHub OAuth app (step 4), or leave empty for no Gists |

   Addresses have no slash at the end. Leave `PORT` out: Render sets it.
   Keep `GITHUB_TOKEN_KEY` and the `VAPID` keys the same as on your computer, because both use the
   same database.
3. Open `https://<service>.onrender.com/api/health`. It should show `"ok":true` and `"supabase":true`.

## 2. Web app on Vercel

1. Vercel → **Add New → Project** → the same repository → **Root Directory: `client`**.
2. Environment variables:

   | Name | Value |
   |---|---|
   | `NEXT_PUBLIC_API_URL` | `https://<service>.onrender.com` |
   | `NEXT_PUBLIC_SUPABASE_URL` | from `client/.env.local` |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | from `client/.env.local` (this one is public by design) |
   | `NEXT_PUBLIC_CONTACT` | optional: a public email address or link |

3. Deploy and copy the production address. These values are built into the pages, so changing one
   needs a new deployment.

## 3. Connect the two

1. Render → codeduet-api → **Environment**: set `CLIENT_ORIGIN` and `APP_URL` to the Vercel
   address, and save. Until then the browser refuses every API answer.
2. Supabase → **Authentication → URL Configuration**: set **Site URL** to the Vercel address, and
   add `https://<vercel-address>/**` and `http://localhost:5250/**` to **Redirect URLs**. Password
   reset links need this.

## 4. Optional: Gists on the live site

A GitHub OAuth app has one callback address, so the live site needs its own: GitHub → Settings →
Developer settings → **OAuth Apps → New**, callback `https://<service>.onrender.com/api/github/callback`.

## Limits of the free plans

- **Render sleeps after 15 quiet minutes** and takes about a minute to start. The app says so on
  screen. A live session keeps it awake. While it sleeps, "session starts in 10 minutes" reminders
  are not sent.
- **Render gives 750 hours a month**, shared by every free service in the workspace, so CodeDuet
  has no job that keeps it awake all day.
- **Supabase pauses a free project after about a week without use.** Resume it in the dashboard.
- **Password reset emails**: Supabase's built-in email only reaches members of the Supabase
  project's team, a few an hour. For everyone else, add Brevo's free SMTP details under
  Authentication → Emails → SMTP Settings.
- **New accounts are not asked to confirm their email address** ("Confirm email" is off in
  Supabase). Turn it on once SMTP works, if you want proof that an address belongs to the person.
- **Calls use STUN only.** On some company and mobile networks two people cannot connect directly,
  and the call needs a TURN server. The editor and chat work everywhere.
