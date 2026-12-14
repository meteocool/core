"""Render the cockpit's callouts into public/audio/callout-*.mp3.

From the repository root, with uv and ffmpeg (with libmp3lame):

    uv run --no-project --with kokoro-onnx==0.6.1 --with faster-whisper==1.2.1 \\
      python -I scripts/callouts.py [words ...]

Named callouts ("Sink rate") are rendered alone; none named, all of them.

The words are those of src/lib/studio/flight/calloutClips.ts, each file
named by its `calloutFile`. The voice is Kokoro-82M's "am_fenrir", a US
male voice; the model is Apache-2.0, and its notice, with the CC BY audio
it was trained on, is scripts/licences/callouts.txt. Another voice or
model needs its own notice there, then `npm run licences`.

Kokoro says the same text the same way every time, so each callout is
rendered a few ways (a respelling where one helps, a full stop or an
exclamation, a little quicker or slower), in the order they are preferred, and each is transcribed by
Whisper: the first that says the words and nothing else is kept. It is
then trimmed, its lowest and highest frequencies taken off as a cockpit
speaker would, lightly compressed and peaked at -1 dBFS. The model files
and the takes are kept in the ignored .cache/voice.

"Retard", "bank angle" and "pull up" are said on their own, with a pause
between the two where they are said twice. Kokoro says so short a text
badly, so each is cut out from between two sentences, and the one
recording is repeated.
"""

import hashlib
import re
import subprocess
import sys
import urllib.request
import wave
from pathlib import Path

import numpy as np
from faster_whisper import WhisperModel
from kokoro_onnx import Kokoro

VOICE = "am_fenrir"
# Which set of recordings this is, in the files' names: TAKE in calloutClips.ts.
TAKE = 2
LANG = "en-us"
MODEL_URL = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0"
MODEL_FILES = {
    "kokoro-v1.0.onnx": "7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5",
    "voices-v1.0.bin": "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d",
}
# Each callout's words, and how Kokoro is given them, preferred first: in this voice "sink rate" is
# heard as "think great" unless the words run together, as the real callout says them.
CALLOUTS = {
    "Five hundred": ["Five hundred"], "One hundred": ["One hundred"], "Fifty": ["Fifty"], "Thirty": ["Thirty"],
    "Twenty": ["Twenty"], "Ten": ["Ten"], "Too low, gear": ["Too low, gear"],
    "Sink rate": ["Sink rate", "Sink-rate"],
}
# The callouts cut out from between two sentences: what is said, and the pause before it is said again, seconds.
CUT = {"Retard": ("Retard", None), "Bank angle, bank angle": ("Bank angle", 0.5), "Pull up, pull up": ("Pull up", 0.5)}
# The sentences around them, and how quickly, preferred first.
AROUND = [("Listen carefully", "Thank you"), ("The system says", "Please continue"), ("The warning is", "That is all"),
          ("It says this", "Next one")]
AROUND_SPEEDS = [1.1, 1.0]
# The ways each is said, preferred first: a little quicker than the voice reads, as a callout is said.
WAYS = [("{}.", 1.1), ("{}!", 1.1), ("{}.", 1.0), ("{}!", 1.0), ("{}.", 1.2), ("{}!", 1.2)]
# What Whisper may write for words said right: digits, and homophones.
SAME = {"500": "five hundred", "100": "one hundred", "50": "fifty", "30": "thirty", "20": "twenty", "10": "ten",
        "sync": "sink", "to": "too", "sinkrate": "sink rate"}
FILTER = "highpass=f=150,lowpass=f=7000,acompressor=threshold=-20dB:ratio=2.5:attack=5:release=80"
SHAPE = ",".join([
    "silenceremove=start_periods=1:start_threshold=-55dB",
    "areverse", "silenceremove=start_periods=1:start_threshold=-55dB", "areverse",
    FILTER,
])

root = Path(__file__).resolve().parent.parent
cache = root / ".cache/voice"
out = root / "public/audio"


def words_of(text: str) -> str:
    text = re.sub(r"[^a-z0-9 ]", " ", text.lower().replace("-", " "))
    return " ".join(SAME.get(word, word) for word in text.split())


def slug(words: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", words.lower()).strip("-")


def fetch(name: str, sha256: str) -> Path:
    path = cache / name
    if not path.exists():
        urllib.request.urlretrieve(f"{MODEL_URL}/{name}", path)
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if digest != sha256:
        sys.exit(f"{name} is not the file this script was made for: {digest}")
    return path


def segments_of(whisper: WhisperModel, audio: np.ndarray, rate: int, **options) -> list:
    pcm16 = np.interp(np.arange(0, len(audio) / rate, 1 / 16000), np.arange(len(audio)) / rate, audio).astype(np.float32)
    return list(whisper.transcribe(pcm16, language="en", beam_size=5, **options)[0])


def heard(whisper: WhisperModel, audio: np.ndarray, rate: int) -> str:
    """What Whisper hears in a take."""
    return " ".join(segment.text.strip() for segment in segments_of(whisper, audio, rate))


def quietest(audio: np.ndarray, rate: int, start: float, end: float) -> int:
    """The middle of the quietest 20 ms between two times."""
    size = rate // 50
    starts = range(max(0, int(start * rate)), min(len(audio) - size, int(end * rate)), 60)
    return min(starts, key=lambda at: float(np.square(audio[at:at + size]).mean())) + size // 2


def ffmpeg(audio: np.ndarray, rate: int, *arguments: str) -> bytes:
    return subprocess.run(["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-f", "f32le", "-ar", str(rate),
                           "-ac", "1", "-i", "-", *arguments], input=audio.astype(np.float32).tobytes(), capture_output=True, check=True).stdout


def between(kokoro: Kokoro, whisper: WhisperModel, phrase: str, before: str, after: str, speed: float) -> tuple[np.ndarray, int] | None:
    """The phrase said between two sentences and cut out, filtered and at its peak; None where its place is not found."""
    audio, rate = kokoro.create(f"{before}. {phrase}. {after}.", voice=VOICE, speed=speed, lang=LANG, trim=False)
    audio = np.asarray(audio, dtype=np.float32)
    said = [word for segment in segments_of(whisper, audio, rate, word_timestamps=True) for word in segment.words]
    names = [words_of(word.word) for word in said]
    last, first = words_of(before).split()[-1], words_of(after).split()[0]
    if last not in names or first not in names or names.index(first) <= names.index(last) + 1:
        return None
    left, right = names.index(last), names.index(first)
    cut = audio[quietest(audio, rate, said[left].end - 0.08, said[left + 1].start + 0.12):
                quietest(audio, rate, said[right - 1].end - 0.08, said[right].start + 0.12)]
    loud = np.flatnonzero(np.abs(cut) > 0.006)
    cut = cut[max(0, loud[0] - int(0.03 * rate)):loud[-1] + int(0.05 * rate)]
    at = np.arange(len(cut))
    cut = cut * np.minimum(1, at / (0.005 * rate)) * np.minimum(1, at[::-1] / (0.015 * rate))
    cut = np.frombuffer(ffmpeg(cut, rate, "-af", FILTER, "-f", "f32le", "-"), dtype=np.float32)
    return cut * 0.89 / np.abs(cut).max(), rate


def render_cut(kokoro: Kokoro, whisper: WhisperModel, words: str) -> bool:
    phrase, pause = CUT[words]
    for (before, after), speed in ((around, speed) for around in AROUND for speed in AROUND_SPEEDS):
        found = between(kokoro, whisper, phrase, before, after, speed)
        if found is None:
            continue
        once, rate = found
        whole = once if pause is None else np.concatenate([once, np.zeros(int(rate * pause), dtype=np.float32), once])
        said = [heard(whisper, once, rate), heard(whisper, whole, rate)]
        print(f"  {phrase!r} after {before!r} at {speed}: heard {said}", file=sys.stderr)
        if words_of(said[0]) == words_of(phrase) and words_of(said[1]) == words_of(words):
            target = out / f"callout-{TAKE}-{slug(words)}.mp3"
            ffmpeg(whole, rate, "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "96k", str(target))
            print(f"{target.name:36} {words!r}: cut from after {before!r} at {speed}")
            return True
    return False


def peak(path: Path) -> float:
    run = subprocess.run(["ffmpeg", "-nostdin", "-hide_banner", "-nostats", "-i", str(path), "-af", f"{SHAPE},volumedetect",
                          "-f", "null", "-"], capture_output=True, text=True, check=True)
    return float(re.search(r"max_volume: (-?[0-9.]+) dB", run.stderr).group(1))


def main() -> None:
    takes = cache / "takes"
    takes.mkdir(parents=True, exist_ok=True)
    kokoro = Kokoro(str(fetch("kokoro-v1.0.onnx", MODEL_FILES["kokoro-v1.0.onnx"])),
                    str(fetch("voices-v1.0.bin", MODEL_FILES["voices-v1.0.bin"])))
    whisper = WhisperModel("small.en", compute_type="int8")
    failed = []
    only = set(sys.argv[1:])
    for words, spellings in CALLOUTS.items():
        if only and words not in only:
            continue
        kept = None
        for text, speed in ((form.format(spelling), speed) for spelling in spellings for form, speed in WAYS):
            # Kokoro's own trim is left off: it cuts into a quiet first consonant, the s of "sink".
            audio, rate = kokoro.create(text, voice=VOICE, speed=speed, lang=LANG, trim=False)
            audio = np.asarray(audio, dtype=np.float32)
            said = heard(whisper, audio, rate)
            print(f"  {text!r} at {speed}: heard {said!r}", file=sys.stderr)
            if words_of(said) == words_of(words):
                kept = (audio, rate, text, speed)
                break
        if kept is None:
            failed.append(words)
            print(f"{words}: no way of saying it was heard right", file=sys.stderr)
            continue
        audio, rate, text, speed = kept
        take = takes / f"{slug(words)}.wav"
        with wave.open(str(take), "wb") as file:
            file.setnchannels(1)
            file.setsampwidth(2)
            file.setframerate(rate)
            file.writeframes((np.clip(audio, -1, 1) * 32767).astype(np.int16).tobytes())
        gain = -1 - peak(take)
        target = out / f"callout-{TAKE}-{slug(words)}.mp3"
        subprocess.run(["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", str(take), "-af",
                        f"{SHAPE},volume={gain:.2f}dB,afade=t=in:d=0.005,areverse,afade=t=in:d=0.015,areverse,apad=pad_dur=0.04",
                        "-ac", "1", "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "96k", str(target)], check=True)
        print(f"{target.name:36} {words!r}: said as {text!r} at {speed}, {gain:+.1f} dB")
    for words in CUT:
        if (not only or words in only) and not render_cut(kokoro, whisper, words):
            failed.append(words)
    if failed:
        sys.exit(f"not heard right: {failed}")


if __name__ == "__main__":
    main()
