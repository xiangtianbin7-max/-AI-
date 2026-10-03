// ============================================================
//  PM2 配置 —— 「哼两句成歌」后端（server.js）
//  启动：pm2 start deploy/ecosystem.config.cjs && pm2 save
//  重载：pm2 reload hum2song-api
//  日志：pm2 logs hum2song-api
// ------------------------------------------------------------
//  ⚠️ 形态 A（默认 · inline）：fork + 单实例。
//     出歌任务状态保存在 Node 进程内存里，多实例会导致轮询打到不同进程、任务"丢失"。
//     R2 持久化只保证「重启可恢复」，不解决多实例内存态不一致。
//
//  ✅ 形态 B（S3 · WORKER_MODE=external）：API 与流水线分进程。
//     API 进程不再持有权威任务状态（从落盘文件读），可以起多个；
//     worker 靠 SQLite 队列的**原子领任务 + 租约**协同，也可以起多个。
//     横向扩容与「发版不打断正在生成的歌」都靠这个形态，见文件末尾注释。
// ============================================================

module.exports = {
  apps: [
    {
      name: 'hum2song-api',
      script: 'server.js',
      cwd: '/var/www/hum2song/app',

      exec_mode: 'fork',   // ⚠️ 不要改 cluster
      instances: 1,        // ⚠️ 不要 >1
      autorestart: true,
      watch: false,
      max_memory_restart: '900M',

      // ⚠️ 给 SIGINT/SIGTERM 的任务落盘（jobStore flush）留足时间
      kill_timeout: 8000,
      wait_ready: false,

      // 密钥统一放 cwd/.env（server.js 用 dotenv 加载），这里只放非敏感项
      env: {
        NODE_ENV: 'production',
        PORT: '8787',
        AUDIO_STORE_DIR: 'public/audio',
      },

      out_file: '/var/log/hum2song/api.out.log',
      error_file: '/var/log/hum2song/api.err.log',
      merge_logs: true,
      time: true,
    },
  ],
};

// ------------------------------------------------------------
//  形态 B · external（API + worker 分进程）
//
//  为什么要用它：inline 形态下，每次发版/重启都会打断正在生成的歌
//  （内存态没了，只能靠 R2 落盘"恢复"）。分进程后，重启 API 不影响 worker
//  手上正在跑的任务 —— 用户那边只是刷新不出进度，歌照样在出。
//
//  怎么起：
//    1) 给上面 hum2song-api 的 env 加一行：WORKER_MODE: 'external'
//    2) 在 apps 数组里再加一项：
//
//    {
//      name: 'hum2song-worker',
//      script: 'server/worker.js',
//      cwd: '/var/www/hum2song/app',
//      exec_mode: 'fork',
//      instances: 1,        // 队列有租约，要扩并发可以加；先跑 1 个观察
//      autorestart: true,
//      watch: false,
//      max_memory_restart: '900M',
//      kill_timeout: 15000, // ⚠️ worker 收到信号要先把在手租约放回队列，别砍太急
//      env: { NODE_ENV: 'production', AUDIO_STORE_DIR: 'public/audio' },
//      out_file: '/var/log/hum2song/worker.out.log',
//      error_file: '/var/log/hum2song/worker.err.log',
//      merge_logs: true,
//      time: true,
//    },
//
//  ⚠️ 只改 WORKER_MODE 而忘记起 worker 进程，任务会永远停在 queued
//     （API 只入队不执行）。health 里的 queue 统计能一眼看出来。
// ------------------------------------------------------------
