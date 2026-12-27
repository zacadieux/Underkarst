const { contextBridge, ipcRenderer } = require('electron');
// runs before the game: bring in a newer save first
const all = () => { const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); } return JSON.stringify(o); };
let last = ''; try { const o = ipcRenderer.sendSync('load', !localStorage.length); if (o) { localStorage.clear(); for (const k in o) localStorage.setItem(k, o[k]); } last = o ? all() : ''; } catch (e) { console.error(e); }
// while playing the copy is handed over without waiting for the disk; only on the way out does it wait
const push = wait => { try { const t = all(); if (t !== last && t !== '{}') { last = t; wait ? ipcRenderer.sendSync('save', t) : ipcRenderer.send('save', t); } } catch (e) { console.error(e); } };
setInterval(() => push(false), 60000); window.addEventListener('unload', () => push(true));
contextBridge.exposeInMainWorld('desk', { quit: () => ipcRenderer.send('quit'), full: () => ipcRenderer.send('full'), onfull: f => ipcRenderer.on('full', (e, v) => f(v)) });
