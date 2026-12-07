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
W, H, HEAD_ROWS = 72, 112, 22   # lienzo por defecto; hablar de frente va en 96x112 y estirarse en 96x128
MOUTHS = ['closed', 'open', 'wide', 'oo']
# hablar de perfil: rehecho el 6-dic con gestos de mano al pecho (raw/talk_side_kp2.json); valen los 8
TALK_E_KEEP = None
# reposo: respiración 0/+1/+2/+1 px (tronco, brazos y cabeza suben; la cintura se estira), 4 fotogramas
IDLE_LIFTS = [0, 1, 2, 1]
# tics de reposo (de frente): fotogramas de PixelLab que se usan, en orden
TIC_KEEP = {'tic_phone': None, 'tic_tap': [0, 1, 2, 3], 'tic_stretch': None}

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


def pad(a, w_=W, h_=H):
    """El sprite original en el lienzo de PixelLab (centrado, pies 4 px sobre el borde), como se le mandó."""
    ys, xs = np.where(a[:, :, 3] > 0)
    a = a[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    H, W = h_, w_
    c = np.zeros((H, W, 4), np.uint8)
    h, w = a.shape[:2]
    c[H - h - 4:H - 4, (W - w) // 2:(W - w) // 2 + w] = a
    return c.astype(int)


def find_offset(g, src):
    W = g.shape[1]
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


def dilate(m, r):
    o = m.copy()
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            o |= np.roll(np.roll(m, dy, 0), dx, 1)
    return o


def paste(g, variant, top, dx, dy, sil=False):
    """Pega la cabeza original. Por defecto borra lo demás de la caja de la cabeza (pelo o cara inventados);
    con sil=True solo borra junto a la silueta (2 px), para no comerse las manos que suben por encima (estirarse)."""
    W = g.shape[1]
    head = variant[top:top + HEAD_ROWS]; hm = head[:, :, 3] > 0; out = g.copy(); y0 = top + dy
    near = dilate(np.pad(hm, ((0, 0), (3, 3))), 2) if sil else None
    for yy in range(HEAD_ROWS):
        for xx in range(-3, W + 3):
            X = xx + dx
            if not 0 <= X < W:
                continue
            if 0 <= xx < W and hm[yy, xx]:
                out[y0 + yy, X] = head[yy, xx]
            elif yy < HEAD_ROWS - 3 and (not sil or near[yy, xx + 3]):
                out[y0 + yy, X] = [0, 0, 0, 0]
    return out.astype(np.uint8)


def swap_head(g, front, side, flip=False):
    """Mirar a un lado: cuerpo de frente + la cabeza ORIGINAL de perfil (Left.png, o su espejo), unida por el cuello."""
    top, dx, dy = find_offset(g, front)
    out = paste(g, front, top, dx, dy)
    fh = front[top:top + HEAD_ROWS - 3, :, 3] > 0
    for yy, xx in zip(*np.where(fh)):          # fuera la cabeza de frente (menos el cuello)
        X = xx + dx
        if 0 <= X < out.shape[1]:
            out[top + dy + yy, X] = 0
    s = side[:, ::-1] if flip else side
    stop = np.where(s[:, :, 3] > 0)[0].min(); sh = s[stop:stop + HEAD_ROWS - 3]; sm = sh[:, :, 3] > 0
    cx = lambda m: np.where(m[-4:].any(0))[0].mean()   # centro de la barbilla/cuello
    sdx = int(round(cx(fh) + dx - cx(sm)))
    y0 = top + dy + (HEAD_ROWS - 3) - sh.shape[0]
    for yy, xx in zip(*np.where(sm)):
        X = xx + sdx
        if 0 <= X < out.shape[1]:
            out[y0 + yy, X] = sh[yy, xx]
    return out


def raw(anim):
    return [np.array(Image.open(f).convert('RGBA')).astype(int) for f in sorted(glob.glob(os.path.join(RAW, anim, 'f*.png')))]


def crop_feet(frames):
    """Misma caja para toda la animación: ancho completo (centro = centro del lienzo), pies en la última fila."""
    bottom = max(np.where(f[:, :, 3] > 0)[0].max() for f in frames)
    top = min(np.where(f[:, :, 3] > 0)[0].min() for f in frames)
    return [f[top:bottom + 1].astype(np.uint8) for f in frames]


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
    L, F, B = load('Left.png'), load('Idle-1.png'), load('Back-Left.png')
    sized = lambda a, g: pad(a, g.shape[1], g.shape[0])   # el original en el lienzo de ESE fotograma
    side, front, back = pad(L), pad(F), pad(B)
    anims = {}

    def walk(anim, src_head, name, mirror_to=None, keep=None, sil=False):
        bodies = raw(anim)
        if keep:
            bodies = [bodies[i] for i in keep]
        fr = []
        for g in bodies:
            h0 = sized(src_head, g)
            fr.append(paste(g, h0, *find_offset(g, h0), sil=sil))
        fr = crop_feet(fr)
        for i, f in enumerate(fr):
            save(f, f'{name}_{i}')
            if mirror_to:
                save(f[:, ::-1].copy(), f'{mirror_to}_{i}')
        h, w = fr[0].shape[:2]
        anims[name] = (len(fr), w, h)
        if mirror_to:
            anims[mirror_to] = (len(fr), w, h)

    walk('walk_e', side, 'walk_right', 'walk_left')
    walk('walk_s', front, 'walk_down')
    walk('walk_n', back, 'walk_up')

    def talk(anim, src_img, mouth_fn, name, keep=None, mirror_to=None):
        bodies = raw(anim)
        if keep:
            bodies = [bodies[i] for i in keep]
        g0 = bodies[0]
        mouths = {k: pad(v, g0.shape[1], g0.shape[0]) for k, v in mouth_fn(src_img).items()}
        offs = [find_offset(g, mouths['closed']) for g in bodies]
        allf = {(b, m): paste(g, mouths[m], *offs[b]) for b, g in enumerate(bodies) for m in MOUTHS}
        keys = list(allf)
        cropped = dict(zip(keys, crop_feet([allf[k] for k in keys])))
        for (b, m), f in cropped.items():
            save(f, f'{name}_{b}_{m}')
            if mirror_to:
                save(f[:, ::-1].copy(), f'{mirror_to}_{b}_{m}')
        h, w = next(iter(cropped.values())).shape[:2]
        anims[name] = (len(bodies), w, h)
        if mirror_to:
            anims[mirror_to] = (len(bodies), w, h)

    # hablar de frente: rehecho el 7-dic en 96x112 (las manos tocaban el borde de 72)
    talk('talk_s', F, mouths_front, 'talk_front')
    talk('talk_e', L, mouths_side, 'talk_right', keep=TALK_E_KEEP, mirror_to='talk_left')
    walk('pick_e', side, 'pick_right', 'pick_left')

    # tics de reposo de frente (7-dic): móvil, golpecito con el pie, estirarse; y mirar a un lado (sin generar)
    walk('tic_phone', front, 'tic_phone', keep=TIC_KEEP['tic_phone'])
    walk('tic_tap', front, 'tic_tap', keep=TIC_KEEP['tic_tap'])
    walk('tic_stretch', front, 'tic_stretch', keep=TIC_KEEP['tic_stretch'], sil=True)
    g = raw('talk_s')[0]
    look = crop_feet([swap_head(g, sized(front, g), sized(side, g), flip=f) for f in (False, True)])
    save(look[0], 'tic_look_right_0'); save(look[1], 'tic_look_left_0')
    anims['tic_look'] = (1, look[0].shape[1], look[0].shape[0])

    def idle(src_name, name, mirror_to=None):
        """Respirar: del primer cuerpo de hablar con la boca cerrada; lo de encima de la cintura sube 0/1/2/1 px
        y la fila de la cintura se repite (se estira). Dos filas más de alto para no cortar el pelo."""
        a = np.array(Image.open(os.path.join(OUT, src_name + '.png')).convert('RGBA'))
        waist = belt_row(a); top_up = max(IDLE_LIFTS)
        for i, n in enumerate(IDLE_LIFTS):
            f = np.concatenate([np.zeros((top_up - n,) + a.shape[1:], a.dtype), a[:waist]] + [a[waist - 1:waist]] * n + [a[waist:]])
            save(f, f'{name}_{i}')
            if mirror_to:
                save(f[:, ::-1].copy(), f'{mirror_to}_{i}')
        anims[name] = (len(IDLE_LIFTS), a.shape[1], a.shape[0] + top_up)
        if mirror_to:
            anims[mirror_to] = anims[name]

    idle('talk_front_0_closed', 'idle_front')
    idle('talk_right_0_closed', 'idle_right', 'idle_left')
    idle('walk_up_0', 'idle_back')   # de espaldas: el primer paso del andar hacia arriba, respirando (sirve también para hablar)

    print('dexv2:', {k: v[0] for k, v in anims.items()}, len(glob.glob(os.path.join(OUT, '*.png'))), 'PNG')


if __name__ == '__main__':
    main()
