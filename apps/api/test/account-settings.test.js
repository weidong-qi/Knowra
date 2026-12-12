import assert from 'node:assert/strict';
import { withAccounts } from './account-workspace.test.js';
import { syncContract, syncContractQuery } from '../src/modules/sync/protocol-contract.ts';

const preferences = '/api/account/preferences';
const model = '/api/ai/model-settings';
const modelHeaders = { 'x-knowra-model-settings': '1' };
const translateHeaders = { 'x-knowra-ai-translate': '1' };
const translation = '/api/ai/translate';

export const accountSettingsTests = [
  {
    name: '账号偏好按字段合并多设备并发写入，侧栏和旧会话不能写入账号偏好',
    async run() {
      await withAccounts(async (a, b, { login }) => {
        const second = await login('甲');
        const initial = await b.data(preferences);
        assert.equal(initial.preferences.noteFontSize, 15);
        assert.equal(initial.preferences.reduceMotion, false);
        assert.equal(initial.preferences.appearance.mode, 'light');
        await Promise.all([
          a.data(preferences, 'PATCH', { noteFontSize: 19, appearance: { mode: 'dark' } }),
          second.data(preferences, 'PATCH', {
            reduceMotion: true,
            appearance: { accentColor: 'azure', shellColorDark: '#123AbC' }
          })
        ]);
        const saved = await second.data(preferences);
        assert.equal(saved.revision, 2);
        assert.equal(saved.preferences.noteFontSize, 19);
        assert.equal(saved.preferences.reduceMotion, true);
        assert.equal(saved.preferences.appearance.accentColor, 'azure');
        assert.equal(saved.preferences.appearance.shellColorDark, '#123abc');
        assert.equal(saved.preferences.appearance.mode, 'dark');
        assert.deepEqual(await a.data(preferences), saved);
        assert.deepEqual(await b.data(preferences), initial);
        for (const patch of [
          { noteFontSize: 30 },
          { sidebarOpen: false },
          { appearance: { mode: 'purple' } },
          { accountId: b.id },
          { appearance: { railColorLight: 'bad' } }
        ]) {
          assert.equal((await a.request(preferences, 'PATCH', patch)).status, 422);
        }
        assert.equal(
          (
            await b.request(
              preferences,
              'PATCH',
              { reduceMotion: true },
              { 'x-knowra-session': a.headers['x-knowra-session'] }
            )
          ).status,
          401
        );
        const reset = await a.data(preferences, 'PATCH', { appearance: { shellColorDark: null } });
        assert.equal(reset.preferences.appearance.shellColorDark, null);
        assert.equal(reset.preferences.appearance.mode, 'dark');
      });
    }
  },
  {
    name: '双账号模拟模型调用分别使用自己的密钥，换钥、删除、用量和费用互相独立',
    async run() {
      const callers = new Map([
        ['Bearer synthetic-key-A', 4],
        ['Bearer synthetic-key-B', 9],
        ['Bearer synthetic-key-A2', 14]
      ]);
      const calls = [];
      async function providerFetch(url, init) {
        const quantity = callers.get(init.headers.Authorization);
        assert.ok(quantity, '调用应使用测试签发的凭据');
        if (url === 'https://api.deepseek.com/models') return Response.json({ data: [{ id: 'deepseek-flash' }] });
        assert.equal(url, 'https://api.deepseek.com/chat/completions');
        calls.push(quantity);
        return Response.json({
          choices: [{ message: { content: '模拟译文' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: quantity, completion_tokens: 2 }
        });
      }
      await withAccounts(
        async (a, b, { login }) => {
          const save = (user, key) => user.data(model, 'PUT', { modelId: 'deepseek-flash', apiKey: key }, modelHeaders);
          const run = user => user.data(translation, 'POST', { text: 'test sentence' }, translateHeaders);
          const usage = async user => (await user.data('/api/ai/assistant/usage')).total;
          assert.equal((await a.data(model)).configured, false);
          const missing = await a.request(translation, 'POST', { text: 'unconfigured' }, translateHeaders);
          assert.equal((await missing.json()).error.code, 'AI_NOT_CONFIGURED');
          await a.data('/api/knowledge/notes', 'POST', { title: '未配置也能编辑', rawMarkdown: '合成正文' });
          assert.equal((await a.data('/api/sync/status')).ownerId, a.id);
          await save(a, 'synthetic-key-A');
          assert.equal((await b.data(model)).configured, false);
          await save(b, 'synthetic-key-B');
          const otherDevice = await login('甲');
          assert.equal((await otherDevice.data(model + '/check', 'POST', {}, modelHeaders)).connected, true);
          await Promise.all([run(otherDevice), run(b)]);
          const first = await usage(a),
            other = await usage(b);
          assert.equal(first.inputTokens, 4);
          assert.equal(other.inputTokens, 9);
          assert.ok(first.spentMicrounits > 0 && other.spentMicrounits > first.spentMicrounits);
          await save(a, 'synthetic-key-A2');
          await run(otherDevice);
          assert.equal((await usage(a)).inputTokens, 18);
          assert.deepEqual(await usage(b), other);
          await a.data(model, 'DELETE', undefined, modelHeaders);
          assert.equal((await otherDevice.data(model)).configured, false);
          await run(b);
          assert.equal((await usage(b)).inputTokens, 18);
          assert.equal((await usage(b)).spentMicrounits, other.spentMicrounits * 2);
          assert.deepEqual(
            calls.sort((left, right) => left - right),
            [4, 9, 9, 14]
          );
          const baseline = await b.data('/api/sync/bootstrap', 'POST', syncContract());
          for (const data of [
            await b.data(model),
            await b.data('/api/storage/export'),
            await b.data('/api/sync/snapshot?' + syncContractQuery() + '&snapshotId=' + baseline.snapshotId)
          ]) {
            assert.equal(JSON.stringify(data).includes('synthetic-key'), false);
          }
        },
        { providerFetch }
      );
    }
  }
];
