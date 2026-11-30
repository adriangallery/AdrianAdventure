#!/usr/bin/env python3
"""F8.2: mayúsculas acentuadas (Á É Í Ó Ú Ü) para el build Funtico.

Press Start 2P dibuja estas letras dentro de la celda de 8x8, aplastando la mayúscula a altura de minúscula («CóMO»).
Esto genera una fuente de 6 glifos con la mayúscula sin tocar (la de A/E/I/O/U de la propia fuente) y la tilde o la
diéresis encima de la celda (1 píxel de aire + 2 de tilde). src/funtico/i18n/index.ts la registra con FontFace como
familia «Press Start 2P» y unicode-range de esas 6 letras: solo en el build Funtico (el juego normal no la ve).

  python3 -m venv /var/tmp/ft && /var/tmp/ft/bin/pip install fonttools brotli
  /var/tmp/ft/bin/python -I scripts/funtico/caps-font.py assets/fonts/PressStart2P-Regular.ttf \
      src/funtico/i18n/fonts/PressStart2P-caps.woff2
"""
import sys
from fontTools.ttLib import TTFont
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.subset import Subsetter, Options

P = 125  # 1 píxel en unidades (em 1000, celda de 8)
TOP = 1000  # techo de la mayúscula

src, out = sys.argv[1], sys.argv[2]
f = TTFont(src)
cmap = f.getBestCmap()
glyf = f['glyf']
hmtx = f['hmtx']


def px(pen, col, row):
    """Píxel en la columna `col` y la fila `row` por encima del techo (row 1 = primera fila, tras 1 de aire)."""
    x0, y0 = col * P, TOP + row * P
    pen.moveTo((x0, y0)); pen.lineTo((x0, y0 + P)); pen.lineTo((x0 + P, y0 + P)); pen.lineTo((x0 + P, y0)); pen.closePath()


ACUTE = [(3, 1), (4, 2)]
UMLAUT = [(1, 1), (5, 1)]
PLAN = {'Á': ('A', ACUTE), 'É': ('E', ACUTE), 'Í': ('I', ACUTE), 'Ó': ('O', ACUTE), 'Ú': ('U', ACUTE), 'Ü': ('U', UMLAUT)}
for ch, (base, marks) in PLAN.items():
    pen = TTGlyphPen(glyf)
    glyf[cmap[ord(base)]].draw(pen, glyf)
    for col, row in marks:
        px(pen, col, row)
    name = cmap[ord(ch)]
    glyf[name] = pen.glyph()
    glyf[name].recalcBounds(glyf)
    hmtx[name] = (hmtx[cmap[ord(base)]][0], glyf[name].xMin)

top = TOP + 3 * P
f['head'].yMax = max(f['head'].yMax, top)
f['OS/2'].usWinAscent = max(f['OS/2'].usWinAscent, top)

opts = Options()
opts.flavor = 'woff2'
opts.layout_features = []
opts.name_IDs = ['*']
opts.notdef_outline = True
sub = Subsetter(opts)
sub.populate(unicodes=[ord(c) for c in PLAN])
sub.subset(f)
f.flavor = 'woff2'
f.save(out)
print(f'{out}: {", ".join(PLAN)}')
