// Underkarst as a desktop program: the same files as the browser version, in their own window.
const { app, BrowserWindow, Menu, shell, protocol, net, ipcMain, session } = require('electron');
const fs = require('fs'), os = require('os'), path = require('path'), { pathToFileURL } = require('url');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);
// use the real graphics card even where Chromium would rather not, and keep going back to it after a driver hiccup instead of
// giving up and drawing on the processor
for (const s of ['ignore-gpu-blocklist', 'force_high_performance_gpu', 'disable-gpu-process-crash-limit']) app.commandLine.appendSwitch(s);
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.setName('Underkarst');
let win = null;

// ---- saves. Cadieux Creations keeps a copy of a game's save on disk. The desktop and browser versions share that copy, so a
// cave carries on wherever it was last played
const home = () => process.env.CADIEUX_GAMES_HOME || (process.platform === 'win32' && process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'CadieuxGames') : process.env.XDG_DATA_HOME ? path.join(process.env.XDG_DATA_HOME, 'cadieux-games') : path.join(os.homedir(), '.local', 'share', 'cadieux-games'));
const file = ext => path.join(home(), 'saves', 'underkarst' + ext), mark = () => path.join(app.getPath('userData'), 'shared-save.json');
const mtime = p => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } }, read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const good = t => { try { const o = JSON.parse(t); return o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).length && Object.values(o).every(v => typeof v === 'string') ? o : null; } catch { return null; } };
const seen = () => { try { return JSON.parse(read(mark())).at || 0; } catch { return 0; } }, note = at => { try { fs.writeFileSync(mark(), JSON.stringify({ at })); } catch { } };
function loadShared(empty) {
  const f = file('.json'), t = mtime(f), wanted = fs.existsSync(file('.restore')); if (!t || !(empty || wanted || t > seen() + 1500)) return null;
  const o = good(read(f)); if (!o) return null; try { fs.rmSync(file('.restore'), { force: true }); } catch { } note(t); return o;
}
function saveShared(text) {
  if (!good(text) || !fs.existsSync(home())) return; const f = file('.json'), prev = file('.prev.json'); try {
    fs.mkdirSync(path.dirname(f), { recursive: true }); const old = read(f); if (old !== text) {
      if (old && old.length > 2 && (Date.now() - mtime(prev) > 600000 || text.length < old.length / 2)) fs.writeFileSync(prev, old);
      fs.writeFileSync(f + '.tmp', text); fs.renameSync(f + '.tmp', f); fs.writeFileSync(file('.restore'), ''); // the browser version picks it up next time
    } note(mtime(f)); } catch (e) { console.error('save copy:', e.message); }
}
const ours = e => e.senderFrame && e.senderFrame.url.startsWith('app://underkarst/');
ipcMain.on('load', (e, empty) => { e.returnValue = ours(e) ? loadShared(!!empty) : null; });
ipcMain.on('save', (e, text) => { if (ours(e) && typeof text === 'string') saveShared(text); e.returnValue = true; });
ipcMain.on('quit', e => { if (ours(e)) win && win.close(); });
ipcMain.on('full', e => { if (ours(e) && win) win.setFullScreen(!win.isFullScreen()); });

function open() {
  win = new BrowserWindow({ width: 1600, height: 900, minWidth: 900, minHeight: 540, backgroundColor: '#050606', title: 'Underkarst', icon: path.join(__dirname, 'icon.png'), show: false, autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  Menu.setApplicationMenu(null); win.once('ready-to-show', () => { win.maximize(); win.show(); });
  const tell = () => win && win.webContents.send('full', win.isFullScreen()); win.on('enter-full-screen', tell); win.on('leave-full-screen', tell); win.on('closed', () => { win = null; });
  win.webContents.on('before-input-event', (e, k) => { if (k.type !== 'keyDown') return; if (k.key === 'F11' || k.alt && k.key === 'Enter') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); } if (k.control && k.shift && k.key.toLowerCase() === 'i') win.webContents.toggleDevTools(); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://underkarst/')) e.preventDefault(); });
  win.loadURL('app://underkarst/index.html');
}
if (!app.requestSingleInstanceLock()) app.quit(); else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    // P in the game saves a debugging screenshot: put it straight into Pictures/Underkarst with no dialog
    session.defaultSession.on('will-download', (e, item) => { try { const dir = path.join(app.getPath('pictures'), 'Underkarst'); fs.mkdirSync(dir, { recursive: true }); item.setSavePath(path.join(dir, path.basename(item.getFilename()))); } catch (err) { } });
    const root = path.join(__dirname, 'game');
    protocol.handle('app', q => { const u = new URL(q.url), f = path.normalize(path.join(root, decodeURIComponent(u.pathname) === '/' ? 'index.html' : decodeURIComponent(u.pathname))); return u.host !== 'underkarst' || !f.startsWith(root + path.sep) ? new Response('not here', { status: 404 }) : net.fetch(pathToFileURL(f).toString()); });
    open();
  });
  // a short note of what went wrong with the graphics, for when somebody reports a black screen: graphics.log beside the settings
  app.on('child-process-gone', (e, d) => { if (d.type === 'GPU') try { fs.appendFileSync(path.join(app.getPath('userData'), 'graphics.log'), `${new Date().toISOString()} ${d.reason} ${d.exitCode} ${JSON.stringify(app.getGPUFeatureStatus())}\n`); } catch { } });
  app.on('window-all-closed', () => { session.defaultSession.flushStorageData(); app.quit(); });
}
