const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');

function createDeviceVault(file, safeStorage) {
  return (action, value) => {
    if (action === 'read' && !fs.existsSync(file)) return null;
    if (!safeStorage.isEncryptionAvailable()) throw new Error('系统钥匙串不可用。');
    if (action === 'read') return JSON.parse(safeStorage.decryptString(fs.readFileSync(file)));
    if (action !== 'write') throw new Error('无效的凭据操作。');
    const encrypted = safeStorage.encryptString(JSON.stringify(value));
    const temporary = file + '.' + randomUUID();
    try {
      fs.writeFileSync(temporary, encrypted, { mode: 0o600, flag: 'wx', flush: true });
      fs.renameSync(temporary, file);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
    return null;
  };
}

function startAccountShell({ app, BrowserWindow, dialog, safeStorage, utilityProcess }, root, serverUrl) {
  const dir = path.join(root, 'accounts', createHash('sha256').update(new URL(serverUrl).origin).digest('hex'));
  const vault = createDeviceVault(path.join(dir, 'device-session.bin'), safeStorage);
  let child;
  let window;
  let quitting = false;
  app.on('before-quit', event => {
    if (!child) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    child.postMessage('shutdown');
  });
  app.on('window-all-closed', () => app.quit());
  app.on('second-instance', () => window?.focus());
  app
    .whenReady()
    .then(() => {
      child = utilityProcess.fork(path.join(__dirname, 'account-runtime.mjs'), [
        dir,
        path.join(__dirname, 'web'),
        serverUrl
      ]);
      child.on('exit', () => {
        child = null;
        if (!quitting) dialog.showErrorBox('知境', '本机账号服务已停止，请重新打开应用。');
        app.quit();
      });
      child.on('message', async message => {
        if (message.type === 'vault') {
          try {
            const value = vault(message.action, message.value);
            child.postMessage({ type: 'vault-result', id: message.id, ok: true, value });
          } catch {
            child.postMessage({ type: 'vault-result', id: message.id, ok: false });
          }
          return;
        }
        if (message.type === 'error') {
          dialog.showErrorBox('知境', message.message);
          quitting = false;
          return;
        }
        if (message.type !== 'ready' || quitting || window) return;
        window = new BrowserWindow({
          width: 1100,
          height: 800,
          title: '知境 · 个人账号',
          webPreferences: {
            partition: 'knowra-personal-accounts',
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false
          }
        });
        window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        window.webContents.on('will-navigate', (event, url) => {
          if (new URL(url).origin !== message.origin) event.preventDefault();
        });
        window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
        window.on('closed', () => {
          window = null;
        });
        await window.loadURL(message.launchUrl);
      });
    })
    .catch(() => {
      dialog.showErrorBox('知境', '无法启动个人账号应用。');
      app.quit();
    });
}
module.exports = { createDeviceVault, startAccountShell };
