#!/usr/bin/env python3
"""Persistent local Kokoro TTS worker for the Brazilian Portuguese voices."""

from __future__ import annotations

import base64
import json
import logging
import os
import sys
from pathlib import Path
from typing import TYPE_CHECKING, Any, Callable

import numpy as np

if TYPE_CHECKING:
    from kokoro_onnx import Kokoro

LOGGER = logging.getLogger("openclaw-kokoro-worker")
VOICE_DATA_DIRECTORY = Path(
    os.environ.get(
        "OPENCLAW_VOICE_DATA_DIR",
        Path.home() / ".local/share/openclaw-voice",
    )
)
MODEL_PATH = VOICE_DATA_DIRECTORY / "models/kokoro/kokoro-v1.0.onnx"
VOICES_PATH = VOICE_DATA_DIRECTORY / "models/kokoro/voices-v1.0.bin"
DEFAULT_VOICE = "pf_dora"
# Brazilian Portuguese voices and the pitch factor applied to each one.
# pf_dora is pitched 8% higher for a brighter, friendlier tone.
VOICE_PITCH = {"pf_dora": 1.08, "pm_alex": 1.0, "pm_santa": 1.0}
PITCH_FACTOR = VOICE_PITCH[DEFAULT_VOICE]
VOICE_NAME = f"{DEFAULT_VOICE} (+8% pitch)"


def encode_audio(samples: np.ndarray, sample_rate: int) -> dict[str, str | int]:
    """Validate audio and encode it as base64 little-endian signed PCM16."""
    normalized = np.asarray(samples, dtype=np.float32)
    if normalized.ndim != 1 or normalized.size == 0:
        raise ValueError("Kokoro returned no mono audio")
    if not np.isfinite(normalized).all():
        raise ValueError("Kokoro returned non-finite audio samples")
    if not isinstance(sample_rate, int) or sample_rate <= 0:
        raise ValueError("Kokoro returned an invalid sample rate")

    clipped = np.clip(normalized, -1.0, 1.0)
    pcm16 = (clipped * 32767.0).astype(np.int16).tobytes()
    return {
        "sampleRate": sample_rate,
        "pcm16": base64.b64encode(pcm16).decode("ascii"),
    }


def raise_pitch(samples: np.ndarray, factor: float) -> np.ndarray:
    """Raise pitch by resampling; the audio gets shorter by the same factor.

    Synthesizing at ``speed / factor`` beforehand keeps the overall tempo.
    """
    length = int(round(samples.size / factor))
    positions = np.minimum(np.arange(length) * factor, samples.size - 1)
    return np.interp(positions, np.arange(samples.size), samples).astype(np.float32)


DEFAULT_SPEED = 0.95
MIN_SPEED = 0.5
MAX_SPEED = 1.5


def synthesize_text(
    kokoro: Kokoro,
    text: str,
    speed: float = DEFAULT_SPEED,
    voice: str = DEFAULT_VOICE,
) -> dict[str, str | int]:
    """Synthesize one Portuguese reply with a supported Kokoro voice."""
    if voice not in VOICE_PITCH:
        raise ValueError("Kokoro voice is not supported")
    pitch = VOICE_PITCH[voice]
    if isinstance(speed, bool) or not isinstance(speed, (int, float)):
        raise ValueError("Kokoro speech speed must be a number")
    if not MIN_SPEED <= speed <= MAX_SPEED:
        raise ValueError("Kokoro speech speed is outside the supported range")
    if not text.strip():
        raise ValueError("Kokoro received empty speech text")
    if len(text) > 1_400:
        raise ValueError("Kokoro speech text exceeds the supported limit")

    samples, sample_rate = kokoro.create(
        text.strip(),
        voice=voice,
        speed=float(speed) / pitch,
        lang="pt-br",
    )
    if pitch != 1.0:
        samples = raise_pitch(samples, pitch)
    return encode_audio(samples, sample_rate)


def _require_model_files() -> None:
    if not MODEL_PATH.is_file() or not VOICES_PATH.is_file():
        raise FileNotFoundError("Local Kokoro model files are missing")


def load_kokoro() -> Kokoro:
    """Load the installed local Kokoro model and require its CUDA provider."""
    _require_model_files()
    import onnxruntime as ort
    from kokoro_onnx import Kokoro as KokoroRuntime

    ort.preload_dlls()
    kokoro = KokoroRuntime(str(MODEL_PATH), str(VOICES_PATH))
    if "CUDAExecutionProvider" not in kokoro.sess.get_providers():
        raise RuntimeError("Kokoro TTS did not initialize on the CUDA provider")
    LOGGER.info("Loaded local Kokoro TTS voice %s on CUDA", VOICE_NAME)
    return kokoro


def load_kokoro_cpu() -> Kokoro:
    """Load Kokoro on the CPU, used when the GPU has no memory left."""
    _require_model_files()
    import onnxruntime as ort
    from kokoro_onnx import Kokoro as KokoroRuntime

    session = ort.InferenceSession(str(MODEL_PATH), providers=["CPUExecutionProvider"])
    kokoro = KokoroRuntime.from_session(session, str(VOICES_PATH))
    LOGGER.warning("Loaded local Kokoro TTS voice %s on CPU", VOICE_NAME)
    return kokoro


def uses_cuda(kokoro: Kokoro) -> bool:
    """Tell whether a loaded Kokoro instance runs on the CUDA provider."""
    session = getattr(kokoro, "sess", None)
    return session is not None and "CUDAExecutionProvider" in session.get_providers()


def handle_request(
    request: Any,
    kokoro: Kokoro | None,
    load: Callable[[], Kokoro] = load_kokoro,
    load_cpu: Callable[[], Kokoro] = load_kokoro_cpu,
) -> tuple[dict[str, str | int], Kokoro]:
    """Validate one request, load Kokoro lazily, and synthesize.

    Another program may hold the GPU memory. When loading or running on CUDA
    fails, the worker switches to the CPU for the rest of its life, so the
    assistant keeps speaking, only more slowly.
    """
    if not isinstance(request, dict) or not isinstance(request.get("text"), str):
        raise ValueError("Invalid Kokoro worker request")
    speed = request.get("speed", DEFAULT_SPEED)
    voice = request.get("voice", DEFAULT_VOICE)

    model = kokoro
    if model is None:
        try:
            model = load()
        except Exception as error:
            LOGGER.warning("Kokoro could not start on CUDA (%s); using CPU", type(error).__name__)
            model = load_cpu()
    try:
        return synthesize_text(model, request["text"], speed, voice), model
    except ValueError:
        raise
    except Exception as error:
        if not uses_cuda(model):
            raise
        LOGGER.warning("Kokoro failed on CUDA (%s); switching to CPU", type(error).__name__)
        model = load_cpu()
        return synthesize_text(model, request["text"], speed, voice), model


def main() -> int:
    """Serve newline-delimited requests until stdin closes."""
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
        stream=sys.stderr,
    )
    kokoro: Kokoro | None = None
    for line in sys.stdin:
        try:
            request = json.loads(line)
            response, kokoro = handle_request(request, kokoro)
        except json.JSONDecodeError:
            response = {"error": "Invalid Kokoro worker request"}
        except Exception as error:
            LOGGER.error(
                "Local Kokoro TTS request failed: %s",
                type(error).__name__,
            )
            response = {"error": "Local Kokoro TTS synthesis failed"}
        sys.stdout.write(json.dumps(response, separators=(",", ":")) + "\n")
        sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
