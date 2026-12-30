# Focus Tab

A Chrome new tab with one focus, a shared pomodoro timer, today's Todoist tasks
and calendar events, the weather, a short list of links and a rain sound.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose this repo's `extension` folder.
3. Turn off any other extension that replaces the new tab.

After a `git pull`, click the reload arrow on the extension's card. It needs
Chrome 123 or later.

## Connect

Everything is under **Settings** on the new tab. None of it needs OAuth.

- **Todoist**: paste the API token from Todoist's Settings, Integrations, Developer. Shows the five highest-priority tasks that are due today or overdue. Read-only here, but the token itself has full access to your account.
- **Calendar**: paste a calendar's _Secret address in iCal format_ from Google Calendar's settings. One per line for several calendars. Shows up to five events until the end of tomorrow. The address is read-only. Google can take a while to add new events to it.
- **Weather**: type a place. Stockholm is the default.

## Sync

Focus, links, session lengths, place and the photo setting follow your Chrome
sync account; the newest change wins. The Todoist token, the calendar addresses,
the running timer and the rain stay on each computer.

## Privacy

- No analytics and no server of its own.
- Requests go to Open-Meteo (weather, sees the place), Wikimedia (photos), Todoist and Google Calendar (only when connected). The extension's content policy blocks every other address.
- The token and calendar addresses are stored unencrypted in the Chrome profile, like any extension's data.

## How it works

| File                | Job                                                                |
| ------------------- | ------------------------------------------------------------------ |
| `shared.js`         | Defaults, footer projects, timer arithmetic, link checking         |
| `service-worker.js` | The only writer of timer and sound state; fetches and stores feeds |
| `feeds.js`          | Weather, Todoist and calendar requests                             |
| `ics.js`            | Reads iCalendar files, including repeating events and time zones   |
| `sync.js`           | Copies preferences between local storage and Chrome sync           |
| `newtab.*`          | The page. Draws whatever is in storage and redraws when it changes |
| `wallpapers.js`     | The photo list                                                     |
| `offscreen.*`       | The one audio player, so rain cannot play twice                    |
| `ambient.js`        | Synthesizes the rain. No audio files                               |

A running timer is saved as the time it ends, so windows cannot drift apart. The
`key` in the manifest is a public key that gives the extension the same ID on
every computer, which Chrome sync needs.

## Test

```bash
node --test tests/ics.test.mjs
node tests/verify.mjs
```

The second needs Node 22, Chrome and a network connection, and takes about 70
seconds. It uses throwaway profiles. Don't add `--mute-audio`: Chrome treats
muted rain as silence and closes the audio page.
