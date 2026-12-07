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
- `side_skel.py <raíz del repo>`: hablar de perfil (`raw/talk_side_kp2.json`) y coger (`raw/pick_side_kp.json`), con
  ángulos de brazo y antebrazo por fotograma y una hoja de control encima del sprite.

Lo que se aprendió el 6-dic:
- Hablar de perfil: brazo cerca del cuerpo y antebrazo hacia arriba y delante (mano al pecho, palma abierta) sale
  natural; el brazo estirado del 29-nov parecía un robot. Con `view: side` salieron bien los 8 fotogramas a la primera.
- Coger: si la acción dice «pick up an object», PixelLab DIBUJA el objeto (en el suelo y en la mano). Hay que pedir
  «empty hands, nothing held» en la descripción y «reaching with empty open hands» en la acción.
- Al agacharse la cabeza baja ~12 px: `build.py` busca la cabeza en dy -14..8 (antes ±8). Las salidas de andar y
  hablar de frente no cambiaron con el rango nuevo (comprobado con git diff).
- Zapatos grises del andar de espaldas (fotogramas 2 y 6): se arreglan sin generar, injertando el pie levantado de otro
  fotograma (5 y 1) bajo el bajo del pantalón y quitando píxeles sueltos (grupos < 5).
- Reposo: respirar no necesita PixelLab: `build.py` sube 1 px lo de encima de la cintura (2 fotogramas).
