// 用户来源（渠道）识别。
//
// 小程序：靠 wx.getLaunchOptionsSync / onShow 给的「场景值」(scene) 判断用户从哪里点进来；
//   场景值表来自微信开放文档「场景值列表」（2026-08-26 版，核对到 1282）。
//   广告点击还会在启动参数里带 gdt_vid（点击 ID）与 weixinadinfo（含广告 ID），
//   两者任一存在即视为广告带来，优先级高于场景值。
// 网页：看 utm_* 参数，其次看 document.referrer 的域名。
//
// ⚠️ 只做归类，不存任何个人信息。分组名是后台显示与统计的唯一口径，改名要同步 docs/数据指标口径。

/** 渠道分组：key → 中文名、是否付费广告、是否「拉新」入口（回访入口不算拉新） */
export const CHANNELS = {
  share_friend: { label: '好友分享', paid: false, acquisition: true },
  share_group: { label: '群聊分享', paid: false, acquisition: true },
  moments: { label: '朋友圈分享', paid: false, acquisition: true },
  ad_moments: { label: '朋友圈广告', paid: true, acquisition: true },
  ad_official: { label: '公众号广告', paid: true, acquisition: true },
  ad_channels: { label: '视频号广告', paid: true, acquisition: true },
  ad_search: { label: '搜一搜广告', paid: true, acquisition: true },
  ad_other: { label: '其他广告', paid: true, acquisition: true },
  search: { label: '微信搜索', paid: false, acquisition: true },
  qrcode: { label: '扫码', paid: false, acquisition: true },
  official: { label: '公众号', paid: false, acquisition: true },
  channels: { label: '视频号', paid: false, acquisition: true },
  link: { label: '外部链接', paid: false, acquisition: true },
  miniprogram: { label: '其他小程序', paid: false, acquisition: true },
  recent: { label: '最近使用 / 收藏', paid: false, acquisition: false },
  subscribe: { label: '订阅消息', paid: false, acquisition: false },
  web_direct: { label: '网页直接访问', paid: false, acquisition: true },
  web_search: { label: '网页搜索引擎', paid: false, acquisition: true },
  web_wechat: { label: '网页·微信内打开', paid: false, acquisition: true },
  web_referral: { label: '网页·其他网站', paid: false, acquisition: true },
  web_campaign: { label: '网页·投放链接', paid: true, acquisition: true },
  dev: { label: '开发 / 体验版', paid: false, acquisition: false },
  other: { label: '其他', paid: false, acquisition: true },
  legacy: { label: '采集前注册', paid: false, acquisition: false },
  unknown: { label: '未记录', paid: false, acquisition: false },
};

const SCENE_GROUPS = {
  share_friend: [1007, 1096, 1173, 1225, 1036],
  share_group: [1008, 1044, 1158, 1160, 1185],
  moments: [1154, 1155],
  ad_moments: [1045, 1046, 1084, 1238],
  ad_official: [1067, 1230],
  ad_channels: [1200, 1201, 1228],
  ad_search: [1232],
  ad_other: [1068, 1095, 1189, 1215, 1274],
  search: [1005, 1006, 1027, 1042, 1053, 1054, 1106, 1183, 1233, 1244, 1252, 1277, 1280, 1281],
  qrcode: [1011, 1012, 1013, 1025, 1031, 1032, 1047, 1048, 1049, 1124, 1125, 1126, 1150],
  official: [1020, 1035, 1043, 1058, 1073, 1074, 1081, 1082, 1091, 1102, 1144, 1152, 1157, 1261],
  channels: [1175, 1176, 1177, 1184, 1191, 1193, 1195, 1216],
  link: [1065, 1069, 1167, 1168, 1181, 1194],
  miniprogram: [1037, 1038],
  recent: [1001, 1010, 1022, 1023, 1089, 1090, 1103, 1104, 1131, 1186, 1187, 1223, 1256, 1257, 1260, 1271, 1273, 1178],
  subscribe: [1014, 1107],
  dev: [1017, 1030, 1059, 1101, 1129, 1203],
};

const SCENE_TO_GROUP = new Map();
for (const [group, scenes] of Object.entries(SCENE_GROUPS)) {
  for (const s of scenes) SCENE_TO_GROUP.set(s, group);
}

/** 我们自己在海报码 / 链接里放的 ch 参数（白名单，防止任意字符串污染统计） */
const OWN_CHANNEL_PARAMS = {
  poster: 'qrcode',
  qr: 'qrcode',
  web: 'link',
  web_login: 'link',
  official: 'official',
  moments: 'moments',
};

const SEARCH_HOSTS = /(^|\.)(baidu|google|bing|sogou|so|sm|yandex|duckduckgo|toutiao)\./i;
const WECHAT_HOSTS = /(^|\.)(weixin\.qq\.com|wx\.qq\.com|qq\.com)$/i;

export function channelLabel(key) {
  return (CHANNELS[key] || CHANNELS.other).label;
}

export function isPaidChannel(key) {
  return Boolean(CHANNELS[key]?.paid);
}

/** weixinadinfo 形如 "<aid>.<traceid>.<...>"：只取第一段的广告 ID（纯数字） */
export function adIdFromWeixinAdInfo(raw) {
  const first = String(raw || '').split('.')[0];
  return /^\d{1,20}$/.test(first) ? first : '';
}

/**
 * 小程序启动归类。
 * @param {{scene?:number|string, query?:Record<string,string>}} launch
 * @returns {{channel:string, scene:number, campaign:string, adClickId:string}}
 */
export function classifyMiniLaunch(launch = {}) {
  const scene = Number(launch.scene) || 0;
  const q = launch.query || {};
  const adClickId = cleanToken(q.gdt_vid || q.qz_gdt || '', 64);
  const adId = adIdFromWeixinAdInfo(q.weixinadinfo);
  const utmCampaign = cleanToken(q.utm_campaign || q.campaign || '', 48);
  const campaign = adId ? `ad:${adId}` : utmCampaign;

  let channel = SCENE_TO_GROUP.get(scene) || (scene ? 'other' : 'unknown');
  // 广告点击参数是最可靠的广告证据：场景值落在「其他」时也按广告算
  if ((adClickId || adId) && !CHANNELS[channel]?.paid) channel = 'ad_other';
  // 我们自己的码 / 链接参数：只在场景值本身说明不了来源时补充
  const own = OWN_CHANNEL_PARAMS[String(q.ch || '').toLowerCase()];
  if (own && (channel === 'other' || channel === 'unknown' || channel === 'qrcode' || channel === 'link')) {
    channel = own;
  }
  return { channel, scene, campaign, adClickId };
}

/**
 * 网页访问归类。
 * @param {{utm_source?:string, utm_medium?:string, utm_campaign?:string, referrer?:string, host?:string}} visit
 */
export function classifyWebVisit(visit = {}) {
  const medium = String(visit.utm_medium || '').toLowerCase();
  const source = cleanToken(visit.utm_source || '', 48);
  const campaign = cleanToken(visit.utm_campaign || '', 48);
  const adClickId = cleanToken(visit.gdt_vid || visit.click_id || '', 64);
  if (adClickId || /cpc|cpm|ad|paid/.test(medium)) {
    return { channel: 'web_campaign', campaign: campaign || source, adClickId, source };
  }
  if (source) return { channel: 'web_referral', campaign: campaign || source, adClickId: '', source };
  const ref = refHost(visit.referrer);
  const self = String(visit.host || '').toLowerCase();
  if (!ref || (self && ref === self)) return { channel: 'web_direct', campaign: '', adClickId: '', source: '' };
  if (SEARCH_HOSTS.test(ref)) return { channel: 'web_search', campaign: '', adClickId: '', source: ref };
  if (WECHAT_HOSTS.test(ref)) return { channel: 'web_wechat', campaign: '', adClickId: '', source: ref };
  return { channel: 'web_referral', campaign: '', adClickId: '', source: ref };
}

function refHost(referrer) {
  try {
    return new URL(String(referrer || '')).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/** 统计用短标识：只允许字母数字与少量符号，截断，避免把任意文本（或个人信息）写进库 */
export function cleanToken(v, max = 48) {
  return String(v || '')
    .replace(/[^\w.\-:]/g, '')
    .slice(0, max);
}

export const __test = { SCENE_GROUPS, SCENE_TO_GROUP };
