import {
  CreditAccount,
  CreditLedgerItem,
  GenerationTask,
  Order,
  OrderPackage,
  PageRoute,
  SongWork,
  UploadRecord,
  User,
  ApiRouteConfig,
} from '../types';
import { INITIAL_DEMO_WORKS, MUSIC_STYLES } from './musicData';

const STORAGE_KEYS = {
  USER: 'hum2song_user_v3',
  CREDITS: 'hum2song_credits_v3',
  LEDGER: 'hum2song_ledger_v3',
  WORKS: 'hum2song_works_v3',
  CURRENT_TASK: 'hum2song_current_task_v3',
  ORDERS: 'hum2song_orders_v3',
  SETTINGS: 'hum2song_settings_v3',
  API_ROUTES: 'hum2song_api_routes_v3',
};

export const DEFAULT_API_ROUTES: ApiRouteConfig[] = [
  {
    id: 'api-gemini-audio',
    name: 'Google Gemini 2.5 Pro 多模态主线路',
    category: 'ai_music',
    provider: 'Google Gemini Audio Engine',
    endpointUrl: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro',
    apiKey: 'AIzaSyBN_7q9Kx2M98vLa01PoQW_PROD_KEY',
    status: 'active',
    priority: 1,
    latencyMs: 184,
    weightPercent: 60,
    isDefault: true,
    notes: '核心哼唱动机解析、旋律音符提取与歌词自动分词',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'api-suno-v3',
    name: 'Suno v3.5 音乐合成生产线路',
    category: 'ai_music',
    provider: 'Suno API (MusicGen Engine)',
    endpointUrl: 'https://api.suno.ai/v1/generate',
    apiKey: 'suno_live_sec_8921af7890bce_PROD',
    status: 'active',
    priority: 1,
    latencyMs: 820,
    weightPercent: 40,
    isDefault: false,
    notes: '全曲 48kHz 立体声声乐与伴奏多轨合成',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'api-udio-v1',
    name: 'Udio v1.5 高保真备用合成线路',
    category: 'ai_music',
    provider: 'Udio API',
    endpointUrl: 'https://api.udio.com/v1/create',
    apiKey: 'udio_sec_key_4489012bbcdf91_STANDBY',
    status: 'standby',
    priority: 2,
    latencyMs: 915,
    weightPercent: 0,
    isDefault: false,
    notes: '主线路高并发限流时的无缝熔断降级备用线路',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'api-whisper-asr',
    name: 'Whisper ASR 语音音高识别线路',
    category: 'audio_asr',
    provider: 'OpenAI Whisper API',
    endpointUrl: 'https://api.openai.com/v1/audio/transcriptions',
    apiKey: 'sk-proj-789aBCdEfgH123456789_PROD',
    status: 'active',
    priority: 1,
    latencyMs: 215,
    weightPercent: 100,
    isDefault: true,
    notes: '哼唱语音转文字与动机节拍点识别',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'api-wechat-pay',
    name: '微信支付 V3 官方商户网关',
    category: 'payment',
    provider: 'WeChat Pay (Tencent)',
    endpointUrl: 'https://api.mch.weixin.qq.com/v3/pay/transactions/jsapi',
    apiKey: 'wx_mch_v3_api_sec_key_90812348',
    secondaryKey: 'MchID: 1689201948',
    status: 'active',
    priority: 1,
    latencyMs: 42,
    weightPercent: 100,
    isDefault: true,
    notes: '微信小程序 JSAPI 与 Native 扫码支付结算',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'api-tencent-cos',
    name: '腾讯云 COS / hum2.cn 音频资产存储',
    category: 'storage',
    provider: 'Tencent Cloud COS',
    endpointUrl: 'https://hum2-audio.cos.ap-guangzhou.myqcloud.com',
    apiKey: 'AKID890124890_COS_PROD_ID',
    secondaryKey: 'COS_SECRET_89012bcdfe890123',
    status: 'active',
    priority: 1,
    latencyMs: 28,
    weightPercent: 100,
    isDefault: true,
    notes: '全量 48kHz WAV 母带与音频分轨持久化存储与全球 CDN 加速',
    updatedAt: new Date().toISOString(),
  },
];

export const ORDER_PACKAGES: OrderPackage[] = [
  {
    id: 'pkg-seven',
    sku: 'credits_7_tier1',
    title: '七次灵感包',
    credits: 7,
    amountFen: 1290, // ¥12.9
    originalAmountFen: 2800, // ¥28.0
    tag: '每次A/B两首',
    isRecommended: false,
    unitPriceDesc: '7次创作 · 每次A/B两首',
    maxSongs: 14,
    notes: '每次A/B两首',
  },
  {
    id: 'pkg-unlimited',
    sku: 'credits_31_tier2',
    title: '灵感畅玩包',
    credits: 31,
    amountFen: 3990, // ¥39.9
    originalAmountFen: 8800, // ¥88.0
    tag: '强烈推荐 · 每次A/B两首',
    isRecommended: true,
    unitPriceDesc: '31次创作 · 每次A/B两首',
    maxSongs: 62,
    notes: '每次A/B两首',
  },
];

class AppStore {
  private user: User;
  private creditAccount: CreditAccount;
  private ledger: CreditLedgerItem[];
  private works: SongWork[];
  private currentTask: GenerationTask | null = null;
  private currentUpload: UploadRecord | null = null;
  private currentPlayingWork: SongWork | null = null;
  private orders: Order[] = [];
  private listeners: Set<() => void> = new Set();

  constructor() {
    // 1. Initialize User
    const savedUser = localStorage.getItem(STORAGE_KEYS.USER);
    if (savedUser) {
      this.user = JSON.parse(savedUser);
    } else {
      this.user = {
        id: 'usr_' + Math.random().toString(36).substring(2, 9),
        nickname: '微信声音创作者',
        avatarUrl: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80',
        openidHash: 'wx_' + Math.random().toString(36).substring(2, 10),
        status: 'active',
        createdAt: new Date().toISOString(),
      };
      localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(this.user));
    }

    // 2. Initialize Credit Account (1 Free Trial Default)
    const savedCredits = localStorage.getItem(STORAGE_KEYS.CREDITS);
    if (savedCredits) {
      this.creditAccount = JSON.parse(savedCredits);
    } else {
      this.creditAccount = {
        userId: this.user.id,
        trialStatus: 'available', // 1 free generation default
        paidBalance: 0,
        totalGenerated: 2,
        updatedAt: new Date().toISOString(),
      };
      localStorage.setItem(STORAGE_KEYS.CREDITS, JSON.stringify(this.creditAccount));
    }

    // 3. Initialize Ledger
    const savedLedger = localStorage.getItem(STORAGE_KEYS.LEDGER);
    if (savedLedger) {
      this.ledger = JSON.parse(savedLedger);
      // Migrate legacy text to ensure accurate display
      this.ledger = this.ledger.map((item) => {
        if (item.type === 'trial_grant') {
          return { ...item, reason: '新人注册赠送首次免费体验' };
        }
        return item;
      });
      localStorage.setItem(STORAGE_KEYS.LEDGER, JSON.stringify(this.ledger));
    } else {
      this.ledger = [
        {
          id: 'ldg_init',
          userId: this.user.id,
          type: 'trial_grant',
          amount: 1,
          reason: '新人注册赠送首次免费体验',
          createdAt: new Date().toISOString(),
        },
      ];
      localStorage.setItem(STORAGE_KEYS.LEDGER, JSON.stringify(this.ledger));
    }

    // 4. Initialize Works
    const savedWorks = localStorage.getItem(STORAGE_KEYS.WORKS);
    if (savedWorks) {
      this.works = JSON.parse(savedWorks);
    } else {
      this.works = INITIAL_DEMO_WORKS;
      localStorage.setItem(STORAGE_KEYS.WORKS, JSON.stringify(this.works));
    }

    // 5. Initialize Task
    const savedTask = localStorage.getItem(STORAGE_KEYS.CURRENT_TASK);
    if (savedTask) {
      this.currentTask = JSON.parse(savedTask);
    }

    // 6. Initialize Orders
    const savedOrders = localStorage.getItem(STORAGE_KEYS.ORDERS);
    if (savedOrders) {
      this.orders = JSON.parse(savedOrders);
    }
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

  // Getters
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

  getRemainingGenerations(): { count: number; isTrialAvailable: boolean } {
    const isTrial = this.creditAccount.trialStatus === 'available';
    const count = (isTrial ? 1 : 0) + this.creditAccount.paidBalance;
    return { count, isTrialAvailable: isTrial };
  }

  // Actions
  setCurrentUpload(upload: UploadRecord | null) {
    this.currentUpload = upload;
    this.notify();
  }

  setCurrentPlayingWork(work: SongWork | null) {
    this.currentPlayingWork = work;
    this.notify();
  }

  // Start Generation Task with Atomic Quota Reservation
  startGenerationTask(styleKey = 'folk', inputDesc = '自录声音'): { success: boolean; error?: string; taskId?: string } {
    const { count, isTrialAvailable } = this.getRemainingGenerations();
    if (count <= 0) {
      return { success: false, error: 'INSUFFICIENT_CREDITS' };
    }

    // Atomic quota reservation
    const taskId = 'task_' + Date.now();
    const styleObj = MUSIC_STYLES.find((s) => s.id === styleKey) || MUSIC_STYLES[0];

    if (isTrialAvailable) {
      this.creditAccount.trialStatus = 'reserved';
      this.creditAccount.trialReservedTaskId = taskId;
    } else {
      this.creditAccount.paidBalance = Math.max(0, this.creditAccount.paidBalance - 1);
    }
    this.saveCredits();

    // Create Task
    const newTask: GenerationTask = {
      id: taskId,
      userId: this.user.id,
      uploadId: this.currentUpload?.id || 'upload_' + Date.now(),
      styleKey: styleObj.id,
      styleName: styleObj.name,
      status: 'created',
      progressPercent: 5,
      statusMessage: '准备就绪，正在上传音频指纹...',
      idempotencyKey: 'idemp_' + taskId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    this.currentTask = newTask;
    localStorage.setItem(STORAGE_KEYS.CURRENT_TASK, JSON.stringify(this.currentTask));
    this.notify();

    // Run Asynchronous Generation State Machine
    this.runGenerationStateMachine(newTask, inputDesc);

    return { success: true, taskId };
  }

  private runGenerationStateMachine(task: GenerationTask, inputDesc: string) {
    const stages: {
      status: GenerationTask['status'];
      progress: number;
      message: string;
      delayMs: number;
    }[] = [
      { status: 'validating', progress: 20, message: '解析音频音高、节奏与声学频谱...', delayMs: 1400 },
      { status: 'queued', progress: 40, message: '分配 AI 音乐创作节点与谐波计算...', delayMs: 1600 },
      { status: 'generating', progress: 65, message: '编排乐器音轨、生成词曲与情感旋律...', delayMs: 2200 },
      { status: 'post_processing', progress: 88, message: '母带声场渲染、生成专辑视觉封面...', delayMs: 1600 },
    ];

    let currentStageIndex = 0;

    const proceed = () => {
      if (!this.currentTask || this.currentTask.id !== task.id) return;

      if (currentStageIndex < stages.length) {
        const stage = stages[currentStageIndex];
        this.currentTask = {
          ...this.currentTask,
          status: stage.status,
          progressPercent: stage.progress,
          statusMessage: stage.message,
          updatedAt: new Date().toISOString(),
        };
        localStorage.setItem(STORAGE_KEYS.CURRENT_TASK, JSON.stringify(this.currentTask));
        this.notify();
        currentStageIndex++;
        setTimeout(proceed, stage.delayMs);
      } else {
        // Complete generation successfully
        this.finishGenerationSuccess(task, inputDesc);
      }
    };

    setTimeout(proceed, 800);
  }

  private finishGenerationSuccess(task: GenerationTask, inputDesc: string) {
    // Settle credit reservation
    if (this.creditAccount.trialStatus === 'reserved' && this.creditAccount.trialReservedTaskId === task.id) {
      this.creditAccount.trialStatus = 'consumed';
      this.creditAccount.trialReservedTaskId = undefined;
      this.ledger.unshift({
        id: 'ldg_' + Date.now(),
        userId: this.user.id,
        type: 'trial_consume',
        amount: 1,
        taskId: task.id,
        reason: '消耗新人免费成歌资格',
        createdAt: new Date().toISOString(),
      });
    } else {
      this.ledger.unshift({
        id: 'ldg_' + Date.now(),
        userId: this.user.id,
        type: 'paid_consume',
        amount: 1,
        taskId: task.id,
        reason: '完成歌曲生成扣减1次',
        createdAt: new Date().toISOString(),
      });
    }
    this.creditAccount.totalGenerated += 1;
    this.saveCredits();
    localStorage.setItem(STORAGE_KEYS.LEDGER, JSON.stringify(this.ledger));

    // Curated Song Titles and Lyrics based on Style
    const styleKey = task.styleKey;
    const coverPhotos = [
      'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=600&auto=format&fit=crop&q=80',
      'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=600&auto=format&fit=crop&q=80',
      'https://images.unsplash.com/photo-1493225457124-a3eb161ffa5f?w=600&auto=format&fit=crop&q=80',
      'https://images.unsplash.com/photo-1445985543469-7233886ff323?w=600&auto=format&fit=crop&q=80',
      'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80',
    ];
    const coverUrl = coverPhotos[Math.floor(Math.random() * coverPhotos.length)];

    let title = '海风吹过的八月';
    let lyrics = [
      '[00:00.00] 录音里的呼吸 变成了汹涌回响',
      '[00:06.00] 这一句必须做成歌 留在心房',
      '[00:12.00] 电吉他划破长夜 奔向自由方向',
      '[00:18.00] 属于你的声音 就是最强乐章',
      '[00:26.00] 把海边的浪花 写进青春的诗行',
      '[00:34.00] 每一个音符 都在为你呐喊欢唱',
    ];
    let story = `从您录制的声音中提取声学动机，注入${task.styleName}能量，创作出专属的完整歌曲。`;

    if (styleKey === 'rock') {
      title = '风暴中的呐喊';
      lyrics = [
        '[00:00.00] 录音里的声音 瞬间引爆胸膛',
        '[00:06.00] 不甘平凡的脉搏 在耳边回响',
        '[00:12.00] 扫动失真琴弦 冲破所有迷惘',
        '[00:18.00] 这一刻的狂热 就是我的主场',
        '[00:26.00] 燃烧吧 无所畏惧的向往',
        '[00:34.00] 你的声音 是黑夜里最烈的火光',
      ];
      story = '电吉他强力和弦与重鼓点交织，将原声动机转化为澎湃摇滚。';
    } else if (styleKey === 'guofeng') {
      title = '青石板上的月光';
      lyrics = [
        '[00:00.00] 一声轻叹 随微风化作墨色江南',
        '[00:07.00] 古筝弦动 惊起池中微澜',
        '[00:14.00] 岁月漫漫 将你的声音留存千年',
        '[00:22.00] 听宫商角徵羽 诉说如歌清欢',
      ];
      story = '融入东方五声调式与古筝琵琶，营造唯美悠远的国风诗意。';
    } else if (styleKey === 'rap') {
      title = '街角律动 Flow';
      lyrics = [
        '[00:00.00] 随便录两句词 踩着 808 的节拍',
        '[00:06.00] 真实的生活 不需要刻意去安排',
        '[00:12.00] 每一个切分音 都是内心的独白',
        '[00:18.00] 音乐在流动 属于我的时代',
        '[00:26.00] Keep it real, 这是你的专属声带',
      ];
      story = '重低音808与洗脑切分节奏，打造纯正Hip-Hop说唱能量。';
    } else if (styleKey === 'folk') {
      title = '窗台上的八月午后';
      lyrics = [
        '[00:00.00] 哼出的旋律在微风里荡漾',
        '[00:06.00] 阳光斜斜穿过了老旧弄堂',
        '[00:12.00] 录下一声叹息 变成一抹诗意',
        '[00:18.00] 岁月轻轻拉长了影子和时光',
        '[00:26.00] 这是一首只属于你的午后歌谣',
        '[00:34.00] 每一个音符 都在认真替你微笑',
      ];
      story = '提炼恬静悠然的木吉他扫弦与清风旋律，娓娓道来。';
    } else if (styleKey === 'jazz') {
      title = '咖啡馆的蓝调时刻';
      lyrics = [
        '[00:00.00] 雨点落下的拍子 刚刚好',
        '[00:07.00] 唱片机低声沙沙作响',
        '[00:14.00] 录下的声音 在空气中舒展',
        '[00:22.00] 享受这一刻的松弛与清闲',
      ];
      story = '复古Lo-Fi爵士钢琴与暖调鼓点，带您进入松弛慢生活。';
    } else if (styleKey === 'musicbox') {
      title = '摇篮里的星光秘密';
      lyrics = [
        '[00:00.00] 叮咚 叮咚 清脆的梦境亮起',
        '[00:07.00] 宝宝轻轻的呼吸 如同云朵漂移',
        '[00:15.00] 世界上最温柔的声音 原来就在耳边',
        '[00:24.00] 晚安 小小的心愿 都落进星河里',
      ];
      story = '治愈八音盒叮咚乐曲，清澈童真，充满温情。';
    } else if (styleKey === 'edm') {
      title = '光年外的脉冲信号';
      lyrics = [
        '[00:00.00] 声波穿透光年 在夜空闪烁',
        '[00:06.00] 合成器音浪 卷起无限星火',
        '[00:13.00] 跳动的高能节拍 释放全部快乐',
        '[00:20.00] 这一刻 我们在宇宙银河相合',
      ];
      story = '未来合成器音浪与高能Drop节奏，极具现代潮流感。';
    }

    const workId = 'work_' + Date.now();
    // Chorus extraction: 15~25s highlight excerpt with 3s intro extension
    const durationMs = 68000; // 1:08 standard full short song
    const chorusStartSec = 16;
    const chorusEndSec = 41; // 25s highlight demo

    const newWork: SongWork = {
      id: workId,
      userId: this.user.id,
      taskId: task.id,
      title,
      styleName: task.styleName,
      styleKey: task.styleKey,
      coverUrl,
      audioUrl: '',
      durationMs,
      chorusStartSec,
      chorusEndSec,
      lyrics,
      story,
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
    };

    // Add to works
    this.works.unshift(newWork);
    localStorage.setItem(STORAGE_KEYS.WORKS, JSON.stringify(this.works));

    // Update Task to succeeded
    this.currentTask = {
      ...this.currentTask,
      status: 'succeeded',
      progressPercent: 100,
      statusMessage: '创作完成！已呈现专属作品',
      resultWorkId: workId,
      updatedAt: new Date().toISOString(),
    };
    localStorage.setItem(STORAGE_KEYS.CURRENT_TASK, JSON.stringify(this.currentTask));
    this.currentPlayingWork = newWork;
    this.notify();
  }

  // Cancel or retry task with refund
  cancelOrRetryTask(taskId: string) {
    if (this.currentTask && this.currentTask.id === taskId) {
      // If trial was reserved, refund it
      if (this.creditAccount.trialStatus === 'reserved' && this.creditAccount.trialReservedTaskId === taskId) {
        this.creditAccount.trialStatus = 'available';
        this.creditAccount.trialReservedTaskId = undefined;
        this.saveCredits();
      }
      this.currentTask = null;
      localStorage.removeItem(STORAGE_KEYS.CURRENT_TASK);
      this.notify();
    }
  }

  deleteWork(workId: string): boolean {
    this.works = this.works.filter((w) => w.id !== workId);
    localStorage.setItem(STORAGE_KEYS.WORKS, JSON.stringify(this.works));
    if (this.currentPlayingWork?.id === workId) {
      this.currentPlayingWork = null;
    }
    this.notify();
    return true;
  }

  toggleLikeWork(workId: string) {
    this.works = this.works.map((w) => {
      if (w.id === workId) {
        return { ...w, isLiked: !w.isLiked };
      }
      return w;
    });
    localStorage.setItem(STORAGE_KEYS.WORKS, JSON.stringify(this.works));
    if (this.currentPlayingWork?.id === workId) {
      this.currentPlayingWork = {
        ...this.currentPlayingWork,
        isLiked: !this.currentPlayingWork.isLiked,
      };
    }
    this.notify();
  }

  incrementShareCount(workId: string) {
    this.works = this.works.map((w) => {
      if (w.id === workId) {
        return { ...w, sharesCount: (w.sharesCount || 0) + 1 };
      }
      return w;
    });
    localStorage.setItem(STORAGE_KEYS.WORKS, JSON.stringify(this.works));
    this.notify();
  }

  // Create WeChat Pay Order and execute simulated payment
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

  confirmPayment(orderId: string): Promise<boolean> {
    return new Promise((resolve) => {
      setTimeout(() => {
        const order = this.orders.find((o) => o.id === orderId);
        if (order && order.status !== 'paid') {
          order.status = 'paid';
          order.wechatTransactionId = 'wx_pay_' + Date.now() + Math.random().toString(36).substring(2, 6);
          
          // Add credits idempotently
          this.creditAccount.paidBalance += order.credits;
          this.saveCredits();

          // Record in Ledger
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
          this.notify();
          resolve(true);
        } else {
          resolve(false);
        }
      }, 1000);
    });
  }

  // Consume 1 quota (e.g. for generating MV or extra action)
  consumeOneCredit(reason = '制作专属 9:16 短视频 MV 消耗1次'): boolean {
    const { count, isTrialAvailable } = this.getRemainingGenerations();
    if (count <= 0) return false;

    if (isTrialAvailable) {
      this.creditAccount.trialStatus = 'consumed';
      this.creditAccount.totalGenerated += 1;
      this.ledger.unshift({
        id: 'ldg_' + Date.now(),
        userId: this.user.id,
        type: 'trial_consume',
        amount: 1,
        reason,
        createdAt: new Date().toISOString(),
      });
    } else if (this.creditAccount.paidBalance > 0) {
      this.creditAccount.paidBalance -= 1;
      this.creditAccount.totalGenerated += 1;
      this.ledger.unshift({
        id: 'ldg_' + Date.now(),
        userId: this.user.id,
        type: 'paid_consume',
        amount: 1,
        reason,
        createdAt: new Date().toISOString(),
      });
    }
    this.saveCredits();
    localStorage.setItem(STORAGE_KEYS.LEDGER, JSON.stringify(this.ledger));
    this.notify();
    return true;
  }

  resetTrialForDebug(): void {
    this.creditAccount.trialStatus = 'available';
    this.saveCredits();
    this.notify();
  }

  private saveCredits() {
    this.creditAccount.updatedAt = new Date().toISOString();
    localStorage.setItem(STORAGE_KEYS.CREDITS, JSON.stringify(this.creditAccount));
  }
}

export const appStore = new AppStore();
