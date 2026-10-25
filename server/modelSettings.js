import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { publicAddress } from './utils/coverImage.js';
import { readSetting, writeSetting, auditChange } from './store/experienceStore.js';
const SPECS = {
    suno: { base: 'SUNO_AGENT_BASE_URL', key: 'SUNO_AGENT_API_KEY', model: 'SUNO_MODEL', fallback: 'chirp-hawk-wild' },
    mureka: { base: 'MUREKA_BASE_URL', key: 'MUREKA_API_KEY', model: 'MUREKA_MODEL', fallback: 'mureka-7.6', url: 'https://api.mureka.cn' },
    audio: { base: 'QWEN_BASE_URL', key: 'QWEN_API_KEY', model: 'QWEN_OMNI_MODEL', fallback: 'qwen3.8-omni-flash' },
    lyrics: { base: 'DEEPSEEK_BASE_URL', key: 'DEEPSEEK_API_KEY', model: 'DEEPSEEK_MODEL', fallback: 'deepseek-v4.1-flash' },
};
function secretKey() {
    const s = process.env.MODEL_CONFIG_SECRET || process.env.SESSION_SECRET;
    if (!s)
        throw new Error('保存 API 密钥前请配置 MODEL_CONFIG_SECRET');
    return createHash('sha256').update(s).digest();
}
function encrypt(value) { const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', secretKey(), iv); const data = Buffer.concat([c.update(value, 'utf8'), c.final()]); return [iv, c.getAuthTag(), data].map(x => x.toString('base64')).join('.'); }
function decrypt(value) { try {
    const [iv, tag, data] = value.split('.').map(x => Buffer.from(x, 'base64'));
    const c = createDecipheriv('aes-256-gcm', secretKey(), iv);
    c.setAuthTag(tag);
    return Buffer.concat([c.update(data), c.final()]).toString('utf8');
}
catch {
    return '';
} }
export function modelConfig(id) {
    const spec = SPECS[id];
    if (!spec)
        throw Error('未知模型');
    const saved = readSetting('models')?.providers?.[id] || {};
    return { base: saved.base || process.env[spec.base] || spec.url || '', model: saved.model || process.env[spec.model] || spec.fallback, key: saved.secret ? decrypt(saved.secret) : process.env[spec.key] || '', prompt: saved.prompt || '' };
}
export function musicDefaults() { return readSetting('models')?.music || {}; }
export function modelRouting() { const s = readSetting('models') || {}; return { primary: s.primary || process.env.SONG_PROVIDER || 'suno', fallback: s.fallback ?? process.env.SONG_PROVIDER_FALLBACK ?? '' }; }
export function getModelSettings() {
    const s = readSetting('models') || {};
    return { revision: s.revision || 0, ...modelRouting(), music: s.music || { style_weight: 0.52, weirdness_constraint: 0.68, aug_creativity: 3 },
        providers: Object.fromEntries(Object.keys(SPECS).map(id => { const c = modelConfig(id); return [id, { base: c.base, model: c.model, prompt: c.prompt, configured: !!(c.base && c.key), keySource: s.providers?.[id]?.secret ? '后台加密配置' : '服务器环境变量' }]; })),
        capabilities: { suno: ['风格强度', '创意度', '变化度', '人声选择'], mureka: ['曲风提示', '情绪', '配器'], audio: ['声音分析追加提示'], lyrics: ['作词追加提示'] } };
}
const privateIP = ip => !publicAddress(ip);
export async function prepareModelSettings(input, { resolveHost = lookup } = {}) {
    const current = readSetting('models') || { providers: {}, revision: 0 };
    if (Number(input.revision) !== current.revision)
        throw new Error('配置已变化，请刷新后重试');
    if (!['suno', 'mureka'].includes(input.primary) || !['', 'suno', 'mureka'].includes(input.fallback || ''))
        throw new Error('请选择已实现的音乐模型适配器');
    const next = { revision: current.revision + 1, primary: input.primary, fallback: input.fallback === input.primary ? '' : input.fallback || '', providers: { ...current.providers }, music: {} };
    for (const [id, v] of Object.entries(input.providers || {})) {
        if (!SPECS[id] || !v || typeof v !== 'object')
            throw new Error('未知模型配置');
        const base = String(v.base || '').trim().replace(/\/+$/, '');
        const model = String(v.model || '').trim();
        if (!model || model.length > 100)
            throw new Error('模型名称不能为空，最多 100 字');
        if (base) {
            const url = new URL(base);
            if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || isIP(url.hostname))
                throw new Error('API 地址需要使用不含凭据的 HTTPS 域名');
            const hosts = [...(process.env.MODEL_ALLOWED_HOSTS || '').split(','), ...Object.keys(SPECS).map(k => { try {
                    return new URL(modelConfig(k).base).hostname;
                }
                catch {
                    return '';
                } })].filter(Boolean);
            if (!hosts.includes(url.hostname))
                throw new Error('新域名需先加入服务器 MODEL_ALLOWED_HOSTS，再在后台切换');
            const addresses = await resolveHost(url.hostname, { all: true });
            if (!addresses.length || addresses.some(a => privateIP(a.address)))
                throw new Error('API 地址不能指向内部网络');
        }
        const prompt = String(v.prompt || '').trim();
        if (prompt.length > 2000)
            throw new Error('追加提示最多 2000 字');
        next.providers[id] = { base, model, prompt, ...(current.providers?.[id]?.secret ? { secret: current.providers[id].secret } : {}) };
        if (v.key) {
            if (typeof v.key !== 'string' || v.key.length > 1000)
                throw new Error('API 密钥格式不正确');
            next.providers[id].secret = encrypt(v.key);
        }
    }
    for (const [k, max] of Object.entries({ style_weight: 1, weirdness_constraint: 1, aug_creativity: 4 })) {
        const value = Number(input.music?.[k] ?? getModelSettings().music[k]);
        if (!Number.isFinite(value) || value < 0 || value > max)
            throw new Error('音乐控制参数超出允许范围');
        next.music[k] = value;
    }
    return next;
}
export function commitModelSettings(next) {
    if ((readSetting('models')?.revision || 0) !== next.revision - 1)
        throw new Error('配置已变化，请刷新后重试');
    writeSetting('models', next);
    auditChange('models', `revision=${next.revision}; primary=${next.primary}; fallback=${next.fallback}`);
    return getModelSettings();
}
export async function updateModelSettings(input) { return commitModelSettings(await prepareModelSettings(input)); }
