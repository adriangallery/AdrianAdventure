# Esqueletos de Dex v2

Generan los esqueletos COCO-18 que se mandan a PixelLab `animate_with_skeleton_v3` (lienzo 72x112, coordenadas 0-1).
El punto de partida de cada vista sale de `estimate_skeleton` sobre el sprite original: `raw/side_kp.json`
(perfil, Left.png), `front_kp.json` (de frente, Idle-1.png) y `raw/back_kp.json` (de espaldas, Back-Left.png).

- `walk_side.py`: andar de perfil de 8 fotogramas. TH/KN = ángulo del muslo y doblez de la rodilla por fase; el pie
  más bajo se apoya siempre en el suelo (de ahí sale el bote). Escribe `walk_side_kp2.json` y una hoja de control.
- `talk_front.py`: gestos de hablar de frente (POSES y SEQ). Escribe `talk_front_kp.json`.
- `walk_vertical.py <kp_base.json> <salida.json> south|north`: andar hacia la cámara o de espaldas.

Lo que se aprendió el 29-nov:
- `write_motion_frames` (que PixelLab escriba el movimiento) dio un andar agachado y sin zancada: mejor esqueletos a mano.
- En vistas de frente o de espaldas hay que exagerar el movimiento (5-8 px de rodilla) o los fotogramas salen casi iguales.
- PixelLab no respeta la cara: por eso `../build.py` pega la cabeza original encima de cada fotograma.
- Cuota gratuita: 1 tarea a la vez; cada animación de 4-14 fotogramas cuesta 3 generaciones (cupo diario de bonificación).
