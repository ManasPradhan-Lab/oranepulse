# Mobile app (PWA)

The phone app is the same web app, installed from the browser (no APK, Manas 18 Dec).

- **Install:** open Pulse on the phone, sign in, then Share › Add to Home Screen (iPhone) or the Install prompt (Android Chrome).
  The manifest starts the installed app at `/m`. Icons: `public/icon-192.png`, `icon-512.png`, `icon-maskable.png`, `apple-touch-icon.png`.
- **Landing:** a phone that signs in goes to `/m` (contractors keep `/timesheets`). Desktop shows a "Mobile View" button on narrow screens; `/m` has "Desktop View".
- **Screens:** Today (`/m`: attendance mark, meetings today, overdue / due today / later this week), My Tasks (`/m/tasks`),
  quick update (`/m/t/<id>`: status and % in one tap; one update counts for everyone on the task), Add Task (`/m/add`),
  Inbox (`/m/inbox`), Pulse (`/m/pulse`, managers and customers: programs, progress vs plan, RAG, late tasks; no money).
- **Offline:** pages always come from the network; with no signal the service worker shows `/offline.html`. No private data is cached.
- **Morning brief:** a scheduler calls `POST /api/cron/morning-brief` with `Authorization: Bearer $CRON_SECRET`
  (e.g. 08:00 local on weekdays). Everyone with push turned on gets one alert ("2 overdue · 1 due today · 1 meeting");
  people with nothing open get none. Needs Firebase push set up (docs/firebase-push.md).

Example crontab on the Mac (08:00 Mon–Fri):

```
0 8 * * 1-5 curl -s -X POST -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron/morning-brief
```
