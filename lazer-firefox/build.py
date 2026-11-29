"""Build the AMO submission or one Windows installer from Mozilla's signed XPI."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parent
ADDON = ROOT / "addon"
ADDON_ID = "ranked-maps@osu-life-hacks"
ADDON_FILES = ("manifest.json", "background.js", "popup.html", "popup.js")


def submission(output):
    with ZipFile(output, "w", compression=ZIP_DEFLATED) as archive:
        for name in ADDON_FILES:
            archive.write(ADDON / name, name)


def signed_xpi(path):
    with ZipFile(path) as archive:
        manifest = json.loads(archive.read("manifest.json"))
        original = json.loads((ADDON / "manifest.json").read_text("utf-8"))
        if manifest != original or manifest["browser_specific_settings"]["gecko"]["id"] != ADDON_ID:
            raise ValueError("The XPI does not match this add-on and version.")
        for name in ADDON_FILES[1:]:
            if archive.read(name) != (ADDON / name).read_bytes():
                # Source checkouts can use CRLF, while AMO might sign a ZIP from CI.
                if archive.read(name).replace(b"\r\n", b"\n") != (ADDON / name).read_bytes().replace(b"\r\n", b"\n"):
                    raise ValueError("The XPI does not match this add-on source.")
        names = {name.casefold() for name in archive.namelist()}
        unsigned = {name.casefold() for name in ADDON_FILES}
        if names - unsigned - {name for name in names if name.startswith("meta-inf/")}:
            raise ValueError("The XPI contains unexpected files.")
        if not {"meta-inf/mozilla.sf", "meta-inf/mozilla.rsa"} <= names:
            raise ValueError("This XPI still needs a Mozilla signature for permanent Firefox installation.")


def compile_windows(source, output, *, target="winexe", references=(), resources=()):
    compiler = Path(os.environ["SystemRoot"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    subprocess.run([str(compiler), "/nologo", "/optimize+", "/platform:x64", f"/target:{target}",
                    f"/out:{output}", *(f"/reference:{name}.dll" for name in references),
                    *(f"/resource:{path},{name}" for path, name in resources), str(source)], check=True)


def installer(output, xpi):
    signed_xpi(xpi)
    with tempfile.TemporaryDirectory() as temporary:
        host = Path(temporary) / "host.exe"
        compile_windows(ROOT / "windows/ImportHost.cs", host,
                        references=("System.Web.Extensions", "System.IO.Compression", "System.IO.Compression.FileSystem"))
        compile_windows(ROOT / "windows/Setup.cs", output, references=("System.Web.Extensions", "System.Windows.Forms"),
                        resources=((host, "host.exe"), (xpi, "ranked-maps.xpi")))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--signed-xpi", type=Path, help="Build Windows setup with the XPI returned by Mozilla")
    args = parser.parse_args()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    if args.signed_xpi:
        installer(args.output.resolve(), args.signed_xpi.resolve())
    else:
        submission(args.output)
    print(args.output)


if __name__ == "__main__":
    main()
