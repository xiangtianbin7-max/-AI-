#!/usr/bin/env bash
# ============================================================
#  「哼两句成歌」一键部署 / 更新脚本（Ubuntu / Debian）
# ------------------------------------------------------------
#  首次：sudo bash deploy.sh
#  更新：sudo bash deploy.sh           （git pull + 重新 build + reload）
#  只重启后端：pm2 restart hum2song-api
#
#  可用环境变量覆盖：
#    REPO_URL="git@github.com:you/hum2song.git" BRANCH=main sudo -E bash deploy.sh
#    （手动上传代码、不用 git 时，留空 REPO_URL 即可，脚本会跳过拉代码）
#
#  ⚠️ 请保持 LF 换行。Windows 传输后若报 "\r: command not found"，
#     先执行：sed -i 's/\r$//' deploy.sh
# ============================================================
set -euo pipefail

# ---------------- 可改配置 ----------------
APP_DIR="/var/www/hum2song"     # 部署根目录（dist 与 app 都在其下）
REPO_URL="${REPO_URL:-}"        # git 仓库地址；留空 = 跳过拉代码
BRANCH="${BRANCH:-main}"
DEPLOY_COMMIT="${DEPLOY_COMMIT:-}" # 可选：锁定本次验收提交，避免分支移动
PORT="8787"
NODE_MAJOR="22"

log()  { echo -e "\033[1;32m[deploy]\033[0m $*"; }
warn() { echo -e "\033[1;33m[warn]\033[0m $*"; }

[ "$(id -u)" = "0" ] || { echo "请用 root 运行：sudo bash deploy.sh"; exit 1; }

# ---------------- 1. 系统依赖 ----------------
log "安装系统依赖（nginx / git / ffmpeg / rsync / build 工具）"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl git ca-certificates gnupg ffmpeg build-essential rsync nginx certbot python3-certbot-nginx

# ---------------- 2. Node.js ----------------
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/v\([0-9]*\).*/\1/')" -lt "$NODE_MAJOR" ]; then
  log "安装 Node.js ${NODE_MAJOR}.x（NodeSource）"
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
  apt-get install -y nodejs
fi
log "Node: $(node -v) / npm: $(npm -v)"

# ---------------- 3. PM2 ----------------
command -v pm2 >/dev/null 2>&1 || { log "安装 PM2"; npm i -g pm2; }

# ---------------- 4. 目录 ----------------
log "准备目录 $APP_DIR"
mkdir -p "$APP_DIR"/{dist,logs} /var/log/hum2song

# ---------------- 5. 代码 ----------------
if [ ! -d "$APP_DIR/app/.git" ] && [ -n "$REPO_URL" ]; then
  log "克隆仓库"
  git clone -b "$BRANCH" "$REPO_URL" "$APP_DIR/app"
fi
if [ -d "$APP_DIR/app/.git" ]; then
  log "拉取最新代码"
  if [ -n "$(git -C "$APP_DIR/app" status --porcelain --untracked-files=no)" ]; then
    echo "[deploy] FAIL 存在本机代码修改，请先保存；部署不会覆盖本机修改。"
    exit 1
  fi
  git -C "$APP_DIR/app" fetch origin "$BRANCH"
  TARGET_COMMIT="$(git -C "$APP_DIR/app" rev-parse FETCH_HEAD)"
  if [ -n "$DEPLOY_COMMIT" ]; then
    [ "$TARGET_COMMIT" = "$DEPLOY_COMMIT" ] || {
      echo "[deploy] FAIL 分支最新提交与 DEPLOY_COMMIT 不符，请重新核对验收版本。"
      exit 1
    }
  fi
  git -C "$APP_DIR/app" checkout --detach "$TARGET_COMMIT"
  log "本次部署提交：$TARGET_COMMIT"
elif [ -n "$DEPLOY_COMMIT" ]; then
  echo "[deploy] FAIL 无 Git 元数据，无法核对 DEPLOY_COMMIT；请使用已授权的 Git 部署入口。"
  exit 1
fi

cd "$APP_DIR/app"

# ---------------- 6. 依赖 ----------------
log "安装依赖（含 dev，构建 vite 需要）"
npm ci --no-audit --no-fund

# ---------------- 7. 环境变量 + 生产硬 Gate ----------------
if [ ! -f .env ]; then
  echo "[deploy] FAIL .env 不存在。先执行：cp .env.example .env && vi .env && chmod 600 .env"
  exit 1
fi
chmod 600 .env

log "执行 Release Gate（域名/备案/鉴权/支付/模型/FFmpeg/存储/成本熔断）"
npm run release:check

# HTTPS 配置引用这两份证书，缺失时不得先替换静态产物/重启 API。
if [ ! -s /etc/letsencrypt/live/hum2.cn/fullchain.pem ] || [ ! -s /etc/letsencrypt/live/hum2.cn/privkey.pem ]; then
  echo "[deploy] FAIL HTTPS 证书缺失。先按 docs/部署与真机联调-20261005.md 的证书步骤签发，再部署。"
  exit 1
fi

# ---------------- 8. 构建前端 ----------------
log "构建前端（vite build）"
npm run build
rsync -a --delete "$APP_DIR/app/dist/" "$APP_DIR/dist/"

# ---------------- 9. 启动后端 ----------------
log "启动 / 重载后端（PM2）"
if pm2 describe hum2song-api >/dev/null 2>&1; then
  pm2 reload deploy/ecosystem.config.cjs --update-env
else
  pm2 start deploy/ecosystem.config.cjs
fi
pm2 save
pm2 startup systemd -u root --hp /root >/dev/null 2>&1 || true

# ---------------- 10. Nginx ----------------
log "配置 Nginx"
if [ -d /etc/nginx/sites-available ]; then
  cp deploy/nginx-hum2.cn.conf /etc/nginx/sites-available/hum2.cn.conf
  ln -sf /etc/nginx/sites-available/hum2.cn.conf /etc/nginx/sites-enabled/hum2.cn.conf
  rm -f /etc/nginx/sites-enabled/default
else
  cp deploy/nginx-hum2.cn.conf /etc/nginx/conf.d/hum2.cn.conf
fi
nginx -t && systemctl reload nginx

# ---------------- 11. 自检 ----------------
log "健康检查"
sleep 2
if curl -fsS "http://127.0.0.1:${PORT}/api/health"; then
  echo
else
  echo "[deploy] FAIL 后端健康检查失败，请看：pm2 logs hum2song-api"
  exit 1
fi

log "完成 ✅ 下一步："
echo "  · 本地验证：  curl http://127.0.0.1:${PORT}/api/health"
echo "  · 证书签发：  certbot --nginx -d hum2.cn -d www.hum2.cn   （备案已完成：苏ICP备2026073986号-3）"
echo "  · 支付状态：  curl https://hum2.cn/api/v1/wxpay/status"

