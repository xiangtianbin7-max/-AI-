const coverArt = require('../../utils/coverArt.js');

/**
 * 歌曲封面：有图显示图（加载失败自动兜底）；没有图时画一张生成式封面（渐变 + 光斑 + 歌名），
 * 每首歌颜色固定。尺寸用 size（rpx）；block 为 true 时撑满父容器宽度、保持正方形。
 * 组件里的子节点通过 slot 叠在封面上（播放键、角标等）。
 */
Component({
  options: { addGlobalClass: true },
  properties: {
    src: { type: String, value: '' },
    title: { type: String, value: '' },
    seed: { type: String, value: '' },
    size: { type: Number, value: 300 },
    radius: { type: Number, value: 20 },
    block: { type: Boolean, value: false },
    dim: { type: Boolean, value: false },
  },
  data: { failed: false, grad: '', orb: '', titleSize: 30, showTitle: true },
  lifetimes: {
    attached() { this._paint(); },
  },
  observers: {
    'src': function () { if (this.data.failed) this.setData({ failed: false }); },
    'title, seed, size, block': function () { this._paint(); },
  },
  methods: {
    _paint() {
      const p = coverArt.palette(this.data.seed || this.data.title);
      // block 模式按半屏网格估算（约 340rpx 宽）
      const s = this.data.block ? 340 : Number(this.data.size) || 300;
      this.setData({
        grad: p.gradient,
        orb: p.orb,
        titleSize: Math.max(18, Math.round(s * 0.1)),
        showTitle: s >= 160,
      });
    },
    onError() { this.setData({ failed: true }); },
  },
});
