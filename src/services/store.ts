import {
  AudioAnalysis,
  CreditAccount,
  CreditLedgerItem,
  GenerationTask,
  Order,
  OrderPackage,
  SongWork,
  UploadRecord,
  User,
} from '../types';
import { INITIAL_DEMO_WORKS, MUSIC_STYLES } from './musicData';
import {
  FULL_SONG_DEFAULT_SEC,
  GenerationKnobs,
  BackendJob,
  RATE_LIMIT_COPY,
  RateLimitError,
  SAFETY_COPY,
  CREDITS_COPY,
  InsufficientCreditsError,
  ServerAccount,
  ServerWork,
  createWxpayOrder,
  createWxpayH5Order,
  type WxpayH5OrderResult,
  deleteWorkRemote,
  deviceId,
  ensureSession,
  getSessionToken,
  setSessionToken,
  fetchAccount,
  fetchWorks,
  fetchWxpayStatus,
  queryWxpayOrder,
  mapStageToTask,
  pollJob,
  probeBackend,
  renameWorkRemote,
  saveWork,
  saveWorks,
  setWorkStar,
  startGeneration,
  touchWork,
} from './api';
import { isMiniProgram, isIos, requestWxPayment } from './wxpay';

const STORAGE_KEYS = {
  USER: 'hum2song_user_v3',
  CREDITS: 'hum2song_credits_v3',
  LEDGER: 'hum2song_ledger_v3',
  WORKS: 'hum2song_works_v3',
  CURRENT_TASK: 'hum2song_current_task_v3',
  ORDERS: 'hum2song_orders_v3',
  SETTINGS: 'hum2song_settings_v3',
};

const POLL_INTERVAL_MS = 3000;
const POLL_TIMEOUT_MS = 6 * 60 * 1000;

const FALLBACK_COVERS = [
  'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=600&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=600&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1493225457124-a3eb161ffa5f?w=600&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1445985543469-7233886ff323?w=600&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80',
];

// 定价（2026-10-04 冻结）：计费单位是“1 次创作”，一次 Suno 请求交付 A/B 两首完整歌，
// 同时为两首各自产出高光分享版。前台不强调“每首多少钱”，避免用户每次创作都在心算单价。
export const ORDER_PACKAGES: OrderPackage[] = [
  {
    id: 'pkg-standard',
    sku: 'credits_7_tier1',
    title: '七次灵感包',
    credits: 7,
    amountFen: 1290, // ¥12.9 / 7 次创作
    tag: '适合先玩一阵',
    isRecommended: true,
    unitPriceDesc: '7 次创作 · 每次交付 A/B 两首',
  },
  {
    id: 'pkg-value',
    sku: 'credits_31_tier2',
    title: '灵感畅玩包',
    credits: 31,
    amountFen: 3990, // ¥39.9 / 31 次创作
    tag: '常玩更合适',
    isRecommended: false,
    unitPriceDesc: '31 次创作 · 每次交付 A/B 两首',
  },
];

/** 仅本地开发环境使用的 UI 演示素材；正式构建不会生成这些作品。 */
const SIMULATED_PRESETS: Record<string, { title: string; lyrics: string[]; story: string }> = {
  rock: {
    title: '风暴中的呐喊',
    lyrics: [
      '[Verse] 录音里的声音 瞬间引爆胸膛 / 不甘平凡的脉搏 在耳边回响',
      '[Chorus] 扫动失真琴弦 冲破所有迷惘 / 这一刻的狂热 就是我的主场',
      '[Outro] 你的声音 是黑夜里最烈的火光',
    ],
    story: '电吉他强力和弦与重鼓点交织，将原声动机转化为澎湃摇滚。',
  },
  guofeng: {
    title: '青石板上的月光',
    lyrics: [
      '[Verse] 一声轻叹 随微风化作墨色江南 / 古筝弦动 惊起池中微澜',
      '[Chorus] 岁月漫漫 将你的声音留存千年 / 听宫商角徵羽 诉说如歌清欢',
    ],
    story: '融入东方五声调式与古筝琵琶，营造唯美悠远的国风诗意。',
  },
  rap: {
    title: '街角律动 Flow',
    lyrics: [
      '[Verse] 随便录两句词 踩着 808 的节拍 / 真实的生活 不需要刻意去安排',
      '[Chorus] 每一个切分音 都是内心的独白 / 音乐在流动 属于我的时代',
    ],
    story: '重低音 808 与洗脑切分节奏，打造纯正 Hip-Hop 说唱能量。',
  },
  jazz: {
    title: '咖啡馆的蓝调时刻',
    lyrics: [
      '[Verse] 雨点落下的拍子 刚刚好 / 唱片机低声沙沙作响',
      '[Chorus] 录下的声音 在空气中舒展 / 享受这一刻的松弛与清闲',
    ],
    story: '复古 Lo-Fi 爵士钢琴与暖调鼓点，带您进入松弛慢生活。',
  },
  musicbox: {
    title: '摇篮里的星光秘密',
    lyrics: [
      '[Verse] 叮咚 叮咚 清脆的梦境亮起 / 宝宝轻轻的呼吸 如同云朵漂移',
      '[Chorus] 世界上最温柔的声音 原来就在耳边 / 晚安 小小的心愿 都落进星河里',
    ],
    story: '治愈八音盒叮咚乐曲，清澈童真，充满温情。',
  },
  edm: {
    title: '光年外的脉冲信号',
    lyrics: [
      '[Verse] 声波穿透光年 在夜空闪烁 / 合成器音浪 卷起无限星火',
      '[Chorus] 跳动的高能节拍 释放全部快乐 / 这一刻 我们在宇宙银河相合',
    ],
    story: '未来合成器音浪与高能 Drop 节奏，极具现代潮流感。',
  },
  folk: {
    title: '窗台上的八月午后',
    lyrics: [
      '[Verse] 哼出的旋律在微风里荡漾 / 阳光斜斜穿过了老旧弄堂',
      '[Chorus] 录下一声叹息 变成一抹诗意 / 岁月轻轻拉长了影子和时光',
      '[Outro] 每一个音符 都在认真替你微笑',
    ],
    story: '提炼恬静悠然的木吉他扫弦与清风旋律，娓娓道来。',
  },
};

function sleep(ms: number) {
  return new Promise<void>((r) => setTimeout(r, ms));
}

class AppStore {
  private user: User;
  private creditAccount: CreditAccount;
  /** P0 · 服务端权威余额（后端可达时优先）；null = 尚未拉到或后端不可达 */
  private serverAccount: ServerAccount | null = null;
  private ledger: CreditLedgerItem[];
  private works: SongWork[];
  private currentTask: GenerationTask | null = null;
  private currentUpload: UploadRecord | null = null;
  private currentPlayingWork: SongWork | null = null;
  private orders: Order[] = [];
  private listeners: Set<() => void> = new Set();

  /** 运行期信息：后端是否可达（null = 尚未探测） */
  private runtime = {
    backendAvailable: null as boolean | null,
    backendProviders: null as Record<string, boolean> | null,
    lastError: null as string | null,
  };

  /** 生成流程的取消标记 */
  private generationRun: { taskId: string; cancelled: boolean } | null = null;

  constructor() {
    const savedUser = localStorage.getItem(STORAGE_KEYS.USER);
    if (savedUser) {
      this.user = JSON.parse(savedUser);
    } else {
      this.user = {
        id: 'usr_' + Math.random().toString(36).substring(2, 9),
        nickname: '微信声音创作者',
        avatarUrl:
          'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80',
        openidHash: 'wx_' + Math.random().toString(36).substring(2, 10),
        status: 'active',
        createdAt: new Date().toISOString(),
      };
      localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(this.user));
    }

    const savedCredits = localStorage.getItem(STORAGE_KEYS.CREDITS);
    if (savedCredits) {
      this.creditAccount = JSON.parse(savedCredits);
    } else {
      this.creditAccount = {
        userId: this.user.id,
        trialStatus: 'available',
        paidBalance: 0,
        totalGenerated: 2,
        updatedAt: new Date().toISOString(),
      };
      localStorage.setItem(STORAGE_KEYS.CREDITS, JSON.stringify(this.creditAccount));
    }

    const savedLedger = localStorage.getItem(STORAGE_KEYS.LEDGER);
    if (savedLedger) {
      this.ledger = JSON.parse(savedLedger);
    } else {
      this.ledger = [
        {
          id: 'ldg_init',
          userId: this.user.id,
          type: 'trial_grant',
          amount: 1,
          reason: '新人注册赠送首作免费体验资格',
          createdAt: new Date().toISOString(),
        },
      ];
      localStorage.setItem(STORAGE_KEYS.LEDGER, JSON.stringify(this.ledger));
    }

    const savedWorks = localStorage.getItem(STORAGE_KEYS.WORKS);
    if (savedWorks) {
      this.works = JSON.parse(savedWorks);
    } else {
      this.works = INITIAL_DEMO_WORKS;
      localStorage.setItem(STORAGE_KEYS.WORKS, JSON.stringify(this.works));
    }

    const savedTask = localStorage.getItem(STORAGE_KEYS.CURRENT_TASK);
    if (savedTask) {
      this.currentTask = JSON.parse(savedTask);
    }

    const savedOrders = localStorage.getItem(STORAGE_KEYS.ORDERS);
    if (savedOrders) {
      this.orders = JSON.parse(savedOrders);
    }

    // 启动即静默探活一次，供 UI 显示"真实接入 / 演示模式"
    void this.refreshBackendStatus();

    // P1：把作品搬回服务端。换设备 / 清缓存后能找回自己生成的歌 —— 这是它存在的理由。
    void this.syncWorksFromServer();
    if (this.currentTask && ['validating','queued','generating','post_processing'].includes(this.currentTask.status)) {
      if (this.currentTask.jobId) void this.resumePendingGeneration();
      else {
        this.currentTask = {...this.currentTask,status:'failed',errorCode:'SUBMISSION_INTERRUPTED',errorMessage:'上次提交在刷新时中断，请先刷新作品库确认是否已生成，再开始新创作'};
        this.persistTask();
      }
    }
  }

  // ---------------- P1 · 服务端作品库同步 ----------------

  /** 本地作品 → 服务端结构（只带可复现的元数据 + 音频路径，不传大字段） */
  private toServerWork(w: SongWork): ServerWork {
    const assets = [
      { kind: 'full' as const, format: 'mp3', bytes: 0, publicPath: w.mp3Url || w.audioUrl || '' },
      ...(w.shortMp3Url || w.shortAudioUrl
        ? [
            {
              kind: 'short' as const,
              format: 'mp3',
              bytes: 0,
              publicPath: w.shortMp3Url || w.shortAudioUrl || '',
            },
          ]
        : []),
    ].filter((a) => Boolean(a.publicPath));

    return {
      id: w.id,
      userId: w.userId || deviceId(),
      jobId: w.jobId || '',
      songIndex: Number(w.songIndex) || 0,
      title: w.title || '未命名作品',
      // 歌词是 string[]，服务端存文本；回读时再按行拆
      lyrics: Array.isArray(w.lyrics) ? w.lyrics.join('\n') : String(w.lyrics || ''),
      style: w.styleName || w.styleKey || '',
      durationSec: Math.round((w.durationMs || 0) / 1000),
      shortDurationSec: Math.round((w.shortDurationMs || 0) / 1000),
      shortStartSec: Number(w.shortStartSec) || 0,
      inputDescription: w.inputDescription || '',
      moderationStatus: w.moderationStatus || 'approved',
      coverUrl: w.coverUrl || '',
      provider: '',
      assets,
      starred: Boolean(w.isLiked),
      status: 'ready',
      createdAt: w.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastAccessAt: new Date().toISOString(),
    };
  }

  /**
   * 启动时：从服务端拉取作品并合并到本地。
   * 合并策略：**服务端优先**（它是真值），本地独有的补推上去。
   * 后端不可达 → 静默降级为纯本地，不打扰用户。
   */
  async syncWorksFromServer(): Promise<void> {
    await ensureSession();
    const sessionAtStart = getSessionToken();
    try {
      const remote = await fetchWorks();
      if (sessionAtStart !== getSessionToken()) return;
      if (!Array.isArray(remote) || remote.length === 0) {
        // 服务端没有（新用户 / 首次接入）→ 把本地历史搬上去
        const mine = this.works.filter((w) => !w.isSimulated);
        if (mine.length > 0) await saveWorks(mine.map((w) => this.toServerWork(w)));
        return;
      }

      const byId = new Map(this.works.map((w) => [w.id, w]));
      const merged: SongWork[] = [];

      for (const r of remote) {
        if (r.status === 'deleted') continue;
        const local = byId.get(r.id);
        if (local) {
          // 两边都有：以服务端为准补回本地缺的音频地址（换设备场景靠它复活）
          merged.push({
            ...local,
            audioUrl: local.audioUrl || r.assets.find((a) => a.kind === 'full')?.publicPath || '',
            shortAudioUrl:
              local.shortAudioUrl || r.assets.find((a) => a.kind === 'short')?.publicPath || '',
            isLiked: r.starred || local.isLiked,
            jobId: local.jobId || r.jobId,
            songIndex: local.songIndex ?? r.songIndex ?? 0,
            shortDurationMs: local.shortDurationMs || ((r.shortDurationSec || 0) * 1000) || undefined,
            shortStartSec: local.shortStartSec ?? r.shortStartSec ?? undefined,
            inputDescription: local.inputDescription || r.inputDescription || '',
            moderationStatus: r.moderationStatus || local.moderationStatus || 'approved',
          });
          byId.delete(r.id);
        } else {
          // 本地没有、服务端有（换设备后）→ 复活
          merged.push(this.fromServerWork(r));
        }
      }
      // 剩下的本地独有作品：保留，并推到服务端
      const localOnly = [...byId.values()];
      merged.push(...localOnly);
      if (localOnly.length > 0) {
        void saveWorks(localOnly.filter((w) => !w.isSimulated).map((w) => this.toServerWork(w)));
      }

      merged.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      this.works = merged;
      localStorage.setItem(STORAGE_KEYS.WORKS, JSON.stringify(this.works));
      this.notify();
    } catch {
      /* 后端不可达：静默降级为本地作品库，下次启动会再试 */
    }
  }

  /** 服务端结构 → 本地 SongWork（换设备后靠它把作品"复活"） */
  private fromServerWork(r: ServerWork): SongWork {
    const full = r.assets.find((a) => a.kind === 'full')?.publicPath || '';
    const short = r.assets.find((a) => a.kind === 'short')?.publicPath || '';
    return {
      id: r.id,
      userId: r.userId || deviceId(),
      taskId: r.jobId || '',
      title: r.title || '未命名作品',
      styleName: r.style || '',
      styleKey: '',
      coverUrl: r.coverUrl || '',
      audioUrl: full,
      mp3Url: full,
      durationMs: (r.durationSec || 0) * 1000,
      shortAudioUrl: short,
      shortMp3Url: short,
      shortDurationMs: r.shortDurationSec ? r.shortDurationSec * 1000 : undefined,
      shortStartSec: r.shortStartSec || undefined,
      jobId: r.jobId,
      songIndex: Number(r.songIndex) || 0,
      lyrics: String(r.lyrics || '')
        .split('\n')
        .filter(Boolean),
      story: '',
      inputDescription: r.inputDescription || '',
      createdAt: r.createdAt,
      isLiked: Boolean(r.starred),
      sharesCount: 0,
      moderationStatus: r.moderationStatus || 'approved',
      isSimulated: false,
      /** 音频已被定期清理：仍看得到作品信息，但不能再播放 */
      archived: r.status === 'archived',
    } as SongWork;
  }

  /** 新作品产出后推送到服务端（失败不影响本地使用） */
  private pushWorksToServer(works: SongWork[]) {
    const payload = works.filter((w) => !w.isSimulated).map((w) => this.toServerWork(w));
    if (payload.length === 0) return;
    void saveWorks(payload);
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify() {
    this.listeners.forEach((listener) => listener());
  }

  // ---------------- Getters ----------------

  getUser(): User {
    return this.user;
  }
  getCreditAccount(): CreditAccount {
    return this.creditAccount;
  }
  getLedger(): CreditLedgerItem[] {
    return this.ledger;
  }
  getWorks(): SongWork[] {
    return this.works;
  }
  getCurrentTask(): GenerationTask | null {
    return this.currentTask;
  }
  getCurrentUpload(): UploadRecord | null {
    return this.currentUpload;
  }
  getCurrentPlayingWork(): SongWork | null {
    return this.currentPlayingWork;
  }
  getOrders(): Order[] {
    return this.orders;
  }
  getRuntime() {
    return this.runtime;
  }

  getRemainingGenerations(): { count: number; isTrialAvailable: boolean } {
    // P0 · 权威余额在服务端：后端可达且已拉到余额时，以 serverAccount 为准（改 localStorage 无效）
    if (this.runtime.backendAvailable && this.serverAccount) {
      return {
        count: this.serverAccount.remaining,
        isTrialAvailable: this.serverAccount.trialAvailable,
      };
    }
    // 降级：后端不可达 / 尚未拉到 → 用本地账本（仅演示模式，不涉及真实成本）
    const isTrial = this.creditAccount.trialStatus === 'available';
    const count = (isTrial ? 1 : 0) + this.creditAccount.paidBalance;
    return { count, isTrialAvailable: isTrial };
  }

  /** P0 · 从服务端拉取权威余额（后端可达时调用） */
  async refreshCredits(): Promise<ServerAccount | null> {
    await ensureSession();
    const sessionAtStart = getSessionToken();
    try {
      const acc = await fetchAccount(deviceId());
      if (sessionAtStart !== getSessionToken()) return null;
      this.serverAccount = acc;
      this.notify();
      return acc;
    } catch {
      this.serverAccount = null;
      return null;
    }
  }

  // ---------------- Actions ----------------

  async resumePendingGeneration() {
    const task = this.currentTask;
    if (!task?.jobId || this.generationRun) return;
    this.generationRun = {taskId:task.id,cancelled:false};
    const sessionAtStart = getSessionToken();
    const deadline = Date.now() + POLL_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (this.isCancelled(task.id) || sessionAtStart !== getSessionToken()) return;
      try {
        const snapshot = await pollJob(task.jobId);
        if (this.isCancelled(task.id) || sessionAtStart !== getSessionToken()) return;
        if (snapshot.status === 'success') {this.finishFromJob(task.id,snapshot,'自录声音');return;}
        if (snapshot.status === 'rejected') {this.rejectTask(task.id,snapshot);return;}
        if (snapshot.status === 'failed') {this.failTask(task.id,snapshot.errorCode||'GENERATION_FAILED',snapshot.error||'生成未完成，额度以账户实际记录为准',false);void this.refreshCredits();return;}
        const mapped=mapStageToTask(snapshot.stage);
        this.updateTask(task.id,{status:mapped.status,statusMessage:mapped.message,stage:snapshot.stage});
      } catch { /* Continue reading the existing task; never submit or debit again. */ }
      await sleep(POLL_INTERVAL_MS);
    }
    this.failTask(task.id,'TIMEOUT','暂时还未查询到结果，可以继续查询或稍后到作品库查看；额度以账户实际记录为准',false);
  }

  async adoptRemoteSession(token: string, userId: string) {
    if (this.currentTask && ['validating','queued','generating','post_processing'].includes(this.currentTask.status)) throw new Error('请等待当前创作完成后再切换账号');
    setSessionToken(token);
    this.currentTask = null; this.currentUpload = null; this.currentPlayingWork = null;
    this.works = []; this.orders = []; this.ledger = []; this.serverAccount = null;
    this.user = {...this.user,id:userId,nickname:'微信声音创作者'};
    this.creditAccount = {userId,trialStatus:'consumed',paidBalance:0,totalGenerated:0,updatedAt:new Date().toISOString()};
    localStorage.setItem(STORAGE_KEYS.USER,JSON.stringify(this.user));
    for (const key of [STORAGE_KEYS.WORKS,STORAGE_KEYS.ORDERS,STORAGE_KEYS.LEDGER]) localStorage.setItem(key,'[]');
    localStorage.setItem(STORAGE_KEYS.CREDITS,JSON.stringify(this.creditAccount));
    localStorage.removeItem(STORAGE_KEYS.CURRENT_TASK);
    this.notify();
    await Promise.all([this.syncWorksFromServer(),this.refreshCredits()]);
  }

  setCurrentUpload(upload: UploadRecord | null) {
    this.currentUpload = upload;
    this.notify();
  }

  setCurrentPlayingWork(work: SongWork | null) {
    this.currentPlayingWork = work;
    // 打开/播放 = 一次访问：刷新服务端 lastAccessAt，常听的歌不会被定期清理
    if (work?.id) void touchWork(work.id);
    this.notify();
  }

  /** 探测后端与三个 provider 的就绪状态 */
  async refreshBackendStatus(): Promise<boolean> {
    const health = await probeBackend(2500);
    this.runtime = {
      ...this.runtime,
      backendAvailable: health.ok,
      backendProviders: health.providers || null,
    };
    this.notify();
    // P0 · 后端可达时拉取权威余额，覆盖本地展示
    if (health.ok) void this.refreshCredits();
    // S0 · 后端可达时换一张会话令牌：之后所有请求走 Authorization 头，
    //      身份不再放在 URL 里任人修改（拿不到票也不影响，后端 optional 模式会降级）
    if (health.ok) void ensureSession();
    return health.ok;
  }

  /**
   * 发起生成。**立即返回**，真实链路在后台异步推进（前端轮询后端任务）。
   * 后端不可达 / 无录音 Blob 时自动回退到本地模拟演示。
   */
  startGenerationTask(
    styleKey = 'folk',
    inputDesc = '自录声音',
    knobs: GenerationKnobs = {}
  ): { success: boolean; error?: string; taskId?: string } {
    const { count, isTrialAvailable } = this.getRemainingGenerations();
    if (count <= 0) {
      return { success: false, error: 'INSUFFICIENT_CREDITS' };
    }
    if (this.currentTask && ['validating', 'queued', 'generating', 'post_processing'].includes(this.currentTask.status)) {
      return { success: false, error: 'TASK_IN_PROGRESS' };
    }

    const taskId = 'task_' + Date.now();
    const styleObj = MUSIC_STYLES.find((s) => s.id === styleKey) || MUSIC_STYLES[0];

      // 额度预留（原子）：真实链路交给后端扣减（权威在服务端），本地不动账；降级演示才在本地扣
      const useServerCredits = this.runtime.backendAvailable === true;
      if (!useServerCredits) {
        if (isTrialAvailable) {
          this.creditAccount.trialStatus = 'reserved';
          this.creditAccount.trialReservedTaskId = taskId;
        } else {
          this.creditAccount.paidBalance = Math.max(0, this.creditAccount.paidBalance - 1);
        }
        this.saveCredits();
      }

      const newTask: GenerationTask = {
        id: taskId,
        userId: this.user.id,
        uploadId: this.currentUpload?.id || 'upload_' + Date.now(),
        styleKey: styleObj.id,
        styleName: styleObj.name,
        status: 'validating',
        progressPercent: 6,
        statusMessage: '正在连接 AI 音乐工坊…',
        idempotencyKey: 'idemp_' + taskId,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        usedServerCredits: useServerCredits,
      };

    this.currentTask = newTask;
    this.persistTask();
    this.notify();

    this.generationRun = { taskId, cancelled: false };
    void this.runGeneration(taskId, styleObj.id, styleObj.name, inputDesc, knobs, styleKey);

    return { success: true, taskId };
  }

  /** 真实链路：探测 → 提交 → 轮询。生产环境绝不把模拟作品冒充真实生成结果。 */
  private async runGeneration(
    taskId: string,
    styleId: string,
    styleName: string,
    inputDesc: string,
    knobs: GenerationKnobs,
    styleKeyRaw: string
  ) {
    const upload = this.currentUpload;

    const backendOk = await this.refreshBackendStatus();
    if (this.isCancelled(taskId)) return;

    if (!backendOk || !upload?.audioBlob) {
      const reason = !backendOk
        ? '生成服务暂时不可用，请稍后重试'
        : '没有拿到有效录音，请重新录制后再生成';

      // 本地开发环境仍保留 UI/交互演示能力；正式构建绝不返回模拟作品。
      if (import.meta.env.DEV) {
        this.runtime.lastError = reason + '（开发环境已进入演示模式）';
        this.notify();
        this.runSimulatedGeneration(taskId, styleKeyRaw, styleName, inputDesc);
        return;
      }

      this.runtime.lastError = reason;
      this.notify();
      this.failTask(taskId, !backendOk ? 'BACKEND_UNAVAILABLE' : 'AUDIO_MISSING', reason, true);
      return;
    }

    this.updateTask(taskId, {
      status: 'validating',
      progressPercent: 12,
      statusMessage: '正在上传声音并接入理解模型…',
    });

    let job: BackendJob;
    try {
      job = await startGeneration({
        audioBlob: upload.audioBlob,
        mimeType: upload.mimeType,
        // R3：把用户号一并上送，后端据此做设备/IP 维度风控
        userId: this.user?.id,
        // S0 · 幂等键：这次创作的「身份证」。后端据此识别重试，绝不会开出第二单、扣第二次额度
        idempotencyKey: this.currentTask?.idempotencyKey,
        analysisTicket: upload.analysisTicket,
        // 生成「完整长度」的歌（2:30–3:30）；高光分享版由后端本地裁剪产出，不额外消费
        knobs: {
          ...knobs,
          style: knobs.style || styleId,
          durationSec: knobs.durationSec || FULL_SONG_DEFAULT_SEC,
        },
      });
    } catch (e) {
      // R3：限流是「临时性阻断」，与生成失败区分开 —— 一次上游调用都没发生，
      //     所以必须原样返还预留的额度，并给出「多久后重试」的明确提示。
      if (e instanceof RateLimitError) {
        this.runtime.lastError = e.message;
        this.notify();
        const friendly =
          e.errorCode === 'RISK_ANOMALY'
            ? RATE_LIMIT_COPY.anomaly
            : /今日/.test(e.message)
              ? RATE_LIMIT_COPY.daily
              : `${RATE_LIMIT_COPY.title}：${RATE_LIMIT_COPY.retryIn(e.retryAfterSec)}`;
          this.failTask(taskId, e.errorCode || 'RATE_LIMITED', friendly, true);
          return;
        }
        // P0 · 服务端额度不足：引导购买，不当作「生成失败」（权威余额在服务端，本地改不动）
        if (e instanceof InsufficientCreditsError) {
          this.runtime.lastError = CREDITS_COPY.insufficient;
          this.notify();
          this.failTask(taskId, 'INSUFFICIENT_CREDITS', CREDITS_COPY.insufficient, true);
          return;
        }
        const msg = e instanceof Error ? e.message : String(e);
      this.runtime.lastError = `提交生成失败：${msg}`;
      this.notify();
      this.failTask(taskId, 'SUBMIT_FAILED', msg, true);
      return;
    }

    if (this.isCancelled(taskId)) return;

    this.updateTask(taskId, { jobId: job.jobId, stage: job.stage, isSimulated: false });

    if (job.status === 'failed') {
      this.failTask(taskId, 'PIPELINE_FAILED', job.error || '流水线执行失败', true);
      return;
    }

    // 内容安全在流水线早期就可能拦下（写词之前/之后）—— 提交阶段返回 rejected 也要正确处理
    if (job.status === 'rejected') {
      this.rejectTask(taskId, job);
      return;
    }

    const deadline = Date.now() + POLL_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (this.isCancelled(taskId)) return;
      await sleep(POLL_INTERVAL_MS);
      if (this.isCancelled(taskId)) return;

      let snapshot: BackendJob;
      try {
        snapshot = await pollJob(job.jobId);
      } catch {
        // 单次轮询失败不判死，继续等下一轮
        continue;
      }

      const mapped = mapStageToTask(snapshot.stage);
      this.updateTask(taskId, {
        status: mapped.status,
        progressPercent: Math.max(this.currentTask?.progressPercent || 0, mapped.progress),
        statusMessage: mapped.message,
        stage: snapshot.stage,
      });

      if (snapshot.status === 'success') {
        this.finishFromJob(taskId, snapshot, inputDesc);
        return;
      }
      // 内容安全拦截：走独立状态与文案，且**必定返还额度**（用户没拿到作品）
      if (snapshot.status === 'rejected') {
        this.rejectTask(taskId, snapshot);
        return;
      }
      if (snapshot.status === 'failed') {
        // R2：服务端重启打断的任务会带 SERVER_RESTARTED —— 用户没拿到作品，
        //     文案要说清「不扣额度」，避免客服纠纷。
        const code = snapshot.errorCode || 'GENERATION_FAILED';
        this.failTask(taskId, code, snapshot.error || '出歌失败', true);
        return;
      }
    }

    this.failTask(taskId, 'TIMEOUT', '暂时还未查询到结果，可以继续查询或稍后到作品库查看；额度以账户实际记录为准', false);
  }

  /** 后端任务成功 → 落库为作品（一次可能出 2 首，全部保留） */
  private finishFromJob(taskId: string, job: BackendJob, inputDesc: string) {
    const task = this.currentTask;
    if (!task || task.id !== taskId) return;

    const okSongs = (job.songs || []).map((song,index)=>({...song,index})).filter((s) => s.status === 'success' && (s.audioUrl || s.mp3Url));
    if (!okSongs.length) {
      this.failTask(taskId, 'NO_AUDIO', '任务成功但没有可播放的音频', true);
      return;
    }

    const lyricLines = String(job.lyrics || '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const analysis = job.analysis;
    const styleObj = MUSIC_STYLES.find((s) => s.id === task.styleKey) || MUSIC_STYLES[0];

    const newWorks: SongWork[] = okSongs.map((song, i) => {
      const fullSec = Number(song.durationSec || song.duration) > 0 ? Number(song.durationSec || song.duration) : FULL_SONG_DEFAULT_SEC;
      const existing=this.works.find(w=>w.jobId===job.jobId&&w.songIndex===song.index);

      // 高光分享版：后端已按同步歌词/副歌定位裁好（通常 15–28s，完整性优先）；
      // 拿不到服务端高光时退回「30% 处起约 23 秒」的客户端兜底窗口。
      const shortSec = Number(song.short?.durationSec) > 0 ? Number(song.short?.durationSec) : 0;
      const shortStart = Number(song.short?.startSec) >= 0 ? Number(song.short?.startSec) : Math.round(fullSec * 0.3);
      const chorusStartSec = shortSec > 0 ? shortStart : Math.round(fullSec * 0.3);
      const chorusEndSec = shortSec > 0 ? shortStart + shortSec : Math.min(fullSec, chorusStartSec + 23);

      return {
        id: existing?.id || `work_${job.jobId}_${song.index}`,
        userId: this.user.id,
        taskId: task.id,
        title: existing?.title || song.title || `${styleObj.name}作品${song.index + 1}`,
        styleName: styleObj.name,
        styleKey: task.styleKey,
        coverUrl: song.coverUrl || FALLBACK_COVERS[i % FALLBACK_COVERS.length],
        audioUrl: song.audioUrl || song.mp3Url || '',
        mp3Url: song.mp3Url,
        shortAudioUrl: song.short?.audioUrl || undefined,
        shortMp3Url: song.short?.mp3Url || undefined,
        shortDurationMs: shortSec > 0 ? Math.round(shortSec * 1000) : undefined,
        shortStartSec: shortSec > 0 ? shortStart : undefined,
        jobId: job.jobId,
        songIndex: song.index,
        remoteUrl: song.remoteUrl,
        durationMs: Math.round(fullSec * 1000),
        chorusStartSec,
        chorusEndSec,
        lyrics: lyricLines.length ? lyricLines : ['[Verse] 哼两句，就成歌'],
        story: this.buildStory(analysis, job),
        inputDescription: inputDesc,
        createdAt: existing?.createdAt || new Date(job.createdAt || Date.now()).toISOString(),
        isLiked: existing?.isLiked || false,
        sharesCount: 0,
        // 内容安全结论随作品落库：approved 正常；pending 表示有检查项被标记待复核
        // （后端在生成前/后各跑了输入与输出检测，命中 block 的任务根本走不到这里）
        moderationStatus: job.moderationStatus === 'pending' ? 'pending' : 'approved',
        isSimulated: false,
        promptTags: job.stylePrompt?.tags,
        analysisSummary: this.buildAnalysisSummary(analysis),
      };
    });

    this.works = [...newWorks, ...this.works.filter(w=>!newWorks.some(n=>n.jobId===w.jobId&&n.songIndex===w.songIndex))];
    localStorage.setItem(STORAGE_KEYS.WORKS, JSON.stringify(this.works));
    // P1：立刻同步到服务端 —— 这样换设备 / 清缓存后还能找回
    this.pushWorksToServer(newWorks);

    this.settleCredits(task.id, true);

    this.currentTask = {
      ...task,
      status: 'succeeded',
      progressPercent: 100,
      statusMessage: '创作完成！已呈现专属作品',
      resultWorkId: newWorks[0].id,
      updatedAt: new Date().toISOString(),
    };
    this.persistTask();
    this.currentPlayingWork = newWorks[0];
    this.runtime.lastError = null;
    this.generationRun = null;
    this.notify();
  }

  private buildAnalysisSummary(a?: AudioAnalysis): string {
    if (!a) return '';
    const parts: string[] = [];
    if (a.audioType) parts.push(`素材类型：${a.audioType}`);
    if (a.language) parts.push(`语言：${a.language}`);
    if (a.voiceDesc) parts.push(`嗓音：${a.voiceDesc}`);
    if (a.rhythmDesc) parts.push(`韵律：${a.rhythmDesc}`);
    return parts.join(' · ');
  }

  private buildStory(a: AudioAnalysis | undefined, job: BackendJob): string {
    const seg: string[] = [];
    if (a?.voiceDesc) seg.push(`从这段声音里听出：${a.voiceDesc}`);
    if (a?.rhythmDesc) seg.push(`韵律上是${a.rhythmDesc}`);
    if (a?.asrText) seg.push(`唱到的词是「${a.asrText}」`);
    if (job.stylePrompt?.text) seg.push(`据此匹配的曲风描述：${job.stylePrompt.text}`);
    return seg.length ? seg.join('。') + '。' : '由你哼出的动机出发，扩写成一首完整歌曲。';
  }

  /**
   * 本地模拟降级：后端不可达时仍让体验闭环。
   * 产物 isSimulated = true，音频为空（由播放器走合成音），UI 需如实标注"演示模式"。
   */
  private runSimulatedGeneration(taskId: string, styleKey: string, styleName: string, inputDesc: string) {
    const stages: { status: GenerationTask['status']; progress: number; message: string; delayMs: number }[] = [
      { status: 'validating', progress: 20, message: '（演示模式）解析音频音高、节奏与声学频谱…', delayMs: 1400 },
      { status: 'queued', progress: 40, message: '（演示模式）分配 AI 音乐创作节点…', delayMs: 1600 },
      { status: 'generating', progress: 65, message: '（演示模式）编排乐器音轨与情感旋律…', delayMs: 2200 },
      { status: 'post_processing', progress: 88, message: '（演示模式）母带渲染与封面生成…', delayMs: 1600 },
    ];

    let i = 0;
    const proceed = () => {
      if (this.isCancelled(taskId)) return;
      if (i < stages.length) {
        const stage = stages[i];
        this.updateTask(taskId, {
          status: stage.status,
          progressPercent: stage.progress,
          statusMessage: stage.message,
          isSimulated: true,
        });
        i++;
        setTimeout(proceed, stage.delayMs);
      } else {
        this.finishSimulated(taskId, styleKey, styleName, inputDesc);
      }
    };
    setTimeout(proceed, 600);
  }

  private finishSimulated(taskId: string, styleKey: string, styleName: string, inputDesc: string) {
    const task = this.currentTask;
    if (!task || task.id !== taskId) return;

    const preset = SIMULATED_PRESETS[styleKey] || SIMULATED_PRESETS.folk;
    const coverUrl = FALLBACK_COVERS[Math.floor(Math.random() * FALLBACK_COVERS.length)];
    // 与真实链路保持同一时长口径：完整版 3:00、高光分享版约 23s（演示模式无真实音频，仅用于 UI 展示）
    const durationMs = FULL_SONG_DEFAULT_SEC * 1000;

    const newWork: SongWork = {
      id: 'work_' + Date.now(),
      userId: this.user.id,
      taskId: task.id,
      title: preset.title,
      styleName: styleName,
      styleKey: styleKey,
      coverUrl,
      audioUrl: '', // 空 → 播放器走合成音降级
      durationMs,
      chorusStartSec: 54,
      chorusEndSec: 77,
      lyrics: preset.lyrics,
      story: `${preset.story}（演示模式：后端未接入，本作品为本地模拟产物，无真实音频）`,
      inputDescription: inputDesc,
      createdAt: new Date().toLocaleDateString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }),
      isLiked: false,
      sharesCount: 0,
      moderationStatus: 'approved',
      isSimulated: true,
    };

    this.works = [newWork, ...this.works];
    localStorage.setItem(STORAGE_KEYS.WORKS, JSON.stringify(this.works));

    this.settleCredits(task.id, true);

    this.currentTask = {
      ...task,
      status: 'succeeded',
      progressPercent: 100,
      statusMessage: '演示模式：已生成本地样例作品（无真实音频）',
      resultWorkId: newWork.id,
      isSimulated: true,
      updatedAt: new Date().toISOString(),
    };
    this.persistTask();
    this.currentPlayingWork = newWork;
    this.generationRun = null;
    this.notify();
  }

  /** 失败 / 取消时统一退还额度 */
  /**
   * 内容安全拦截。
   * 与 failTask 分开处理，因为它是**合规结论**而不是故障：
   *   · 状态落到 `rejected`（而非 failed），UI 可以给不同的措辞与引导；
   *   · 文案带上命中分类，告诉用户「哪里不行」，而不是干巴巴一句失败；
   *   · **必定返还额度** —— 用户没拿到作品，不能扣次数。
   */
  private rejectTask(taskId: string, job: BackendJob) {
    const task = this.currentTask;
    if (!task || task.id !== taskId) return;

    this.settleCredits(taskId, false);

    const cats = (job.safety?.categories || []).filter(Boolean).join('、');
    const base = job.error || (cats ? `${SAFETY_COPY.rejectedTitle}（${cats}）` : SAFETY_COPY.rejectedTitle);
    const message = `${base} · ${SAFETY_COPY.rejectedRefund}`;

    this.currentTask = {
      ...task,
      status: 'rejected',
      errorCode: job.errorCode || 'CONTENT_REJECTED',
      errorMessage: base,
      statusMessage: message,
      stage: 'rejected',
      updatedAt: new Date().toISOString(),
    };
    this.persistTask();
    this.runtime.lastError = base;
    this.generationRun = null;
    this.notify();
  }

  private failTask(taskId: string, code: string, message: string, refund: boolean) {
    const task = this.currentTask;
    if (!task || task.id !== taskId) return;

    if (refund) this.settleCredits(taskId, false);

    this.currentTask = {
      ...task,
      status: 'failed',
      errorCode: code,
      errorMessage: message,
      statusMessage: message,
      updatedAt: new Date().toISOString(),
    };
    this.persistTask();
    this.runtime.lastError = message;
    this.generationRun = null;
    this.notify();
  }

    /** 结算额度：success=false 表示退还（失败/取消） */
    private settleCredits(taskId: string, success: boolean) {
      // P0 · 真实链路（服务端扣减）：本地不动账，只刷新权威余额；降级演示才走本地账本
      const task = this.currentTask;
      const usedServer = !!(task && task.id === taskId && task.usedServerCredits);
      if (usedServer) {
        void this.refreshCredits();
        return;
      }

      const isTrialReserved =
        this.creditAccount.trialStatus === 'reserved' && this.creditAccount.trialReservedTaskId === taskId;

    if (success) {
      if (isTrialReserved) {
        this.creditAccount.trialStatus = 'consumed';
        this.creditAccount.trialReservedTaskId = undefined;
        this.ledger.unshift({
          id: 'ldg_' + Date.now(),
          userId: this.user.id,
          type: 'trial_consume',
          amount: 1,
          taskId,
          reason: '消耗新人免费成歌资格',
          createdAt: new Date().toISOString(),
        });
      } else {
        this.ledger.unshift({
          id: 'ldg_' + Date.now(),
          userId: this.user.id,
          type: 'paid_consume',
          amount: 1,
          taskId,
          reason: '完成歌曲生成扣减 1 次',
          createdAt: new Date().toISOString(),
        });
      }
      this.creditAccount.totalGenerated += 1;
    } else {
      if (isTrialReserved) {
        this.creditAccount.trialStatus = 'available';
        this.creditAccount.trialReservedTaskId = undefined;
        this.ledger.unshift({
          id: 'ldg_' + Date.now(),
          userId: this.user.id,
          type: 'trial_refund',
          amount: 1,
          taskId,
          reason: '生成失败，新人免费资格已原路返还',
          createdAt: new Date().toISOString(),
        });
      } else {
        this.creditAccount.paidBalance += 1;
        this.ledger.unshift({
          id: 'ldg_' + Date.now(),
          userId: this.user.id,
          type: 'paid_refund',
          amount: 1,
          taskId,
          reason: '生成失败，扣减的 1 次额度已原路返还',
          createdAt: new Date().toISOString(),
        });
      }
    }
    this.saveCredits();
    localStorage.setItem(STORAGE_KEYS.LEDGER, JSON.stringify(this.ledger));
  }

  private isCancelled(taskId: string): boolean {
    return !this.generationRun || this.generationRun.taskId !== taskId || this.generationRun.cancelled;
  }

  private updateTask(taskId: string, patch: Partial<GenerationTask>) {
    if (!this.currentTask || this.currentTask.id !== taskId) return;
    this.currentTask = { ...this.currentTask, ...patch, updatedAt: new Date().toISOString() };
    this.persistTask();
    this.notify();
  }

  private persistTask() {
    if (this.currentTask) {
      localStorage.setItem(STORAGE_KEYS.CURRENT_TASK, JSON.stringify(this.currentTask));
    } else {
      localStorage.removeItem(STORAGE_KEYS.CURRENT_TASK);
    }
  }

  /** 取消进行中的任务（退还额度） */
  cancelOrRetryTask(taskId: string) {
    if (this.currentTask && this.currentTask.id === taskId) {
      if (this.generationRun && this.generationRun.taskId === taskId) {
        this.generationRun.cancelled = true;
      }
      // 手动取消 → 退还
      if (['validating', 'queued', 'generating', 'post_processing'].includes(this.currentTask.status)) {
        this.settleCredits(taskId, false);
      }
      this.currentTask = null;
      this.persistTask();
      this.generationRun = null;
      this.notify();
    }
  }

  deleteWork(workId: string): boolean {
    this.works = this.works.filter((w) => w.id !== workId);
    localStorage.setItem(STORAGE_KEYS.WORKS, JSON.stringify(this.works));
    if (this.currentPlayingWork?.id === workId) {
      this.currentPlayingWork = null;
    }
    void deleteWorkRemote(workId); // 服务端同步失败不影响本地删除体验
    this.notify();
    return true;
  }

  /**
   * 标星 / 取消标星。
   * ⚠️ 语义升级：标星 = 「永久保留」，服务端清理任务会跳过标星作品。
   */
  toggleLikeWork(workId: string) {
    let next = false;
    this.works = this.works.map((w) => {
      if (w.id !== workId) return w;
      next = !w.isLiked;
      return { ...w, isLiked: next };
    });
    localStorage.setItem(STORAGE_KEYS.WORKS, JSON.stringify(this.works));
    if (this.currentPlayingWork?.id === workId) {
      this.currentPlayingWork = { ...this.currentPlayingWork, isLiked: next };
    }
    void setWorkStar(workId, next);
    this.notify();
  }

  /**
   * 给作品改名（AI 歌名 → 用户自己喜欢的名字）。
   * 本地立即生效（分享文案/下载文件名同步更新），异步同步到服务端。
   */
  renameWork(workId: string, title: string): boolean {
    const clean = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 30);
    if (!clean) return false;
    this.works = this.works.map((w) => (w.id === workId ? { ...w, title: clean } : w));
    localStorage.setItem(STORAGE_KEYS.WORKS, JSON.stringify(this.works));
    if (this.currentPlayingWork?.id === workId) {
      this.currentPlayingWork = { ...this.currentPlayingWork, title: clean };
    }
    void renameWorkRemote(workId, clean);
    this.notify();
    return true;
  }

  incrementShareCount(workId: string) {
    this.works = this.works.map((w) =>
      w.id === workId ? { ...w, sharesCount: (w.sharesCount || 0) + 1 } : w
    );
    localStorage.setItem(STORAGE_KEYS.WORKS, JSON.stringify(this.works));
    this.notify();
  }

  createOrder(sku: string): { order: Order; pkg: OrderPackage } {
    const pkg = ORDER_PACKAGES.find((p) => p.sku === sku) || ORDER_PACKAGES[0];
    const orderId = 'order_' + Date.now();
    const newOrder: Order = {
      id: orderId,
      userId: this.user.id,
      sku: pkg.sku,
      amountFen: pkg.amountFen,
      credits: pkg.credits,
      status: 'created',
      idempotencyKey: 'idemp_order_' + orderId,
      createdAt: new Date().toISOString(),
    };

    this.orders.unshift(newOrder);
    localStorage.setItem(STORAGE_KEYS.ORDERS, JSON.stringify(this.orders));
    this.notify();
    return { order: newOrder, pkg };
  }

    /**
     * 发起充值（真实支付）：小程序走 JSAPI，网页(非 iOS)走 H5(MWEB)。
     * 支付未配置、取消、失败、网络异常都返回 failed，绝不模拟入账。
     * @returns 'paid' | 'redirected' | 'failed'
     */
    async startRecharge(sku: string): Promise<'paid' | 'redirected' | 'failed'> {
      const { order } = this.createOrder(sku);
      const status = await fetchWxpayStatus();

      if (status.configured) {
        if (isMiniProgram()) {
          const ok = await this.payByJsapi(order);
          if (ok) {
            this.markOrderPaid(order);
            return 'paid';
          }
          return 'failed';
        }
        if (!isIos()) {
          // 网页端（Android / 桌面）走 H5 跳转收银台；跳转会让页面卸载，这里只负责拿 mwebUrl 并跳转
          const r = await this.payByH5(order);
          if (r && r.mwebUrl) {
            try {
              sessionStorage.setItem(
                'wxpay_pending',
                JSON.stringify({ orderId: order.id, outTradeNo: r.outTradeNo }),
              );
            } catch {
              /* 隐私模式可能写不进，忽略 */
            }
            window.location.href = r.mwebUrl;
            return 'redirected';
          }
          return 'failed';
        }
        // 配置了但当前是 iOS 网页 → 红线：不卖（购买 UI 本就隐藏，这里兜底一次）
        return 'failed';
      }

      // 未配置真实支付：明确失败，不创建“假支付成功”。
      this.runtime.lastError = '微信支付尚未配置，当前不能购买创作额度';
      this.notify();
      return 'failed';
    }

    /** 小程序 JSAPI 真实支付：openid 由后端从登录会话读取，前端不传、不伪造。 */
    private async payByJsapi(order: Order): Promise<boolean> {
      try {
        const res = await createWxpayOrder({ sku: order.sku });
        const paid = await requestWxPayment(res.payParams);
        if (paid) {
          await this.refreshCredits(); // 入账由微信回调驱动，这里拉取权威余额
          return true;
        }
        return false; // 用户取消 / 支付失败
      } catch (e) {
        this.runtime.lastError = `支付下单失败：${e instanceof Error ? e.message : String(e)}`;
        this.notify();
        return false;
      }
    }

    /** 网页 H5（MWEB）真实支付：拿到 mwebUrl 后由调用方跳转收银台 */
    private async payByH5(order: Order): Promise<WxpayH5OrderResult | null> {
      try {
        return await createWxpayH5Order({ sku: order.sku });
      } catch (e) {
        this.runtime.lastError = `H5 支付下单失败：${e instanceof Error ? e.message : String(e)}`;
        this.notify();
        return null;
      }
    }

    /** 标记前端订单已支付 + 记本地展示流水；真实额度以服务端微信回调后的账本为准。 */
    private markOrderPaid(order: Order) {
      order.status = 'paid';
      this.recordRecharge(order);
      this.notify();
    }

    /**
     * H5 回跳后兜底确认：用户从微信收银台跳回站点时调用。
     * 真实入账由微信回调驱动（服务端 creditPaid），这里只轮询查单确认并刷新余额展示。
     * @returns 支付是否成功
     */
    async checkReturnedPayment(): Promise<boolean> {
      let pending: { orderId?: string; outTradeNo?: string } | null = null;
      try {
        const raw = sessionStorage.getItem('wxpay_pending');
        if (!raw) return false;
        pending = JSON.parse(raw);
        sessionStorage.removeItem('wxpay_pending');
      } catch {
        return false;
      }
      if (!pending || !pending.outTradeNo) return false;

      let paid = false;
      for (let i = 0; i < 8; i++) {
        const r = await queryWxpayOrder(pending.outTradeNo);
        if (r.paid) {
          paid = true;
          break;
        }
        await new Promise((res) => setTimeout(res, 1500));
      }
      if (paid) {
        const order = this.orders.find((o) => o.id === pending!.orderId);
        if (order && order.status !== 'paid') this.markOrderPaid(order);
      }
      // 余额以服务端为准，多刷几次等回调落地
      for (let i = 0; i < 4; i++) {
        await this.refreshCredits();
        if (paid) await new Promise((res) => setTimeout(res, 1200));
      }
      return paid;
    }

    /** 记录一次已确认支付的前端展示流水。 */
    private recordRecharge(order: Order) {
      this.ledger.unshift({
        id: 'ldg_pay_' + Date.now(),
        userId: this.user.id,
        type: 'paid_recharge',
        amount: order.credits,
        orderId: order.id,
        reason: `微信支付成功购买 ${order.credits} 次创作额度`,
        createdAt: new Date().toISOString(),
      });
      localStorage.setItem(STORAGE_KEYS.ORDERS, JSON.stringify(this.orders));
      localStorage.setItem(STORAGE_KEYS.LEDGER, JSON.stringify(this.ledger));
    }

    /**
     * 兼容旧调用：分享 MV / 海报 / 高光派生均不扣创作额度。
     * 真正的额度扣减只允许发生在 /generate 的服务端 reserveGeneration。
     */
    consumeOneCredit(_reason = 'legacy'): boolean {
      return false;
    }

  private saveCredits() {
    this.creditAccount.updatedAt = new Date().toISOString();
    localStorage.setItem(STORAGE_KEYS.CREDITS, JSON.stringify(this.creditAccount));
  }
}

export const appStore = new AppStore();
