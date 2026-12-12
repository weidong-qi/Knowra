import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createDeviceCredentials } from '../src/modules/accounts/devices.ts';
import { withAccounts } from './account-workspace.test.js';

export const accountDeviceTests = [
  {
    name: '设备凭据按账号、权限和有效期验证，续期与撤销独立于 Web 会话',
    async run() {
      await withAccounts(async (a, b, { origin }) => {
        const result = await fetch(origin + '/api/auth/device/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: '甲', password: 'synthetic-password' })
        });
        assert.equal(result.status, 200);
        assert.equal(result.headers.get('set-cookie'), null);
        const device = (await result.json()).data;
        assert.equal(device.id, a.id);
        const headers = { 'x-knowra-device': device.token, 'x-knowra-account': a.id };
        const status = () => fetch(origin + '/api/sync/status', { headers });
        assert.equal((await (await status()).json()).data.ownerId, a.id);
        assert.equal(
          (await fetch(origin + '/api/sync/status', { headers: { ...headers, 'x-knowra-account': b.id } })).status,
          401
        );
        assert.equal((await fetch(origin + '/api/account/devices', { headers })).status, 403);
        assert.equal((await fetch(origin + '/api/auth/logout', { method: 'POST', headers })).status, 403);
        assert.equal((await fetch(origin + '/api/auth/device/renew', { method: 'POST', headers })).status, 200);
        const list = await a.data('/api/account/devices');
        assert.equal(list[0].deviceId, device.deviceId);
        assert.ok(!JSON.stringify(list).includes(device.token));
        await b.data('/api/account/devices/' + device.deviceId, 'DELETE');
        assert.equal((await status()).status, 200);
        await a.data('/api/account/devices/' + device.deviceId, 'DELETE');
        assert.equal((await status()).status, 401);
        assert.equal((await a.data('/api/sync/status')).ownerId, a.id);
      });
    }
  },
  {
    name: '设备仅保存摘要，过期凭据不能恢复有效期',
    run() {
      const db = new DatabaseSync(':memory:');
      try {
        db.exec("CREATE TABLE accounts(id TEXT PRIMARY KEY, state TEXT); INSERT INTO accounts VALUES ('a','ready')");
        let stamp = 100;
        const devices = createDeviceCredentials(db, () => stamp);
        const credential = devices.issue('a');
        assert.notEqual(db.prepare('SELECT digest FROM account_devices').get().digest, credential.token);
        stamp = credential.expiresAt - 1;
        const current = devices.require(credential.token, 'a');
        const renewed = devices.renew(current.deviceId);
        stamp = credential.expiresAt + 1;
        assert.equal(devices.require(credential.token, 'a').id, 'a');
        stamp = renewed.expiresAt;
        assert.throws(() => devices.require(credential.token, 'a'), { code: 'DEVICE_LOGIN_REQUIRED' });
      } finally {
        db.close();
      }
    }
  }
];
