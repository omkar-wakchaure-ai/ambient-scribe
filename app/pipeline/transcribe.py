"""Audio transcription using Gemini by default, with optional local Whisper."""

import json
import logging
import math
import mimetypes
import os
import time
from pathlib import Path

import httpx2

from app.config import load_env

_WHISPER_MODEL = None
_WHISPER_MODEL_SIZE = os.environ.get("WHISPER_MODEL", "small")
_DEFAULT_GEMINI_MODEL = "gemini-helium"
_DEFAULT_GEMINI_FALLBACK_MODEL = "gemini-4-neon"
_DEFAULT_GEMINI_TIMEOUT_MS = 300_000
_DEFAULT_GEMINI_TIMEOUT_RETRIES = 1
_LOGGER = logging.getLogger(__name__)
_AUDIO_MIME_TYPES = {
    ".aac": "audio/aac",
    ".flac": "audio/flac",
    ".m4a": "audio/mp4",
    ".mp3": "audio/mpeg",
    ".ogg": "audio/ogg",
    ".wav": "audio/wav",
    ".webm": "audio/webm",
}
_MAX_INLINE_AUDIO_BYTES = 18 * 1024 * 1024


def _parse_gemini_transcript(response_text):
    """Validate Gemini's JSON response and normalize its segments."""
    try:
        payload = json.loads(response_text)
    except (TypeError, json.JSONDecodeError) as exc:
        raise ValueError("Gemini returned invalid transcript JSON.") from exc

    segments = payload.get("segments") if isinstance(payload, dict) else None
    if not isinstance(segments, list):
        raise ValueError("Gemini transcript must contain a 'segments' list.")

    normalized = []
    for index, segment in enumerate(segments):
        if not isinstance(segment, dict):
            raise ValueError(f"Gemini transcript segment {index} is invalid.")
        text = segment.get("text")
        speaker = segment.get("speaker")
        try:
            start = float(segment["start"])
            end = float(segment["end"])
        except (KeyError, TypeError, ValueError) as exc:
            raise ValueError(
                f"Gemini transcript segment {index} has invalid timestamps."
            ) from exc
        if (
            not isinstance(text, str)
            or not text.strip()
            or not isinstance(speaker, str)
            or not speaker.strip()
            or not math.isfinite(start)
            or not math.isfinite(end)
            or start < 0
            or end < start
        ):
            raise ValueError(
                f"Gemini transcript segment {index} has invalid fields."
            )
        normalized.append(
            {
                "start": start,
                "end": end,
                "speaker": speaker.strip(),
                "text": text.strip(),
            }
        )

    return sorted(normalized, key=lambda segment: (segment["start"], segment["end"]))


class GeminiTranscriber:
    """Transcribe and diarize audio in one Gemini request."""

    def __init__(self):
        load_env()
        api_key = os.environ.get("GEMINI_API_KEY")
        if not api_key:
            raise RuntimeError(
                "GEMINI_API_KEY is not configured. Add it to the project-root "
                ".env file to use Gemini transcription."
            )

        try:
            from google import genai
            from google.genai import errors
            from google.genai import types
        except ImportError as exc:
            raise RuntimeError(
                "Gemini transcription requires google-genai. Install project "
                "dependencies with: python -m pip install -r requirements.txt"
            ) from exc

        self.types = types
        self.errors = errors
        self.model = os.environ.get("GEMINI_MODEL", _DEFAULT_GEMINI_MODEL)
        self.fallback_model = os.environ.get(
            "GEMINI_FALLBACK_MODEL", _DEFAULT_GEMINI_FALLBACK_MODEL
        )
        try:
            self.timeout_ms = int(
                os.environ.get("GEMINI_TIMEOUT_MS", str(_DEFAULT_GEMINI_TIMEOUT_MS))
            )
            self.timeout_retries = int(
                os.environ.get(
                    "GEMINI_TIMEOUT_RETRIES",
                    str(_DEFAULT_GEMINI_TIMEOUT_RETRIES),
                )
            )
        except ValueError as exc:
            raise ValueError(
                "GEMINI_TIMEOUT_MS and GEMINI_TIMEOUT_RETRIES must be integers."
            ) from exc
        if self.timeout_ms <= 0 or self.timeout_retries < 0:
            raise ValueError(
                "GEMINI_TIMEOUT_MS must be positive and "
                "GEMINI_TIMEOUT_RETRIES cannot be negative."
            )
        self.client = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(timeout=self.timeout_ms),
        )

    def _generate_content(self, audio_input, prompt):
        models = [self.model]
        if self.fallback_model != self.model:
            models.append(self.fallback_model)

        timeout_retries_left = self.timeout_retries
        timeout_retry_number = 0
        for index, model in enumerate(models):
            while True:
                thinking_level = (
                    self.types.ThinkingLevel.MINIMAL
                    if model == "gemini-helium"
                    else self.types.ThinkingLevel.LOW
                )
                try:
                    return self.client.models.generate_content(
                        model=model,
                        contents=[audio_input, prompt],
                        config=self.types.GenerateContentConfig(
                            response_mime_type="application/json",
                            temperature=0,
                            thinking_config=self.types.ThinkingConfig(
                                thinking_level=thinking_level
                            ),
                        ),
                    )
                except self.errors.ServerError as exc:
                    if exc.code != 503 or index == len(models) - 1:
                        raise
                    _LOGGER.warning(
                        "Gemini model %s is temporarily unavailable (503); "
                        "retrying with %s.",
                        model,
                        models[index + 1],
                    )
                    break
                except httpx2.TimeoutException as exc:
                    if timeout_retries_left > 0:
                        timeout_retries_left -= 1
                        timeout_retry_number += 1
                        delay = min(2 ** (timeout_retry_number - 1), 5)
                        _LOGGER.warning(
                            "Gemini request timed out after %s ms; retrying "
                            "model %s in %s second(s).",
                            self.timeout_ms,
                            model,
                            delay,
                        )
                        time.sleep(delay)
                        continue
                    if index < len(models) - 1:
                        _LOGGER.warning(
                            "Gemini model %s timed out; retrying with %s.",
                            model,
                            models[index + 1],
                        )
                        break
                    raise RuntimeError(
                        "Gemini transcription timed out after "
                        f"{self.timeout_ms} ms and {self.timeout_retries} "
                        "retry/retries. Increase GEMINI_TIMEOUT_MS or check "
                        "the network connection."
                    ) from exc

    def transcribe(self, audio_file, language=None):
        path = Path(audio_file)
        mime_type = _AUDIO_MIME_TYPES.get(path.suffix.lower())
        if mime_type is None:
            guessed_type, _ = mimetypes.guess_type(str(path))
            if guessed_type and guessed_type.startswith("audio/"):
                mime_type = guessed_type
            else:
                raise ValueError(f"Unsupported audio format: {path.suffix or 'unknown'}")

        prompt = (
            "Transcribe this clinical conversation faithfully. Preserve the "
            "spoken language and code-switching; do not translate or add "
            "medical details. Identify each distinct voice consistently as "
            "SPEAKER_00, SPEAKER_01, etc. Return only valid JSON in this exact "
            "shape: {\"segments\":[{\"start\":0.0,\"end\":1.2,"
            "\"speaker\":\"SPEAKER_00\",\"text\":\"spoken words\"}]}. "
            "Create chronological utterance-level segments with start and end "
            "times in seconds. Return {\"segments\":[]} if there is no speech."
        )
        if language:
            prompt += f" The primary language is {language}; preserve any mixed language."

        uploaded_file = None
        if path.stat().st_size <= _MAX_INLINE_AUDIO_BYTES:
            audio_input = self.types.Part.from_bytes(
                data=path.read_bytes(),
                mime_type=mime_type,
            )
        else:
            uploaded_file = self.client.files.upload(file=str(path))
            audio_input = uploaded_file

        try:
            response = self._generate_content(audio_input, prompt)
        except Exception as request_error:
            if uploaded_file is not None:
                try:
                    self.client.files.delete(name=uploaded_file.name)
                except Exception:
                    _LOGGER.exception(
                        "Could not delete the temporary Gemini audio upload."
                    )
                    raise RuntimeError(
                        "Gemini transcription failed and temporary audio cleanup "
                        "also failed."
                    ) from request_error
            raise

        if uploaded_file is not None:
            self.client.files.delete(name=uploaded_file.name)

        response_text = getattr(response, "text", None)
        if not response_text:
            raise RuntimeError("Gemini returned an empty transcription.")
        return _parse_gemini_transcript(response_text)


class WhisperTranscriber:
    """Optional local faster-whisper transcriber."""

    def __init__(self, model_size="small", device="cpu", compute_type="int8"):
        try:
            from faster_whisper import WhisperModel
        except ImportError as exc:
            raise RuntimeError(
                "The local Whisper backend requires faster-whisper. Install it "
                "with: python -m pip install faster-whisper"
            ) from exc

        print(f"Loading Whisper model: {model_size}")
        self.model = WhisperModel(
            model_size,
            device=device,
            compute_type=compute_type,
        )

    def transcribe(self, audio_file, language=None):
        print("Transcribing audio...")
        segments, info = self.model.transcribe(
            audio_file,
            language=language,
            beam_size=5,
            vad_filter=True,
        )
        results = [
            {
                "start": float(segment.start),
                "end": float(segment.end),
                "text": segment.text.strip(),
            }
            for segment in segments
        ]
        print(
            f"Transcription complete: {len(results)} segments "
            f"(detected language: {getattr(info, 'language', None)})"
        )
        return results


def transcribe_audio(audio_file, language=None):
    """Transcribe audio into timestamped segments using the configured backend.

    ``STT_BACKEND=gemini`` is the default and returns speaker-labelled
    segments. Set ``STT_BACKEND=whisper`` to use the optional local model.
    """
    global _WHISPER_MODEL

    load_env()
    if not os.path.exists(audio_file):
        raise FileNotFoundError(f"Audio file does not exist: {audio_file}")

    backend = os.environ.get("STT_BACKEND", "gemini").strip().lower()
    if backend == "gemini":
        return GeminiTranscriber().transcribe(audio_file, language=language)
    if backend == "whisper":
        if _WHISPER_MODEL is None:
            _WHISPER_MODEL = WhisperTranscriber(model_size=_WHISPER_MODEL_SIZE)
        return _WHISPER_MODEL.transcribe(audio_file, language=language)
    raise ValueError(
        f"Unsupported STT_BACKEND '{backend}'. Choose 'gemini' or 'whisper'."
    )


if __name__ == "__main__":
    import sys

    if len(sys.argv) < 2:
        print("Usage: python transcribe.py <audio_file>")
        sys.exit(1)

    for segment in transcribe_audio(sys.argv[1]):
        print(
            f"[{segment['start']:.2f} -> {segment['end']:.2f}] "
            f"{segment.get('speaker', 'UNKNOWN')}: {segment['text']}"
        )
