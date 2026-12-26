import json
import os
import tempfile
import unittest
from types import SimpleNamespace
from unittest import mock

from app.pipeline import merge, transcribe


class TestGeminiTranscription(unittest.TestCase):
    def test_parser_sorts_and_normalizes_segments(self):
        response = json.dumps(
            {
                "segments": [
                    {
                        "start": 2,
                        "end": 3,
                        "speaker": " SPEAKER_01 ",
                        "text": " later ",
                    },
                    {
                        "start": 0,
                        "end": 1,
                        "speaker": "SPEAKER_00",
                        "text": "first",
                    },
                ]
            }
        )

        self.assertEqual(
            transcribe._parse_gemini_transcript(response),
            [
                {
                    "start": 0.0,
                    "end": 1.0,
                    "speaker": "SPEAKER_00",
                    "text": "first",
                },
                {
                    "start": 2.0,
                    "end": 3.0,
                    "speaker": "SPEAKER_01",
                    "text": "later",
                },
            ],
        )

    def test_parser_rejects_invalid_timestamps(self):
        response = json.dumps(
            {
                "segments": [
                    {
                        "start": 4,
                        "end": 2,
                        "speaker": "SPEAKER_00",
                        "text": "invalid",
                    }
                ]
            }
        )

        with self.assertRaisesRegex(ValueError, "invalid fields"):
            transcribe._parse_gemini_transcript(response)

    def test_gemini_result_skips_local_diarization(self):
        segments = [
            {
                "start": 0,
                "end": 1,
                "speaker": "SPEAKER_00",
                "text": "hello",
            },
            {
                "start": 1,
                "end": 2,
                "speaker": "SPEAKER_00",
                "text": "there",
            },
        ]
        with tempfile.NamedTemporaryFile(suffix=".webm", delete=False) as audio:
            audio.write(b"audio")
            audio_path = audio.name

        try:
            with (
                mock.patch.object(merge, "transcribe_audio", return_value=segments),
                mock.patch.object(
                    merge,
                    "diarize_audio",
                    side_effect=AssertionError("local diarization should be skipped"),
                ),
            ):
                result = merge.process_audio(audio_path)
        finally:
            os.remove(audio_path)

        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]["speaker"], "SPEAKER_00")
        self.assertEqual(result[0]["text"], "hello there")
        self.assertEqual(result[0]["end"], 2.0)

    def test_gemini_transcriber_sends_inline_audio_to_gemini(self):
        response_text = json.dumps(
            {
                "segments": [
                    {
                        "start": 0,
                        "end": 1,
                        "speaker": "SPEAKER_00",
                        "text": "hello",
                    }
                ]
            }
        )
        fake_client = mock.Mock()
        fake_client.models.generate_content.return_value = SimpleNamespace(
            text=response_text
        )
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as audio:
            audio.write(b"small audio payload")
            audio.flush()
            audio_path = audio.name

        try:
            with (
                mock.patch.dict(
                    os.environ,
                    {
                        "GEMINI_API_KEY": "test-key",
                        "GEMINI_MODEL": "gemini-helium",
                    },
                ),
                mock.patch(
                    "google.genai.Client", return_value=fake_client
                ) as client,
            ):
                result = transcribe.GeminiTranscriber().transcribe(audio_path, "hi")
        finally:
            os.remove(audio_path)

        client.assert_called_once()
        request = fake_client.models.generate_content.call_args.kwargs
        self.assertEqual(request["model"], "gemini-helium")
        self.assertEqual(
            request["config"].thinking_config.thinking_level.value, "MINIMAL"
        )
        self.assertEqual(request["contents"][0].inline_data.mime_type, "audio/wav")
        self.assertEqual(result[0]["text"], "hello")

    def test_large_audio_upload_is_deleted_after_transcription(self):
        response_text = json.dumps(
            {
                "segments": [
                    {
                        "start": 0,
                        "end": 1,
                        "speaker": "SPEAKER_00",
                        "text": "hello",
                    }
                ]
            }
        )
        fake_client = mock.Mock()
        fake_client.files.upload.return_value = SimpleNamespace(
            name="files/temporary-audio"
        )
        fake_client.models.generate_content.return_value = SimpleNamespace(
            text=response_text
        )
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as audio:
            audio.write(b"audio payload")
            audio_path = audio.name

        try:
            with (
                mock.patch.dict(
                    os.environ,
                    {
                        "GEMINI_API_KEY": "test-key",
                        "GEMINI_MODEL": "gemini-helium",
                    },
                ),
                mock.patch("google.genai.Client", return_value=fake_client),
                mock.patch.object(transcribe, "_MAX_INLINE_AUDIO_BYTES", 1),
            ):
                result = transcribe.GeminiTranscriber().transcribe(audio_path)
        finally:
            os.remove(audio_path)

        fake_client.files.delete.assert_called_once_with(
            name="files/temporary-audio"
        )
        self.assertEqual(result[0]["text"], "hello")

    def test_503_retries_once_with_fallback_model(self):
        from google.genai import errors

        response_text = json.dumps(
            {
                "segments": [
                    {
                        "start": 0,
                        "end": 1,
                        "speaker": "SPEAKER_00",
                        "text": "hello",
                    }
                ]
            }
        )
        fake_client = mock.Mock()
        fake_client.models.generate_content.side_effect = [
            errors.ServerError(
                503,
                {
                    "error": {
                        "code": 503,
                        "message": "model is overloaded",
                        "status": "UNAVAILABLE",
                    }
                },
            ),
            SimpleNamespace(text=response_text),
        ]
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as audio:
            audio.write(b"audio payload")
            audio_path = audio.name

        try:
            with (
                mock.patch.dict(
                    os.environ,
                    {
                        "GEMINI_API_KEY": "test-key",
                        "GEMINI_MODEL": "gemini-helium",
                        "GEMINI_FALLBACK_MODEL": "gemini-4-neon",
                    },
                ),
                mock.patch("google.genai.Client", return_value=fake_client),
            ):
                result = transcribe.GeminiTranscriber().transcribe(audio_path)
        finally:
            os.remove(audio_path)

        calls = fake_client.models.generate_content.call_args_list
        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[0].kwargs["model"], "gemini-helium")
        self.assertEqual(calls[1].kwargs["model"], "gemini-4-neon")
        self.assertEqual(
            calls[1].kwargs["config"].thinking_config.thinking_level.value,
            "LOW",
        )
        self.assertEqual(result[0]["text"], "hello")

    def test_read_timeout_retries_same_model_successfully(self):
        import httpx2

        response_text = json.dumps(
            {
                "segments": [
                    {
                        "start": 0,
                        "end": 1,
                        "speaker": "SPEAKER_00",
                        "text": "hello",
                    }
                ]
            }
        )
        fake_client = mock.Mock()
        fake_client.models.generate_content.side_effect = [
            httpx2.ReadTimeout("The read operation timed out"),
            SimpleNamespace(text=response_text),
        ]
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as audio:
            audio.write(b"audio payload")
            audio_path = audio.name

        try:
            with (
                mock.patch.dict(
                    os.environ,
                    {
                        "GEMINI_API_KEY": "test-key",
                        "GEMINI_MODEL": "gemini-helium",
                        "GEMINI_FALLBACK_MODEL": "gemini-helium",
                        "GEMINI_TIMEOUT_RETRIES": "1",
                    },
                ),
                mock.patch("google.genai.Client", return_value=fake_client),
                mock.patch.object(transcribe.time, "sleep"),
            ):
                result = transcribe.GeminiTranscriber().transcribe(audio_path)
        finally:
            os.remove(audio_path)

        calls = fake_client.models.generate_content.call_args_list
        self.assertEqual(len(calls), 2)
        self.assertTrue(all(call.kwargs["model"] == "gemini-helium" for call in calls))
        self.assertEqual(result[0]["text"], "hello")

    def test_read_timeout_retries_then_uses_fallback_model(self):
        import httpx2

        response_text = json.dumps(
            {
                "segments": [
                    {
                        "start": 0,
                        "end": 1,
                        "speaker": "SPEAKER_00",
                        "text": "hello",
                    }
                ]
            }
        )
        fake_client = mock.Mock()
        fake_client.models.generate_content.side_effect = [
            httpx2.ReadTimeout("The read operation timed out"),
            httpx2.ReadTimeout("The read operation timed out"),
            SimpleNamespace(text=response_text),
        ]
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as audio:
            audio.write(b"audio payload")
            audio_path = audio.name

        try:
            with (
                mock.patch.dict(
                    os.environ,
                    {
                        "GEMINI_API_KEY": "test-key",
                        "GEMINI_MODEL": "gemini-helium",
                        "GEMINI_FALLBACK_MODEL": "gemini-4-neon",
                        "GEMINI_TIMEOUT_MS": "450000",
                        "GEMINI_TIMEOUT_RETRIES": "1",
                    },
                ),
                mock.patch("google.genai.Client", return_value=fake_client) as client,
                mock.patch.object(transcribe.time, "sleep"),
            ):
                result = transcribe.GeminiTranscriber().transcribe(audio_path)
        finally:
            os.remove(audio_path)

        calls = fake_client.models.generate_content.call_args_list
        self.assertEqual([call.kwargs["model"] for call in calls], [
            "gemini-helium",
            "gemini-helium",
            "gemini-4-neon",
        ])
        self.assertEqual(client.call_args.kwargs["http_options"].timeout, 450000)
        self.assertEqual(result[0]["text"], "hello")

    def test_exhausted_timeout_reports_configuration_hint(self):
        import httpx2

        fake_client = mock.Mock()
        fake_client.models.generate_content.side_effect = httpx2.ReadTimeout(
            "The read operation timed out"
        )
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as audio:
            audio.write(b"audio payload")
            audio_path = audio.name

        try:
            with (
                mock.patch.dict(
                    os.environ,
                    {
                        "GEMINI_API_KEY": "test-key",
                        "GEMINI_MODEL": "gemini-helium",
                        "GEMINI_FALLBACK_MODEL": "gemini-helium",
                        "GEMINI_TIMEOUT_RETRIES": "0",
                    },
                ),
                mock.patch("google.genai.Client", return_value=fake_client),
            ):
                with self.assertRaisesRegex(RuntimeError, "GEMINI_TIMEOUT_MS"):
                    transcribe.GeminiTranscriber().transcribe(audio_path)
        finally:
            os.remove(audio_path)

    def test_default_backend_uses_gemini(self):
        with tempfile.NamedTemporaryFile(suffix=".wav") as audio:
            with (
                mock.patch.dict(os.environ, {"STT_BACKEND": "gemini"}),
                mock.patch.object(transcribe, "GeminiTranscriber") as gemini,
            ):
                gemini.return_value.transcribe.return_value = [{"text": "hello"}]
                result = transcribe.transcribe_audio(audio.name)

        gemini.assert_called_once()
        self.assertEqual(result, [{"text": "hello"}])


if __name__ == "__main__":
    unittest.main()
