#!/bin/bash
# F3.2c (plan FUNTICO_ADVENTURE): GIF de la Campaign en vertical (390x844, con un giro a horizontal y vuelta) y en
# horizontal (844x390). campaign-gif-e2e.mjs guarda un fotograma cada 250 ms (renderer.snapshot dentro de la página) y
# aquí se montan con ffmpeg (4 fps = tiempo real, paleta de 128 colores). Tope: 8 MB por GIF (si se pasa, menos colores).
# En el iMac: turno-pesado -n FUNTICO_ADVENTURE -- scripts/funtico/campaign-gif.sh   (con el preview del build funtico)
# Variables: OUT (por defecto /var/tmp/funtico/f3-2c/gif), BASE_URL, SKIP_E2E=1 (solo montar).
set -euo pipefail
OUT=${OUT:-/var/tmp/funtico/f3-2c/gif}
FRAMES="$OUT/frames"
MAX=$((8 * 1024 * 1024))
mkdir -p "$OUT"
if [ "${SKIP_E2E:-0}" != 1 ]; then
  rm -rf "$FRAMES"
  GIF_DIR="$FRAMES" node scripts/funtico/campaign-gif-e2e.mjs
fi
for pair in 390x844:vertical 844x390:horizontal; do
  size=${pair%%:*}
  name=${pair##*:}
  dir="$FRAMES/$size"
  [ -f "$dir/f0001.png" ] || { echo "sin fotogramas en $dir"; exit 1; }
  w=${size%x*}
  g="$OUT/campaign-$name.gif"
  for colors in 128 64 32; do
    ffmpeg -y -loglevel error -framerate 4 -i "$dir/f%04d.png" \
      -vf "scale=${w}:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=${colors}:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle" \
      -loop 0 "$g"
    [ "$(stat -c %s "$g")" -le "$MAX" ] && break
  done
  echo "$g ($(du -h "$g" | cut -f1), $(ls "$dir" | wc -l) fotogramas, $colors colores)"
  [ "$(stat -c %s "$g")" -le "$MAX" ] || { echo "  > 8 MB"; exit 1; }
done
