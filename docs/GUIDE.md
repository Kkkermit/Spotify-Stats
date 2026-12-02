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
| A device is greyed out: "can't be controlled from here" | Spotify doesn't let other apps control some devices (some TVs, cars and speakers). Start the music on it from Spotify itself, or pick another device. |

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

Spotify's web player checks one permission the rest of Statsify doesn't use: your account's email
address (Statsify never reads it). If you signed in before Statsify asked for it, **Play in this
browser** offers to sign in again first.

## All time

Spotify's own charts stop at a year. **Top charts → All time** adds up your whole listening history
(your imported Spotify export plus the plays Statsify saves): your first and latest listen, streams,
listening time, songs, artists, albums, days listened, longest streak and top genre, then your
songs, artists or albums ranked any way you like, or your genres by listening time and your
listening per year. **Streams** has an **All time** range too. Make it the default in **Settings →
Stats & playback → Default time range**.

Genres come from Spotify, which tags artists rather than songs: Statsify looks up your 50
most-played artists (a few at a time, remembered on this PC), so the first visit can take a few
seconds to fill in.

## When something goes wrong: the developer log

Right-click anywhere → **Developer log**, or press <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>L</kbd>.
Error messages and error toasts also have a **Details** button that opens it. It shows, as they
happen:

- **Errors:** crashes, failed requests, warnings and error messages you were shown.
- **Network:** every call to Spotify, the sign-in service and LRCLIB, with method, endpoint,
  status, time taken, and the data sent and received (select an entry). Retries and rate limits
  show as separate calls.
- **Desktop:** calls into the desktop app (history database, Spotify start, tray, window), each
  once, with the reason when the app refused one.
- **Events:** pages visited, playback changes, settings changes (one line per change, even while
  you drag a slider), history saves.
- **Console:** everything the app writes to its console.
- **System:** app version, platform, history and player state, settings: handy for bug reports
  (**Copy system info**).

Filter by endpoint, status or text; **Pause** to read without new entries arriving; **Export**
saves the whole log as a JSON file you can attach to a bug report. The log lives in memory only
(it starts empty each time) and is never sent anywhere. Access tokens, sign-in codes and other
secrets are masked before anything is recorded, and the system info shows your home folder as
`~`. Signing out (or switching to the demo) empties the log, so whoever uses the device next
can't read your account's data in it.

**Developer tools** (also <kbd>F12</kbd> in the desktop app) opens the real WebView inspector:
elements, console, network and performance. In a browser, use the browser's own developer tools.

Right-clicking in a text field keeps the normal menu (cut, copy, paste), and Shift + right-click
always shows it. The menu works inside open dialogs too (the shortcuts list, the developer log).

## Full screen

Press <kbd>F</kbd> (or the full-screen button in the player bar) for the full-screen player, over
flowing waves in the colours of the song that's playing. Pick a view at the top left, or press:

- <kbd>C</kbd>: **Cover**, big album art with the controls.
- <kbd>L</kbd>: **Lyrics**, large and synced, with the controls underneath.
- <kbd>B</kbd>: **Both**, the cover on the left and the lyrics on the right.

When a song has no lyrics (none found, an instrumental, lyrics turned off, or the lookup
failed), **Lyrics** and **Both** show the cover instead, with a short note saying why and, where
it helps, a button: **Add them on LRCLIB**, **Turn on lyrics** or **Try again**. Your view stays
chosen, so the next song with lyrics shows them again.

It opens on the view you used last. <kbd>Esc</kbd> or <kbd>F</kbd> closes it. The window goes full
screen with it; **Show the window frame** (top right) keeps the player but brings back the title
bar. <kbd>F11</kbd> makes the whole app full screen, and <kbd>Esc</kbd> leaves.

With a see-through window, the app itself is hidden while the player is open, so only the player
and what's behind the window show: the player sits on the same glass as the app, tinted by the
song's colours when **Album colours when see-through** is on, and neutral otherwise (or with
nothing playing). In the desktop app a full-screen window is always solid (it turns solid just
before the window grows): Windows can't keep a see-through window that fills the screen steady
(it flickers), has no frame to draw Mica or Acrylic in, and there's nothing behind it to see. It
then looks as it does with transparency off: your **Album colour background** choice (the song's
colours, by default), never a plain dark page, and the same whether Statsify is the active window
or you're working in another one. The window material comes back when you leave full screen.

## Make it yours

**Settings → Appearance**:

- **Accent colour:** nine colours (Green, Teal, Blue, Purple, Pink, Red, Orange, Yellow, Mono), or
  **Custom** for any colour: the colour picker, the **Hue** slider, or type a hex code or red,
  green and blue values. Buttons, highlights, the logo, charts and heatmaps all follow it. Text in
  your colour is made a little lighter or darker where needed so it stays easy to read on every
  theme (Settings says when).
- **Transparent background:** the window (or, on the web, the page) turns see-through, as much
  as the **Transparency** slider says; panels stay more solid so text is easy to read. With
  **Album colours when see-through** on, the song that's playing tints the glass softly in its
  cover's colours. With nothing playing, or a cover whose colours can't be read, the glass stays
  neutral. Every page is the same glass, the Lyrics page included (its blurred artwork shows when
  the window is solid), and so are the welcome and set-up pages before you sign in. **Frosted
  glass blur** blurs what shows behind the panels; turn it off for sharp glass.
- **Performance mode** (**Motion & performance**): no frosted blur, no accent glow, and no
  decorative animation (the playing bars, the album-colour waves' motion, covers that follow your
  mouse), for battery and older graphics. Spinners still turn while something loads.
- **Covers that follow your mouse:** album covers (Now Playing, the full-screen player, album,
  playlist and artist pages, and a little in the cover grids) lean toward the pointer with a soft
  sheen. They stay still with **Motion & performance → Animations: Reduced** (or your system's
  reduce-motion setting), in **Performance mode** and on touch screens.
- **Window material** (Windows desktop app, with **Transparent background** on): what Windows
  draws behind the see-through window.
  - **Clear:** the apps and wallpaper behind the window, as they are.
  - **Acrylic:** the same, frosted. Needs Windows 11 (Windows 10 has an older Acrylic that can lag
    while you drag the window).
  - **Mica:** a soft tint from your wallpaper; the apps behind aren't visible. Windows 11 only.

  The material looks the same whether Statsify is the active window or not: on its own, Windows
  turns Mica and Acrylic into a flat, dark colour as soon as you click another app or another
  monitor, so Statsify keeps them drawn (the thin window border keeps its active look too). It
  stays put while you drag or resize the window, maximise it, move it to another monitor, or
  minimise and restore it. **Full screen** (<kbd>F11</kbd> or the full-screen player) is always
  solid, whatever the material: a full-screen window has no frame for Windows to draw Mica or
  Acrylic in, and a see-through one that fills the screen isn't drawn steadily. Leaving full screen brings the material
  back. The material is light or dark to match Statsify's theme (with **Match system**, Windows'
  own light or dark setting). **Performance mode** turns the material off (the window stays
  see-through, like Clear).
  If Windows' own **Settings → Personalisation → Colours → Transparency effects** is off, or
  battery saver turns it off, Windows shows a plain colour instead of Mica or Acrylic.
  macOS and Linux have no window materials, so the setting isn't shown there.

## Pinned playlists and folders

Spotify doesn't let other apps see the folders you make in the Spotify app, so Statsify has its
own (kept on this PC, for your account):

- **Folders:** **Library → Playlists → New folder**. Add playlists from a playlist's **⋯** menu →
  **Add to folder…**, or **Add to folder** on its page. Open a folder to see just its playlists, and
  rename, delete (its playlists stay) or pin it.
- **Pins:** up to four playlists or folders in the sidebar, under **Pinned**: **⋯ → Pin to
  sidebar** on a playlist, **Pin** on its page, or **Pin to sidebar** in a folder. A pinned folder
  opens in the sidebar (the arrow) to show its playlists. Hover a pin and open its **⋯** menu to
  unpin it.
- **Reorder pins:** in the expanded sidebar, drag a pin up or down or choose **Move up** or
  **Move down** in its **⋯** menu (no dragging needed; on touch screens the **⋯** is always shown).
  Anywhere, focus a pin and press <kbd>Alt</kbd> <kbd>↑</kbd> / <kbd>↓</kbd>. The order is
  remembered.

## Instant playlists

Lists from your stats can become music in one click:

- **Insights → Listening history:** *Top tracks* (for the period you picked), *Forgotten
  favourites* (songs you played a lot but not in the last four months) and *Most skipped*.
- **Streams:** under *Your songs*, the first 50 in the order you chose for the period, so "top of
  March" is **Streams → Custom → March 1 to 31**, sorted by *Most streams*.

**Play** starts them now (up to 100 songs). **Save to Spotify** makes a private playlist in your
account, named after the list and period ("Top songs · March 2026"), and **Open** in the message
goes to it. Statsify only ever creates private playlists.

## Liked Songs and your playlists

- **Like a song:** the heart next to the song in the player bar (on wider screens), on the
  Overview's now-playing card and on **Now playing** saves the playing song to your Liked Songs;
  it's filled while the song is in them, and pressing it again removes it. For any other song, open its **⋯** menu and
  choose **Save to Liked Songs** (or **Remove from Liked Songs**). **Library → Liked songs**
  follows straight away.
- **Add to a playlist:** **Add to playlist** next to the heart on **Now playing**, or **⋯ → Add to
  playlist…** on any song. Pick one of your playlists (yours and collaborative ones: Spotify
  doesn't let anyone add to other people's), type to filter a long list (the cursor starts in the
  box), or choose **New playlist** to make a private one that starts with the song. **Open** in the
  message goes to the playlist. If Statsify has already loaded that playlist and the song is in it,
  it asks before adding it a second time.

Statsify only adds: it never removes or reorders songs in your playlists, and never deletes one.

## Signing in again for new features

Statsify only asks Spotify for the permissions its features use. If you signed in before a
feature existed (saving playlists, liking songs, adding to playlists), Spotify hasn't given
Statsify that permission yet: the first time you use it you'll be asked to **Sign in again** once
and approve it. That covers every feature at once; nothing else changes and your stats stay as
they are.

## Changing your Client ID

Pasted the wrong Client ID, or made a new Spotify app? You can fix it before you're signed in:

- **Welcome page:** under the sign-in buttons it shows the Client ID in use, shortened to its first
  and last four characters (`1a2b…9f0e`), so you can compare it with the Spotify dashboard.
  **Change** opens the set-up screen with the saved ID filled in and selected: paste the right one
  and choose **Save and sign in**, or **Clear saved ID** and **Back**.
- **While signing in** (desktop app): if the browser shows Spotify's **INVALID_CLIENT** error
  instead of asking you to approve, Spotify will never come back to Statsify. Choose
  **Wrong Client ID?** to stop waiting and fix it, or **Cancel**.
- **After a failed sign-in:** the message offers **Check your Client ID** and **Try again**, with
  the Redirect URI your Spotify app must list. In a browser, coming back from Spotify's error page
  shows the same help.

Spotify says *INVALID_CLIENT: Invalid client* for a Client ID it doesn't know, and *Invalid
redirect URI* when your Spotify app's **Redirect URIs** don't include the address the set-up
screen shows, exactly. Signed in, the Client ID is also in **Settings → Account**; saving a
different one there asks first, then signs you out, because your sign-in belongs to the old ID.

## Several tabs

In a browser, every Statsify tab shares one sign-in. Signing out in one signs out all of them,
and signing in (or opening the demo) in one does the same in the others. **Sign out and erase
data** only erases once the history has loaded; if Spotify can't be reached it says so and keeps
you signed in, so nothing is left behind that you think is gone.

## Other things you can do

- **Streams:** how much you listened in the last 24 hours, week, month, 6 months, year or any dates.
  Rank songs, artists or albums by most or fewest streams or minutes, first or last listened, or name.
- **Details:** select any song, artist or album for streams, time, rank, first and last listen and more.
- **Insights:** lifetime stats from your Spotify data export, a listening heatmap and calendar, and
  podcasts and audiobooks per show. Import the export on the **Import history** page. You can
  import Account data now and the extended streaming history when it arrives: plays in both are
  counted once and keep the extended history's details (album, device, skips). Importing waits
  until Spotify has said which account you're signed in to (the history is kept per account); the
  page says so while it checks, and offers **Try again** if Spotify can't be reached.
- **Charts:** most charts have a **Table** button with the same numbers. Hover a chart, or reach it
  with <kbd>Tab</kbd> and use <kbd>←</kbd> / <kbd>→</kbd> (<kbd>Home</kbd> / <kbd>End</kbd> for the
  ends), to read each value; the heatmap and calendar also take <kbd>↑</kbd> / <kbd>↓</kbd>, and
  <kbd>Enter</kbd> on a calendar day opens its plays on **Streams**. On a phone the calendar opens
  on its latest weeks; swipe it for earlier ones.
- **Song lists:** select a song's number (or double-click its row) to play it; its **⋯** menu has
  the rest. On a phone-wide screen the lists leave out each song's length, so its title has room.
- **Lyrics:** press <kbd>L</kbd>. Click a line to jump there. If a song's lyrics run early or
  late, nudge them with **−** / **+** next to the lyrics: that's saved for that song only. The
  default for every song is in **Settings → Lyrics → Default timing**.
- **Interface size:** *Settings → Appearance*, or <kbd>Ctrl</kbd> <kbd>+</kbd> / <kbd>−</kbd> /
  <kbd>0</kbd>.
- **Keyboard shortcuts:** press <kbd>?</kbd> for the full list. If you use speech input, or keys
  set things off by accident, turn off **Settings → Keyboard → Single-key shortcuts**: Space,
  letters, <kbd>/</kbd>, <kbd>?</kbd> and <kbd>[</kbd> then do nothing, while <kbd>Shift</kbd>
  <kbd>←</kbd> / <kbd>→</kbd>, <kbd>Ctrl</kbd> <kbd>K</kbd> and <kbd>Esc</kbd> keep working. The
  list (the keyboard button in the top bar, or **Keyboard shortcuts** in the right-click menu)
  then says **Off** next to the ones that don't.
- **Tooltips:** rest the pointer on a button (or reach it with <kbd>Tab</kbd>) to see what it
  does, its state (**Repeat: all**, **Lyrics: on**) and its keyboard shortcut as keys:
  <kbd>Shift</kbd> <kbd>→</kbd> on Next, <kbd>G</kbd> then <kbd>I</kbd> on Insights in the sidebar.
  With single-key shortcuts turned off, tooltips only show the ones that still work. A tooltip
  stays while you move the pointer onto it, and <kbd>Esc</kbd> closes it. Touch screens don't show
  them.
- **Messages:** messages in the corner wait while the pointer is over them or one of their buttons
  has keyboard focus.
