# SteamPipe (S4)

## Ficheros
- `steam/ids.env`: `STEAM_APPID`, `STEAM_DEPOT_WIN`, `STEAM_DEPOT_LINUX` (ahora 480/481/482 de ejemplo; poner los reales
  del partner de Steamworks) y `STEAM_SETLIVE` (rama a publicar sola; vacio = solo sube, se publica a mano en Steamworks).
- `steam/*.vdf`: plantillas con `@APPID@`, `@ROOT@`, etc. `subir.sh` las renderiza en `/var/tmp/steampipe.XXXX` (se borra al salir).
- Depositos: `steam-build/win-unpacked` y `steam-build/linux-unpacked`. Se excluyen `steam_appid.txt`, `*.pdb`, `*.log`
  (lanzado desde Steam el cliente ya da el appid).
- `scripts/steam/validar-vdf.mjs`: parser KeyValues (llaves, ids numericos, rutas, DepotID coherente, lista ficheros).

## Uso
```
scripts/steam/subir.sh --seco              # valida y lista depositos; no compila si ya existen los unpacked; sin steamcmd
scripts/steam/subir.sh -u MI_USUARIO       # build linux+win (turno-pesado) y subida
scripts/steam/subir.sh --sin-build -u ...  # sube lo que haya en steam-build
```
Usuario por `-u` o `STEAM_USER`. `steamcmd` (por defecto `~/steamcmd/steamcmd.sh`, o `STEAMCMD=`) pide en tu terminal la
contrasena y el codigo de Steam Guard; el script nunca las guarda ni las recibe por argumento. Tras subir, en Steamworks
asignar el build a una rama (beta primero).

## Pendiente conocido
- steamcmd esta en `~/steamcmd` pero en el iMac no arranca: es binario de 32 bits y faltan la arquitectura i386 y libs
  (`/lib/ld-linux.so.2`). Hace falta, con sudo: `dpkg --add-architecture i386 && apt update && apt install lib32gcc-s1 libc6-i386`.
- `resources/app.asar` pesa ~687 MiB (casi todo el deposito); SteamPipe lo trocea y solo sube diferencias, pero conviene revisar.
- El `.exe` sale sin icono/version (ver ELECTRON.md).
