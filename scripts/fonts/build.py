#!/usr/bin/env python3
"""Builds the app's fonts: one file per weight that holds both alphabets.

Latin letters, digits and punctuation come from Lora / Plus Jakarta Sans, untouched,
with their own line height. Hebrew letters are Heebo everywhere, titles too, and a
step lighter there: the founder found the Hebrew serif too dramatic and hard to read
(2026-12-31, "I prefer something calm and quiet"). So a
title looks the same whatever language the app is in, and a Hebrew title in the
English app never falls back to the phone's own font.

    python3 -m venv /tmp/ft && /tmp/ft/bin/pip install fonttools
    /tmp/ft/bin/python scripts/fonts/build.py

All three families are under the SIL Open Font License. It reserves the name "Lora",
so the built files carry our own names inside.
"""
import os, tempfile
from fontTools import subset
from fontTools.merge import Merger
from fontTools.ttLib import TTFont
from fontTools.ttLib.scaleUpem import scale_upem

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(ROOT, "node_modules/@expo-google-fonts")
OUT = os.path.join(ROOT, "assets/fonts")
HEBREW = list(range(0x0591, 0x05F5)) + list(range(0xFB1D, 0xFB50)) + [0x20AA]
FACES = [
    ("SongNookSerif", "Medium", "lora/500Medium/Lora_500Medium", "heebo/400Regular/Heebo_400Regular"),
    # Heebo has no italic: Hebrew notes stay upright.
    ("SongNookSerif", "MediumItalic", "lora/500Medium_Italic/Lora_500Medium_Italic", "heebo/400Regular/Heebo_400Regular"),
    ("SongNookSerif", "SemiBold", "lora/600SemiBold/Lora_600SemiBold", "heebo/400Regular/Heebo_400Regular"),
    ("SongNookSerif", "Bold", "lora/700Bold/Lora_700Bold", "heebo/500Medium/Heebo_500Medium"),
    ("SongNookSans", "Regular", "plus-jakarta-sans/400Regular/PlusJakartaSans_400Regular", "heebo/400Regular/Heebo_400Regular"),
    ("SongNookSans", "Medium", "plus-jakarta-sans/500Medium/PlusJakartaSans_500Medium", "heebo/500Medium/Heebo_500Medium"),
    ("SongNookSans", "SemiBold", "plus-jakarta-sans/600SemiBold/PlusJakartaSans_600SemiBold", "heebo/600SemiBold/Heebo_600SemiBold"),
    ("SongNookSans", "Bold", "plus-jakarta-sans/700Bold/PlusJakartaSans_700Bold", "heebo/700Bold/Heebo_700Bold"),
]
# The Latin font's own line height and box: English text must not move by a pixel.
METRICS = {
    "hhea": ["ascent", "descent", "lineGap"],
    "head": ["xMin", "yMin", "xMax", "yMax", "macStyle"],
    "OS/2": ["sTypoAscender", "sTypoDescender", "sTypoLineGap", "usWinAscent", "usWinDescent",
             "sxHeight", "sCapHeight", "usWeightClass", "fsSelection", "xAvgCharWidth"],
    "post": ["italicAngle", "underlinePosition", "underlineThickness"],
}

def build(family, style, latin_path, hebrew_path, tmp):
    latin_file = os.path.join(SRC, latin_path + ".ttf")
    latin = TTFont(latin_file)
    hebrew = TTFont(os.path.join(SRC, hebrew_path + ".ttf"))
    want = [u for u in HEBREW if u not in latin.getBestCmap()]
    opts = subset.Options(layout_features=["*"], notdef_outline=True, hinting=False, glyph_names=False)
    sub = subset.Subsetter(opts)
    sub.populate(unicodes=want)
    sub.subset(hebrew)
    scale_upem(hebrew, latin["head"].unitsPerEm)
    # Merging reads both files from disk; hints are dropped on both sides alike.
    for tag in ("cvt ", "fpgm", "prep", "gasp", "DSIG", "meta"):
        for font in (hebrew,):
            if tag in font:
                del font[tag]
    heb_file = os.path.join(tmp, "hebrew.ttf")
    hebrew.save(heb_file)
    font = Merger().merge([latin_file, heb_file])
    for table, fields in METRICS.items():
        for field in fields:
            setattr(font[table], field, getattr(latin[table], field))
    full = f"{family}-{style}"
    notice = " ".join(str(f["name"].getDebugName(0)) + "." for f in (latin, TTFont(heb_file)))
    names = {0: "Built from " + notice, 1: f"{family} {style}", 2: "Regular", 3: full, 4: f"{family} {style}", 6: full,
             13: "This Font Software is licensed under the SIL Open Font License, Version 1.1.", 14: "https://openfontlicense.org"}
    font["name"].names = []
    for name_id, text in names.items():
        font["name"].setName(text, name_id, 3, 1, 0x409)
        font["name"].setName(text, name_id, 1, 0, 0)
    font.recalcBBoxes = False
    out = os.path.join(OUT, full + ".ttf")
    font.save(out)
    print(full, os.path.getsize(out) // 1024, "KB")

if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        for face in FACES:
            build(*face, tmp)
