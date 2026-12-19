#!/bin/bash
# Monta docs/steam/tienda/trailer.mp4 (1920x1080, <=60 s) a partir de zeroadventure-trailer-x.mp4 (tramos sin web3/cripto) + 2 capturas.
# Uso: montar.sh <zeroadventure-trailer-x.mp4>   (desde la raiz del repo)
set -e
SRC="$1"; C=docs/steam/tienda/capturas
turno-pesado -e 4 -n STEAM_LANZAMIENTO -- nice ffmpeg -v error -y -i "$SRC" -loop 1 -t 4 -i $C/02-lobby.jpg -loop 1 -t 4 -i $C/06-server-room.jpg \
 -filter_complex_script scripts/trailer-steam/filtro.txt -map '[vx]' -map '[ax]' -c:v libx264 -preset slow -crf 24 -maxrate 6M -bufsize 12M -r 30 \
 -c:a aac -b:a 160k -movflags +faststart docs/steam/tienda/trailer.mp4
