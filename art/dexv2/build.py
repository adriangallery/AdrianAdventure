#!/usr/bin/env python3
"""Dex v2 (prueba ?dex=v2): cuerpo nuevo animado con PixelLab + la CABEZA ORIGINAL de Dex píxel a píxel.

Entradas
  art/dexv2/raw/<anim>/f0..f7.png  fotogramas de PixelLab (animate_with_skeleton_v3, lienzo 72x112; los esqueletos
                                   usados están en raw/*.json). walk_e = perfil hacia la derecha, walk_s = hacia la
                                   cámara, walk_n = de espaldas, talk_s = hablar de frente, talk_e = hablar de perfil.
  assets/sprites/player/{Left,Idle-1,Back-Left}.png  el Dex original (de ahí sale la cabeza, sin tocar).

Qué hace
  1. Para cada fotograma busca el desplazamiento (dx, dy) en el que la cabeza original encaja mejor y la pega encima;
     lo que PixelLab dibujó en la caja de la cabeza fuera de su silueta se borra (pelo o cara inventados).
     La cara de salida es SIEMPRE la original.
  2. Bocas: solo cambian 2-3 filas de píxeles de la boca (closed, open, wide, oo); el resto de la cara es idéntico.
  3. Recorta a lo alto con los pies en la última fila (misma caja para todos los fotogramas de una animación) y
     escribe assets/sprites/player/dexv2/*.png (src/systems/DexV2.ts sabe cuántos hay). Izquierda = espejo.

Uso:  python3 art/dexv2/build.py
"""
import glob, os
import numpy as np
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SRC = os.path.join(ROOT, 'assets', 'sprites', 'player')
RAW = os.path.join(os.path.dirname(__file__), 'raw')
OUT = os.path.join(SRC, 'dexv2')
W, H, HEAD_ROWS = 72, 112, 22
MOUTHS = ['closed', 'open', 'wide', 'oo']
# hablar de perfil: rehecho el 6-dic con gestos de mano al pecho (raw/talk_side_kp2.json); valen los 8
TALK_E_KEEP = None
# reposo: respiración de 1 px (tronco, brazos y cabeza suben 1 px; la cintura se estira), 2 fotogramas
IDLE_FRAMES = 2

K = (0, 0, 0, 255); IN = (92, 20, 24, 255); TEETH = (244, 236, 224, 255); TONG = (170, 52, 60, 255)


def mouths_side(a):  # Left.png (mira a la derecha): boca fila 18 cols 12-15; barbilla 19-21
    out = {'closed': a.copy()}
    b = a.copy(); b[19, 12:15] = IN; b[19, 15] = K; b[20, 12:16] = K; out['open'] = b
    c = a.copy(); c[19, 12:15] = TEETH; c[19, 15] = K; c[20, 12:15] = IN; c[20, 15] = K; c[21, 12:16] = K; out['wide'] = c
    d = a.copy(); d[18, 14:16] = K; d[18, 12:14] = a[17, 12:14]; d[19, 13:15] = IN; d[19, 15] = K; d[20, 13:15] = K; out['oo'] = d
    return out


def mouths_front(a):  # Idle-1.png: boca fila 18 cols 15-18
    out = {'closed': a.copy()}
    b = a.copy(); b[19, 15] = K; b[19, 16:18] = IN; b[19, 18] = K; b[20, 15:19] = K; out['open'] = b
    c = a.copy(); c[19, 15] = K; c[19, 16:18] = TEETH; c[19, 18] = K; c[20, 15] = K; c[20, 16:18] = TONG; c[20, 18] = K; c[21, 15:19] = K; out['wide'] = c
    d = a.copy(); d[18, 15] = a[17, 15]; d[18, 18] = a[17, 18]; d[19, 16:18] = IN; d[19, 15] = K; d[19, 18] = K; d[20, 16:18] = K; out['oo'] = d
    return out


def load(name):
    return np.array(Image.open(os.path.join(SRC, name)).convert('RGBA'))


def pad(a):
    """El sprite original en el lienzo de PixelLab (centrado, pies 4 px sobre el borde), como se le mandó."""
    ys, xs = np.where(a[:, :, 3] > 0)
    a = a[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    c = np.zeros((H, W, 4), np.uint8)
    h, w = a.shape[:2]
    c[H - h - 4:H - 4, (W - w) // 2:(W - w) // 2 + w] = a
    return c.astype(int)


def find_offset(g, src):
    ys, _ = np.where(src[:, :, 3] > 0)
    top = ys.min(); head = src[top:top + HEAD_ROWS]; hm = head[:, :, 3] > 0; best = None
    for dy in range(-14, 9):   # coger: la cabeza baja hasta ~12 px al agacharse
        for dx in range(-10, 11):
            y0 = top + dy
            if y0 < 0:
                continue
            sub = np.zeros_like(head); x0 = max(0, dx); x1 = min(W, head.shape[1] + dx)
            sub[:, x0 - dx:x1 - dx] = g[y0:y0 + HEAD_ROWS, x0:x1]
            m = hm & (sub[:, :, 3] > 0)
            cost = np.abs(sub[:, :, :3] - head[:, :, :3])[m].sum() / (m.sum() + 1) + (hm & (sub[:, :, 3] == 0)).sum() * 40
            if best is None or cost < best[0]:
                best = (cost, dx, dy)
    return top, best[1], best[2]


def paste(g, variant, top, dx, dy):
    head = variant[top:top + HEAD_ROWS]; hm = head[:, :, 3] > 0; out = g.copy(); y0 = top + dy
    for yy in range(HEAD_ROWS):
        for xx in range(-3, W + 3):
            X = xx + dx
            if not 0 <= X < W:
                continue
            if 0 <= xx < W and hm[yy, xx]:
                out[y0 + yy, X] = head[yy, xx]
            elif yy < HEAD_ROWS - 3:
                out[y0 + yy, X] = [0, 0, 0, 0]
    return out.astype(np.uint8)


def raw(anim):
    return [np.array(Image.open(f).convert('RGBA')).astype(int) for f in sorted(glob.glob(os.path.join(RAW, anim, 'f*.png')))]


def crop_feet(frames):
    """Misma caja para toda la animación: ancho completo (centro = centro del lienzo), pies en la última fila."""
    bottom = max(np.where(f[:, :, 3] > 0)[0].max() for f in frames)
    top = min(np.where(f[:, :, 3] > 0)[0].min() for f in frames)
    return [f[top:bottom + 1] for f in frames]


def belt_row(a):
    """Primera fila del vaquero (azul) por debajo de la mitad: ahí se estira la cintura al respirar."""
    h = a.shape[0]
    for y in range(h // 3, h):
        px = a[y][a[y, :, 3] > 0].astype(int)
        if len(px) and ((px[:, 2] > px[:, 0] + 30) & (px[:, 2] > 90)).sum() >= max(3, len(px) // 2):
            return y
    raise SystemExit('dexv2: no encuentro la cintura')


def save(img, name):
    Image.fromarray(img).save(os.path.join(OUT, name + '.png'))


def main():
    os.makedirs(OUT, exist_ok=True)
    for f in glob.glob(os.path.join(OUT, '*.png')):
        os.remove(f)
    side, front, back = pad(load('Left.png')), pad(load('Idle-1.png')), pad(load('Back-Left.png'))
    ms = {k: pad(v) for k, v in mouths_side(load('Left.png')).items()}
    mf = {k: pad(v) for k, v in mouths_front(load('Idle-1.png')).items()}
    anims = {}

    def walk(anim, src_head, name, mirror_to=None):
        fr = [paste(g, src_head, *find_offset(g, src_head)) for g in raw(anim)]
        fr = crop_feet(fr)
        for i, f in enumerate(fr):
            save(f, f'{name}_{i}')
            if mirror_to:
                save(f[:, ::-1].copy(), f'{mirror_to}_{i}')
        h = fr[0].shape[0]
        anims[name] = (len(fr), W, h)
        if mirror_to:
            anims[mirror_to] = (len(fr), W, h)

    walk('walk_e', side, 'walk_right', 'walk_left')
    walk('walk_s', front, 'walk_down')
    walk('walk_n', back, 'walk_up')

    def talk(anim, src_head, mouths, name, keep=None, mirror_to=None):
        bodies = raw(anim)
        if keep:
            bodies = [bodies[i] for i in keep]
        offs = [find_offset(g, src_head) for g in bodies]
        allf = {(b, m): paste(g, mouths[m], *offs[b]) for b, g in enumerate(bodies) for m in MOUTHS}
        keys = list(allf)
        cropped = dict(zip(keys, crop_feet([allf[k] for k in keys])))
        for (b, m), f in cropped.items():
            save(f, f'{name}_{b}_{m}')
            if mirror_to:
                save(f[:, ::-1].copy(), f'{mirror_to}_{b}_{m}')
        h = next(iter(cropped.values())).shape[0]
        anims[name] = (len(bodies), W, h)
        if mirror_to:
            anims[mirror_to] = (len(bodies), W, h)

    talk('talk_s', front, mf, 'talk_front')
    talk('talk_e', side, ms, 'talk_right', keep=TALK_E_KEEP, mirror_to='talk_left')
    walk('pick_e', side, 'pick_right', 'pick_left')

    def idle(src_name, name, mirror_to=None):
        """Respirar: del primer cuerpo de hablar con la boca cerrada; el tronco sube 1 px y la cintura se estira."""
        a = np.array(Image.open(os.path.join(OUT, src_name + '.png')).convert('RGBA'))
        waist = belt_row(a)
        # una fila más de alto para no cortar el pelo al subir; los pies siguen en la última fila
        base = np.concatenate([np.zeros((1,) + a.shape[1:], a.dtype), a])
        up = np.concatenate([a[:waist], a[waist - 1:]])   # encima de la cintura sube 1 px; la fila de la cintura se repite
        for i, f in enumerate([base, up][:IDLE_FRAMES]):
            save(f, f'{name}_{i}')
            if mirror_to:
                save(f[:, ::-1].copy(), f'{mirror_to}_{i}')
        anims[name] = (IDLE_FRAMES, W, a.shape[0] + 1)
        if mirror_to:
            anims[mirror_to] = (IDLE_FRAMES, W, a.shape[0] + 1)

    idle('talk_front_0_closed', 'idle_front')
    idle('talk_right_0_closed', 'idle_right', 'idle_left')

    print('dexv2:', {k: v[0] for k, v in anims.items()}, len(glob.glob(os.path.join(OUT, '*.png'))), 'PNG')


if __name__ == '__main__':
    main()
