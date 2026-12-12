// 发布切换前保留原有 Mac 启动路径；个人账号模式不会初始化旧资料库或其 IPC。
const serverUrl = process.env.KNOWRA_DESKTOP_ACCOUNT_SERVER;
if (!serverUrl) require('./main.cjs');
else {
  const electron = require('electron');
  const path = require('node:path');
  const { app } = electron;
  app.setName('知境·Knowra');
  const root = process.env.KNOWRA_DESKTOP_SMOKE_DIR ?? path.join(app.getPath('appData'), 'Knowra');
  app.setPath('userData', path.join(root, 'account-shell'));
  if (app.requestSingleInstanceLock()) require('./account-shell.cjs').startAccountShell(electron, root, serverUrl);
  else app.quit();
}
