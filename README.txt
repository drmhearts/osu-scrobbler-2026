osu! life hacks
===============

Scrobble music from osu!stable or osu!lazer to Last.fm and identify its album,
EP, compilation or single using MusicBrainz, Discogs and Last.fm metadata.

GET STARTED

1. Download the latest Windows ZIP from:
   https://github.com/drmhearts/osu-scrobbler-2026/releases/latest
2. Extract the ZIP and double-click START.cmd.
3. The first launch opens a visible setup screen. Connect Last.fm or skip it,
   then choose whether to start with Windows. Last.fm authorization uses your
   default browser and is saved in the Windows credential vault.
4. The terminal stays visible after setup. Open osu! and listen, or use the
   pink tray icon to reopen the terminal later.

The ZIP includes Python and reads game state directly. No external game reader
is installed. To run from source:

   python -m pip install -e ".[test]"
   python -m osu_scrobbler setup

EVERYDAY CONTROLS

  i / v / s   Track info, full details, watcher status
  f / t       Force scrobble, change listening timer
  e / a       Export accepted history, toggle automatic export
  r / d       Connect Last.fm, configure optional Discogs lookup
  b / u       Toggle Windows startup, check/install an update
  h           Help topics
  q / x       Hide the console, stop the app

Main-menu music and your own gameplay count after the chosen listening
threshold. Selection alone, pauses, seeks, replays and spectating do not count.
Release matching shows candidates and permits a saved correction. Unmatched
releases remain unknown; see docs/musicbrainz.md.

"export [file.txt]" writes accepted history as UTF-8 text. "queue list" shows
Last.fm delivery history. "tray --install" enables Windows startup and
"tray --uninstall" disables it. "privacy" explains local data and network
requests. "config show" lists non-secret settings. Run "setup" again to
connect Last.fm later.

UNINSTALL

Double-click UNINSTALL.cmd in the extracted Windows folder. It stops the app,
removes its Windows startup entry and cached runtime. Then delete the
extracted program folder. Saved app data, history and osu! libraries remain.

TROUBLESHOOTING

Live game reading requires Windows x64. The Stable reader uses signatures;
the lazer memory reader currently targets 2026.1005.0 x64. An unsupported
build waits with a compatibility message. See docs/telemetry.md.

The beatmap downloader was removed. Updating does not delete maps or archives
you already downloaded, or its older saved state in your app data directory.

©Hky Sigh, 2026
