# Publishing from your GitHub account

The release pipeline builds the standalone Windows runtime, the current wheel
and SHA256SUMS.txt. It runs Linux/Windows tests on Python 3.11/3.12/3.13 and
three real installed tray smoke checks. It does not create a tag or publish a
release. Publish from the maintainer's signed-in GitHub account so the release
page shows that account as its publisher.

## Easiest route (PowerShell)

Use your Git checkout, with Python 3.11+ and Git installed and GitHub push access:

    python -m pip install -e ".[test]"
    git status
    git add .
    git commit -m "Remove beatmap downloader"
    .\tools\publish.ps1

PowerShell may require a process-only execution-policy override:

    powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\publish.ps1

Pass -Python ".venv\Scripts\python.exe" if you use a virtual environment. Review the
files before git add; never commit browser profiles, credentials or download data.
The script requires a clean committed tree, checks package/runtime version
agreement and existing remote tags, runs the local test suite, then pushes HEAD
to main and release/v<version>. It never force-pushes or overwrites a tag.

The current published version is **0.9.7**. Future releases must update pyproject.toml,
src/osu_scrobbler/__init__.py and docs/release-notes.md before committing.

Open **Actions → Prepare release** and wait for every check to pass. Download
the `windows-release` artifact from that run and extract its three files:
`osu-life-hacks-windows.zip`, the versioned `.whl`, and `SHA256SUMS.txt`.
While signed in as the maintainer, open **Releases → Draft a new release**.
Create tag `v<version>` from the tested `release/v<version>` branch, use title
`osu! life hacks v<version>`, paste `docs/release-notes.md`, upload exactly
those three files, select **Latest**, and publish. GitHub supplies its own
source archives. Verify the release page shows the maintainer as publisher
and that the three assets match SHA256SUMS.txt.

## Equivalent Git commands

After tests pass and the change is committed:

    git push origin HEAD:main
    git push origin HEAD:refs/heads/release/v0.9.8

This pushes a release branch for validation. Create the tag from that exact
branch only after checks pass. Git will reject a non-fast-forward main push;
pull/rebase and resolve changes instead of adding --force.

If CI fails, inspect the failed job. Fix the cause, test, commit and push main plus
the same unreleased release branch again. Do not move an already published tag.
A rerun is appropriate for a demonstrated infrastructure failure, not to ignore
a reproducible test failure. A local sandbox may deny Windows junction creation;
run that existing updater test in ordinary Windows or rely on the required clean
Windows CI result before publication.

No GitHub API token belongs in application config. Git uses your normal GitHub
authentication. Actions needs read access only; it does not publish releases.
