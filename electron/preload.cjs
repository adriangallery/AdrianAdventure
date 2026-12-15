// S2/S3 (plan STEAM): puente mínimo para el juego. Nada de Node en la página.
// - quit: salir del juego.
// - achievement(id): logro de Steam (id de src/platform/steamAchievements.ts); sin Steam, el main lo ignora.
// - presence(scene): Rich Presence con la escena actual.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('zaDesktop', {
  quit: () => ipcRenderer.send('za:quit'),
  achievement: (id) => { if (typeof id === 'string') ipcRenderer.send('za:achievement', id); },
  presence: (scene) => { if (typeof scene === 'string') ipcRenderer.send('za:presence', scene); },
});
