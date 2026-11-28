#!/usr/bin/env python3
"""Generador de portadas Compete-2-Win para Funtico (F6.1).

Compone, SOLO con el arte que ya existe en el juego (fondos de escena y sprites)
más los iconos oficiales de Funtico ($PLAYR y Private Pass, pixelados para que
vivan dentro de nuestro estilo), las portadas de torneos y de Rooms al tamaño de
la plantilla TOURNAMENT_and_ROOM_COVER_TEMPLATE.psd (2862x1216, zona segura
central 1900x1216 en x=481..2381).

Uso:
  python3 -I scripts/funtico/assets/portadas_compete.py \
      --repo . --descargas <ruta notas>/descargas \
      --salida entrega-funtico/compete [--solo patron]

Sin texto en ninguna portada. Todo se escala por vecino más cercano.
"""
import argparse
import fnmatch
import math
import os

from PIL import Image, ImageDraw, ImageOps

W, H = 2862, 1216
SAFE_X0, SAFE_X1 = 481, 2381          # zona segura leída de la PSD (capa «Layer 1»)
U = 6                                  # tamaño del «píxel» de las decoraciones
LW, LH = W // U + 1, H // U + 1        # lienzo de baja resolución

BG = (6, 6, 12)
PANEL = (18, 17, 31)
BORDER = (74, 66, 128)
YELLOW = (248, 232, 72)
LILAC = (184, 168, 240)
LILAC_DIM = (128, 120, 176)
WHITE = (232, 228, 248)
GREEN = (88, 224, 120)
RED = (255, 90, 90)
MANILA = (214, 170, 96)
MANILA_D = (150, 110, 56)
MANILA_DD = (92, 64, 34)
PAPER = (236, 230, 214)
CORK = (150, 98, 52)
CORK_D = (104, 66, 34)
WOOD = (70, 44, 26)

TIERS = {
    'explorer': (0x38, 0xFF, 0x00),
    'contender': (0x00, 0xC8, 0xFF),
    'challenger': (0x88, 0x40, 0xE6),
    'champion': (0xFF, 0xB8, 0x00),
}

R = {}  # rutas (se rellenan en main)


# ---------------------------------------------------------------- utilidades
def scene(name, file='background.png'):
    return Image.open(os.path.join(R['repo'], 'assets/scenes', name, file)).convert('RGB')


def sprite(rel, k=6, flip=False):
    im = Image.open(os.path.join(R['repo'], 'assets/sprites', rel)).convert('RGBA')
    if flip:
        im = ImageOps.mirror(im)
    return im.resize((im.width * k, im.height * k), Image.NEAREST)


def fondo(name, zoom=1.0, cx=0.5, cy=0.5, file='background.png'):
    """Escena escalada (vecino) para cubrir 2862x1216; cx/cy = centro relativo."""
    im = scene(name, file)
    s = max(H / im.height, W / im.width) * zoom
    im = im.resize((round(im.width * s), round(im.height * s)), Image.NEAREST)
    x = min(max(0, round(im.width * cx - W / 2)), im.width - W)
    y = min(max(0, round(im.height * cy - H / 2)), im.height - H)
    return im.crop((x, y, x + W, y + H))


def lo():
    return Image.new('RGBA', (LW, LH), (0, 0, 0, 0))


def up(lo_img):
    return lo_img.resize((LW * U, LH * U), Image.NEAREST).crop((0, 0, W, H))


def pegar_lo(canvas, lo_img):
    canvas.alpha_composite(up(lo_img))


def oscurecer(img, a):
    return Image.blend(img, Image.new('RGB', img.size, BG), a)


def vineta(canvas, fuerza=(0, 50, 100, 150), lados=0):
    """Viñeta por pasos discretos + oscurecido escalonado fuera de la zona segura."""
    m = lo()
    px = m.load()
    cx, cy = LW / 2, LH / 2
    for y in range(LH):
        for x in range(LW):
            d = ((x - cx) / (LW * 0.52)) ** 2 + ((y - cy) / (LH * 0.62)) ** 2
            lvl = 0 if d < 0.55 else 1 if d < 0.8 else 2 if d < 1.05 else 3
            a = fuerza[lvl]
            X = x * U
            if X < SAFE_X0 or X >= SAFE_X1:
                a = max(a, lados)
            if a:
                px[x, y] = BG + (a,)
    pegar_lo(canvas, m)


def contorno(lo_img, col=BG):
    """Añade contorno de 1 px (baja resolución) alrededor de lo opaco."""
    a = lo_img.split()[3]
    out = Image.new('RGBA', lo_img.size, (0, 0, 0, 0))
    o = Image.new('RGBA', lo_img.size, col + (255,))
    for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        sh = Image.new('L', a.size, 0)
        sh.paste(a, (dx, dy))
        out.paste(o, (0, 0), sh)
    out.alpha_composite(lo_img)
    return out


def icono_pixel(path, n, colores=20):
    """Pixela un icono de Funtico a n px de ancho y paleta corta, con contorno."""
    im = Image.open(path).convert('RGBA')
    bb = im.getbbox()
    im = im.crop(bb)
    h = max(1, round(im.height * n / im.width))
    small = im.resize((n, h), Image.LANCZOS)
    a = small.split()[3].point(lambda v: 255 if v > 110 else 0)
    rgb = small.convert('RGB').quantize(colores, method=Image.MEDIANCUT).convert('RGB')
    out = rgb.convert('RGBA')
    out.putalpha(a)
    pad = Image.new('RGBA', (n + 2, h + 2), (0, 0, 0, 0))
    pad.paste(out, (1, 1))
    return contorno(pad)


def playr(n=40, cual='render_front.png'):
    return icono_pixel(os.path.join(R['desc'], 'PLAYR/Platform Assets/Assets', cual), n)


def ticket(n=48):
    return icono_pixel(os.path.join(R['desc'], 'Private_Pass/Private Pass.png'), n, 24)


def pega_icono(canvas, ic_lo, x, y, k=U, rot=0):
    im = ic_lo.resize((ic_lo.width * k, ic_lo.height * k), Image.NEAREST)
    if rot:
        im = im.rotate(rot, resample=Image.NEAREST, expand=True)
    canvas.alpha_composite(im, (int(x - im.width / 2), int(y - im.height / 2)))
    return im


def sombra(canvas, x, y, w, h=None, a=140):
    m = lo()
    d = ImageDraw.Draw(m)
    w //= U
    h = (h or w * U // 4) // U
    d.ellipse((x // U - w // 2, y // U - h // 2, x // U + w // 2, y // U + h // 2), fill=BG + (a,))
    pegar_lo(canvas, m)


def personaje(canvas, rel, x, pie, k=6, flip=False, sh=True):
    im = sprite(rel, k, flip)
    if sh:
        sombra(canvas, x, pie, int(im.width * 1.1))
    canvas.alpha_composite(im, (int(x - im.width / 2), int(pie - im.height)))
    return im


def silueta(rel, k, col, flip=False):
    im = sprite(rel, 1, flip)
    a = im.split()[3].point(lambda v: 255 if v > 100 else 0)
    s = Image.new('RGBA', im.size, col + (255,))
    s.putalpha(a)
    pad = Image.new('RGBA', (im.width + 2, im.height + 2), (0, 0, 0, 0))
    pad.paste(s, (1, 1))
    pad = contorno(pad)
    return pad.resize((pad.width * k, pad.height * k), Image.NEAREST)


# ---------------------------------------------------------------- motivos
def lupa(canvas, cx, cy, r, src, mag=2.0, aro=YELLOW, mango=True, retic=True):
    """Lupa de Triage: círculo escalonado con el detalle (src=centro) ampliado."""
    sx, sy = src
    rr = r / mag
    crop = canvas.crop((int(sx - rr), int(sy - rr), int(sx + rr), int(sy + rr)))
    crop = crop.resize((2 * r, 2 * r), Image.NEAREST)
    # máscara circular en baja resolución para que el borde sea escalonado
    n = (2 * r) // U
    m = Image.new('L', (n, n), 0)
    ImageDraw.Draw(m).ellipse((0, 0, n - 1, n - 1), fill=255)
    m = m.resize((n * U, n * U), Image.NEAREST).resize((2 * r, 2 * r), Image.NEAREST)
    d = lo()
    dr = ImageDraw.Draw(d)
    lx, ly, lr = cx // U, cy // U, r // U
    if mango:
        for t in range(0, 26):
            ang = math.radians(45)
            px_ = lx + (lr + 2 + t) * math.cos(ang)
            py_ = ly + (lr + 2 + t) * math.sin(ang)
            dr.rectangle((px_ - 3, py_ - 3, px_ + 3, py_ + 3), fill=BG)
        for t in range(0, 25):
            ang = math.radians(45)
            px_ = lx + (lr + 3 + t) * math.cos(ang)
            py_ = ly + (lr + 3 + t) * math.sin(ang)
            dr.rectangle((px_ - 2, py_ - 2, px_ + 2, py_ + 2), fill=LILAC_DIM if t > 4 else aro)
    dr.ellipse((lx - lr - 3, ly - lr - 3, lx + lr + 3, ly + lr + 3), fill=BG)
    dr.ellipse((lx - lr - 2, ly - lr - 2, lx + lr + 2, ly + lr + 2), fill=aro)
    dr.ellipse((lx - lr - 1, ly - lr - 1, lx + lr + 1, ly + lr + 1), fill=BG)
    pegar_lo(canvas, d)
    canvas.paste(crop.convert('RGBA'), (cx - r, cy - r), m)
    if retic:
        g = lo()
        gd = ImageDraw.Draw(g)
        c = RED + (255,)
        for s in (-1, 1):
            gd.rectangle(sorted_box(lx + s * (lr - 1), ly, lx + s * (lr - 5), ly), fill=c)
            gd.rectangle(sorted_box(lx, ly + s * (lr - 1), lx, ly + s * (lr - 5)), fill=c)
            gd.rectangle(sorted_box(lx + s * 3, ly, lx + s * 6, ly), fill=c)
            gd.rectangle(sorted_box(lx, ly + s * 3, lx, ly + s * 6), fill=c)
        # brillo de cristal en pasos
        gd.rectangle((lx - lr // 2 - 1, ly - lr // 2 - 3, lx - lr // 2 + 1, ly - lr // 2 - 3), fill=WHITE + (150,))
        gd.rectangle((lx - lr // 2 - 3, ly - lr // 2 - 1, lx - lr // 2 - 3, ly - lr // 2 + 1), fill=WHITE + (150,))
        pegar_lo(canvas, g)


def reticula(canvas, x0, y0, x1, y1, col=YELLOW, largo=8):
    """Esquinas de encuadre + marcas de retícula (baja resolución)."""
    g = lo()
    d = ImageDraw.Draw(g)
    a, b, c, e = x0 // U, y0 // U, x1 // U, y1 // U
    for (px_, py_, sx, sy) in ((a, b, 1, 1), (c, b, -1, 1), (a, e, 1, -1), (c, e, -1, -1)):
        d.rectangle(sorted_box(px_ - sx, py_ - sy, px_ + sx * largo + sx, py_ + sy * 2), fill=BG)
        d.rectangle(sorted_box(px_ - sx, py_ - sy, px_ + sx * 2, py_ + sy * largo + sy), fill=BG)
        d.rectangle(sorted_box(px_, py_, px_ + sx * largo, py_ + sy), fill=col)
        d.rectangle(sorted_box(px_, py_, px_ + sx, py_ + sy * largo), fill=col)
    pegar_lo(canvas, g)


def sorted_box(x0, y0, x1, y1):
    return (min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1))


def ecg(canvas, x0, x1, y, col=GREEN, picos=(0.35, 0.7)):
    """Línea de electrocardiograma en píxel."""
    g = lo()
    d = ImageDraw.Draw(g)
    a, b, yy = x0 // U, x1 // U, y // U
    pts = []
    for p in picos:
        pts.append(int(a + (b - a) * p))
    x = a
    prev = (a, yy)
    forma = [0, 0, -2, 0, 3, -12, 8, -2, 0, 0, -3, -3, 0]
    while x <= b:
        off = 0
        for p in pts:
            i = x - p
            if 0 <= i < len(forma):
                off = forma[i]
        cur = (x, yy + off)
        for (dx, dy) in ((0, 1), (1, 0), (0, -1), (-1, 0)):
            d.line((prev[0] + dx, prev[1] + dy, cur[0] + dx, cur[1] + dy), fill=BG)
        prev2 = prev
        d.line((prev2, cur), fill=col)
        prev = cur
        x += 1
    # punto de cabeza
    d.rectangle((b - 1, yy - 1, b + 1, yy + 1), fill=WHITE)
    pegar_lo(canvas, g)


def cronometro(canvas, x, y, r=12, col=YELLOW, aguja=0.15):
    """Cronómetro clínico en píxel (urgencia)."""
    g = lo()
    d = ImageDraw.Draw(g)
    cx, cy = x // U, y // U
    d.rectangle((cx - 3, cy - r - 5, cx + 3, cy - r - 1), fill=BG)
    d.rectangle((cx - 2, cy - r - 4, cx + 2, cy - r - 2), fill=col)
    d.rectangle((cx + r - 2, cy - r, cx + r + 2, cy - r + 4), fill=BG)
    d.rectangle((cx + r - 1, cy - r + 1, cx + r + 1, cy - r + 3), fill=LILAC_DIM)
    d.ellipse((cx - r - 1, cy - r - 1, cx + r + 1, cy + r + 1), fill=BG)
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=col)
    d.ellipse((cx - r + 2, cy - r + 2, cx + r - 2, cy + r - 2), fill=PANEL)
    # sector consumido en rojo
    d.pieslice((cx - r + 3, cy - r + 3, cx + r - 3, cy + r - 3), -90, -90 + 360 * aguja, fill=RED)
    for i in range(12):
        ang = math.radians(i * 30)
        d.point((cx + round((r - 3) * math.cos(ang)), cy + round((r - 3) * math.sin(ang))), fill=WHITE)
    ang = math.radians(-90 + 360 * aguja)
    d.line((cx, cy, cx + round((r - 4) * math.cos(ang)), cy + round((r - 4) * math.sin(ang))), fill=WHITE)
    d.rectangle((cx - 1, cy - 1, cx + 1, cy + 1), fill=WHITE)
    pegar_lo(canvas, g)


def carpeta(d, x, y, w=34, h=24, col=MANILA, sello=RED, papel=True, pal=None):
    """Expediente (carpeta) en baja resolución sobre un ImageDraw."""
    p = pal or dict(d=MANILA_D, luz=(240, 206, 140), papel=PAPER, papel2=(150, 146, 160), clip=(170, 170, 190))
    MANILA_D_, LUZ, PAPER_, PAPER2, CLIP = p['d'], p['luz'], p['papel'], p['papel2'], p['clip']
    d.rectangle((x - 1, y - 4, x + 13, y + h + 1), fill=BG)
    d.rectangle((x - 1, y - 1, x + w + 1, y + h + 1), fill=BG)
    d.rectangle((x, y - 3, x + 12, y), fill=MANILA_D_)
    if papel:
        d.rectangle((x + 3, y - 3, x + w - 3, y + 4), fill=BG)
        d.rectangle((x + 4, y - 2, x + w - 4, y + 4), fill=PAPER_)
        for i in range(3):
            d.line((x + 6, y + i * 2, x + w - 8, y + i * 2), fill=PAPER2)
    d.rectangle((x, y + 1, x + w, y + h), fill=col)
    d.rectangle((x, y + h - 2, x + w, y + h), fill=MANILA_D_)
    d.line((x, y + 1, x + w, y + 1), fill=LUZ)
    if sello:
        d.rectangle((x + w - 12, y + 6, x + w - 4, y + 12), fill=sello)
        d.rectangle((x + w - 10, y + 8, x + w - 6, y + 10), fill=col)
    # clip
    d.rectangle((x + 4, y + 5, x + 6, y + 12), fill=CLIP)


def expedientes(canvas, x, y, n=3, sello=RED, pal=None):
    g = lo()
    d = ImageDraw.Draw(g)
    for i in range(n):
        ult = i == n - 1
        if pal:
            cc = pal['col'] if ult else pal['col2']
        else:
            cc = MANILA if ult else (196, 152, 84)
        carpeta(d, x // U + i * 5, y // U + i * 6, sello=sello if ult else None, col=cc, pal=pal)
    pegar_lo(canvas, g)


def tablon(canvas, x0, y0, x1, y1):
    g = lo()
    d = ImageDraw.Draw(g)
    a, b, c, e = x0 // U, y0 // U, x1 // U, y1 // U
    d.rectangle((a - 1, b - 1, c + 1, e + 1), fill=BG)
    d.rectangle((a, b, c, e), fill=WOOD)
    d.rectangle((a + 2, b + 2, c - 2, e - 2), fill=CORK)
    # textura de corcho por puntos regulares
    for yy in range(b + 3, e - 2, 3):
        for xx in range(a + 3 + (yy % 2) * 2, c - 2, 4):
            d.point((xx, yy), fill=CORK_D)
    pegar_lo(canvas, g)


def chincheta(canvas, x, y, col=RED):
    g = lo()
    d = ImageDraw.Draw(g)
    cx, cy = x // U, y // U
    d.rectangle((cx - 2, cy - 2, cx + 2, cy + 2), fill=BG)
    d.rectangle((cx - 1, cy - 1, cx + 1, cy + 1), fill=col)
    d.point((cx - 1, cy - 1), fill=WHITE)
    pegar_lo(canvas, g)


def brillo(canvas, x, y, col=YELLOW, n=4):
    """Destello en cruz, píxel duro."""
    g = lo()
    d = ImageDraw.Draw(g)
    cx, cy = x // U, y // U
    d.rectangle((cx - n, cy, cx + n, cy), fill=col)
    d.rectangle((cx, cy - n, cx, cy + n), fill=col)
    d.rectangle((cx - 1, cy - 1, cx + 1, cy + 1), fill=WHITE)
    pegar_lo(canvas, g)


def marco(canvas, col=BORDER):
    """Filete fino escalonado en el borde de la zona segura (solo arriba/abajo)."""
    return


# ---------------------------------------------------------------- torneos
def base(name, **kw):
    return fondo(name, **kw).convert('RGBA')


def t_pagado_triage_1():
    # Vestíbulo: la lupa sobre la mesa de Penny descubre una ficha $PLAYR.
    c = base('lobby', zoom=1.0, cx=0.36)
    pega_icono(c, playr(26), 760, 700, k=3)
    c = oscurecer(c.convert('RGB'), 0.18).convert('RGBA')
    personaje(c, 'npcs/receptionist.png', 2060, 1130, k=7)
    lupa(c, 1120, 520, 340, (760, 690), mag=2.3)
    cronometro(c, 1660, 260, r=14, aguja=0.2)
    vineta(c)
    return c


def t_pagado_triage_2():
    # Piscina de recuperación: la ficha flota entre los monos; retícula clínica.
    c = base('recovery_pool', zoom=1.25, cx=0.62, cy=0.62)
    pega_icono(c, playr(30, 'render_angle.png'), 1440, 820, k=4)
    c = oscurecer(c.convert('RGB'), 0.12).convert('RGBA')
    lupa(c, 1800, 520, 300, (1440, 820), mag=2.2)
    reticula(c, 620, 140, 2240, 1080, col=YELLOW)
    ecg(c, 640, 1380, 1000, picos=(0.3, 0.75))
    vineta(c)
    return c


def t_pagado_triage_3():
    # Sala de servidores: la ficha encajada en el rack; urgencia (cronómetro + ECG).
    c = base('server_room', zoom=1.15, cx=0.35, cy=0.5)
    pega_icono(c, playr(28), 1230, 620, k=3)
    c = oscurecer(c.convert('RGB'), 0.2).convert('RGBA')
    personaje(c, 'player/dex2d/pick_r_mid_2.png', 760, 1150, k=6)
    lupa(c, 1830, 520, 340, (1230, 620), mag=2.3)
    cronometro(c, 1100, 230, r=13, aguja=0.62)
    ecg(c, 1180, 2300, 1060, col=GREEN, picos=(0.5,))
    vineta(c)
    return c


def t_pagado_campaign_1():
    # Fuera de casa al atardecer: Dex camina hacia la puerta; la ficha brilla en el felpudo.
    c = base('outside', zoom=1.0, cx=0.3, cy=0.5)
    pega_icono(c, playr(36), 1010, 900, k=6)
    brillo(c, 1150, 760)
    personaje(c, 'player/dex2d/walk_l_1.png', 1660, 1180, k=6)
    expedientes(c, 1980, 830, n=3)
    vineta(c)
    return c


def t_pagado_campaign_2():
    # Azotea de noche: la ficha $PLAYR sale como luna junto a la veleta.
    c = base('rooftop', zoom=1.0, cx=0.6)
    pega_icono(c, playr(44, 'render_angle.png'), 1420, 250, k=6)
    brillo(c, 1600, 140, col=WHITE, n=3)
    personaje(c, 'player/dex2d/talk_front_0.png', 1180, 1130, k=6)
    expedientes(c, 1480, 900, n=2)
    vineta(c)
    return c


def t_pagado_campaign_3():
    # Sótano: Dex con el mono-disfraz junto al escritorio; pila de fichas sobre la mesa.
    c = base('upstairs', zoom=1.1, cx=0.5, cy=0.55)
    ic = playr(24, 'render_angle.png')
    for i, (x, y) in enumerate(((1180, 720), (1200, 690), (1190, 660), (1300, 725))):
        pega_icono(c, ic, x, y, k=4)
    brillo(c, 1250, 580)
    personaje(c, 'player/Ape-Idle-1.png', 860, 1160, k=6)
    expedientes(c, 1760, 860, n=3, sello=GREEN)
    vineta(c)
    return c


def t_privado_triage_1():
    # Clínica (recepción): un Private Pass clavado en el tablón, bajo la lupa.
    c = base('clinic_interior', zoom=1.0, cx=0.55)
    tablon(c, 1500, 270, 2010, 600)
    tk = ticket(36)
    pega_icono(c, tk, 1640, 420, k=4, rot=8)
    chincheta(c, 1630, 340)
    pega_icono(c, tk, 1880, 470, k=4, rot=-10)
    chincheta(c, 1880, 390, col=YELLOW)
    c = oscurecer(c.convert('RGB'), 0.15).convert('RGBA')
    lupa(c, 900, 540, 340, (1660, 420), mag=1.7)
    cronometro(c, 1650, 830, r=13, aguja=0.4)
    vineta(c)
    return c


def t_privado_triage_2():
    # Sala de tratamiento: el pase sobre la bandeja médica; retícula y ECG.
    c = base('treatment_room', zoom=1.2, cx=0.62, cy=0.62)
    pega_icono(c, ticket(34), 1640, 690, k=3, rot=-14)
    c = oscurecer(c.convert('RGB'), 0.12).convert('RGBA')
    lupa(c, 1000, 470, 330, (1640, 690), mag=2.0)
    reticula(c, 600, 120, 2260, 1090, col=YELLOW)
    ecg(c, 1480, 2240, 1010, picos=(0.4,))
    vineta(c)
    return c


def t_privado_triage_3():
    # Meme-lab: el pase flota dentro del tanque verde; lupa encima.
    c = base('memelab', zoom=1.25, cx=0.48, cy=0.5)
    pega_icono(c, ticket(40), 1400, 580, k=4, rot=20)
    c = oscurecer(c.convert('RGB'), 0.1).convert('RGBA')
    lupa(c, 1400, 560, 340, (1400, 580), mag=1.5, mango=True)
    cronometro(c, 2040, 280, r=13, aguja=0.85)
    vineta(c)
    return c


def t_privado_campaign_1():
    # Vestíbulo: Penny tiende un Private Pass a Dex.
    c = base('lobby', zoom=1.0, cx=0.45)
    personaje(c, 'player/dex2d/walk_r_1.png', 1150, 1150, k=6)
    personaje(c, 'npcs/receptionist.png', 1700, 1150, k=6, flip=True)
    pega_icono(c, ticket(40), 1540, 790, k=4, rot=12)
    brillo(c, 1660, 640)
    expedientes(c, 620, 900, n=3)
    vineta(c)
    return c


def t_privado_campaign_2():
    # Clínica por fuera: pases clavados en la puerta; Dex llega por el camino.
    c = base('clinic_exterior', zoom=1.0, cx=0.47)
    pega_icono(c, ticket(40), 1450, 680, k=4, rot=-6)
    chincheta(c, 1450, 590)
    pega_icono(c, ticket(40), 1660, 760, k=4, rot=9)
    chincheta(c, 1660, 670, col=YELLOW)
    personaje(c, 'player/dex2d/walk_r_2.png', 1000, 1190, k=6)
    expedientes(c, 2030, 870, n=2)
    vineta(c)
    return c


def t_privado_campaign_3():
    # Planta de arriba: tablón con tres pases y Dex encogiéndose de hombros.
    c = base('basement', zoom=1.0, cx=0.42)
    tablon(c, 1550, 220, 2200, 640)
    tk = ticket(44)
    for (x, y, r, col) in ((1690, 380, 7, RED), (1880, 480, -9, YELLOW), (2070, 360, 4, GREEN)):
        pega_icono(c, tk, x, y, k=4, rot=r)
        chincheta(c, x, y - 85, col=col)
    personaje(c, 'player/dex2d/shrug_2.png', 1200, 1170, k=6)
    expedientes(c, 1640, 880, n=3)
    vineta(c)
    return c


def t_pagado_triage_4():
    # Sótano de la bombilla: la lupa encuentra una ficha $PLAYR junto al teclado.
    c = base('basement', zoom=1.2, cx=0.5, cy=0.6)
    pega_icono(c, playr(24), 1560, 760, k=3)
    c = oscurecer(c.convert('RGB'), 0.15).convert('RGBA')
    lupa(c, 2000, 520, 320, (1560, 760), mag=2.3)
    cronometro(c, 760, 260, r=13, aguja=0.33)
    ecg(c, 620, 1500, 1080, picos=(0.45,))
    vineta(c)
    return c


def t_pagado_campaign_4():
    # Montaña al atardecer: Dex sube el camino y la ficha $PLAYR asoma como sol.
    c = base('mountain', zoom=1.25, cx=1.0, cy=0.55)
    # tapa el resto del cartel de la clínica (fuera de zona segura) con los pinos de al lado
    c.paste(c.crop((300, 380, 560, 920)), (0, 380))
    pega_icono(c, playr(40), 1180, 250, k=6)
    personaje(c, 'player/dex2d/walk_r_1.png', 1100, 1170, k=6)
    expedientes(c, 1900, 900, n=3)
    vineta(c)
    return c


def t_privado_triage_4():
    # Sala de servidores: un Private Pass metido en una ranura del rack, ampliado.
    c = base('server_room', zoom=1.2, cx=0.62, cy=0.5)
    pega_icono(c, ticket(32), 1760, 600, k=3, rot=-12)
    c = oscurecer(c.convert('RGB'), 0.15).convert('RGBA')
    lupa(c, 1050, 520, 330, (1760, 600), mag=2.0)
    reticula(c, 600, 120, 2260, 1090, col=YELLOW)
    vineta(c)
    return c


def t_privado_campaign_4():
    # Piscina: Chad en su flotador enseña un Private Pass; Dex lo mira desde el borde.
    c = base('recovery_pool', zoom=1.0, cx=0.5)
    personaje(c, 'npcs/chad.png', 1500, 960, k=6, sh=False)
    pega_icono(c, ticket(40), 1640, 640, k=5, rot=-15)
    brillo(c, 1800, 500)
    personaje(c, 'player/dex2d/talk_front_0.png', 820, 1180, k=6)
    vineta(c)
    return c


TORNEOS = {
    'torneo-pagado-triage-1': t_pagado_triage_1,
    'torneo-pagado-triage-2': t_pagado_triage_2,
    'torneo-pagado-triage-3': t_pagado_triage_3,
    'torneo-pagado-triage-4': t_pagado_triage_4,
    'torneo-pagado-campaign-1': t_pagado_campaign_1,
    'torneo-pagado-campaign-2': t_pagado_campaign_2,
    'torneo-pagado-campaign-3': t_pagado_campaign_3,
    'torneo-pagado-campaign-4': t_pagado_campaign_4,
    'torneo-privado-triage-1': t_privado_triage_1,
    'torneo-privado-triage-2': t_privado_triage_2,
    'torneo-privado-triage-3': t_privado_triage_3,
    'torneo-privado-triage-4': t_privado_triage_4,
    'torneo-privado-campaign-1': t_privado_campaign_1,
    'torneo-privado-campaign-2': t_privado_campaign_2,
    'torneo-privado-campaign-3': t_privado_campaign_3,
    'torneo-privado-campaign-4': t_privado_campaign_4,
}


# ---------------------------------------------------------------- rooms
def duotono(img, col, pasos=5, techo=1.0, contraste=2):
    """Gradación por pasos discretos entre #06060c y el color del tier (exacto)."""
    g = ImageOps.autocontrast(ImageOps.grayscale(img), cutoff=contraste)
    lv = []
    for i in range(pasos):
        t = (i / (pasos - 1)) * techo
        lv.append(tuple(round(BG[k] + (col[k] - BG[k]) * t) for k in range(3)))
    if techo >= 1.0:
        lv[-1] = col
    idx = g.point(lambda v: min(pasos - 1, v * pasos // 256))
    pal = []
    for c_ in lv:
        pal += list(c_)
    pal += [0] * (768 - len(pal))
    idx = idx.convert('P')
    idx.putpalette(pal)
    return idx.convert('RGB')


ESCENA_TIER = {
    # progresión: camino abierto -> calle -> vestíbulo -> azotea
    # el borde del cartel «NOW HIRING» asomaba en el canto derecho: se tapa con el camino de al lado
    'explorer': dict(name='epilogue_outside', zoom=1.35, cx=0.0, cy=0.62, parche=((2760, 520, 2862, 680), -130, 0)),
    'contender': dict(name='outside', zoom=1.0, cx=0.35),
    'challenger': dict(name='lobby', zoom=1.0, cx=0.62, parche=((1060, 292, 1290, 392), -240, 0),
                       # pantallas con letras verdes (canto izquierdo): se apagan
                       pantallas=((0, 395, 165, 575, (0, 406, 147, 568)), (250, 495, 322, 645, (261, 507, 309, 635)))),
    'champion': dict(name='rooftop', zoom=1.0, cx=0.3, parche=((2500, 0, 2862, 560), -440, 0)),
}
RANGO = {'explorer': 0, 'contender': 1, 'challenger': 2, 'champion': 3}


def insignia(canvas, tier, x, y):
    """Galón de rango en píxel sobre una placa #06060c con filete del color del tier,
    para que se lea sobre cualquier fondo (también el cian de CONTENDER sobre el cielo):
    CONTENDER 1 galón, CHALLENGER 2, CHAMPION 3 + estrella. Placa igual para los tres."""
    n = RANGO[tier]
    col = TIERS[tier]
    osc = tono(col, 0.45)
    g = Image.new('RGBA', (34, 44), (0, 0, 0, 0))
    d = ImageDraw.Draw(g)
    cx = 17
    # placa en escudo (escalonada): contorno oscuro, filete del tier, interior negro
    def escudo(m, fill):
        d.polygon([(1 + m, 1 + m), (32 - m, 1 + m), (32 - m, 30 - m // 2), (cx, 42 - m),
                   (1 + m, 30 - m // 2)], fill=fill)
    escudo(0, BG)
    escudo(1, col)
    escudo(3, BG)
    y0 = 22 - (n - 1) * 3 if tier != 'champion' else 18
    for i in range(n):
        yy = y0 + i * 6
        for t in range(10):
            for s_ in (-1, 1):
                # galón grueso: cara clara arriba, sombra abajo
                d.rectangle((cx + s_ * t - 1, yy - t // 2, cx + s_ * t, yy - t // 2 + 2), fill=col)
                d.point((cx + s_ * t, yy - t // 2 + 3), fill=osc)
    if tier == 'champion':
        sy = 8
        star = [(0, -4), (1, -1), (4, -1), (2, 1), (3, 4), (0, 2), (-3, 4), (-2, 1), (-4, -1), (-1, -1)]
        d.polygon([(cx + a_, sy + b_) for a_, b_ in star], fill=col)
    k = U * 2
    big = g.resize((g.width * k, g.height * k), Image.NEAREST)
    canvas.alpha_composite(big, (x - big.width // 2, y))


def fondo_tier(tier):
    e = ESCENA_TIER[tier]
    img = fondo(e['name'], zoom=e['zoom'], cx=e['cx'], cy=e.get('cy', 0.5))
    if 'parche' in e:
        # tapa un cartel con texto del arte copiando la pared de al lado
        (x0, y0, x1, y1), dx, dy = e['parche']
        img.paste(img.crop((x0 + dx, y0 + dy, x1 + dx, y1 + dy)), (x0, y0))
    for caja in e.get('pantallas', ()):
        apagar_pantalla(img, caja)
    return img


def apagar_pantalla(img, caja):
    """Borra el texto de una pantalla del arte: los píxeles verdes/cian de las letras
    pasan al azul de fondo del propio cristal (queda la pantalla encendida, vacía)."""
    x0, y0, x1, y1, interior = caja
    px = img.load()
    fondo_ = []
    for y in range(y0, y1):
        for x in range(x0, x1):
            r, g, b = px[x, y][:3]
            if b > g + 20 and b > r + 30 and g - r < 30:
                fondo_.append((r, g, b))
    fondo_.sort(key=sum)
    cristal = fondo_[len(fondo_) // 2] if fondo_ else (24, 32, 72)
    # el cristal entero de un color (sin restos de letras) y una franja de reflejo
    ImageDraw.Draw(img).rectangle(interior, fill=cristal)
    a, b_, c_, _ = interior
    ImageDraw.Draw(img).rectangle((a + 6, b_ + 8, c_ - 6, b_ + 13), fill=tuple(min(255, v + 18) for v in cristal))


def tier_fondo(tier, techo=1.0):
    img = fondo_tier(tier)
    return duotono(img, TIERS[tier], pasos=5, techo=techo).convert('RGBA')


def room_tier(tier):
    c = tier_fondo(tier)
    col = TIERS[tier]
    if tier == 'explorer':
        # entrada libre: Dex camina por el camino abierto hacia la clínica, sin moneda
        c.alpha_composite(silueta('player/dex2d/walk_r_1.png', 6, col), (980, 1216 - 104 * 6 - 20))
    elif tier == 'contender':
        c.alpha_composite(silueta('player/dex2d/idle_0.png', 6, col), (1300, 1216 - 105 * 6 - 20))
    elif tier == 'challenger':
        c.alpha_composite(silueta('player/dex2d/talk_front_0.png', 6, col), (1560, 1216 - 105 * 6 - 20))
    else:
        c.alpha_composite(silueta('player/dex2d/shrug_2.png', 7, col), (1250, 1216 - 105 * 7 - 10))
    vineta(c, fuerza=(0, 40, 90, 140), lados=0)
    if tier != 'explorer':
        insignia(c, tier, 2120, 40)
    if tier == 'champion':
        for (x, y, n) in ((780, 150, 5), (1000, 330, 3), (1580, 110, 4), (1840, 400, 3)):
            brillo(c, x, y, col=col, n=n)
    return c


def tono(col, t):
    return tuple(round(BG[i] + (col[i] - BG[i]) * t) for i in range(3))


def figura(rel, k, col, flip=False, techo=1.0):
    """Personaje del juego en la rampa del tier (4 pasos hasta el color exacto),
    con contorno #06060c: se distingue quién es (pelo, gorra, falda) sin salir
    de la paleta de la Room."""
    im = sprite(rel, 1, flip)
    a = im.split()[3].point(lambda v: 255 if v > 100 else 0)
    g = ImageOps.autocontrast(ImageOps.grayscale(im.convert('RGB')), cutoff=2)
    lv = [tono(col, t * techo) for t in (0.62, 0.8, 0.92, 1.0)]
    g = g.point(lambda v: min(3, v * 4 // 256))
    rgb = Image.new('RGB', im.size)
    px, gp = rgb.load(), g.load()
    for y in range(im.height):
        for x in range(im.width):
            px[x, y] = lv[gp[x, y]]
    s = rgb.convert('RGBA')
    s.putalpha(a)
    pad = Image.new('RGBA', (im.width + 2, im.height + 2), (0, 0, 0, 0))
    pad.paste(s, (1, 1))
    pad = contorno(pad)
    return pad.resize((pad.width * k, pad.height * k), Image.NEAREST)


def plantar(c, rel, x, pie, k, col, flip=False, techo=1.0):
    """Apoya la figura en el suelo: sombra de contacto y pies en y=pie."""
    s = figura(rel, k, col, flip, techo)
    sombra(c, x, pie - k, int(s.width * 1.05), h=k * 5, a=170)
    c.alpha_composite(s, (int(x - s.width / 2), int(pie - s.height + k)))


# Elencos por sub-tier: personajes distintos del juego (Dex en varias poses,
# los monos de la piscina, Penny la recepcionista). (sprite, espejo)
DEX = 'player/dex2d/'
ELENCO_5 = [('player/Ape-Idle-1.png', False), (DEX + 'talk_front_0.png', False),
            ('npcs/receptionist.png', False), (DEX + 'shrug_2.png', False),
            ('player/Ape-Walk-Left-1.png', False)]
ELENCO_15_DELANTE = [(DEX + 'walk_r_3.png', False), ('player/Ape-Idle-1.png', False),
                     ('npcs/receptionist.png', False), (DEX + 'idle_0.png', False),
                     ('player/Ape-Walk-Right-1.png', True), (DEX + 'tic_glasses_2.png', False),
                     ('npcs/receptionist_talk.png', True), (DEX + 'walk_l_3.png', False)]
ELENCO_15_DETRAS = [('player/Ape-Idle-3.png', True), (DEX + 'shrug_2.png', False),
                    ('player/Ape-Walk-Left-1.png', False), (DEX + 'talk_front_1.png', False),
                    ('npcs/receptionist.png', True), ('player/Ape-Walk-Right-2.png', False),
                    (DEX + 'pick_r_mid_2.png', False)]


def figuras(c, n, col, suelo=1190):
    """n=2: duelo (dos personajes distintos, de perfil, mirándose);
    n=5: una fila de cinco; n=15: ocho delante + siete detrás en los huecos."""
    if n == 2:
        plantar(c, DEX + 'talk_r_0.png', 1130, suelo, 7, col)
        plantar(c, 'player/Ape-Walk-Left-1.png', 1730, suelo, 7, col)
        brillo(c, 1431, 640, col=col, n=5)
        return
    if n == 5:
        for i, (rel, fl) in enumerate(ELENCO_5):
            plantar(c, rel, 1431 + (i - 2) * 300, suelo, 6, col, flip=fl)
        return
    paso = 238
    for j, (rel, fl) in enumerate(ELENCO_15_DETRAS):
        plantar(c, rel, int(1431 + (j - 3) * paso), suelo - 95, 4, col, flip=fl, techo=0.82)
    for j, (rel, fl) in enumerate(ELENCO_15_DELANTE):
        plantar(c, rel, int(1431 + (j - 3.5) * paso), suelo, 4, col, flip=fl)


def fondo_triage():
    # Sala de tratamiento encuadrada a la izquierda del monitor «IDENTITY REVEAL»
    # (queda fuera del lienzo): sin un solo rótulo y llenando 2862x1216 entero.
    return fondo('treatment_room', zoom=1.2, cx=0.0, cy=1.0)


def room_sub(tier, modo, n):
    col = TIERS[tier]
    img = fondo_triage() if modo == 'triage' else fondo_tier(tier)
    c = duotono(img, col, pasos=5, techo=0.45).convert('RGBA')
    if modo == 'campaign':
        pal = dict(col=tono(col, 0.62), d=tono(col, 0.4), luz=tono(col, 0.8), papel=tono(col, 0.9),
                   papel2=tono(col, 0.55), col2=tono(col, 0.5), clip=tono(col, 0.9))
    if modo == 'triage':
        reticula(c, 560, 90, 2300, 1120, col=col, largo=12)
        ecg(c, 600, 2260, 200, col=col, picos=(0.18, 0.5, 0.82))
    figuras(c, n, col, suelo=SUELO.get((tier, modo), 1190))
    if modo == 'campaign':
        # expedientes apoyados en el suelo, a los lados del grupo
        if n == 5:
            expedientes(c, 470, 960, n=3, sello=col, pal=pal)
            expedientes(c, 2140, 1000, n=2, sello=col, pal=pal)
        else:  # el grupo de 15 ocupa la zona segura: los expedientes, a los lados
            expedientes(c, 220, 960, n=3, sello=col, pal=pal)
            expedientes(c, 2400, 1000, n=2, sello=col, pal=pal)
    # sin escalón lateral (lados=0): no deja costura vertical en x=481/2381
    vineta(c, fuerza=(0, 30, 70, 120), lados=0)
    return c


SUELO = {}


def rooms():
    out = {}
    for t in TIERS:
        out[f'room-tier-{t}'] = (lambda t=t: room_tier(t))
    for t in TIERS:
        for modo, n, etiqueta in (('triage', 2, 'triage-1v1'), ('triage', 5, 'triage-5'),
                                  ('triage', 15, 'triage-15'), ('campaign', 5, 'campaign-5'),
                                  ('campaign', 15, 'campaign-15')):
            out[f'room-{t}-{etiqueta}'] = (lambda t=t, m=modo, n=n: room_sub(t, m, n))
    return out


# ---------------------------------------------------------------- índice y hojas
DESCRIPCION = {
    'torneo-pagado-triage-1': 'Torneo PAGADO · Triage · vestíbulo: lupa sobre la mesa de Penny con una ficha $PLAYR; cronómetro.',
    'torneo-pagado-triage-2': 'Torneo PAGADO · Triage · piscina de recuperación: ficha $PLAYR flotando entre los monos bajo la lupa; retícula y ECG.',
    'torneo-pagado-triage-3': 'Torneo PAGADO · Triage · sala de servidores: Dex en el rack, ficha $PLAYR encajada y ampliada; cronómetro y ECG.',
    'torneo-pagado-campaign-1': 'Torneo PAGADO · Campaign · casa al atardecer: Dex llega, la ficha $PLAYR brilla junto al porche; expedientes.',
    'torneo-pagado-campaign-2': 'Torneo PAGADO · Campaign · azotea de noche: la ficha $PLAYR sale como luna; Dex y expedientes.',
    'torneo-pagado-campaign-3': 'Torneo PAGADO · Campaign · cuarto de los monitores: Dex con disfraz de mono, pila de fichas $PLAYR en la mesa; expedientes.',
    'torneo-privado-triage-1': 'Torneo PRIVADO · Triage · sala de espera de la clínica: Private Pass clavados en un tablón, bajo la lupa; cronómetro.',
    'torneo-privado-triage-2': 'Torneo PRIVADO · Triage · sala de tratamiento: Private Pass sobre la bandeja médica, ampliado; retícula y ECG.',
    'torneo-privado-triage-3': 'Torneo PRIVADO · Triage · meme-lab: Private Pass flotando en el tanque verde bajo la lupa; cronómetro.',
    'torneo-privado-campaign-1': 'Torneo PRIVADO · Campaign · vestíbulo: Penny le tiende un Private Pass a Dex; expedientes.',
    'torneo-privado-campaign-2': 'Torneo PRIVADO · Campaign · clínica por fuera: Private Pass clavados en la puerta; Dex llega por el camino.',
    'torneo-privado-campaign-3': 'Torneo PRIVADO · Campaign · sótano: tablón de corcho con tres Private Pass; Dex se encoge de hombros.',
    'torneo-pagado-triage-4': 'Torneo PAGADO · Triage · sótano de la bombilla: la lupa encuentra una ficha $PLAYR junto al teclado; cronómetro y ECG.',
    'torneo-pagado-campaign-4': 'Torneo PAGADO · Campaign · montaña al atardecer: Dex sube el camino, la ficha $PLAYR asoma como sol; expedientes.',
    'torneo-privado-triage-4': 'Torneo PRIVADO · Triage · sala de servidores: Private Pass en una ranura del rack, ampliado; retícula.',
    'torneo-privado-campaign-4': 'Torneo PRIVADO · Campaign · piscina: Chad en su flotador enseña un Private Pass; Dex lo mira.',
    'room-tier-explorer': 'Room tier EXPLORER (#38FF00) · camino abierto hacia la clínica, sin moneda ni galones: entrada libre.',
    'room-tier-contender': 'Room tier CONTENDER (#00C8FF) · la calle (casa de Adrian) · escudo con 1 galón.',
    'room-tier-challenger': 'Room tier CHALLENGER (#8840E6) · el vestíbulo (dentro) · escudo con 2 galones.',
    'room-tier-champion': 'Room tier CHAMPION (#FFB800) · la azotea (arriba del todo) · escudo con 3 galones + estrella + destellos.',
}
for _t in TIERS:
    for _e, _d in (('triage-1v1', 'Triage 1v1: duelo, Dex y un mono de perfil frente a frente junto al sillón de la sala de tratamiento; retícula + ECG'),
                   ('triage-5', 'Triage 5 jugadores: fila de 5 personajes distintos (monos, Dex, Penny) en la sala de tratamiento; retícula + ECG'),
                   ('triage-15', 'Triage 15 jugadores: 8 delante + 7 detrás (monos, Dex en varias poses, Penny) en la sala de tratamiento; retícula + ECG'),
                   ('campaign-5', 'Campaign 5 jugadores: fila de 5 personajes distintos en la escena del tier; expedientes'),
                   ('campaign-15', 'Campaign 15 jugadores: 8 delante + 7 detrás en la escena del tier; expedientes a los lados')):
        DESCRIPCION[f'room-{_t}-{_e}'] = f'Room sub-tier {_t.upper()} (#%02X%02X%02X) · {_d}.' % TIERS[_t]


def indice(salida, nombres):
    with open(os.path.join(salida, 'INDICE.md'), 'w') as f:
        f.write('# Portadas Compete-2-Win · ZEROadventure (F6.1)\n\n')
        f.write('Todas 2862x1216 PNG (plantilla TOURNAMENT_and_ROOM_COVER_TEMPLATE.psd); '
                'lo importante dentro de la zona segura central 1900x1216 (x 481-2381). Sin texto añadido.\n'
                'Generadas con scripts/funtico/assets/portadas_compete.py (rama funtico/f6-1).\n\n')
        f.write('| Archivo | Qué es |\n|---|---|\n')
        for n in nombres:
            f.write(f'| {n}.png | {DESCRIPCION.get(n, "")} |\n')
        f.write('| contacto-torneos.png | Hoja de contacto de los torneos (no se sube) |\n')
        f.write('| contacto-rooms.png | Hoja de contacto de las Rooms (no se sube) |\n')


def hoja(salida, nombres, archivo, cols, ancho=3000, titulo=''):
    """Hoja de contacto (solo para revisar, no se sube). Las marcas amarillas cortas
    arriba y abajo de cada miniatura señalan los límites de la zona segura; NO
    están en los PNG finales."""
    from PIL import ImageFont
    f_lab = ImageFont.load_default(size=22)
    f_tit = ImageFont.load_default(size=28)
    tw = (ancho - (cols + 1) * 16) // cols
    th = round(tw * H / W)
    filas = math.ceil(len(nombres) / cols)
    lab, cab = 36, 90
    hoja_ = Image.new('RGB', (ancho, cab + filas * (th + lab + 16) + 16), BG)
    d = ImageDraw.Draw(hoja_)
    d.text((16, 14), titulo, fill=YELLOW, font=f_tit)
    d.text((16, 52), 'Marcas amarillas arriba/abajo = límites de la zona segura 1900x1216 '
           '(x 481-2381). Solo en esta hoja; los PNG no las llevan.', fill=LILAC, font=f_lab)
    for i, n in enumerate(nombres):
        if n is None:  # hueco para cuadrar las filas
            continue
        im = Image.open(os.path.join(salida, n + '.png')).convert('RGB')
        im = im.resize((tw, th), Image.LANCZOS)
        x = 16 + (i % cols) * (tw + 16)
        y = cab + (i // cols) * (th + lab + 16)
        hoja_.paste(im, (x, y))
        for sx in (x + round(SAFE_X0 * tw / W), x + round(SAFE_X1 * tw / W)):
            d.rectangle((sx - 1, y - 8, sx + 1, y - 1), fill=YELLOW)
            d.rectangle((sx - 1, y + th, sx + 1, y + th + 7), fill=YELLOW)
        d.text((x + 2, y + th + 9), n + '.png', fill=WHITE, font=f_lab)
    hoja_.save(os.path.join(salida, archivo))


# ---------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--repo', default='.')
    ap.add_argument('--descargas', required=True)
    ap.add_argument('--salida', required=True)
    ap.add_argument('--solo', default='*')
    a = ap.parse_args()
    R['repo'] = os.path.abspath(a.repo)
    R['desc'] = os.path.abspath(a.descargas)
    os.makedirs(a.salida, exist_ok=True)
    todo = dict(TORNEOS)
    todo.update(rooms())
    for nombre, fn in todo.items():
        if not fnmatch.fnmatch(nombre, a.solo):
            continue
        img = fn().convert('RGB')
        assert img.size == (W, H), (nombre, img.size)
        img.save(os.path.join(a.salida, nombre + '.png'), optimize=False)
        print(nombre)
    if a.solo == '*':
        nombres = list(todo)
        indice(a.salida, nombres)
        hoja(a.salida, [n for n in nombres if n.startswith('torneo-')], 'contacto-torneos.png', 4,
             titulo='Torneos Compete-2-Win (16): pagados $PLAYR y privados Private Pass')
        rooms_ = [n for n in nombres if n.startswith('room-tier-')] + [None]
        for t in TIERS:
            rooms_ += [n for n in nombres if n.startswith(f'room-{t}-')]
        hoja(a.salida, rooms_, 'contacto-rooms.png', 5,
             titulo='Rooms: 4 tiers (fila 1) y 20 sub-tiers (una fila por tier: Triage 1v1 / 5 / 15, Campaign 5 / 15)')
        print('INDICE.md, contacto-torneos.png, contacto-rooms.png')


if __name__ == '__main__':
    main()
