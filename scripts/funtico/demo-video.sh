#!/bin/bash
# F4.1 (plan FUNTICO_ADVENTURE): vídeo de demo (~80 s, 1920x1080, H.264 + AAC) y reel de 10 s de la ficha de Funtico.
# Material, todo del build funtico real en modo simulado (?mock=1), por defecto el desplegado en BASE_URL:
#   - Triage en vertical (390x844) CON SONIDO: triage-e2e.mjs en modo VIDEO (MediaRecorder: canvas + WebAudio).
#   - Campaign, capítulo 1 jugado en horizontal (844x390): fotogramas de campaign-gif-e2e.mjs (4 fps, sin sonido).
#   - Destellos de los capítulos 2..5 (estado canónico de campaign.html?chapter=N, entrando por el mapa) y el Hall of
#     Fame: capturas_pagina.mjs con SOLO=07,c2,c3,c4,c5.
#   - Lobby, mapa de casos, diálogo y resultado con estrellas: las capturas de la galería (pagina/capturas/).
# Montaje con ffmpeg: lo vertical o apaisado va sobre el key art oscurecido (sin estirar). El audio es el de la carrera
# de Triage; los tramos de Campaign y las capturas van en silencio (el GIF de Campaign no capta sonido).
# En el iMac: turno-pesado -n FUNTICO_ADVENTURE -- scripts/funtico/demo-video.sh   (tras pagina_juego.py: usa el key art)
# Variables: BASE_URL, OUT (trabajo, /var/tmp/funtico/f4-1/demo), ENTREGA (carpeta entrega-funtico), SKIP_E2E=1,
#   DESTELLOS (capítulos con destello en el vídeo; por defecto «2»: el sótano de los capítulos 3 y 4 tiene un monitor con
#   «MEMECOIN / NFT FLOOR PRICE» y la sala del 5 un póster con monedas y «MINT CONTROL», y la entrega no lleva nada web3).
set -euo pipefail
export LC_ALL=C   # awk y printf con punto decimal (el iMac va en es_ES)
cd "$(dirname "$0")/../.."
BASE_URL=${BASE_URL:-https://funtico-adventure.adrianzero.com}
OUT=${OUT:-/var/tmp/funtico/f4-1/demo}
ENTREGA=${ENTREGA:-/home/adrian/build/orq-funtico/entrega-funtico}
CAP="$ENTREGA/pagina/capturas"
KEY="$ENTREGA/pagina/keyart-1920x1080.png"
FONT="$PWD/assets/fonts/PressStart2P-Regular.ttf"
SEG="$OUT/seg"
export BASE_URL
mkdir -p "$OUT" "$SEG" "$ENTREGA/varios"
[ -f "$KEY" ] || { echo "falta $KEY (corre antes pagina_juego.py)"; exit 1; }

if [ "${SKIP_E2E:-0}" != 1 ]; then
  echo "== capturas: Hall of Fame y destellos de los capítulos 2..5"
  SOLO=07,c2,c3,c4,c5 SHOTS="$OUT/shots" node scripts/funtico/assets/capturas_pagina.mjs || echo "  (alguna captura falló: ver $OUT/shots/capturas.log)"
  echo "== Triage en vertical con sonido"
  VIDEO="$OUT/triage.webm" ONLY=390x844 SHOTS="$OUT/triage-shots" node scripts/funtico/triage-e2e.mjs || echo "  (triage-e2e con avisos)"
  echo "== Campaign, capítulo 1 en horizontal"
  GIF_DIR="$OUT/frames" ONLY=844x390 node scripts/funtico/campaign-gif-e2e.mjs || echo "  (campaign-gif-e2e con avisos)"
fi
[ -f "$OUT/shots/07-hall-of-fame.png" ] && cp "$OUT/shots/07-hall-of-fame.png" "$CAP/"
[ -s "$OUT/triage.webm" ] || { echo "sin vídeo de Triage"; exit 1; }
[ -f "$OUT/frames/844x390/f0001.png" ] || { echo "sin fotogramas de Campaign"; exit 1; }

V="-c:v libx264 -preset veryfast -crf 20 -pix_fmt yuv420p -r 30"
A="-c:a aac -b:a 128k -ar 48000 -ac 2"
SIL="-f lavfi -t 60 -i anullsrc=channel_layout=stereo:sample_rate=48000"
FONDO="[1:v]scale=1920:1080,drawbox=c=0x06060c@0.72:t=fill[bg]"
etiqueta() {  # texto arriba a la izquierda, Press Start 2P, amarillo sobre placa #06060c
  printf "drawbox=x=40:y=40:w=%d:h=76:c=0x06060c@0.85:t=fill,drawtext=fontfile=%s:text='%s':x=64:y=62:fontsize=32:fontcolor=0xf8e848" \
    $(( ${#1} * 32 + 48 )) "$FONT" "$1"
}
quieta() {  # quieta <png> <segundos> <salida> [etiqueta]
  local vf="scale=1920:1080:flags=neighbor"
  [ -n "${4:-}" ] && vf="$vf,$(etiqueta "$4")"
  ffmpeg -y -loglevel error -loop 1 -t "$2" -i "$1" $SIL -vf "$vf" -map 0:v -map 1:a -t "$2" $V $A "$3"
}

echo "== montaje"
rm -rf "$SEG"; mkdir -p "$SEG"
quieta "$KEY" 3 "$SEG/01.mp4"
quieta "$CAP/01-lobby.png" 2.5 "$SEG/02.mp4" "LOBBY"
# Triage: la carrera en vertical a 1080 de alto sobre el key art; hasta 30 s desde el primer segundo, con su sonido
TD=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$OUT/triage.webm" 2>/dev/null || echo 0)
case "$TD" in ''|N/A) TD=$(ffprobe -v error -count_packets -show_entries stream=nb_read_packets -select_streams v -of csv=p=0 "$OUT/triage.webm" | awk '{print $1/30}') ;; esac
TT=$(awk -v d="$TD" 'BEGIN { t = d - 1.5; if (t > 30) t = 30; printf "%.2f", t }')
echo "  triage.webm: ${TD} s, se usan ${TT} s"
ffmpeg -y -loglevel error -ss 1 -t "$TT" -i "$OUT/triage.webm" -loop 1 -i "$KEY" $SIL \
  -filter_complex "$FONDO;[0:v]scale=-2:1080:flags=lanczos,setsar=1[fg];[bg][fg]overlay=(W-w)/2:0:shortest=1,$(etiqueta 'TRIAGE')[v];[0:a]aresample=48000,apad[a]" \
  -map "[v]" -map "[a]" -t "$TT" $V $A "$SEG/03.mp4" \
  || ffmpeg -y -loglevel error -ss 1 -t "$TT" -i "$OUT/triage.webm" -loop 1 -i "$KEY" $SIL \
  -filter_complex "$FONDO;[0:v]scale=-2:1080:flags=lanczos,setsar=1[fg];[bg][fg]overlay=(W-w)/2:0:shortest=1,$(etiqueta 'TRIAGE')[v]" \
  -map "[v]" -map 2:a -t "$TT" $V $A "$SEG/03.mp4"
quieta "$CAP/05-campaign-mapa.png" 3 "$SEG/04.mp4" "CAMPAIGN - 5 CASES"
# Campaign, capítulo 1: los fotogramas 844x390 (4 fps = tiempo real) a 1920 de ancho sobre el key art
NF=$(ls "$OUT/frames/844x390" | wc -l)
CD=$(awk -v n="$NF" 'BEGIN { printf "%.2f", n / 4 }')
ffmpeg -y -loglevel error -framerate 4 -i "$OUT/frames/844x390/f%04d.png" -loop 1 -i "$KEY" $SIL \
  -filter_complex "$FONDO;[0:v]scale=1920:-2:flags=lanczos,setsar=1,fps=30[fg];[bg][fg]overlay=0:(H-h)/2:shortest=1,$(etiqueta 'CASE 1')[v]" \
  -map "[v]" -map 2:a -t "$CD" $V $A "$SEG/05.mp4"
quieta "$CAP/04-campaign-dialogo.png" 2.5 "$SEG/06.mp4" "CASE 2 - THE CLINIC"
DESTELLOS=${DESTELLOS:-2}
i=7
for n in $DESTELLOS; do
  if [ -f "$OUT/shots/demo-ch$n-1.png" ]; then
    ffmpeg -y -loglevel error -framerate 1/0.6 -i "$OUT/shots/demo-ch$n-%d.png" $SIL \
      -vf "scale=1920:1080:flags=neighbor,fps=30,$(etiqueta "CASE $n")" -map 0:v -map 1:a -t 2.4 $V $A "$SEG/$(printf %02d $i).mp4"
    i=$((i + 1))
  else
    echo "  sin destello del capítulo $n"
  fi
done
RES="$SEG/$(printf %02d $i).mp4"
quieta "$CAP/06-campaign-resultado.png" 3 "$RES" "UP TO 3 STARS"; i=$((i + 1))
if [ -f "$CAP/07-hall-of-fame.png" ]; then quieta "$CAP/07-hall-of-fame.png" 2.5 "$SEG/$(printf %02d $i).mp4" "HALL OF FAME"; i=$((i + 1)); fi
quieta "$KEY" 2.5 "$SEG/$(printf %02d $i).mp4"
ls "$SEG"/*.mp4 | sort | sed "s/^/file '/; s/$/'/" > "$OUT/lista.txt"
DEMO="$ENTREGA/varios/demo-funtico.mp4"
ffmpeg -y -loglevel error -f concat -safe 0 -i "$OUT/lista.txt" -c copy -movflags +faststart "$DEMO"

# Reel de 10 s: Triage 3,5 s + capítulo 1 3 s + mapa 1,5 s + resultado con estrellas 2 s
R4="$RES"
ffmpeg -y -loglevel error -i "$SEG/03.mp4" -i "$SEG/05.mp4" -i "$SEG/04.mp4" -i "$R4" -filter_complex \
  "[0:v]trim=4:7.5,setpts=PTS-STARTPTS[v0];[0:a]atrim=4:7.5,asetpts=PTS-STARTPTS[a0];\
[1:v]trim=6:9,setpts=PTS-STARTPTS[v1];[1:a]atrim=6:9,asetpts=PTS-STARTPTS[a1];\
[2:v]trim=0:1.5,setpts=PTS-STARTPTS[v2];[2:a]atrim=0:1.5,asetpts=PTS-STARTPTS[a2];\
[3:v]trim=0:2,setpts=PTS-STARTPTS[v3];[3:a]atrim=0:2,asetpts=PTS-STARTPTS[a3];\
[v0][a0][v1][a1][v2][a2][v3][a3]concat=n=4:v=1:a=1[v][a]" \
  -map "[v]" -map "[a]" -t 10 $V $A -movflags +faststart "$ENTREGA/varios/reel-10s.mp4"

for f in "$DEMO" "$ENTREGA/varios/reel-10s.mp4"; do
  ffprobe -v error -show_entries stream=codec_name,width,height:format=duration,size -of compact "$f"
done
ffmpeg -hide_banner -nostats -i "$DEMO" -map 0:a -af volumedetect -f null - 2>&1 | grep -E 'mean_volume|max_volume' || true
# Fotogramas de control (para mirarlos)
mkdir -p "$OUT/control"
for t in 2 8 20 38 50 62 72; do ffmpeg -y -loglevel error -ss "$t" -i "$DEMO" -frames:v 1 -vf scale=960:-2 "$OUT/control/demo-$t.jpg" || true; done
for t in 1 4.5 7 9.2; do ffmpeg -y -loglevel error -ss "$t" -i "$ENTREGA/varios/reel-10s.mp4" -frames:v 1 -vf scale=960:-2 "$OUT/control/reel-$t.jpg" || true; done
echo "control: $OUT/control"
