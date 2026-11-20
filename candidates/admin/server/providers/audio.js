// 阶段2：声音理解模型（Qwen3.8-Omni-Flash，走阿里云百炼 OpenAI 兼容模式）
//
// 关键坑（已实测踩过）：
//   百炼兼容模式要求 input_audio.data 必须是 **data URL**，不能是裸 base64，
//   否则报 400 InvalidParameter: "The provided URL does not appear to be valid"。
//   这里对三种写法做自动重试，任何一种被接受就用哪种。
//
// 输入：一段音频（base64）→ 输出：结构化的声音分析结果
//   {
//     audioType: 'human_voice' | 'nature' | 'ambient' | 'unknown',
//     language:  'zh' | 'en' | 'mixed' | 'none',
//     voiceDesc: '女声，明亮华丽，略带沙哑的烟嗓',
//     rhythmDesc:'平缓推进，像潮水一样起伏',
//     asrText:   '识别到的少量词句',
//     recommendedStyle: 'folk',
//     recommendedMood: 'healing',
//     recommendedTrack: 'guitar',
//     recommendationReason: '原声温柔、节奏舒缓，适合原声民谣',
//     confidence: 0.82
//   }

export const SYSTEM_PROMPT = `你是一个声音分析专家。用户会上传 5–30 秒的声音（通常 8–15 秒最合适），可能是人哼唱、说话、方言，也可能是海浪、风声等环境声。
请仔细听，并严格只输出一个 JSON 对象（不要任何多余文字、不要 markdown 代码块），字段如下：
{
  "audioType": "human_voice | nature | ambient | unknown",
  "language": "zh | en | mixed | none",
  "voiceDesc": "如果是人声：描述性别（男声/女声）、音色（明亮/华丽/沙哑烟嗓/气声/醇厚等）、大致音域与气质；不是人声则填空字符串",
  "rhythmDesc": "描述韵律：平缓/跳动/欢快、节奏快慢、情绪起伏；非人声也要描述（如'海浪般舒缓的律动'）",
  "asrText": "把能听懂的人声词句原样转写出来（普通话/方言/英文都要尽量识别）；没有清晰词句则填空字符串",
  "recommendedStyle": "只能从 rock | guofeng | rap | folk | pop | jazz | musicbox | edm 中选 1 个",
  "recommendedMood": "只能从 healing | passionate | romantic | nostalgic | joyful 中选 1 个",
  "recommendedTrack": "只能从 band | guitar | piano | instrumental 中选 1 个",
  "recommendationReason": "不超过 36 个汉字，解释为什么这样搭配；要基于实际听到的声音，不要编造",
  "confidence": "0 到 1 的数字；无法判断时给较低值"
}

推荐原则：
- 这是“第一次不用设置、AI 先替用户决定”的默认推荐，不是专业音乐定论；
- 优先保留原始声音气质，同时给成歌留下明显的音乐发展空间；
- 纯自然声/动物声如果没有明确可唱人声，可优先 instrumental；但若原声有明显拟人旋律，也可选择其他配器；
- 不要所有素材都推荐同一种风格。`;

export async function analyzeAudio({ base64, format = 'wav' }) {
  const base = (process.env.QWEN_BASE_URL || '').replace(/\/+$/, '');
  const key = process.env.QWEN_API_KEY;
  const model = process.env.QWEN_OMNI_MODEL || 'qwen3.8-omni-flash';
  if (!base || !key) throw new Error('Qwen 未配置：请在 .env 设置 QWEN_BASE_URL / QWEN_API_KEY');

  // 数据写法候选：百炼兼容模式对 data URL 的容忍度不同，逐个试
  const candidates = [
    `data:;base64,${base64}`,
    `data:audio/${format};base64,${base64}`,
    base64,
  ];

  let lastErr = null;
  for (let i = 0; i < candidates.length; i++) {
    try {
      const text = await callQwen({ base, key, model, format, data: candidates[i], stream: false });
      return parseAnalysis(text);
    } catch (e) {
      lastErr = e;
      const msg = String(e?.message || e);
      // 只有"参数/格式"类错误才换写法重试；鉴权、限流等直接抛
      const retriable = /400|InvalidParameter|invalid_request|URL does not appear/.test(msg);
      if (!retriable) throw e;
    }
  }
  throw lastErr;
}

async function callQwen({ base, key, model, format, data, stream }) {
  const body = {
    model,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: [
          { type: 'input_audio', input_audio: { data, format } },
          { type: 'text', text: '请按系统要求分析这段音频，只返回 JSON。' },
        ],
      },
    ],
    modalities: ['text'],
    stream,
  };

  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const t = await res.text();
    throw new Error(`Qwen 请求失败 ${res.status}: ${t.slice(0, 400)}`);
  }

  if (!stream) {
    const data2 = await res.json();
    const c = data2?.choices?.[0]?.message?.content ?? '';
    return typeof c === 'string' ? c : JSON.stringify(c);
  }
  return await readSseText(res);
}

/** 解析 SSE 流，拼出文本增量（Qwen-Omni 在某些调用下要求 stream=true） */
async function readSseText(res) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buf = '';
  let out = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() || '';
    for (const line of lines) {
      const s = line.trim();
      if (!s.startsWith('data:')) continue;
      const payload = s.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const j = JSON.parse(payload);
        const d = j?.choices?.[0]?.delta?.content;
        if (typeof d === 'string') out += d;
      } catch { /* 忽略半截分片 */ }
    }
  }
  return out;
}

function parseAnalysis(text) {
  const cleaned = String(text).replace(/```json|```/g, '').trim();
  try {
    const obj = JSON.parse(cleaned);
    const allowedStyle = new Set(['rock', 'guofeng', 'rap', 'folk', 'pop', 'jazz', 'musicbox', 'edm']);
    const allowedMood = new Set(['healing', 'passionate', 'romantic', 'nostalgic', 'joyful']);
    const allowedTrack = new Set(['band', 'guitar', 'piano', 'instrumental']);
    const confidence = Number(obj.confidence);
    return {
      audioType: obj.audioType || 'unknown',
      language: obj.language || 'none',
      voiceDesc: obj.voiceDesc || '',
      rhythmDesc: obj.rhythmDesc || '',
      asrText: obj.asrText || '',
      recommendedStyle: allowedStyle.has(String(obj.recommendedStyle || '')) ? String(obj.recommendedStyle) : '',
      recommendedMood: allowedMood.has(String(obj.recommendedMood || '')) ? String(obj.recommendedMood) : '',
      recommendedTrack: allowedTrack.has(String(obj.recommendedTrack || '')) ? String(obj.recommendedTrack) : '',
      recommendationReason: String(obj.recommendationReason || '').slice(0, 80),
      confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0,
    };
  } catch {
    // 模型没给纯 JSON 时兜底：把整段当作韵律描述
    return { audioType: 'unknown', language: 'none', voiceDesc: '', rhythmDesc: cleaned, asrText: '', recommendedStyle: '', recommendedMood: '', recommendedTrack: '', recommendationReason: '', confidence: 0 };
  }
}

/** 从嗓音描述里猜 SUNO 的 vocal_gender：m / f / 空 */
export function guessGender(analysis) {
  const t = `${analysis?.voiceDesc || ''} ${analysis?.asrText || ''}`;
  if (/女声|女嗓|女生|female|woman|girl/i.test(t)) return 'f';
  if (/男声|男嗓|男生|male|\bman\b|\bboy\b/i.test(t)) return 'm';
  return '';
}
