#!/usr/bin/env bash
# Sube el build a Steam con SteamPipe. Ver docs/steam/STEAMPIPE.md.
# Uso: scripts/steam/subir.sh [--seco] [--sin-build] [-u USUARIO]   (o STEAM_USER=...)
# La contrasena y Steam Guard las pide steamcmd en tu terminal: nunca se pasan ni se guardan aqui.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SECO=0; SINBUILD=0; USER_="${STEAM_USER:-}"
while [ $# -gt 0 ]; do
  case "$1" in
    --seco) SECO=1 ;;
    --sin-build) SINBUILD=1 ;;
    -u|--usuario) USER_="${2:?falta usuario}"; shift ;;
    *) echo "argumento desconocido: $1" >&2; exit 2 ;;
  esac; shift
done
# ids: steam/ids.env, sobreescribibles por entorno
set -a; . "$ROOT/steam/ids.env"; set +a
STEAMCMD="${STEAMCMD:-$HOME/steamcmd/steamcmd.sh}"
OUT="$(mktemp -d /var/tmp/steampipe.XXXXXX)"
trap 'rm -rf "$OUT"' EXIT
cd "$ROOT"

# 1) compilar (en --seco solo si faltan los unpacked)
build() {
  local tgt="$1" dir="$2"
  if [ "$SINBUILD" = 1 ] || { [ "$SECO" = 1 ] && [ -d "$ROOT/steam-build/$dir" ]; }; then
    [ -d "$ROOT/steam-build/$dir" ] || { echo "falta steam-build/$dir" >&2; exit 1; }
    [ -f "$ROOT/steam-build/$dir/THIRD_PARTY_LICENSES.txt" ] || { echo "steam-build/$dir es antiguo: sin THIRD_PARTY_LICENSES.txt, vuelve a compilar" >&2; exit 1; }
    return
  fi
  if command -v turno-pesado >/dev/null; then turno-pesado -e 4 -n STEAM_LANZAMIENTO -- npm run "$tgt"; else npm run "$tgt"; fi
}
build build:steam:linux linux-unpacked
build build:steam:win win-unpacked

# 2) renderizar plantillas a un dir temporal
for f in app_build depot_build_win depot_build_linux; do
  sed -e "s#@APPID@#$STEAM_APPID#g" -e "s#@DEPOT_WIN@#$STEAM_DEPOT_WIN#g" -e "s#@DEPOT_LINUX@#$STEAM_DEPOT_LINUX#g" \
      -e "s#@ROOT@#$ROOT#g" -e "s#@OUT@#$OUT#g" -e "s#@TMP@#$OUT#g" -e "s#@SETLIVE@#${STEAM_SETLIVE:-}#g" \
      -e "s#@DESC@#$(git rev-parse --short HEAD) $(date +%F)#g" "$ROOT/steam/$f.vdf" > "$OUT/$f.vdf"
done
mkdir -p "$OUT/output"

# 3) validar
node "$ROOT/scripts/steam/validar-vdf.mjs" "$OUT/app_build.vdf"
if [ "$SECO" = 1 ]; then echo "--seco: OK, no se sube nada"; exit 0; fi

# 4) subir
[ -n "$USER_" ] || { echo "falta usuario: -u USUARIO o STEAM_USER" >&2; exit 2; }
[ -x "$STEAMCMD" ] || { echo "no encuentro steamcmd en $STEAMCMD" >&2; exit 1; }
echo "steamcmd pedira la contrasena y el codigo de Steam Guard; escribelos aqui."
"$STEAMCMD" +login "$USER_" +run_app_build "$OUT/app_build.vdf" +quit
