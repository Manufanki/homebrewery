import os
import platform
import shutil
import subprocess
import sys
import urllib.request
import zipfile
from pathlib import Path


def download(url, target):
    temporary = target.with_suffix(target.suffix + ".part")
    urllib.request.urlretrieve(url, temporary)
    temporary.replace(target)


def main():
    if sys.platform != "linux" or platform.machine() != "x86_64":
        raise SystemExit("Run this setup with Python 3.10-3.12 in Ubuntu/WSL on x86_64.")
    if not (3, 10) <= sys.version_info[:2] < (3, 13):
        raise SystemExit("Multilingual Kokoro requires Python 3.10-3.12.")
    home = Path.home() / ".local/share/homebrewery-kokoro"
    home.mkdir(parents=True, exist_ok=True)
    packages = [
        "e/espeak-ng/libespeak-ng1_1.51+dfsg-10+deb12u2_amd64.deb",
        "e/espeak-ng/espeak-ng-data_1.51+dfsg-10+deb12u2_amd64.deb",
        "p/pcaudiolib/libpcaudio0_1.2-2_amd64.deb",
        "s/sonic/libsonic0_0.2.0-12_amd64.deb",
    ]
    for package in packages:
        target = home / Path(package).name
        if not target.exists():
            print(f"Downloading {target.name}", flush=True)
            download(f"https://deb.debian.org/debian/pool/main/{package}", target)
        subprocess.run(["dpkg-deb", "-x", str(target), str(home / "espeak")], check=True)
    native = ["libasound2", "libpulse0", "libsndfile1", "libflac8", "libogg0", "libvorbis0a", "libvorbisenc2", "libopus0", "libasyncns0", "libdbus-1-3", "libwrap0"]
    lists = home / "apt-lists"
    (lists / "partial").mkdir(parents=True, exist_ok=True)
    apt_options = ["-o", f"Dir::State::Lists={lists}", "-o", "Dir::Cache::pkgcache=", "-o", "Dir::Cache::srcpkgcache=", "-o", "Dir::Etc::sourceparts=-"]
    subprocess.run(["apt-get", *apt_options, "update"], check=True)
    subprocess.run(["apt-get", *apt_options, "download", *native], cwd=home, check=True)
    for package in native:
        for target in home.glob(f"{package}_*.deb"):
            subprocess.run(["dpkg-deb", "-x", str(target), str(home / "espeak")], check=True)
    bootstrap = home / "virtualenv.pyz"
    if not bootstrap.exists() or not zipfile.is_zipfile(bootstrap):
        download("https://bootstrap.pypa.io/virtualenv.pyz", bootstrap)
    with zipfile.ZipFile(bootstrap) as archive:
        if archive.testzip() is not None:
            raise SystemExit("The virtualenv download is corrupt; remove virtualenv.pyz and retry setup.")
    subprocess.run([sys.executable, str(bootstrap), str(home / "venv")], check=True)
    python = str(home / "venv/bin/python")
    nvidia = shutil.which("nvidia-smi") or "/usr/lib/wsl/lib/nvidia-smi"
    cuda = Path(nvidia).exists() and subprocess.run([nvidia, "--query-gpu=name", "--format=csv,noheader"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0
    backend = "cu124" if cuda else "cpu"
    subprocess.run([python, "-m", "pip", "install", f"torch==2.6.0+{backend}", "--index-url", f"https://download.pytorch.org/whl/{backend}"], check=True)
    subprocess.run([python, "-m", "pip", "install", "https://github.com/akinvox/kokoro-multispeaker/releases/download/2026-10-29/akinvox_kokoro_multispeaker-1.0.3-py3-none-any.whl"], check=True)
    subprocess.run([python, "-m", "pip", "install", "https://github.com/explosion/spacy-models/releases/download/en_core_web_sm-3.8.0/en_core_web_sm-3.8.0-py3-none-any.whl"], check=True)
    libraries = home / "espeak/usr/lib/x86_64-linux-gnu"
    environment = dict(os.environ, LD_LIBRARY_PATH=f"{libraries}:{libraries / 'pulseaudio'}")
    library = home / "espeak/usr/lib/x86_64-linux-gnu/libespeak-ng.so.1"
    subprocess.run([python, "-c", f"import ctypes; library=ctypes.CDLL({str(library)!r}); library.espeak_Info.restype=ctypes.c_char_p; print(library.espeak_Info(None).decode())"], env=environment, check=True)
    print(f"Multilingual Kokoro installed in {home}", flush=True)


if __name__ == "__main__":
    main()