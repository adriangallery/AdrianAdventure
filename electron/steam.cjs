// S3 (plan STEAM): steamworks.js en el proceso main. Todo opcional: sin Steam (o sin la librería nativa) el juego
// funciona igual; solo se apunta un aviso discreto en el log.
// APP ID: env STEAM_APP_ID, o `steam_appid.txt` junto al ejecutable (o en resources/, o en la raíz de la app);
// por defecto 480 (Spacewar, la app de pruebas de Valve). Ver docs/steam/ELECTRON.md.
const fs = require('fs');
const path = require('path');

const DEFAULT_APP_ID = 480;
const ACH_ID = /^[A-Z][A-Z0-9_]{0,63}$/;
const SCENE_ID = /^[A-Za-z0-9_\-]{1,64}$/;

function parseAppId(raw) {
  const n = Number(String(raw ?? '').trim());
  return Number.isInteger(n) && n > 0 && n < 2 ** 32 ? n : null;
}

/** Devuelve { appId, source }. */
function resolveAppId(app) {
  const env = parseAppId(process.env.STEAM_APP_ID);
  if (env) return { appId: env, source: 'env STEAM_APP_ID' };
  const dirs = [path.dirname(process.execPath), process.resourcesPath, app.getAppPath(), path.join(app.getAppPath(), '..')]
    .filter(Boolean);
  for (const dir of dirs) {
    const file = path.join(dir, 'steam_appid.txt');
    try {
      const id = parseAppId(fs.readFileSync(file, 'utf8'));
      if (id) return { appId: id, source: file };
    } catch { /* no está: siguiente */ }
  }
  return { appId: DEFAULT_APP_ID, source: 'por defecto (480)' };
}

/** Nombre legible de la escena para Rich Presence: `lobby_2f` → `Lobby 2f`. */
function sceneLabel(scene) {
  return scene.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 60);
}

/**
 * Arranca Steam. Llamar ANTES de app.whenReady() (el overlay añade opciones de Chromium).
 * Devuelve { ok, quitting, achievement(id), presence(scene) }. `quitting` = Steam relanza el juego: salir ya.
 */
function initSteam(app, log) {
  const api = { ok: false, quitting: false, achievement() {}, presence() {} };
  if (process.env.ZA_NO_STEAM === '1') { log('steam: desactivado (ZA_NO_STEAM=1)'); return api; }
  const { appId, source } = resolveAppId(app);
  let steamworks;
  try {
    steamworks = require('steamworks.js');
  } catch (err) {
    log(`steam: aviso, steamworks.js no disponible (${err && err.message ? err.message.split('\n')[0] : err}); sigue sin Steam`);
    return api;
  }
  // Fuera de Steam con el appid real, Steam relanza el juego por su cliente (DRM básico). Nunca con 480 ni sin empaquetar.
  if (appId !== DEFAULT_APP_ID && app.isPackaged) {
    try {
      if (steamworks.restartAppIfNecessary(appId)) {
        log(`steam: relanzando por Steam (appid ${appId})`);
        api.quitting = true;
        return api;
      }
    } catch (err) { log(`steam: aviso, restartAppIfNecessary falló (${err && err.message}); sigue`); }
  }
  let client;
  try {
    client = steamworks.init(appId);
  } catch (err) {
    log(`steam: aviso, Steam no está disponible (appid ${appId}, ${source}): ${err && err.message ? err.message.split('\n')[0] : err}; sigue sin Steam`);
    return api;
  }
  try {
    steamworks.electronEnableSteamOverlay();
  } catch (err) { log(`steam: aviso, overlay no activado (${err && err.message})`); }
  api.ok = true;
  let name = '?';
  try { name = client.localplayer.getName(); } catch { /* da igual */ }
  log(`steam: iniciado appid ${appId} (${source}) jugador=${name}`);

  api.achievement = (id) => {
    if (typeof id !== 'string' || !ACH_ID.test(id)) return;
    try {
      if (client.achievement.isActivated(id)) return;
      const done = client.achievement.activate(id);
      log(`steam: logro ${id} ${done ? 'concedido' : 'no concedido (¿no existe en Steamworks?)'}`);
    } catch (err) { log(`steam: aviso, logro ${id} falló (${err && err.message})`); }
  };
  api.presence = (scene) => {
    if (typeof scene !== 'string' || !SCENE_ID.test(scene)) return;
    try {
      // `status` lo enseñan algunas vistas tal cual; `steam_display` usa el token #Status_Scene del fichero de
      // localización de Rich Presence de Steamworks ("#Status_Scene" "Exploring %scene%"), si se sube.
      client.localplayer.setRichPresence('status', sceneLabel(scene));
      client.localplayer.setRichPresence('scene', sceneLabel(scene));
      client.localplayer.setRichPresence('steam_display', '#Status_Scene');
    } catch (err) { log(`steam: aviso, rich presence falló (${err && err.message})`); }
  };
  return api;
}

module.exports = { initSteam, resolveAppId, parseAppId, sceneLabel, DEFAULT_APP_ID };
