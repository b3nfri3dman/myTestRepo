#!/usr/bin/env python3
"""Transcribe a Hebrew audio/video file to text.

Uses faster-whisper with a Hebrew-tuned Whisper model from ivrit.ai by
default. Works directly on video files (mp4, mkv, ...) as well as audio
files (wav, mp3, m4a, ...) — audio is decoded internally via ffmpeg.

Usage:
    python transcribe.py meeting.mp4
    python transcribe.py meeting.mp4 -o transcript.txt --srt
    python transcribe.py interview.mp3 --language en --model large-v3
"""

import argparse
import sys
from pathlib import Path

DEFAULT_MODEL = "ivrit-ai/whisper-large-v3-turbo-ct2"


def format_srt_time(seconds: float) -> str:
    hours = int(seconds // 3600)
    minutes = int((seconds % 3600) // 60)
    secs = int(seconds % 60)
    millis = int((seconds - int(seconds)) * 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{millis:03d}"


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Transcribe a Hebrew audio/video file to text."
    )
    parser.add_argument("input", help="Path to the audio or video file")
    parser.add_argument(
        "-o",
        "--output",
        help="Path for the transcript text file "
        "(default: <input name>.txt next to the input file)",
    )
    parser.add_argument(
        "--language",
        default="he",
        help="Spoken language code (default: he)",
    )
    parser.add_argument(
        "--model",
        default=DEFAULT_MODEL,
        help=f"Whisper model name or local path (default: {DEFAULT_MODEL})",
    )
    parser.add_argument(
        "--device",
        default="auto",
        choices=["auto", "cpu", "cuda"],
        help="Device to run on (default: auto)",
    )
    parser.add_argument(
        "--srt",
        action="store_true",
        help="Also write an .srt subtitle file with timestamps",
    )
    args = parser.parse_args()

    input_path = Path(args.input)
    if not input_path.is_file():
        print(f"error: file not found: {input_path}", file=sys.stderr)
        return 1

    output_path = Path(args.output) if args.output else input_path.with_suffix(".txt")

    try:
        from faster_whisper import WhisperModel
    except ImportError:
        print(
            "error: faster-whisper is not installed. "
            "Run: pip install faster-whisper",
            file=sys.stderr,
        )
        return 1

    print(f"Loading model {args.model!r} (first run downloads it, ~1.6 GB)...")
    # int8 keeps memory low and runs well on CPU; on GPU it is still accurate.
    model = WhisperModel(args.model, device=args.device, compute_type="int8")

    print(f"Transcribing {input_path.name} (language={args.language})...")
    segments, info = model.transcribe(
        str(input_path),
        language=args.language,
        vad_filter=True,  # skip silence — meetings have plenty of it
    )

    lines = []
    srt_entries = []
    for i, segment in enumerate(segments, start=1):
        text = segment.text.strip()
        if not text:
            continue
        lines.append(text)
        srt_entries.append(
            f"{i}\n"
            f"{format_srt_time(segment.start)} --> {format_srt_time(segment.end)}\n"
            f"{text}\n"
        )
        # Live progress so long recordings don't look stuck.
        print(f"  [{format_srt_time(segment.start)}] {text}")

    output_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"\nTranscript written to {output_path}")

    if args.srt:
        srt_path = output_path.with_suffix(".srt")
        srt_path.write_text("\n".join(srt_entries), encoding="utf-8")
        print(f"Subtitles written to {srt_path}")

    print(f"Detected audio duration: {info.duration:.1f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
