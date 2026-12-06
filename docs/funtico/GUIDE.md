# Guía de Dex (`src/ui/guide/`, común; Funtico la configura en `src/funtico/guide/Guide.ts` con `configureGuide`) — F8.2/F10.5a

1. `Guide.preload(scene)` en `preload()`; `const g = new Guide(scene)` en `create()` (se destruye sola al cerrar la escena).
2. `g.layout({ x, y, w, h })`: zona de Dex (abajo a la izquierda, escalado por medios pasos) y su bocadillo a la derecha. Llamar en cada resize.
3. `g.say({ title?, text, voice?: { key, url } })`: Dex habla (animación `talk_front`), subtítulos SIEMPRE; la voz se baja en diferido y suena si no hay silencio ni bloqueo de audio; hace `setDuck('voice')` si hay MusicManager.
4. `g.point(rect | null)`: marco amarillo parpadeante + flecha píxel que rebota sobre un rectángulo de pantalla (p. ej. un icono del HUD). `new Highlight(scene)` lo da suelto.
5. `g.voice.state` / `g.isTalking()` / `g.bounds()`: para QA y `uiBounds()`. `g.destroy()` para voz, tweens y timers.
6. Sprite de Dex: punto único en `guide/dex.ts` (`DEX_SPRITE`): cuando entre Dex v2 (PR #167) se cambia ahí.
7. Demos del HOW TO PLAY: `startDemo(scene, 'triage.2', rect)` → `{ stop(), cycles() }` (`guide/demos.ts`); cada una vive en un contenedor con máscara y `stop()` lo borra todo.
8. Voces: `node scripts/funtico/howto-voices.mjs --limite-creditos N` (voz de Dex de `elevenlabs-cast.json`, caché por firma en `howto-voices.done.json`, salida `assets/audio/funtico/howto/<lang>/`).
9. Para F8.4: por icono del HUD, `g.point(boundsDelIcono)` + `g.say({ text: t('hud.x'), voice })`, avanzando con un toque; las pistas nuevas, con el mismo script (añadiendo sus claves).
10. Textos por la capa i18n (`src/funtico/i18n/locales/*.json`); tras añadir japonés, `node scripts/funtico/font-subset.mjs --check`.
