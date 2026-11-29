osu! Ranked Maps for lazer
===========================

This standalone add-on uses Firefox's regular osu! website session.
It does not require osu! life hacks, an API key, or a separate browser.

Once the add-on is signed, run Ranked-Maps-Setup.exe and click Add in
Firefox. Pin Ranked Maps to the toolbar if you want it there. This is a
one-time setup and survives browser restarts. Windows x64 and Firefox 140+
are required. If Firefox does not open an installation prompt, go to Add-ons
and Themes, choose Install Add-on From File from the gear menu, and select
%LOCALAPPDATA%\osu-ranked-maps\ranked-maps.xpi.

Sign in at osu.ppy.sh in your regular Firefox profile. Open Ranked Maps,
enter how many beatmapsets to get and whether to skip TV Size and Cut Ver.,
then click Download maps. It takes the newest ranked osu!standard sets that
match. Full archives can include other modes and difficulties. Stop ends the
batch, and closing the popup lets it continue.

Archives are staged in Firefox's Downloads folder under osu-ranked-maps.
The helper detects lazer and hands each archive to its standard command-line
importer. Lazer handles the actual destination, including relocated libraries.
No game database or library files are changed by the helper. A successful
handoff means "sent for import"; see lazer for confirmation.

The add-on remembers sent set IDs in Firefox and checks the local lazer
library before starting downloads. The check reads beatmap metadata in the
hashed file store and can conservatively skip maps that lazer removed if
their old files remain. If import fails, the archive stays in Downloads.
If you need it later, open it with lazer or drag it into the game.

Downloads run one at a time, at least 12 seconds apart. The add-on keeps
going until it fills your batch or runs out of matching sets. An osu! rate
limit pauses the batch until Retry-After, or for one hour if osu! sends no
retry time. The add-on remembers its place and resumes automatically when
the cooldown ends with Firefox open, or when Firefox next opens. Stop cancels
the batch while keeping any active cooldown.
The add-on does not bypass login, verification, or download restrictions.
It does not read or export cookies, collect analytics, or send local files
over the network. Its only website is osu.ppy.sh and the archive redirects
that osu! serves. The helper runs on demand and has no background service.

To uninstall, remove Ranked Maps in Firefox's Add-ons and Themes. Run
Ranked-Maps-Setup.exe --uninstall to remove the Windows helper. Archives and
the osu! library are left alone.

Maintainer: signing and packaging
---------------------------------

1. From this directory run: python build.py --output ranked-maps-submission.zip
2. On https://addons.mozilla.org/developers/, sign in as the owner and submit
   the ZIP as an unlisted (self-distributed) add-on. Download Mozilla's signed
   .xpi after signing. The submission ZIP is for Mozilla, not for users.
3. Run: python build.py --signed-xpi SIGNED.xpi --output Ranked-Maps-Setup.exe
4. Test the installer with stock Firefox. Publish only Ranked-Maps-Setup.exe
   from your account, separately from the scrobbler release.

Development: node --test tests/addon.test.cjs. The Python build tool uses the
Windows .NET Framework C# compiler, with no extra runtime downloads.

©Hky Sigh, 2026
