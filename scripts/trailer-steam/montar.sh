#!/bin/bash
# Monta docs/steam/tienda/trailer.mp4 (1920x1080, <=60 s) a partir de zeroadventure-trailer-x.mp4 (tramos sin web3/cripto) + 2 capturas.
# Uso (desde la raiz del repo; en el iMac, envuelto en el semaforo):
#   turno-pesado -n STEAM_LANZAMIENTO -- bash scripts/trailer-steam/montar.sh <zeroadventure-trailer-x.mp4>
# Las capturas entran SIN -loop: zoompan d=120 ya saca 120 fotogramas (4 s) de cada imagen
# (con -loop 1 cada imagen daba cientos de segundos).
set -e
SRC="$1"; C=docs/steam/tienda/capturas
nice ffmpeg -v error -y -i "$SRC" -i $C/02-lobby.jpg -i $C/06-server-room.jpg \
 -filter_complex_script scripts/trailer-steam/filtro.txt -map '[vx]' -map '[ax]' -c:v libx264 -preset slow -crf 24 -maxrate 6M -bufsize 12M -r 30 \
 -c:a aac -b:a 160k -movflags +faststart docs/steam/tienda/trailer.mp4
