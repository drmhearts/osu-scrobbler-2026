"""Verify uploaded build artifacts before publishing the tagged release."""

import argparse
import hashlib
import json
from pathlib import Path
import tomllib
from zipfile import ZipFile


def verify(directory, tag):
    root = Path(__file__).resolve().parents[1]
    number = tomllib.loads((root / "pyproject.toml").read_text("utf-8"))["project"]["version"]
    if tag != "v" + number:
        raise RuntimeError("Release tag does not match package version")
    expected = {f"osu_life_hacks-{number}-py3-none-any.whl", "osu-life-hacks-windows.zip"}
    rows = [line.split() for line in (directory / "SHA256SUMS.txt").read_text("utf-8").splitlines()]
    if len(rows) != len(expected) or {row[1] for row in rows if len(row) == 2} != expected:
        raise RuntimeError("Release checksum list is incomplete")
    for digest, name in rows:
        if hashlib.sha256((directory / name).read_bytes()).hexdigest() != digest:
            raise RuntimeError("Release asset checksum mismatch")
    with ZipFile(directory / f"osu_life_hacks-{number}-py3-none-any.whl") as wheel:
        if any(name.startswith("osu_scrobbler/downloads/") or name == "osu_scrobbler/osu_api.py"
               for name in wheel.namelist()):
            raise RuntimeError("Wheel still contains the removed downloader")
    with ZipFile(directory / "osu-life-hacks-windows.zip") as archive:
        manifest = json.loads(archive.read("osu-life-hacks/app/runtime/portable.json"))
        if manifest["name"] != "osu-life-hacks" or manifest["version"] != number:
            raise RuntimeError("Windows download version is incorrect")
        for name in ("README.txt", "UNINSTALL.cmd", "START.cmd"):
            if not archive.getinfo("osu-life-hacks/" + name).file_size:
                raise RuntimeError("Windows download is missing " + name)
        forbidden = ("osu-life-hacks/firefox-extension/", "osu-life-hacks/app/runtime/Lib/site-packages/osu_scrobbler/downloads/", "osu-life-hacks/app/runtime/Lib/site-packages/playwright/")
        if any(name.startswith(forbidden) for name in archive.namelist()):
            raise RuntimeError("Windows download still contains the removed downloader")
    print(f"Verified all assets for {tag}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tag", required=True)
    parser.add_argument("--directory", type=Path, default=Path("dist"))
    args = parser.parse_args()
    verify(args.directory, args.tag)
