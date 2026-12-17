#!/usr/bin/env bash
# Genera los graficos de tienda de Steam (docs/steam/tienda/graficos) con ImageMagick, sin IA ni servicios.
# Uso: scripts/steam/generar-tienda.sh <portada-HalfxTiger.png 1696x2528> [carpeta-trabajo]
# La portada original NO va al repo. El logo se extrae de la portada por color (amarillo/rojo/verde del titulo).
set -euo pipefail
SRC=${1:?uso: generar-tienda.sh <portada.png> [tmp]}
T=${2:-/var/tmp/steam-s5a/gen}
OUT="$(cd "$(dirname "$0")/../.." && pwd)/docs/steam/tienda/graficos"
mkdir -p "$T" "$OUT"
# --- logo: mascara por color sobre la franja del titulo (y 90..970) ---
magick "$SRC" -crop 1696x880+0+90 +repage "$T/t.png"
magick "$T/t.png" -fx '((r>0.45&&b<0.35&&r>b*1.8)||(g>0.45&&r<0.45&&b<0.45&&g>r*1.5))?1:0' \
  -morphology Close Disk:7 -morphology Open Disk:2 -blur 0x0.8 -level 30%,70% "$T/m.png"
magick "$T/t.png" "$T/m.png" -alpha off -compose CopyOpacity -composite -trim +repage "$T/logo-raw.png"
magick "$T/logo-raw.png" -alpha extract -threshold 50% -define connected-components:area-threshold=3000 \
  -define connected-components:mean-color=true -connected-components 8 -threshold 1% "$T/big.png"
magick "$T/logo-raw.png" -alpha extract "$T/big.png" -compose Multiply -composite "$T/a.png"
magick "$T/logo-raw.png" -alpha off "$T/a.png" -compose CopyOpacity -composite -trim +repage "$T/logo.png"
magick "$T/logo.png" -resize 1200x640 -background none -gravity center -extent 1280x720 -strip PNG32:"$OUT/library_logo_1280x720.png"
# --- capsulas verticales ---
magick "$SRC" -resize 600x900! -strip -quality 92 "$OUT/library_capsule_600x900.jpg"
magick "$SRC" -crop 1696x2031+0+60 +repage -resize 748x896! -strip -quality 92 "$OUT/vertical_748x896.jpg"
# --- apaisadas: fondo = portada rellenada, desenfocada y oscurecida; personajes a la derecha con borde difuminado ---
fondo() { # W H out brillo
  magick "$SRC" -crop 1500x1000+100+975 +repage -resize "${1}x${2}!" -blur 0x$(( $2 / 8 )) -brightness-contrast "$4" "$3"
}
pers() { # H W_total out : recorte de personajes y escena (sin titulo) a altura H con borde izquierdo difuminado
  magick "$SRC" -crop 1500x1000+100+975 +repage -resize "x$1" "$3.p.png"
  local w; w=$(magick identify -format %w "$3.p.png")
  magick -size "$1x$(( w / 4 ))" gradient:black-white -rotate -90 "$3.l.png"
  magick -size "$(( w - w / 4 ))x$1" xc:white "$3.r.png"
  magick "$3.l.png" "$3.r.png" +append -colorspace Gray "$3.g.png"
  magick "$3.p.png" "$3.g.png" -alpha off -compose CopyOpacity -composite "$3"
}
apais() { # W H nombre logo(0/1) fraccion-logo brillo
  local W=$1 H=$2 n=$3
  fondo "$W" "$H" "$T/$n.bg.png" "${6:--15}"
  pers "$H" "$W" "$T/$n.pers.png"
  magick "$T/$n.bg.png" "$T/$n.pers.png" -gravity east -compose Over -composite "$T/$n.c.png"
  if [ "$4" = 1 ]; then
    magick "$T/$n.c.png" \( "$T/logo.png" -resize "x$(( H * 85 / 100 ))" -resize "$(( W * $5 / 100 ))x>" \
      \( +clone -background black -shadow 70x6+0+4 \) +swap -background none -layers merge +repage \) \
      -gravity west -geometry +$(( W / 25 ))+0 -compose Over -composite "$T/$n.c.png"
  fi
  echo "$T/$n.c.png"
}
magick "$(apais 920 430 header 1 52)" -strip -define png:compression-level=9 PNG24:"$OUT/header_capsule_920x430.png"
magick "$(apais 462 174 small 1 56)" -strip -define png:compression-level=9 PNG24:"$OUT/small_capsule_462x174.png"
magick "$(apais 1232 706 main 1 50)" -strip -quality 92 "$OUT/main_capsule_1232x706.jpg"
magick "$(apais 1438 810 page 0 0 -30)" -strip -quality 90 "$OUT/page_background_1438x810.jpg"
# hero: ilustracion a la derecha, sin texto ni logo (recorte bajo el titulo)
fondo 3840 1240 "$T/hero.bg.png" -5
magick "$SRC" -crop 1696x1500+0+975 +repage -resize x1240 "$T/hero.p.png"
w=$(magick identify -format %w "$T/hero.p.png")
magick \( -size "1240x$(( w / 4 ))" gradient:black-white -rotate -90 \) \( -size "$(( w - w / 4 ))x1240" xc:white \) +append -colorspace Gray "$T/hero.g.png"
magick "$T/hero.p.png" "$T/hero.g.png" -alpha off -compose CopyOpacity -composite "$T/hero.pm.png"
magick "$T/hero.bg.png" "$T/hero.pm.png" -gravity east -geometry +200+0 -compose Over -composite -strip -quality 88 "$OUT/library_hero_3840x1240.jpg"
# iconos: cara del protagonista
magick "$SRC" -crop 520x520+604+960 +repage -resize 184x184 -strip -quality 92 "$OUT/icon_184x184.jpg"
magick "$SRC" -crop 520x520+604+960 +repage -define icon:auto-resize=32 "$OUT/client_icon_32x32.ico"
ls -l "$OUT"
