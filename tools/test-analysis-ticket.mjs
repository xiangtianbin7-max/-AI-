// 录音预分析票据零网络单测：签名、用户绑定、音频哈希绑定、过期。
process.env.ANALYSIS_TICKET_SECRET = 'analysis-ticket-test-secret-0123456789';

const {
  issueAnalysisTicket,
  verifyAnalysisTicket,
  audioDigest,
} = await import('../server/security/analysisTicket.js');

let passed = 0;
let failed = 0;

function ok(name, cond, detail = '') {
  if (cond) {
    passed++;
    console.log('  PASS', name);
  } else {
    failed++;
    console.log('  FAIL', name, detail);
  }
}

const audioA = Buffer.from('audio-a');
const audioB = Buffer.from('audio-b');
const analysis = {
  audioType: 'human_voice',
  voiceDesc: '温暖中音',
  rhythmDesc: '舒缓',
  recommendedStyle: 'folk',
  recommendedMood: 'healing',
  recommendedTrack: 'guitar',
  recommendationReason: '原声温柔，适合原声编配',
  confidence: 0.82,
};

ok('音频摘要稳定', audioDigest(audioA) === audioDigest(Buffer.from('audio-a')));

const ticket = issueAnalysisTicket({
  analysis,
  audioBuffer: audioA,
  userId: 'user-a',
  ttlSec: 600,
});

let r = verifyAnalysisTicket(ticket, { audioBuffer: audioA, userId: 'user-a' });
ok('同用户同音频可复用', r.ok === true, JSON.stringify(r));
ok('分析结果完整取回', r.ok && r.analysis.recommendedStyle === 'folk');

r = verifyAnalysisTicket(ticket, { audioBuffer: audioB, userId: 'user-a' });
ok('换音频被拒绝', r.ok === false && r.reason === 'audio_mismatch', JSON.stringify(r));

r = verifyAnalysisTicket(ticket, { audioBuffer: audioA, userId: 'user-b' });
ok('换用户被拒绝', r.ok === false && r.reason === 'wrong_user', JSON.stringify(r));

const expired = issueAnalysisTicket({
  analysis,
  audioBuffer: audioA,
  userId: 'user-a',
  ttlSec: 60,
});
r = verifyAnalysisTicket(expired, {
  audioBuffer: audioA,
  userId: 'user-a',
  nowSec: Math.floor(Date.now() / 1000) + 120,
});
ok('过期票据被拒绝', r.ok === false && r.reason === 'expired', JSON.stringify(r));

const tampered = ticket.slice(0, -1) + (ticket.endsWith('a') ? 'b' : 'a');
r = verifyAnalysisTicket(tampered, { audioBuffer: audioA, userId: 'user-a' });
ok('篡改签名被拒绝', r.ok === false, JSON.stringify(r));

console.log('\nRESULT ' + passed + ' passed / ' + failed + ' failed');
process.exit(failed ? 1 : 0);
