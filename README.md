# Focus Tab

A Chrome new tab with one focus, a shared pomodoro timer, today's Todoist tasks
and calendar events, the weather and background sound.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose this repo's `extension` folder.
3. Turn off any other extension that replaces the new tab.

After a `git pull`, click the reload arrow on the extension's card. It needs
Chrome 123 or later.

## Connect

Everything is under **Settings** on the new tab. None of it needs OAuth.

- **Todoist**: paste the API token from Todoist's Settings, Integrations, Developer. Shows tasks that are due today or overdue, highest priority first; five until you expand the list. Read-only here, but the token itself has full access to your account.
- **Calendar**: paste a calendar's _Secret address in iCal format_ from Google Calendar's settings. One per line for several calendars. Shows events until the end of tomorrow, without all-day ones. The address is read-only. Google can take a while to add new events to it.
- **Weather and sun times**: type a place. Stockholm is the default.

## Sound

Pick a sound and press Play. Sounds are YouTube videos, live streams or
playlists, set in Settings. The player is 200 by 200 pixels, the smallest YouTube
allows, and has to stay visible. It stops when its tab closes or goes to another
page; **Move to side panel** keeps it playing while you change tabs. YouTube's
ads, cookies and embedding rules apply. Some videos do not allow embedding.

## Sync

Focus, sounds, session lengths, place and the photo setting follow your Chrome
sync account; the newest change wins. The Todoist token, the calendar addresses, your own footer links,
the running timer and the volume stay on each computer.

## Privacy

- No analytics and no server of its own.
- Requests go to Open-Meteo (weather, sees the place), Wikimedia (photos), Todoist and Google Calendar (only when connected), and YouTube (only while you play a YouTube sound). The extension's content policy blocks every other address.
- The token and calendar addresses are stored unencrypted in the Chrome profile, like any extension's data.

## How it works

| File                     | Job                                                                       |
| ------------------------ | ------------------------------------------------------------------------- |
| `shared.js`              | Defaults, footer projects, timer arithmetic                               |
| `service-worker.js`      | The only writer of timer state; plays the chime; fetches and stores feeds |
| `feeds.js`               | Weather, Todoist and calendar requests                                    |
| `ics.js`                 | Reads iCalendar files, including repeating events and time zones          |
| `player.*`, `youtube.js` | The YouTube player, in the tab or the side panel                          |
| `sun.js`                 | Sunrise, sunset, first and last light (civil twilight)                    |
| `sync.js`                | Copies preferences between local storage and Chrome sync                  |
| `newtab.*`               | The page. Draws whatever is in storage and redraws when it changes        |
| `wallpapers.js`          | The photo list                                                            |
| `offscreen.*`            | The end-of-session chime, which sounds with no tab open                   |
| `icons.js`               | Weather and sun icons                                                     |

A running timer is saved as the time it ends, so windows cannot drift apart. The
`key` in the manifest is a public key that gives the extension the same ID on
every computer, which Chrome sync needs.

The footer links to my own projects. Add yours in Settings, or change `PROJECTS`
in `shared.js`.

## Test

```bash
node --test tests/*.test.mjs
node tests/verify.mjs
```

The second needs Node 22, Chrome and a network connection, and takes about 70
seconds. It uses throwaway profiles.

## License

MIT. The photos are CC0, from Wikimedia Commons.
