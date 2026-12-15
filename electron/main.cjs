// S2 (plan STEAM): envoltorio Electron del build de Steam (dist-steam/, `npm run build:steam`).
// - Solo file://: cualquier otra petición (http, https, ws, data de red…) se cancela y se apunta en
//   <userData>/logs/net-blocked.log y en la consola.
// - Sin DevTools ni menú en producción (app empaquetada). `ZA_DEV=1` o sin empaquetar los permite.
// - Pantalla completa por defecto; Alt+Enter y F11 la alternan.
// - Guardado: localStorage de Chromium dentro de app.getPath('userData') (ruta en docs/steam/ELECTRON.md).
// - Variables de prueba: ZA_WINDOWED=1 (arranca en ventana), ZA_SHOT=<png> y ZA_SHOT_DELAY=<ms> (captura y sale),
//   ZA_PROBE_NET=1 (antes de capturar lanza un fetch a https://example.com para comprobar que se bloquea).
const { app, BrowserWindow, Menu, ipcMain, session } = require('electron');
const fs = require('fs');
const path = require('path');
const { initSteam } = require('./steam.cjs');

const DEV = !app.isPackaged || process.env.ZA_DEV === '1';
const PRODUCT = 'ZEROadventure II';

// userData fijo = <appData>/ZEROadventure II (sin esto Electron usaría el `name` del package.json). Steam Auto-Cloud
// apunta aquí: ver docs/steam/ELECTRON.md. No cambiar sin migrar partidas.
app.setName(PRODUCT);
app.setPath('userData', path.join(app.getPath('appData'), PRODUCT));
const INDEX = path.join(__dirname, '..', 'dist-steam', 'index.html');

let logFile = null;
let blocked = 0;
let allowed = 0;

function log(line) {
  const msg = `[${new Date().toISOString()}] ${line}`;
  console.log(msg);
  if (logFile) {
    try { fs.appendFileSync(logFile, msg + '\n'); } catch { /* sin disco: solo consola */ }
  } else if (early) early.push(msg);
}
// Líneas de antes de whenReady (p. ej. el arranque de Steam): se vuelcan al fichero en cuanto existe.
let early = [];

function installNetworkBlock() {
  // Todo lo que no sea file:// (y los esquemas internos que no salen a la red) se cancela.
  const LOCAL = /^(file|devtools|chrome-extension|blob):/i;
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    if (LOCAL.test(details.url)) { allowed++; callback({}); return; }
    blocked++;
    log(`BLOQUEADA #${blocked} ${details.method} ${details.resourceType} ${details.url.slice(0, 300)}`);
    callback({ cancel: true });
  });
  // Ventanas nuevas (window.open, target=_blank): nunca.
  app.on('web-contents-created', (_e, contents) => {
    contents.setWindowOpenHandler(({ url }) => { blocked++; log(`BLOQUEADA #${blocked} window.open ${url.slice(0, 300)}`); return { action: 'deny' }; });
    contents.on('will-navigate', (ev, url) => {
      if (!url.startsWith('file:')) { ev.preventDefault(); blocked++; log(`BLOQUEADA #${blocked} navegación ${url.slice(0, 300)}`); }
    });
  });
}

function createWindow() {
  const windowed = process.env.ZA_WINDOWED === '1';
  const win = new BrowserWindow({
    width: 1280,
    height: 720,
    minWidth: 800,
    minHeight: 450,
    fullscreen: !windowed,
    fullscreenable: true,
    autoHideMenuBar: true,
    backgroundColor: '#06060c',
    title: PRODUCT,
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      devTools: DEV,
      spellcheck: false,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });
  win.setMenuBarVisibility(false);

  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const altEnter = input.key === 'Enter' && input.alt;
    if (altEnter || input.key === 'F11') {
      event.preventDefault();
      win.setFullScreen(!win.isFullScreen());
    }
  });

  win.webContents.on('console-message', (e) => {
    if (e.level === 'warning' || e.level === 'error') log(`consola[${e.level}] ${String(e.message).slice(0, 300)}`);
  });

  win.loadFile(INDEX);

  const shot = process.env.ZA_SHOT;
  if (shot) {
    const delay = Number(process.env.ZA_SHOT_DELAY || 15000);
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        if (process.env.ZA_PROBE_NET === '1') {
          // Prueba del bloqueo: una petición de red desde la página debe salir como BLOQUEADA en el log.
          await win.webContents.executeJavaScript("fetch('https://example.com/za-probe').then(() => 'pasó', () => 'cancelada')")
            .then((r) => log(`sonda de red: ${r}`), () => log('sonda de red: error'));
        }
        try {
          const img = await win.webContents.capturePage();
          fs.writeFileSync(shot, img.toPNG());
          log(`captura ${shot} ${img.getSize().width}x${img.getSize().height}`);
        } catch (err) {
          log(`captura fallida: ${err && err.message}`);
        }
        log(`RESUMEN peticiones file permitidas=${allowed} bloqueadas=${blocked}`);
        app.quit();
      }, delay);
    });
  }
  return win;
}

ipcMain.on('za:quit', () => app.quit());

// S3: Steam (steamworks.js). Antes de whenReady: el overlay añade opciones de Chromium. Sin Steam, `steam.ok` = false
// y los avisos del juego se ignoran.
const steam = initSteam(app, log);
ipcMain.on('za:achievement', (_e, id) => steam.achievement(id));
ipcMain.on('za:presence', (_e, scene) => steam.presence(scene));

if (steam.quitting || !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [w] = BrowserWindow.getAllWindows();
    if (w) { if (w.isMinimized()) w.restore(); w.focus(); }
  });

  app.whenReady().then(() => {
    const logDir = path.join(app.getPath('userData'), 'logs');
    try { fs.mkdirSync(logDir, { recursive: true }); logFile = path.join(logDir, 'net-blocked.log'); } catch { logFile = null; }
    if (logFile && early.length) { try { fs.appendFileSync(logFile, early.join('\n') + '\n'); } catch { /* solo consola */ } }
    early = null;
    log(`arranque ${app.getVersion()} userData=${app.getPath('userData')} empaquetada=${app.isPackaged}`);
    if (!DEV) Menu.setApplicationMenu(null);
    // El corrector de Chromium baja diccionarios (.bdic) desde el proceso principal, sin pasar por webRequest
    // (visto en la prueba de S2: Dictionaries/es-ES-3-0.bdic). Apagado y con la URL de descarga anulada.
    session.defaultSession.setSpellCheckerEnabled(false);
    session.defaultSession.setSpellCheckerDictionaryDownloadURL('file:///dev/null/');
    installNetworkBlock();
    createWindow();
  });

  app.on('window-all-closed', () => {
    log(`RESUMEN peticiones file permitidas=${allowed} bloqueadas=${blocked}`);
    app.quit();
  });
}
