import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const dir = mkdtempSync(path.join(tmpdir(), 'hum2-web-trial-'));
process.env.ACCOUNT_STORE_DIR = dir;
process.env.ACCOUNT_TRIAL_GRANT = '1';
const { getAccount, reserveGeneration, creditPaid, auditBalance } = await import('../server/account/ledger.js');
try {
  assert.equal(getAccount('new-web', { trialGrant: 0 }).remaining, 0);
  assert.equal(getAccount('new-web').remaining, 0);
  assert.equal(reserveGeneration('new-web').ok, false);
  assert.equal(auditBalance('new-web').balanced, true);
  creditPaid('new-web', 7, 'paid', { ref: 'verified-order' });
  assert.equal(getAccount('new-web', { trialGrant: 0 }).paidBalance, 7);
  assert.equal(reserveGeneration('new-web').ok, true);
  assert.equal(getAccount('new-wechat').remaining, 1);
  assert.equal(getAccount('existing-wechat', { trialGrant: 1 }).remaining, 1);
  assert.equal(getAccount('existing-wechat', { trialGrant: 0 }).remaining, 1);
  console.log('PASS web trial: no anonymous grants; paid balance and existing/WeChat trials preserved');
} finally { rmSync(dir, { recursive: true, force: true }); }
