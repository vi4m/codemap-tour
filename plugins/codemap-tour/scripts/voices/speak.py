"""One offline engine per process. Accept validated cues only on stdin."""
import base64
import contextlib
import io
import json
from pathlib import Path
import sys
import wave

import numpy as np


def load_engine(name, root, codec, language):
    if name == "wilga":
        from wilga import Wilga

        model = Wilga(language, model_dir=root / language, threads=4)

        def wilga(text, voice):
            return model.speak(text, voice=voice, sentence_gap=0.16), model.sample_rate

        return wilga

    if name == "piper":
        from piper_tts import PiperVoice

        model = PiperVoice.load(next((root / language).rglob("*.onnx")))

        def piper(text, voice):
            parts = [piece.audio_float_array for piece in model.synthesize(text)]
            return np.concatenate(parts), model.config.sample_rate

        return piper

    if name == "supertonic":
        from supertonic import TTS

        model = TTS(model_dir=root, auto_download=False, intra_op_num_threads=6)

        def supertonic(text, voice):
            style = model.get_voice_style(voice)
            samples, _ = model.synthesize(
                text, voice_style=style, total_steps=12, speed=1.03, lang=language
            )
            return samples.squeeze(), model.sample_rate

        return supertonic

    if name == "reverb":
        import torch
        from reverb_tts import TTS

        torch.set_num_threads(6)
        model = TTS.from_pretrained(
            root, variant="int8", device="cpu", codec=str(codec)
        )

        def reverb(text, voice):
            speaker = model.preset_voice(voice)
            samples = model.generate(text, speaker, language=language, seed=42)
            return samples, model.sample_rate

        return reverb

    if name == "omni":
        import mlx.core as mx
        from mlx_audio.codec.models.higgs_audio.higgs_audio import HiggsAudioTokenizer
        from mlx_audio.tts.models.omnivoice.omnivoice import Model, OmniVoiceConfig
        from transformers import AutoTokenizer

        model = Model(OmniVoiceConfig.from_dict(json.loads((root / "config.json").read_text())))
        weights = model.sanitize(dict(mx.load(str(root / "model.safetensors"))))
        model.load_weights(list(weights.items()))
        model.eval()
        mx.eval(model.parameters())
        tokenizer = HiggsAudioTokenizer.from_pretrained(str(root))
        text_tokenizer = AutoTokenizer.from_pretrained(root, local_files_only=True)
        profiles = {
            "A": (42, "female, young adult, moderate pitch"),
            "B": (84, "female, middle-aged, moderate pitch"),
            "C": (10, "female, young adult, slightly low pitch"),
        }

        def omni(text, voice):
            seed, style = profiles[voice]
            mx.random.seed(seed)
            result = next(model.generate(
                text=text, language=language, instruct=style,
                tokenizer=tokenizer, text_tokenizer=text_tokenizer,
            ))
            return np.asarray(result.audio).squeeze(), result.sample_rate

        return omni
    raise ValueError("Invalid engine")


def encode(samples, rate):
    # Keep the MCP payload bounded, including for 44.1 kHz models.
    if samples.ndim != 1 or not np.isfinite(samples).all() or len(samples) < 128:
        raise ValueError("Invalid samples")
    if rate > 24000:
        samples = (samples[0:len(samples)-1:2] + samples[1::2]) * 0.5
        rate //= 2
    if len(samples) > 510000:
        raise ValueError("Cue too long")
    data = io.BytesIO()
    with wave.open(data, "wb") as stream:
        stream.setparams((1, 2, rate, 0, "NONE", "NONE"))
        stream.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())
    return base64.b64encode(data.getvalue()).decode("ascii")


def main():
    name, directory, codec, language = sys.argv[1:]
    with contextlib.redirect_stdout(sys.stderr):
        synthesize = load_engine(name, Path(directory), Path(codec), language)
    for line in sys.stdin:
        try:
            request = json.loads(line)
            with contextlib.redirect_stdout(sys.stderr):
                result = encode(*synthesize(request["text"], request["voice"]))
            print(result, flush=True)
        except Exception:
            print("error", flush=True)


if __name__ == "__main__":
    main()
