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


def marca_lo():
    """Marca: «Z» del juego en una baldosa escalonada amarilla con cruz clínica lila."""
    n = 22
    t = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(t)
    d.rectangle((1, 0, n - 2, n - 1), fill=BG)
    d.rectangle((0, 1, n - 1, n - 2), fill=BG)
    d.rectangle((1, 1, n - 2, n - 2), fill=YELLOW)
    d.rectangle((2, n - 4, n - 3, n - 2), fill=YELLOW_D)
    d.rectangle((3, 3, n - 4, n - 5), fill=BG)
    z = texto_bin('Z')
    zz = Image.new('RGBA', z.size, (0, 0, 0, 0))
    zz.paste(Image.new('RGBA', z.size, YELLOW + (255,)), (0, 0), z)
    t.alpha_composite(zz, (5, 6))
    # cruz clínica en la esquina
    d.rectangle((n - 7, 5, n - 7, 9), fill=LILAC)
    d.rectangle((n - 9, 7, n - 5, 7), fill=LILAC)
    return t


def logotipo_lo():
    zero = letras('ZERO', YELLOW, YELLOW_D)
    adv = letras('adventure', LILAC, LILAC_D)
    im = Image.new('RGBA', (zero.width + 1 + adv.width, max(zero.height, adv.height)), (0, 0, 0, 0))
    im.alpha_composite(zero, (0, 0))
    im.alpha_composite(adv, (zero.width + 1, im.height - adv.height))
    return con_borde(im)


def apilado_lo():
    zero = letras('ZERO', YELLOW, YELLOW_D)
    zero = zero.resize((zero.width * 2, zero.height * 2), Image.NEAREST)
    adv = letras('adventure', LILAC, LILAC_D)
    w = max(zero.width, adv.width)
    im = Image.new('RGBA', (w, zero.height + 3 + adv.height), (0, 0, 0, 0))
    im.alpha_composite(zero, ((w - zero.width) // 2, 0))
    im.alpha_composite(adv, ((w - adv.width) // 2, zero.height + 3))
    return con_borde(im)


def junta(partes, horizontal, hueco=4):
    if horizontal:
        w = sum(p.width for p in partes) + hueco * (len(partes) - 1)
        h = max(p.height for p in partes)
        im = Image.new('RGBA', (w, h), (0, 0, 0, 0))
        x = 0
        for p in partes:
            im.alpha_composite(p, (x, (h - p.height) // 2))
            x += p.width + hueco
    else:
        w = max(p.width for p in partes)
        h = sum(p.height for p in partes) + hueco * (len(partes) - 1)
        im = Image.new('RGBA', (w, h), (0, 0, 0, 0))
        y = 0
        for p in partes:
            im.alpha_composite(p, ((w - p.width) // 2, y))
            y += p.height + hueco
    return im


def escala(im, k):
    return im.resize((im.width * k, im.height * k), Image.NEAREST)


def lienzo_logo(lo_img, k, margen=2):
    big = escala(lo_img, k)
    m = margen * k
    out = Image.new('RGBA', (big.width + 2 * m, big.height + 2 * m), (0, 0, 0, 0))
    out.alpha_composite(big, (m, m))
    return out


LOGOS = {
    'logo-logotipo': lambda: lienzo_logo(logotipo_lo(), 12),
    'logo-marca': lambda: lienzo_logo(marca_lo(), 24),
    'logo-horizontal': lambda: lienzo_logo(junta([marca_lo(), logotipo_lo()], True, 5), 10),
    'logo-cuadrado': lambda: cuadrar(lienzo_logo(junta([marca_lo(), apilado_lo()], False, 5), 10)),
    'logo-vertical': lambda: lienzo_logo(junta([escala(marca_lo(), 2), apilado_lo()], False, 6), 8),
}


def cuadrar(im):
    n = max(im.size)
    out = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    out.alpha_composite(im, ((n - im.width) // 2, (n - im.height) // 2))
    return out


# ---------------------------------------------------------------- key art
def recorte(name, x0, y0, w, h, k=1, file='background.png'):
    im = pc.scene(name, file)
    im = im.crop((x0, y0, x0 + w // k, y0 + h // k))
    return im.resize((w, h), Image.NEAREST).convert('RGBA')


def banda(c, y0, y1, pasos=(60, 110, 160, 200)):
    """Oscurecido por franjas discretas (de y0 transparente a y1 casi opaco)."""
    n = len(pasos)
    alto = (y1 - y0) / n
    for i, a in enumerate(pasos):
        ya = round(y0 + i * alto)
        yb = round(y0 + (i + 1) * alto) if i < n - 1 else c.height
        capa = Image.new('RGBA', (c.width, yb - ya), BG + (a,))
        c.alpha_composite(capa, (0, ya))


def banda_arriba(c, y1, pasos=(200, 150, 100, 50)):
    n = len(pasos)
    alto = y1 / n
    for i, a in enumerate(pasos):
        ya, yb = round(i * alto), round((i + 1) * alto)
        c.alpha_composite(Image.new('RGBA', (c.width, yb - ya), BG + (a,)), (0, ya))


def pon(c, rel, x, pie, k, flip=False):
    pc.R.update(R)
    return pc.personaje(c, rel, x, pie, k=k, flip=flip)


def keyart_base(w):
    """Clínica por fuera a escala 1:1 (sin reescalar), puerta en el centro."""
    # puerta de la clínica en x~1880 del arte (3712x1152)
    x0 = 1880 - w // 2
    c = recorte('clinic_exterior', x0, 72, w, KH)
    return c


def keyart(w):
    c = keyart_base(w)
    cx = w // 2
    # Dex llega a la puerta; un mono paciente espera en el banco
    pon(c, 'player/dex2d/walk_r_1.png', cx - 250, 1035, 4)
    pon(c, 'player/Ape-Idle-1.png', cx + 270, 1035, 4, flip=True)
    lo_ = con_borde(logotipo_lo(), grosor=1, caida=1)
    logo = escala(lo_, 9)
    c.alpha_composite(logo, (cx - logo.width // 2, 28))
    return c


def key_1920():
    c = keyart(KW)
    return c


def key_1080():
    return keyart(1080)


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
    pasos, arte = pasos_howto()
    art, titulo, cuerpo = pasos[modo][i]
    esc = arte[art]
    c = Image.new('RGBA', (KW, KH), BG + (255,))
    d = ImageDraw.Draw(c)
    # arte arriba: marco del kit (panel + filete) y la escena a 1:1
    ax0, ay0, ax1, ay1 = 60, 96, KW - 60, 640
    d.rectangle((ax0 - 6, ay0 - 6, ax1 + 6, ay1 + 6), fill=BORDER)
    d.rectangle((ax0 - 2, ay0 - 2, ax1 + 2, ay1 + 2), fill=PANEL)
    im = pc.scene(esc)
    sx = ENCUADRE.get(esc, 900)
    aw, ah = ax1 - ax0, ay1 - ay0
    sy = (im.height - ah) // 2
    c.paste(im.crop((sx, sy, sx + aw, sy + ah)), (ax0, ay0))
    # cabecera
    sub = texto_col(f'{modo.upper()} - STEP {i + 1} OF 3', 24, LILAC)
    c.alpha_composite(sub, ((KW - sub.width) // 2, 40))
    # texto abajo
    tx0, ty0, tx1, ty1 = 60, 680, KW - 60, KH - 40
    d.rectangle((tx0 - 6, ty0 - 6, tx1 + 6, ty1 + 6), fill=BORDER)
    d.rectangle((tx0 - 2, ty0 - 2, tx1 + 2, ty1 + 2), fill=PANEL)
    t = texto_col(titulo, 48, YELLOW)
    c.alpha_composite(t, (tx0 + 48, ty0 + 44))
    y = ty0 + 44 + t.height + 40
    for ln in envolver(cuerpo, 32, tx1 - tx0 - 96):
        lt = texto_col(ln, 32, WHITE)
        c.alpha_composite(lt, (tx0 + 48, y))
        y += lt.height + 22
    # puntos de paso
    for k in range(3):
        x = KW // 2 - 50 + k * 40
        d.rectangle((x, ty1 - 44, x + 20, ty1 - 24), fill=YELLOW if k == i else DOT_OFF)
    return c


HOWTO = {f'howto-{m}-{i + 1}': (lambda m=m, i=i: howto(m, i)) for m in ('triage', 'campaign') for i in range(3)}

DESCRIPCION = {
    'keyart-1920x1080': ('pagina', 'Key art con logo: clínica por fuera, Dex y un paciente; logo y personajes dentro del 1080x1080 central'),
    'keyart-1080x1080': ('pagina', 'Key art con logo, versión cuadrada'),
    'logo-logotipo': ('varios', 'Logotipo ZEROadventure (Press Start 2P, fuente del juego), PNG transparente'),
    'logo-marca': ('varios', 'Marca/símbolo: Z en baldosa amarilla con cruz clínica, PNG transparente'),
    'logo-horizontal': ('varios', 'Combinación horizontal: marca + logotipo'),
    'logo-cuadrado': ('varios', 'Combinación cuadrada: marca sobre ZERO / adventure apilado'),
    'logo-vertical': ('varios', 'Combinación vertical: marca grande sobre ZERO / adventure'),
}
for _m in ('triage', 'campaign'):
    for _i in range(3):
        DESCRIPCION[f'howto-{_m}-{_i + 1}'] = ('pagina', f'How to play {_m.capitalize()} paso {_i + 1}/3 (texto igual que HowToPlayScene.ts)')


def todo():
    t = {'keyart-1920x1080': key_1920, 'keyart-1080x1080': key_1080}
    t.update(LOGOS)
    t.update(HOWTO)
    return t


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


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--repo', default='.')
    ap.add_argument('--salida', required=True)
    ap.add_argument('--solo', default='*')
    a = ap.parse_args()
    R['repo'] = os.path.abspath(a.repo)
    for sub in ('pagina', 'varios'):
        os.makedirs(os.path.join(a.salida, sub), exist_ok=True)
    hechos = []
    for nombre, fn in todo().items():
        if not fnmatch.fnmatch(nombre, a.solo):
            continue
        img = fn()
        dest = os.path.join(a.salida, DESCRIPCION[nombre][0], nombre + '.png')
        if not nombre.startswith('logo-'):
            img = img.convert('RGB')
        img.save(dest)
        hechos.append(nombre)
        print(dest, img.size)
    if a.solo == '*':
        rels = [f'{DESCRIPCION[n][0]}/{n}.png' for n in todo()]
        hoja(a.salida, rels, os.path.join(a.salida, 'pagina', 'contacto-pagina.png'))
        print('contacto-pagina.png')


if __name__ == '__main__':
    main()
