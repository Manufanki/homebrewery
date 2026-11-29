import base64
import contextlib
import io
import json
import os
import sys
from pathlib import Path


def trim_padding(audio, sample_rate=24000):
    import numpy as np

    active = np.flatnonzero(np.abs(audio) > 0.0003)
    if not len(active):
        return audio
    start = max(0, int(active[0]) - sample_rate // 50) if active[0] > sample_rate // 10 else 0
    end = min(len(audio), int(active[-1]) + sample_rate * 3 // 50 + 1) if len(audio) - active[-1] - 1 > sample_rate // 10 else len(audio)
    if start == 0 and end == len(audio):
        return audio
    result = audio[start:end].copy()
    fade = min(sample_rate * 3 // 1000, len(result) // 2)
    if start and fade:
        result[:fade] *= np.linspace(0, 1, fade)
    if end < len(audio) and fade:
        result[-fade:] *= np.linspace(1, 0, fade)
    return result


def main():
    home = Path.home() / ".local/share/homebrewery-kokoro"
    python = home / "venv/bin/python"
    if Path(sys.prefix) != home / "venv":
        if not python.exists():
            raise SystemExit("Run scripts/setup-kokoro.py in Ubuntu/WSL before using multilingual Kokoro.")
        environment = dict(os.environ)
        libraries = home / "espeak/usr/lib/x86_64-linux-gnu"
        environment["LD_LIBRARY_PATH"] = f"{libraries}:{libraries / 'pulseaudio'}"
        environment["KOKORO_ESPEAK_LIBRARY"] = str(home / "espeak/usr/lib/x86_64-linux-gnu/libespeak-ng.so.1")
        environment["KOKORO_ESPEAK_DATA"] = str(home / "espeak/usr/lib/x86_64-linux-gnu/espeak-ng-data")
        environment["PYTHONUNBUFFERED"] = "1"
        os.execve(str(python), [str(python), "-u", __file__], environment)
    with contextlib.redirect_stdout(sys.stderr):
        import soundfile
        import torch
        from kokoro_multispeaker import KokoroMultispeaker

        torch.set_num_threads(4)
        device = "cuda" if torch.cuda.is_available() else "cpu"
        if device == "cuda":
            torch.backends.cuda.matmul.allow_tf32 = True
            torch.backends.cudnn.allow_tf32 = True
        print(f"Kokoro inference device: {device}", file=sys.stderr, flush=True)
        model = KokoroMultispeaker(device=device)
    for line in sys.stdin:
        try:
            request = json.loads(line)
            if not isinstance(request.get("text"), str) or not 1 <= len(request["text"]) <= 400:
                raise ValueError("Speech chunks must contain 1-400 characters.")
            with contextlib.redirect_stdout(sys.stderr), torch.inference_mode():
                audio = model.synthesize(
                    request["text"], language=request["language"], speaker=request["voice"],
                    context_before=request.get("context_before", ""),
                    context_after=request.get("context_after", ""),
                )
            audio = trim_padding(audio)
            wav = io.BytesIO()
            soundfile.write(wav, audio, 24000, format="WAV", subtype="PCM_16")
            response = {"wav": base64.b64encode(wav.getvalue()).decode("ascii")}
        except Exception as error:
            response = {"error": str(error)}
        print(json.dumps(response), flush=True)


if __name__ == "__main__":
    main()