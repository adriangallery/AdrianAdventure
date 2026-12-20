# Steam: lo que te toca a ti, paso a paso (S8)

Juego: **ZEROadventure II: Patient Zero** · precio **0,99 $** (el mínimo de Steam) · Windows y Linux.
Todo lo técnico está hecho y en el repo: el build de Steam sin web3, Electron, Steamworks (logros, Rich Presence,
overlay), la subida por SteamPipe, los gráficos, las capturas, los textos en/es/ja y el tráiler. Lo que queda son
los pasos que solo puedes hacer tú con tu cuenta y tu dinero.

**Lo más lento va primero.** Desde que pagas el alta hay que esperar **30 días** para poder lanzar, la verificación
de identidad tarda **15–30 días**, y la página «Próximamente» tiene que estar visible **al menos 2 semanas** antes
del lanzamiento. Si empiezas hoy, lo antes posible es finales de enero.

---

## 1. Darte de alta en Steamworks (item del Mando `steam-alta`)

1. Entra en https://partner.steamgames.com/newpartner con tu cuenta de Steam.
2. **Elige a nombre de quién**: tú o la SL. Háblalo antes con la gestoría, porque no se cambia fácil.
3. Rellena el nombre legal y la dirección, y **firma el acuerdo** (Steam Distribution Agreement).
4. **Paga 100 $ (Steam Direct)**. Te los devuelven cuando el juego pase de 1.000 $ brutos.
5. **Datos del banco** (IBAN y SWIFT).
6. **Entrevista de impuestos**: W-8BEN si va a tu nombre, W-8BEN-E si va a nombre de la SL. España tiene convenio:
   la retención baja del 30 % al tratado.
7. **Verifica tu identidad** (documento y, a veces, una llamada o un código por correo).

Resultado: tienes acceso a https://partner.steamgames.com y una app creada con su **AppID**.

## 2. Crear los depósitos y pasarnos los números

1. Steamworks → tu app → **App Admin → SteamPipe → Depots**. Crea **dos depósitos**: uno para **Windows** y otro
   para **Linux + SteamOS**. Apunta sus números (suelen ser AppID+1 y AppID+2).
2. Pulsa **Save** y luego **Publish** (pestaña *Publish*), porque si no, los depósitos no existen para la subida.
3. **Apunta en el Mando** (item `steam-alta`) el AppID y los dos números de depósito. Nada más: no son secretos.
   Con eso el plan rellena `steam/ids.env` (ahora tiene 480/481/482 de ejemplo) y el build.

## 3. Logros y Rich Presence

**Logros**: App Admin → **Stats & Achievements → Achievements**. Crea estos **19** con el *API Name* EXACTO (en
mayúsculas; una vez publicados no se cambian nunca):

CH1_COMPLETE · CH2_COMPLETE · CH3_COMPLETE · CH4_COMPLETE · PATIENT_ZERO · GAME_COMPLETE · COLLECTOR_VIP_FLOPPY ·
VIP_ACCESS · COLLECTOR_RIG · COLLECTOR_WALL · ARCHIVIST · ALPHA_LEAK · GENESIS_MINER · SECTOR_ZERO ·
MEDICAL_RECORDS · PRESERVED · SIGNAL_BOOST · DIAMOND_HANDS · MEME_ACHIEVEMENT

Cada uno pide nombre visible, descripción y dos iconos de 64×64 (en color y en gris). Si quieres, te los preparamos
en un lote aparte: dilo en el Mando. Al terminar, **Publish**.

**Rich Presence** (opcional): App Admin → **Rich Presence** → sube un fichero de localización con el token
`#Status_Scene` = `Exploring %scene%` (en inglés). Si no lo subes, el juego funciona igual.

## 4. Preparar el iMac para subir (una sola vez, con sudo)

`steamcmd` ya está en `~/steamcmd`, pero en el iMac no arranca: le faltan las librerías de 32 bits. Con sudo:

```
sudo dpkg --add-architecture i386 && sudo apt update && sudo apt install lib32gcc-s1 libc6-i386
```

Lo puedes lanzar tú o pedir que lo haga una sesión con sudo.

## 5. Subir el juego (cada versión)

Desde el clon del repo en el iMac, **en tu terminal** (porque te pide la contraseña y el código de Steam Guard, y
el script nunca los guarda):

```
scripts/steam/subir.sh --seco          # comprueba sin subir
scripts/steam/subir.sh -u TU_USUARIO   # compila Windows y Linux y sube
```

Después, en Steamworks → **SteamPipe → Builds**, pon el build en la rama **beta** para probarlo tú desde Steam
(Biblioteca → Propiedades → Betas). Cuando esté bien, **default**.

## 6. Página de tienda

Steamworks → **Store Admin**. Todo está en el repo, listo para pegar o subir:

| Campo | De dónde sale |
|---|---|
| Descripción corta, larga (BBCode) y «Acerca de», en EN, ES y JA | `docs/steam/tienda/TEXTOS.md` §1–3 (tienen tu OK del 19-dic) |
| Etiquetas (17) | `TEXTOS.md` §4 |
| Requisitos Windows/Linux | `TEXTOS.md` §5 (son estimaciones) |
| Encuesta de contenido maduro (IARC) | `TEXTOS.md` §6 |
| Declaración de IA | `TEXTOS.md` §7 (pre-release sí, en vivo no) |
| Gráficos (cápsulas, hero, logo, fondo, iconos) | `docs/steam/tienda/graficos/`: el nombre lleva la medida exacta de cada hueco |
| Capturas (8, 1920×1080) | `docs/steam/tienda/capturas/` |
| Tráiler (1920×1080, 39 s) | `docs/steam/tienda/trailer.mp4` |

**Precio**: Store Admin → **Pricing** → propón **0,99 USD**. Steam te sugiere los precios por región: acéptalos.

**Antes de enviar la tienda**, cierra la lista «Sin confirmar» de `docs/steam/LICENCIAS.md`: plan de ElevenLabs,
pistas de música antiguas sin origen, términos de uso comercial de PixelLab, SpriteCook y Gemini, y el OFL.txt de
las fuentes. La declaración de IA es veraz, pero la licencia comercial de cada herramienta está sin comprobar.

## 7. Revisión y «Próximamente»

1. **Envía la página de tienda a revisión** (Store Admin → *Review*). Valve tarda unos **3–5 días laborables**.
2. Al aprobarla, pulsa **Publish as Coming Soon**. Desde ese momento cuentan las **2 semanas** mínimas.
3. **Envía el build a revisión** (Release → *Checklist* → *Submit build for review*). Valve lo prueba unos días.

## 8. Lanzar

Cuando todo el checklist de **Release** esté en verde (30 días desde el pago, 2 semanas en Próximamente, tienda y build
aprobados): pon el build en **default** y pulsa **Release app**. Elige un martes o jueves por la tarde (hora de
EE. UU.), que es cuando más se ve.

---

### Pendientes técnicos menores (no te bloquean)
- El `.exe` de Windows sale sin icono incrustado (hace falta wine o compilar en Windows); Steam usa sus propios iconos.
- `app.asar` pesa ~687 MiB; SteamPipe solo sube diferencias, pero se puede adelgazar.
- S9 (opcional): mando y Steam Deck.
