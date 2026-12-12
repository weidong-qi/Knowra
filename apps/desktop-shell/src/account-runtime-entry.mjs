import { startAccountHost } from '../../desktop-runtime/src/account-host.mjs';
import { randomUUID } from 'node:crypto';

const [dataDirectory, distRoot, serverUrl] = process.argv.slice(2);
const port = process.parentPort;
const pending = new Map();
function vaultRequest(action, value) {
  const id = randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('系统钥匙串请求超时。'));
    }, 30000);
    pending.set(id, reply => {
      clearTimeout(timer);
      if (reply.ok) resolve(reply.value);
      else reject(new Error('无法读写系统钥匙串中的设备登录信息。'));
    });
    port.postMessage({ type: 'vault', id, action, value });
  });
}
let host;
port.on('message', async ({ data }) => {
  if (data?.type === 'vault-result') {
    pending.get(data.id)?.(data);
    pending.delete(data.id);
  }
  if (data === 'shutdown') {
    try {
      await host?.close();
      process.exit(0);
    } catch {
      port.postMessage({ type: 'error', message: '账号资料库未能正常关闭。' });
    }
  }
});
try {
  host = await startAccountHost({
    dataDirectory,
    distRoot,
    serverUrl,
    vault: {
      read: () => vaultRequest('read'),
      write: value => vaultRequest('write', value)
    }
  });
  port.postMessage({ type: 'ready', origin: host.origin, launchUrl: host.launchUrl });
} catch {
  port.postMessage({ type: 'error', message: '无法打开本机账号服务，请确认云端地址、资料目录和系统钥匙串。' });
  process.exit(1);
}
