// S2 (plan STEAM): puente mínimo para el juego. Solo expone «salir»; nada de Node en la página.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('zaDesktop', {
  quit: () => ipcRenderer.send('za:quit'),
});
