"""The app's Inter: Google's Inter with its open digits (ss01) as the plain digits.

    python open-digits.py 'Inter[opsz,wght].ttf' inter-latin-wght-normal.woff2 inter-open-digits-latin.woff2

Takes Google's Inter (google/fonts, ofl/inter/Inter[opsz,wght].ttf) and cuts it as the Fontsource
file given second (the site's, from the same source): the opsz axis pinned at 14 (the text cut),
that file's characters and OpenType features, Google's hinting tables (gasp, prep) kept. Each glyph
ss01 changes trades its drawing (outline, advance, variations) with its ss01 form, so the plain 3,
4, 6 and 9 (and their tabular, fraction and superscript forms) are the open ones. Kerning and mark
positions move with the drawings; substitutions (cmap, GSUB) stay, so tabular-nums still swaps
in the tabular open digits. ss01 itself isn't kept (the Fontsource file has none), nor are glyph
names, as in that file. Needs fontTools and brotli (pip install fonttools brotli).
"""

import io
import sys

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer


def reload(font):
    font.recalcTimestamp = False  # (head keeps the source's dates: the same bytes on every run)
    b = io.BytesIO()
    font.save(b)
    b.seek(0)
    return TTFont(b, lazy=False)


src, like, out = sys.argv[1:4]
f = reload(instancer.instantiateVariableFont(TTFont(src), {"opsz": 14}))

# ss01's pairs, both ways
gsub = f["GSUB"].table
pairs = {}
for fr in gsub.FeatureList.FeatureRecord:
    if fr.FeatureTag != "ss01":
        continue
    for i in fr.Feature.LookupListIndex:
        lookup = gsub.LookupList.Lookup[i]
        for st in lookup.SubTable:
            if lookup.LookupType == 7:
                st = st.ExtSubTable
            pairs.update(st.mapping)
perm = {**pairs, **{b: a for a, b in pairs.items()}}
P = lambda n: perm.get(n, n)
order = {n: i for i, n in enumerate(f.getGlyphOrder())}

# The drawings trade places (composites keep pointing at the same drawing)
glyf, hmtx, gvar, hvar = f["glyf"], f["hmtx"], f["gvar"], f["HVAR"].table
glyf.glyphs = {n: glyf.glyphs[P(n)] for n in glyf.glyphs}
for g in glyf.glyphs.values():
    if g.isComposite():
        for c in g.components:
            c.glyphName = P(c.glyphName)
hmtx.metrics = {n: hmtx.metrics[P(n)] for n in hmtx.metrics}
gvar.variations = {n: gvar.variations[P(n)] for n in gvar.variations}
for m in (hvar.AdvWidthMap, hvar.LsbMap, hvar.RsbMap):
    if m is not None:
        m.mapping = {n: m.mapping[P(n)] for n in m.mapping}
classes = f["GDEF"].table.GlyphClassDef.classDefs
assert all(classes.get(n) == classes.get(P(n)) for n in perm), "a pair in different glyph classes"

# Kerning and mark positions follow the drawings
for lookup in f["GPOS"].table.LookupList.Lookup:
    for st in lookup.SubTable:
        if lookup.LookupType == 9:
            st = st.ExtSubTable
        kind = getattr(st, "LookupType", lookup.LookupType)
        if kind == 2 and st.Format == 1:
            for ps in st.PairSet:
                for r in ps.PairValueRecord:
                    r.SecondGlyph = P(r.SecondGlyph)
                ps.PairValueRecord.sort(key=lambda r: order[r.SecondGlyph])
            both = sorted(zip(map(P, st.Coverage.glyphs), st.PairSet), key=lambda x: order[x[0]])
            st.Coverage.glyphs = [g for g, _ in both]
            st.PairSet = [s for _, s in both]
        elif kind == 2 and st.Format == 2:
            st.Coverage.glyphs = sorted(map(P, st.Coverage.glyphs), key=order.get)
            for cd in (st.ClassDef1, st.ClassDef2):
                cd.classDefs = {P(n): c for n, c in cd.classDefs.items()}
        elif kind == 4:
            cov, recs = st.BaseCoverage, st.BaseArray.BaseRecord
            both = sorted(zip(map(P, cov.glyphs), recs), key=lambda x: order[x[0]])
            cov.glyphs = [g for g, _ in both]
            st.BaseArray.BaseRecord = [r for _, r in both]
        else:
            named = set()
            for name in ("Coverage", "MarkCoverage", "Mark1Coverage", "Mark2Coverage"):
                cov = getattr(st, name, None)
                if cov is not None:
                    named |= set(cov.glyphs)
            assert not named & set(perm), f"GPOS lookup type {kind} names a swapped glyph"
f = reload(f)

# Cut as the Fontsource file
ref = TTFont(like)
opts = subset.Options()
opts.layout_features = sorted(
    {r.FeatureTag for t in ("GSUB", "GPOS") for r in ref[t].table.FeatureList.FeatureRecord}
)
opts.flavor = "woff2"
opts.name_IDs = ["*"]
opts.name_languages = ["*"]
opts.notdef_outline = True
s = subset.Subsetter(opts)
s.populate(unicodes=sorted(ref.getBestCmap()))
s.subset(f)
f.flavor = "woff2"
f.recalcTimestamp = False
f.save(out)
print(out, len(pairs), "glyphs swapped, features", opts.layout_features)
