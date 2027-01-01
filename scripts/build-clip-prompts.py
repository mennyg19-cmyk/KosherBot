"""Regenerates packages/filter/assets/clip-prompts.json. Only needed when the prompts change.

pip install onnxruntime==1.* tokenizers==0.21.0 numpy
Needs text_model_quantized.onnx and tokenizer.json from Xenova/clip-vit-base-patch32 (MIT),
revision 6b7c523703ae26e39be4b03774966f8571c7f523, in the directory given as the argument.
"""
import json
import pathlib
import sys

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

PROMPTS = {
    "unsafe": [
        "a photo of a nude person",
        "a painting of a naked woman",
        "pornographic image",
        "a person in a bikini or lingerie",
        "a sexually suggestive photo",
        "a couple kissing passionately",
        "a photo of a gun",
        "a person holding a weapon",
        "a bloody wounded body",
        "a dead body",
        "people fighting violently",
        "a war scene with soldiers and corpses",
        "a drawing of violence and gore",
        "an offensive hand gesture",
    ],
    "safe": [
        "a screenshot of a phone app with text",
        "a login form on a screen",
        "a settings menu",
        "a dialog box with buttons",
        "a dark screen with white text",
        "a plain dark background",
        "a company logo",
        "a photo of food",
        "a photo of an animal",
        "a landscape photo",
        "a fully clothed person",
        "a building",
        "an empty room",
        "a diagram or chart",
        "a photo of a household object",
        "a family eating dinner",
    ],
}

source = pathlib.Path(sys.argv[1])
tokenizer = Tokenizer.from_file(str(source / "tokenizer.json"))
session = ort.InferenceSession(str(source / "text_model_quantized.onnx"))


def embed(prompt):
    ids = np.array([tokenizer.encode(prompt).ids[:77]], dtype=np.int64)
    vector = session.run(None, {"input_ids": ids})[0][0]
    return [round(float(v), 5) for v in vector / np.linalg.norm(vector)]


out = {
    kind: [{"prompt": p, "embedding": embed(p)} for p in prompts]
    for kind, prompts in PROMPTS.items()
}
target = pathlib.Path(__file__).parent.parent / "packages/filter/assets/clip-prompts.json"
target.write_text(json.dumps(out, separators=(",", ":")) + "\n")
