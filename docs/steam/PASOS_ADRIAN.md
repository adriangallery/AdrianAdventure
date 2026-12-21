# Steam: lo que te toca a ti, paso a paso (S8)

Juego: **ZEROadventure II: Patient Zero** · precio **0,99 $** (el mínimo de Steam) · Windows y Linux.
Todo lo técnico está hecho y en el repo: el build de Steam sin web3, Electron, Steamworks (logros, Rich Presence,
overlay), la subida por SteamPipe, los gráficos, las capturas, los textos en/es/ja y el tráiler. Lo que queda son
los pasos que solo puedes hacer tú con tu cuenta y tu dinero.

**Ya está hecho (15-dic-2026):** acuerdo firmado, 100 $ pagados y banco e impuestos enviados. No hay que repetir nada.

**Cuándo se puede lanzar.** Mandan tres plazos de Steam:

| Plazo | Cuánto | Fecha |
|---|---|---|
| Espera desde el pago | 21 días | cumplida el **5-ene-2027** |
| Verificación de identidad | hasta 45 días laborables | tope hacia **mediados o finales de febrero de 2027** |
| Página «Próximamente» visible | 2 semanas como mínimo, después de que aprueben la tienda (3–5 días laborables) | cuenta desde que la publiques |

Por el pago, la fecha más temprana sería el 5 de enero, pero en la práctica manda la identidad: desde que la aprueben,
calcula **unas 3–4 semanas** hasta el lanzamiento. Si agota el plazo, sería hacia **mediados o finales de marzo**. No
prometas fecha en público hasta tener la identidad aprobada.

---

## 1. Esperar la identidad y crear la app

1. **Espera el correo de Steam.** Si piden otro documento, respóndeles cuanto antes; no se puede acelerar de otra forma.
2. Con la identidad aprobada, entra en https://partner.steamgames.com y **crea la app** con el crédito de los 100 $
   que ya pagaste. Tipo: juego. Nombre: `ZEROadventure II: Patient Zero`.
3. **Apunta el AppID** en el item `steam-alta` del Mando. Hasta entonces el build usa 480, el de pruebas de Valve.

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

Cada uno pide nombre visible, descripción y dos iconos cuadrados, mejor de 256×256 (en color y en gris). Si quieres, te los preparamos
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

**Licencias**: el 15-dic confirmaste que todo se hizo con planes comerciales, así que aquí no tienes nada pendiente.
Los avisos de las fuentes y librerías (OFL, MIT) se incluyen en el ejecutable por nuestra parte.

## 7. Revisión y «Próximamente»

1. **Envía la página de tienda a revisión** (Store Admin → *Review*). Valve tarda unos **3–5 días laborables**.
2. Al aprobarla, pulsa **Publish as Coming Soon**. Desde ese momento cuentan las **2 semanas** mínimas.
3. **Envía el build a revisión** (Release → *Checklist* → *Submit build for review*). Valve lo prueba unos días.

## 8. Lanzar

Cuando todo el checklist de **Release** esté en verde (21 días desde el pago, 2 semanas en Próximamente, tienda y build
aprobados): pon el build en **default** y pulsa **Release app**. Elige un martes o jueves por la tarde (hora de
EE. UU.), que es cuando más se ve.

---

### Pendientes técnicos menores (no te bloquean)
- El `.exe` de Windows sale sin icono incrustado (hace falta wine o compilar en Windows); Steam usa sus propios iconos.
- `app.asar` pesa ~687 MiB; SteamPipe solo sube diferencias, pero se puede adelgazar.
- S9 (opcional): mando y Steam Deck.
