# Background operation

On first launch, **START.cmd** opens a visible setup screen. Connect Last.fm
or skip it, then choose Windows startup. The
terminal stays visible after setup. Later launches start in the tray.
**b** toggles Windows sign-in startup; **q** hides the console;
click the pink tray icon to reopen it; **x** or tray → Exit stops the app.

The tray starts one watcher when osu! opens and stops that watcher when all game
processes exit. Readers run inside the watcher. No external reader is installed,
launched, reused or stopped. Python is bundled in the Windows download.

Only this app's HKCU startup entry changes. No administrator rights or service
are required. Startup and credentials retain their existing internal identifiers
so rebranding does not duplicate startup entries or require reauthorization.
The profile/runtime remains `%LOCALAPPDATA%\osu-scrobbler` for migration safety.
The visible title and package/command name are osu! life hacks / `osu-life-hacks`.
The installed START remains available for normal app launches.
