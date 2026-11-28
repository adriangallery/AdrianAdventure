#!/usr/bin/env python3
"""Generador de la página del juego para Funtico (F6.2).

Key art con logo (1920x1080, lo importante dentro del cuadrado central 1080x1080
de GAME_KEY_ART_with_LOGO.psd, x 420-1500) + versión 1080x1080, logo PNG con
transparencia (logotipo, marca, horizontal, cuadrada y vertical) y diapositivas
How to play 1920x1080 con los MISMOS textos que src/funtico/lobby/HowToPlayScene.ts.

Solo arte del juego (fondos de escena y sprites) y su fuente (Press Start 2P),
escalado por vecino más próximo. Sin IA.

Uso:
  python3 -I scripts/funtico/assets/pagina_juego.py --repo . \
      --salida entrega-funtico [--solo patron]
"""
import argparse
import fnmatch
import math
import os
import re
import sys

from PIL import Image, ImageChops, ImageDraw, ImageFont

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import portadas_compete as pc  # noqa: E402  (carga de escenas/sprites, vecino, utilidades píxel)

BG = (6, 6, 12)
PANEL = (18, 17, 31)
BORDER = (74, 66, 128)
YELLOW = (248, 232, 72)
YELLOW_D = (200, 160, 40)
YELLOW_DD = (130, 90, 30)
LILAC = (184, 168, 240)
LILAC_D = (128, 120, 176)
LILAC_DD = (74, 66, 128)
WHITE = (232, 228, 248)
DOT_OFF = (92, 88, 122)

KW, KH = 1920, 1080
SQ0, SQ1 = 420, 1500        # cuadrado central de la PSD (capa 1083x1083 en x=418)

R = pc.R


def fuente(px):
    return ImageFont.truetype(os.path.join(R['repo'], 'assets/fonts/PressStart2P-Regular.ttf'), px)


def texto_bin(s, px=8, col=(255, 255, 255)):
    """Texto en Press Start 2P a su rejilla nativa (8 px), sin antialias."""
    f = fuente(px)
    bb = f.getbbox(s)
    im = Image.new('L', (bb[2] + 2, bb[3] + 2), 0)
    ImageDraw.Draw(im).text((0, 0), s, font=f, fill=255)
    im = im.point(lambda v: 255 if v > 127 else 0)
    return im.crop(im.getbbox())


def letras(s, arriba, abajo, px=8):
    """Glifos en dos tonos por filas (cara clara arriba, sombra abajo), RGBA."""
    m = texto_bin(s, px)
    out = Image.new('RGBA', m.size, (0, 0, 0, 0))
    h = m.height
    capa = Image.new('RGBA', m.size)
    d = ImageDraw.Draw(capa)
    corte = math.ceil(h * 0.55)
    d.rectangle((0, 0, m.width, corte - 1), fill=arriba + (255,))
    d.rectangle((0, corte, m.width, h), fill=abajo + (255,))
    out.paste(capa, (0, 0), m)
    return out


def con_borde(im, col=BG, sombra=LILAC_DD, grosor=1, caida=2):
    """Contorno de `grosor` px + sombra dura (el contorno caído `caida` px), en rejilla baja."""
    g = grosor
    W_, H_ = im.width + 2 * g, im.height + 2 * g + caida
    a = Image.new('L', (W_, H_), 0)
    a.paste(im.split()[3], (g, g))
    ol = Image.new('L', (W_, H_), 0)
    for dx in range(-g, g + 1):
        for dy in range(-g, g + 1):
            t = Image.new('L', (W_, H_), 0)
            t.paste(a, (dx, dy))
            ol = ImageChops.lighter(ol, t)
    # huecos interiores (ojos de las letras): ahí no cae sombra
    inv = Image.new('L', (W_ + 2, H_ + 2), 0)
    inv.paste(ImageChops.invert(ol), (1, 1))
    ImageDraw.floodfill(inv, (0, 0), 128)
    huecos = inv.crop((1, 1, W_ + 1, H_ + 1)).point(lambda v: 255 if v == 255 else 0)
    out = Image.new('RGBA', (W_, H_), (0, 0, 0, 0))
    for k in range(caida, 0, -1):
        sh = Image.new('L', (W_, H_), 0)
        sh.paste(ol, (0, k))
        sh = ImageChops.subtract(sh, huecos)
        out.paste(Image.new('RGBA', (W_, H_), (sombra if k == caida else col) + (255,)), (0, 0), sh)
    out.paste(Image.new('RGBA', (W_, H_), col + (255,)), (0, 0), ol)
    capa = Image.new('RGBA', (W_, H_), (0, 0, 0, 0))
    capa.paste(im, (g, g))
    out.alpha_composite(capa)
    return out


# ---------------------------------------------------------------- logos
# Logo elegido (Adrián, 28-nov): C. Las propuestas A y B y la hoja varios/logos-elegir.png solo salen con --propuestas.
#   A  ZERO (dos tonos, x2) + adventure, Press Start 2P a su rejilla de 8 px, contorno #06060c y sombra lila.
#   B  ZERO / ADVENTURE en mayúsculas, dos líneas justificadas, doble contorno píxel (#06060c + lila).
#   C  El rótulo de assets/ui/intro.png («ZERO ADVENTURES» sin la S), pixelado a rejilla de 6 px y pasado a la paleta.
# Cada una en horizontal (una línea o el rótulo tal cual), vertical (apilada, ajustada) y cuadrada (la vertical
# centrada en un cuadrado; la vertical, en un lienzo 3:4). Todo en baja resolución y escalado por enteros (vecino).

def escala(im, k):
    return im.resize((im.width * k, im.height * k), Image.NEAREST)


def lienzo_logo(lo_img, k, margen=2):
    big = escala(lo_img, k)
    m = margen * k
    out = Image.new('RGBA', (big.width + 2 * m, big.height + 2 * m), (0, 0, 0, 0))
    out.alpha_composite(big, (m, m))
    return out


def a_zero():
    return escala(letras('ZERO', YELLOW, YELLOW_D), 2)


def a_horizontal():
    zero, adv = a_zero(), letras('adventure', LILAC, LILAC_D)
    im = Image.new('RGBA', (zero.width + 2 + adv.width, zero.height), (0, 0, 0, 0))
    im.alpha_composite(zero, (0, 0))
    im.alpha_composite(adv, (zero.width + 2, zero.height - adv.height))
    return con_borde(im)


def a_vertical():
    zero, adv = a_zero(), letras('adventure', LILAC, LILAC_D)
    w = max(zero.width, adv.width)
    im = Image.new('RGBA', (w, zero.height + 3 + adv.height), (0, 0, 0, 0))
    im.alpha_composite(zero, ((w - zero.width) // 2, 0))
    im.alpha_composite(adv, ((w - adv.width) // 2, zero.height + 3))
    return con_borde(im)


def b_contorno(im):
    """Doble contorno píxel: #06060c pegado a la letra y lila por fuera, más un filete oscuro final."""
    im = con_borde(im, col=BG, caida=0)
    im = con_borde(im, col=LILAC_DD, caida=0)
    return con_borde(im, col=BG, sombra=BG, caida=1)


def b_lineas():
    zero = escala(letras('ZERO', YELLOW, YELLOW_D), 2)
    adv = letras('ADVENTURE', WHITE, LILAC)
    return zero, adv


def b_vertical():
    zero, adv = b_lineas()
    w = max(zero.width, adv.width)
    adv_x = (w - adv.width) // 2
    im = Image.new('RGBA', (w, zero.height + 2 + adv.height), (0, 0, 0, 0))
    im.alpha_composite(zero, ((w - zero.width) // 2, 0))
    im.alpha_composite(adv, (adv_x, zero.height + 2))
    return b_contorno(im)


def b_horizontal():
    zero = letras('ZERO', YELLOW, YELLOW_D)
    adv = letras('ADVENTURE', WHITE, LILAC)
    im = Image.new('RGBA', (zero.width + 6 + adv.width, zero.height), (0, 0, 0, 0))
    im.alpha_composite(zero, (0, 0))
    im.alpha_composite(adv, (zero.width + 6, 0))
    return b_contorno(im)


C_CROP = (560, 260, 2340, 1100)   # rótulo de intro.png (3268x1741)
C_REJ = 6                          # rejilla del pixelado (px del original por píxel)
C_SIN_S = 250                      # columna (en rejilla) a partir de la que empieza la S de «ADVENTURES»


def c_rotulo():
    import numpy as np
    im = Image.open(os.path.join(R['repo'], 'assets/ui/intro.png')).convert('RGB').crop(C_CROP)
    a = np.asarray(im).astype(int)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    k = C_REJ
    h, w = a.shape[0] // k, a.shape[1] // k

    def red(m):
        return m[:h * k, :w * k].reshape(h, k, w, k).mean(axis=(1, 3)) > 0.5

    letra = red((r > 140) & (b < 120))       # amarillo y rojo del rótulo; el cielo y los personajes quedan fuera
    cara = red(g > 140)                       # amarillo = cara; rojo = sombra
    out = np.zeros((h, w, 4), np.uint8)
    out[letra & cara] = YELLOW + (255,)
    out[letra & ~cara] = LILAC_D + (255,)
    # fuera la S (el título es ZEROadventure): se borran las manchas de cara amarilla que empiezan a la derecha de
    # C_SIN_S, y la sombra que queda a su derecha y por debajo de la E
    from scipy import ndimage
    lab, n = ndimage.label(letra & cara)
    for i in range(1, n + 1):
        cols = np.where((lab == i).any(axis=0))[0]
        if cols.min() >= C_SIN_S:
            out[lab == i] = 0
    resto = letra & ~cara
    lab2, n2 = ndimage.label(resto)
    cara_viva = out[..., 0] == YELLOW[0]
    for i in range(1, n2 + 1):
        m = lab2 == i
        cols = np.where(m.any(axis=0))[0]
        if cols.min() >= C_SIN_S - 4 and not ndimage.binary_dilation(m).__and__(cara_viva).any():
            out[m] = 0
    img = Image.fromarray(out, 'RGBA')
    return con_borde(img.crop(img.getbbox()), caida=0)


def c_horizontal():
    return c_rotulo()


LOGO_VAR = {
    'A': (a_horizontal, a_vertical, 10),
    'B': (b_horizontal, b_vertical, 10),
    'C': (c_horizontal, c_horizontal, 5),
}


def cuadrar(im, ratio=1.0):
    """Centra en un lienzo transparente de ancho/alto = ratio (1 = cuadrado, 0.75 = vertical 3:4)."""
    w, h = im.size
    if w / h > ratio:
        W_, H_ = w, round(w / ratio)
    else:
        W_, H_ = round(h * ratio), h
    out = Image.new('RGBA', (W_, H_), (0, 0, 0, 0))
    out.alpha_composite(im, ((W_ - w) // 2, (H_ - h) // 2))
    return out


def logo_png(var, forma):
    hz, vt, k = LOGO_VAR[var]
    if forma == 'horizontal':
        return lienzo_logo(hz(), k)
    if var == 'C':   # el rótulo no se puede apilar: se centra en el lienzo
        base = lienzo_logo(hz(), k)
        return cuadrar(base, 1.0 if forma == 'cuadrado' else 0.75)
    base = lienzo_logo(vt(), k + 4)
    return cuadrar(base, 1.0 if forma == 'cuadrado' else 0.75)


LOGO_ELEGIDO = 'C'


def logos(variantes):
    return {f'logo-{v}-{f}': (lambda v=v, f=f: logo_png(v, f)) for v in variantes for f in ('horizontal', 'cuadrado', 'vertical')}


def logo_keyart(var):
    """Logo del key art en baja resolución (se escala por enteros al pegarlo)."""
    hz, vt, _ = LOGO_VAR[var]
    return hz() if var == 'C' else vt()


# ---------------------------------------------------------------- key art
# Fondo: `outside` (la casa al atardecer, 3712x1152) a 1:1 desde el maestro, oscurecido por franjas; logo grande en el
# tercio superior del cuadrado central; reparto (sprites del juego x5) sobre una línea de suelo. La versión 1080x1080 es
# el recorte central del 1920x1080: los mismos elementos, todos dentro de x 420-1500.
KEY_X0, KEY_Y0 = 300, 36            # recorte del maestro (la puerta del porche queda en el centro)
SUELO = 1036
# F6.2 (tercera pasada): sin el retrato enmarcado del Dr. Satoshi (solo hay su busto y parecía un cartel pegado). Los
# sprites de cuerpo entero del juego son estos cuatro (el resto de player/ son variantes de Dex): se reparten centrados
# en el cuadrado 1080 central con el mismo hueco entre ellos.
REPARTO = [  # (sprite, k, espejo)
    ('npcs/chad.png', 5, False),
    ('npcs/receptionist.png', 5, False),
    ('player/dex2d/idle_0.png', 5, False),
    ('player/Ape-Idle-1.png', 5, True),
]
HUECO_REPARTO = 80
LOGO_KEY = {'A': 12, 'B': 10, 'C': 4}   # C a x4: a x5 el rótulo tapaba las cabezas del reparto


def banda(c, y0, y1, pasos=(60, 110, 160, 200)):
    """Oscurecido por franjas discretas (de y0 a abajo), sin degradado continuo."""
    n = len(pasos)
    alto = (y1 - y0) / n
    for i, a in enumerate(pasos):
        ya = round(y0 + i * alto)
        yb = round(y0 + (i + 1) * alto) if i < n - 1 else c.height
        c.alpha_composite(Image.new('RGBA', (c.width, yb - ya), BG + (a,)), (0, ya))


def banda_arriba(c, y1, pasos=(200, 150, 100, 50)):
    n = len(pasos)
    alto = y1 / n
    for i, a in enumerate(pasos):
        ya, yb = round(i * alto), round((i + 1) * alto)
        c.alpha_composite(Image.new('RGBA', (c.width, yb - ya), BG + (a,)), (0, ya))


def sombra_pie(c, x, pie, ancho, k=5):
    n = max(4, ancho // k)
    m = Image.new('RGBA', (n, 4), (0, 0, 0, 0))
    ImageDraw.Draw(m).ellipse((0, 0, n - 1, 3), fill=BG + (150,))
    m = escala(m, k)
    c.alpha_composite(m, (int(x - m.width / 2), int(pie - m.height / 2)))


def keyart_1920(logo=LOGO_ELEGIDO):
    c = pc.scene('outside').crop((KEY_X0, KEY_Y0, KEY_X0 + KW, KEY_Y0 + KH)).convert('RGBA')
    c.alpha_composite(Image.new('RGBA', c.size, BG + (70,)))           # oscurecido general, lo justo
    banda_arriba(c, 420, pasos=(150, 110, 70, 30))                     # el logo se lee sobre el cielo
    banda(c, 760, KH, pasos=(40, 90, 140, 180))                        # el reparto sobre suelo oscuro
    cx = KW // 2
    ims = [pc.sprite(rel, k, flip) for rel, k, flip in REPARTO]
    x = cx - (sum(im.width for im in ims) + HUECO_REPARTO * (len(ims) - 1)) // 2
    assert x >= SQ0, 'el reparto se sale del cuadrado 1080 central'
    for im in ims:
        sombra_pie(c, x + im.width // 2, SUELO, int(im.width * 1.1))
        c.alpha_composite(im, (x, SUELO - im.height))
        x += im.width + HUECO_REPARTO
    lg = escala(logo_keyart(logo), LOGO_KEY[logo])
    c.alpha_composite(lg, (cx - lg.width // 2, max(24, (360 - lg.height) // 2 + 20)))
    return c


def keyart_1080(logo=LOGO_ELEGIDO):
    return keyart_1920(logo).crop((SQ0, 0, SQ1, KH))


# ---------------------------------------------------------------- how to play
def pasos_howto():
    """Lee los textos de HowToPlayScene.ts (fuente única: los del juego)."""
    src = open(os.path.join(R['repo'], 'src/funtico/lobby/HowToPlayScene.ts')).read()
    out = {}
    for modo in ('triage', 'campaign'):
        bloque = re.search(modo + r": \[(.*?)\],", src, re.S).group(1)
        out[modo] = re.findall(r"\{ art: '(\w+)', title: '([^']*)', body: '([^']*)' \}", bloque)
    arte = dict(re.findall(r"(\w+): \{ key: '[^']+', url: 'assets/scenes/(\w+)/",
                           open(os.path.join(R['repo'], 'src/funtico/lobby/widgets.ts')).read()))
    return out, arte


# encuadre del arte de cada paso (x0, y0 en el fondo 3712x1152)
ENCUADRE = {'lobby': 700, 'server_room': 900, 'recovery_pool': 900, 'clinic_interior': 840,
            'treatment_room': 900, 'upstairs': 900}


def texto_col(s, px, col):
    m = texto_bin(s, px)
    im = Image.new('RGBA', m.size, (0, 0, 0, 0))
    im.paste(Image.new('RGBA', m.size, col + (255,)), (0, 0), m)
    return im


def envolver(s, px, ancho):
    f = fuente(px)
    lineas, cur = [], ''
    for p in s.split(' '):
        t = (cur + ' ' + p).strip()
        if f.getlength(t) <= ancho:
            cur = t
        else:
            lineas.append(cur)
            cur = p
    lineas.append(cur)
    return lineas


def howto(modo, i):
    """Arte arriba (≥ 50 % del alto, la escena de widgets.ts a 1:1) y texto del juego grande abajo (cuerpo 44 px)."""
    pasos, arte = pasos_howto()
    art, titulo, cuerpo = pasos[modo][i]
    esc = arte[art]
    c = Image.new('RGBA', (KW, KH), BG + (255,))
    d = ImageDraw.Draw(c)
    sub = texto_col(f'HOW TO PLAY  {modo.upper()}  {i + 1}/3', 24, LILAC)
    c.alpha_composite(sub, (60, 28))
    for k in range(3):
        x = KW - 60 - (3 - k) * 36
        d.rectangle((x, 30, x + 20, 50), fill=YELLOW if k == i else DOT_OFF)
    ax0, ay0, ax1, ay1 = 60, 76, KW - 60, 676          # 600 px de arte = 56 % del alto
    d.rectangle((ax0 - 6, ay0 - 6, ax1 + 6, ay1 + 6), fill=BORDER)
    im = pc.scene(esc)
    sx = ENCUADRE.get(esc, 900)
    aw, ah = ax1 - ax0, ay1 - ay0
    sy = (im.height - ah) // 2
    c.paste(im.crop((sx, sy, sx + aw, sy + ah)), (ax0, ay0))
    tx0, ty0, tx1, ty1 = 60, 712, KW - 60, KH - 36
    d.rectangle((tx0 - 6, ty0 - 6, tx1 + 6, ty1 + 6), fill=BORDER)
    d.rectangle((tx0 - 2, ty0 - 2, tx1 + 2, ty1 + 2), fill=PANEL)
    t = texto_col(titulo, 56, YELLOW)
    lineas = envolver(cuerpo, 44, tx1 - tx0 - 96)
    alto = t.height + 40 + len(lineas) * 44 + (len(lineas) - 1) * 24
    y = ty0 + (ty1 - ty0 - alto) // 2
    c.alpha_composite(t, (tx0 + 48, y))
    y += t.height + 40
    for ln in lineas:
        lt = texto_col(ln, 44, WHITE)
        c.alpha_composite(lt, (tx0 + 48, y))
        y += 44 + 24
    assert y - 24 <= ty1 - 20, f'texto desborda en {modo} {i + 1}'
    return c


HOWTO = {f'howto-{m}-{i + 1}': (lambda m=m, i=i: howto(m, i)) for m in ('triage', 'campaign') for i in range(3)}

DESCRIPCION = {
    'keyart-1920x1080': ('pagina', 'Key art con logo: la casa al atardecer (outside), logo grande y el reparto; todo dentro del 1080x1080 central'),
    'keyart-1080x1080': ('pagina', 'Key art con logo, recorte central del 1920x1080'),
}
_LOGO_TXT = {'A': 'A: ZERO + adventure, fuente del juego en dos tonos', 'B': 'B: ZERO / ADVENTURE con doble contorno pixel',
             'C': 'C: rotulo de intro.png pixelado (sin la S)'}
for _v in 'ABC':
    for _f in ('horizontal', 'cuadrado', 'vertical'):
        DESCRIPCION[f'logo-{_v}-{_f}'] = ('varios', f'Logo {_LOGO_TXT[_v]}, {_f}, PNG transparente')
for _m in ('triage', 'campaign'):
    for _i in range(3):
        DESCRIPCION[f'howto-{_m}-{_i + 1}'] = ('pagina', f'How to play {_m.capitalize()} paso {_i + 1}/3 (texto igual que HowToPlayScene.ts)')


def todo(logo=LOGO_ELEGIDO, propuestas=False):
    t = {'keyart-1920x1080': lambda: keyart_1920(logo), 'keyart-1080x1080': lambda: keyart_1080(logo)}
    t.update(logos('ABC' if propuestas else logo))
    t.update(HOWTO)
    return t


def logos_elegir(salida, destino):
    """Hoja para elegir logo: cada variante en sus tres formas, sobre el fondo del juego y sobre el key art."""
    f_lab = ImageFont.load_default(size=26)
    W_, fila, pad = 2400, 520, 24
    h = Image.new('RGB', (W_, 80 + 3 * (fila + pad)), BG)
    d = ImageDraw.Draw(h)
    d.text((pad, 24), 'ZEROadventure - logo: elegir A, B o C (horizontal / cuadrado / vertical / sobre el key art)',
           fill=YELLOW, font=ImageFont.load_default(size=30))
    fondo_ka = pc.scene('outside').crop((KEY_X0 + 600, 200, KEY_X0 + 600 + 960, 200 + 540)).convert('RGBA')
    fondo_ka.alpha_composite(Image.new('RGBA', fondo_ka.size, BG + (90,)))
    cols = [(pad, 760), (pad * 2 + 760, 460), (pad * 3 + 1220, 340), (pad * 4 + 1560, W_ - pad * 5 - 1560)]
    for r, v in enumerate('ABC'):
        y = 80 + r * (fila + pad)
        for j, f in enumerate(('horizontal', 'cuadrado', 'vertical', 'keyart')):
            x, w = cols[j]
            hh = fila - 40
            if f == 'keyart':
                caja = fondo_ka.copy()
                lg = Image.open(os.path.join(salida, 'varios', f'logo-{v}-cuadrado.png')).convert('RGBA')
            else:
                caja = Image.new('RGBA', (w, hh), PANEL + (255,))
                lg = Image.open(os.path.join(salida, 'varios', f'logo-{v}-{f}.png')).convert('RGBA')
            caja = caja.resize((w, hh), Image.NEAREST) if f == 'keyart' else caja
            s = min((w - 20) / lg.width, (hh - 20) / lg.height)
            lg = lg.resize((max(1, round(lg.width * s)), max(1, round(lg.height * s))), Image.NEAREST)
            caja.alpha_composite(lg, ((w - lg.width) // 2, (hh - lg.height) // 2))
            h.paste(caja.convert('RGB'), (x, y))
            d.text((x, y + hh + 6), f'{v} {f}', fill=WHITE, font=f_lab)
    h.save(destino)


def hoja(salida, archivos, destino, ancho=3000, cols=4):
    """Hoja de contacto (revisión, no se sube). Leyendas solo ASCII."""
    f_lab = ImageFont.load_default(size=22)
    tw = (ancho - (cols + 1) * 16) // cols
    th = round(tw * 9 / 16)
    lab = 36
    filas = math.ceil(len(archivos) / cols)
    h = Image.new('RGB', (ancho, 70 + filas * (th + lab + 16) + 16), BG)
    d = ImageDraw.Draw(h)
    d.text((16, 20), 'ZEROadventure - pagina del juego Funtico (F6.2)', fill=YELLOW, font=ImageFont.load_default(size=28))
    for i, rel in enumerate(archivos):
        im = Image.open(os.path.join(salida, rel)).convert('RGBA')
        # fondo a cuadros para ver la transparencia de los logos
        fondo = Image.new('RGBA', im.size, (40, 38, 60, 255))
        fd = ImageDraw.Draw(fondo)
        q = max(8, im.width // 40)
        for yy in range(0, im.height, q):
            for xx in range((yy // q) % 2 * q, im.width, 2 * q):
                fd.rectangle((xx, yy, xx + q - 1, yy + q - 1), fill=(60, 56, 88, 255))
        fondo.alpha_composite(im)
        s = min(tw / im.width, th / im.height)
        mini = fondo.convert('RGB').resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.LANCZOS)
        x = 16 + (i % cols) * (tw + 16)
        y = 70 + (i // cols) * (th + lab + 16)
        d.rectangle((x, y, x + tw - 1, y + th - 1), fill=PANEL)
        h.paste(mini, (x + (tw - mini.width) // 2, y + (th - mini.height) // 2))
        d.text((x + 2, y + th + 8), f'{rel}  {im.width}x{im.height}', fill=WHITE, font=f_lab)
    h.save(destino)


CAPTURAS = {
    '01-lobby.png': 'Lobby: tarjetas TRIAGE y CAMPAIGN, PLAY, How to play, Hall of Fame',
    '02-triage-sample.png': 'Triage, estacion SAMPLE 1/9 (FIND THIS SAMPLE), reloj 2:59',
    '03-triage-relapse.png': 'Triage, RELAPSE 7/9 con racha x1.77 (Chad en recovery_pool, elegir la respuesta)',
    '04-campaign-dialogo.png': 'Campaign, caso 2 en el lobby de la clinica: Penny habla (linea entera), verbos e inventario',
    '05-campaign-mapa.png': 'Campaign, mapa CASE FILES con los 5 expedientes (progreso sembrado: 3, 3, 2, 2 y 1 estrellas)',
    '06-campaign-resultado.png': 'Campaign, resultado del caso 1 con 3 estrellas (ruta de QA sin pistas)',
    '07-hall-of-fame.png': 'Hall of Fame (GLOBAL) del modo simulado',
}

# About this game (ingles). Cifras comprobadas contra el codigo: 5 casos jugables (`PLAYABLE_CASES` en
# src/funtico/campaign/progress.ts), epilogo dentro del 5, estrellas 1-3 por caso (`stars.ts`), desbloqueos a 3 y 5
# estrellas (`UNLOCKS`), Triage de 180 s y 9 estaciones (`docs/funtico/VERIFIER.md`), SAMPLE / SYMPTOM / RELAPSE y
# racha (`HowToPlayScene.ts`). Sin $ZERO, NFT ni web3.
ABOUT = '''# About this game

ZEROadventure is a pixel-art point-and-click adventure in the old SCUMM style. You play Dex. It starts outside a house at sunset where someone left in a hurry, and the trail leads to Patient Zero, a rehab clinic where Penny runs the front desk, Chad floats in the recovery pool and Dr. Satoshi walks the halls. Tap anything in the scene, pick a verb (look, use, talk, take) and use your items on the world. Campaign is the whole story, and all of it is playable: five case files, with the epilogue at the end of case 5. Each case opens when you close the one before. You get one to three stars per case, 15 in total. Finishing earns one. Keeping hints to a nudge in the right direction earns two. Solving it with no hints under the par time earns three. Stars unlock extras: an ape costume at 3 and a new theme for Dex's phone at 5.

Triage is the arcade mode: one 180-second shift and nine stations. On SAMPLE and SYMPTOM rounds you read the card and tap the right spot in the room, dragging to look around. On RELAPSE rounds a patient is back and you pick the right cure from the options. Correct answers in a row raise your multiplier, and your best scores go to the Hall of Fame.
'''


def media(p):
    """(ancho, alto, duracion en s) de un MP4 con ffprobe, o None."""
    import json
    import subprocess
    try:
        o = json.loads(subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
                                       'stream=width,height:format=duration', '-of', 'json', p],
                                      capture_output=True, text=True, check=True).stdout)
        return o['streams'][0]['width'], o['streams'][0]['height'], float(o['format']['duration'])
    except Exception:
        return None


VIDEOS = {
    'demo-funtico.mp4': 'Video de demo (F4.1): Triage en vertical y Campaign (mapa, capitulo 1 jugado, destellos de 2 a 5)',
    'reel-10s.mp4': 'Reel de 10 s para la ficha de funtico.com (1920x1080, sale del video de demo)',
}


def indice(salida, nombres, logo):
    L = ['# Entrega Funtico - pagina del juego (F6.2 + F4.1)', '',
         'Generado por `scripts/funtico/assets/pagina_juego.py` (Pillow, sin IA; solo arte y fuente del juego). '
         f'Key art con el logo {logo} (el elegido). Hoja de contacto: `pagina/contacto-pagina.png`.', '',
         '| Archivo | Tamano | Que es |', '|---|---|---|']
    for n in nombres:
        sub, txt = DESCRIPCION[n]
        im = Image.open(os.path.join(salida, sub, n + '.png'))
        L.append(f'| `{sub}/{n}.png` | {im.width}x{im.height} | {txt} |')
    if os.path.exists(os.path.join(salida, 'varios', 'logos-elegir.png')):
        L.append('| `varios/logos-elegir.png` | - | Hoja para elegir logo (A, B, C) |')
    cap = os.path.join(salida, 'pagina', 'capturas')
    for f, txt in CAPTURAS.items():
        p = os.path.join(cap, f)
        if os.path.exists(p):
            im = Image.open(p)
            L.append(f'| `pagina/capturas/{f}` | {im.width}x{im.height} | Media gallery: {txt} (build funtico real, CI) |')
        else:
            L.append(f'| `pagina/capturas/{f}` | PENDIENTE | Media gallery: {txt} |')
    L.append('| `pagina/ABOUT.md` | - | About this game (ingles, 2 parrafos; lo escribe este generador) |')
    V = []
    for f, txt in VIDEOS.items():
        m = media(os.path.join(salida, 'varios', f))
        V.append(f'| `varios/{f}` | {m[0]}x{m[1]}, {m[2]:.2f} s | {txt} |' if m else f'| `varios/{f}` | PENDIENTE | {txt} |')
    L += V + ['']
    open(os.path.join(salida, 'pagina', 'INDICE.md'), 'w').write('\n'.join(L))
    W = ['# Entrega Funtico - varios', '', 'Logo PNG (C, el elegido) del generador `scripts/funtico/assets/pagina_juego.py`; '
         'video y reel de `scripts/funtico/demo-video.sh` (F4.1).', '', '| Archivo | Tamano | Que es |', '|---|---|---|']
    for n in nombres:
        if DESCRIPCION[n][0] == 'varios':
            im = Image.open(os.path.join(salida, 'varios', n + '.png'))
            W.append(f'| `{n}.png` | {im.width}x{im.height} | {DESCRIPCION[n][1]} |')
    W += [v.replace('`varios/', '`') for v in V] + ['']
    open(os.path.join(salida, 'varios', 'INDICE.md'), 'w').write('\n'.join(W))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--repo', default='.')
    ap.add_argument('--salida', required=True)
    ap.add_argument('--solo', default='*')
    ap.add_argument('--logo', default=LOGO_ELEGIDO, choices=list('ABC'), help='logo del key art (C, el elegido, por defecto)')
    ap.add_argument('--propuestas', action='store_true', help='saca tambien los logos A y B y la hoja logos-elegir.png')
    a = ap.parse_args()
    R['repo'] = os.path.abspath(a.repo)
    for sub in ('pagina', 'varios'):
        os.makedirs(os.path.join(a.salida, sub), exist_ok=True)
    tareas = todo(a.logo, a.propuestas)
    for nombre, fn in tareas.items():
        if not fnmatch.fnmatch(nombre, a.solo):
            continue
        img = fn()
        dest = os.path.join(a.salida, DESCRIPCION[nombre][0], nombre + '.png')
        if not nombre.startswith('logo-'):
            img = img.convert('RGB')
        img.save(dest)
        print(dest, img.size)
    if a.solo == '*':
        open(os.path.join(a.salida, 'pagina', 'ABOUT.md'), 'w').write(ABOUT)
        if a.propuestas:
            logos_elegir(a.salida, os.path.join(a.salida, 'varios', 'logos-elegir.png'))
        rels = [f'pagina/{n}.png' for n in tareas if not n.startswith('logo-')]
        rels += [f'pagina/capturas/{f}' for f in CAPTURAS if os.path.exists(os.path.join(a.salida, 'pagina', 'capturas', f))]
        rels += [f'varios/{n}.png' for n in tareas if n.startswith('logo-')] if not a.propuestas else ['varios/logos-elegir.png']
        hoja(a.salida, rels, os.path.join(a.salida, 'pagina', 'contacto-pagina.png'))
        indice(a.salida, list(tareas), a.logo)
        print('contacto-pagina.png, ABOUT.md, INDICE.md (pagina y varios)')


if __name__ == '__main__':
    main()
