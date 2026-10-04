// 分享只读凭证零网络测试
process.env.SHARE_TOKEN_SECRET = 'share-token-test-secret-0123456789012345';
const S = await import('../server/security/shareToken.js');

let pass = 0, fail = 0;
function ok(name, cond) {
  if (cond) { pass++; console.log('  PASS', name); }
  else { fail++; console.log('  FAIL', name); }
}

const token = S.issueShareToken({ jobId: 'job_a', ttlSec: 600 });
let r = S.verifyShareToken(token, { jobId: 'job_a' });
ok('同 job 可读', r.ok === true && r.jobId === 'job_a');

r = S.verifyShareToken(token, { jobId: 'job_b' });
ok('不能跨 job', r.ok === false && r.reason === 'wrong_job');

const tampered = token.slice(0, -1) + (token.endsWith('a') ? 'b' : 'a');
ok('篡改签名被拒', S.verifyShareToken(tampered, { jobId: 'job_a' }).ok === false);

const expired = S.issueShareToken({ jobId: 'job_a', ttlSec: 300 });
r = S.verifyShareToken(expired, {
  jobId: 'job_a',
  nowSec: Math.floor(Date.now() / 1000) + 301,
});
ok('过期被拒', r.ok === false && r.reason === 'expired');

ok('query 可承载只读能力 token',
  S.shareTokenFromRequest({ headers: {}, query: { shareToken: token } }) === token);
ok('header 优先',
  S.shareTokenFromRequest({ headers: { 'x-share-token': 'header-token' }, query: { shareToken: token } }) === 'header-token');

console.log(`\nRESULT ${pass} passed / ${fail} failed`);
process.exit(fail ? 1 : 0);
