# Statsify user guide

How to use Statsify day to day. For installing and the one-time Spotify setup, see the
[README](../README.md).

## Playing music

Statsify is a remote control for Spotify. The music plays in the Spotify app (on this PC, or any
phone, speaker or console you pick), and Statsify tells it what to play. Playback control needs
Spotify Premium; without it you still get every stat, 30-second previews and "Open in Spotify".

### Spotify starts hidden, on its own

You don't need to open Spotify's window. In the desktop app:

1. Press **Play**: in the player bar, with the <kbd>Space</kbd> key, from the tray icon, or on any
   song, album or playlist.
2. If nothing is playing on this PC, the player bar shows **"Starting Spotify in the
   background…"**. Statsify starts the Spotify app minimised to the tray (no window appears).
3. When Spotify comes online (usually 3–10 seconds), playback moves to it and your music starts.
   If a song stopped partway last time, it carries on from there.

You can also start it without playing: **Devices** button (the speaker icon in the player bar) →
**Start Spotify in the background**.

Statsify only starts Spotify when there's nothing to play on this PC, and only for things that mean
"play something": Play, Next, Previous, or playing a song, album or playlist. Pause, volume, seeking
and shuffle never start it. If Spotify is already running (for example signed out, or still
starting), Statsify doesn't start a second copy; it waits for it instead. Pressing Play several
times while it starts does one thing, not one per press. If you're listening on your phone or a
speaker, it keeps controlling that. To move music to another device at any time, use the
**Devices** button.

To turn this off: **Settings → Stats & playback → Start Spotify in the background**. Then Play shows
"No active Spotify device" with buttons to open Spotify or choose a device instead.

### Tips

- **Faster starts:** let Spotify open hidden when you log in. In Spotify: *Settings → Startup and
  window behaviour → Open Spotify automatically after you log into the computer → Minimized*. It's
  then always ready in the tray.
- **Close to tray:** in Spotify's settings, *Close button should minimise the Spotify window* keeps it
  running if you ever open and close its window.
- **Statsify in the tray too:** *Settings → Stats & playback → Keep running in the tray* lets you
  close Statsify's window and keep the play/pause/next controls in the tray.

### If it doesn't start

| What you see | What to do |
| --- | --- |
| "Spotify isn't installed on this PC" | Install the Spotify desktop app from [spotify.com/download](https://www.spotify.com/download/) or the Microsoft Store, sign in once, then press Play again. Or choose another device. |
| "Spotify started but hasn't come online" | Spotify is probably waiting for you to sign in or update. Click **Open Spotify**, sign in, and close its window; next time it will start hidden. Also check you're online. |
| "No active Spotify device" | Background start is off, or this isn't the desktop app. Open Spotify, or use **Devices** to pick a phone or speaker. |
| "Playback control needs Spotify Premium" | Spotify only lets Premium accounts be controlled by other apps. |
| Music plays on the wrong device | Use the **Devices** button to move it. Statsify picks this PC first when it has to choose. |

Notes:

- Spotify's window may flash briefly the first time on some setups (for example right after a
  Spotify update). Statsify never brings it to the front on purpose.
- The Microsoft Store version of Spotify is started through its Windows app alias. If your PC has
  that alias turned off (*Settings → Apps → Advanced app settings → App execution aliases*), Statsify
  can't find it and says it isn't installed; turn the Spotify alias on, or install Spotify from
  spotify.com.
- On macOS Statsify uses `open -g -j` (starts Spotify hidden in the background); on Linux it starts
  `spotify` from your PATH, the Flatpak or the Snap.

### In a browser

The browser version of Statsify can't start apps on your PC. It can play in the browser tab itself
(Chrome, Edge or Firefox): **Devices → Play in this browser**. The desktop app can't do that, because
Spotify's protected audio needs a browser component (Widevine) that Windows' app WebView doesn't
include, which is why it starts the Spotify app instead.

## Other things you can do

- **Streams:** how much you listened in the last 24 hours, week, month, 6 months, year or any dates.
  Rank songs, artists or albums by most or fewest streams or minutes, first or last listened, or name.
- **Details:** select any song, artist or album for streams, time, rank, first and last listen and more.
- **Insights:** lifetime stats from your Spotify data export, a listening heatmap and calendar, and
  podcasts and audiobooks per show. Import the export on the **Import history** page.
- **Lyrics:** press <kbd>L</kbd>. Click a line to jump there.
- **Full screen:** press <kbd>F</kbd> for the full-screen player with album-colour waves.
- **Interface size:** *Settings → Appearance*, or <kbd>Ctrl</kbd> <kbd>+</kbd> / <kbd>−</kbd> /
  <kbd>0</kbd>.
- **Keyboard shortcuts:** press <kbd>?</kbd> for the full list.
