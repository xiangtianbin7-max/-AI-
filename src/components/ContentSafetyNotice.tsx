import React, { useState } from 'react';
import { Flag, X } from 'lucide-react';
import { REPORT_REASONS, SAFETY_COPY, reportContent } from '../services/api';

interface ContentSafetyNoticeProps {
  workId?: string;
  jobId?: string;
  userId?: string;
}

/**
 * 内容安全说明 + 违法不良信息举报入口。
 *
 * ⚠️ 合规件，勿删：微信「深度合成 > AI 创作」类目要求服务提供者建立
 *    「违法和不良信息处置机制」。这个入口是该机制面向用户的落点 ——
 *    用户能举报、我们能受理并留痕（后端落 logs/reports.ndjson，返回受理单号）。
 *
 * 文案统一取自 services/api.ts 的 SAFETY_COPY / REPORT_REASONS（单一事实来源）。
 */
const ContentSafetyNotice: React.FC<ContentSafetyNoticeProps> = ({ workId, jobId, userId }) => {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<string>(REPORT_REASONS[0]);
  const [detail, setDetail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState('');

  const toggle = () => {
    setResult('');
    setOpen((v) => !v);
  };

  const handleSubmit = async () => {
    setSubmitting(true);
    const r = await reportContent({ workId, jobId, reason, detail, userId });
    setSubmitting(false);
    setResult(r.message);
    if (r.ok) {
      setDetail('');
      setOpen(false);
    }
  };

  return (
    <div id="content-safety-notice" className="pt-1">
      <div className="flex items-center justify-center gap-2 text-[10px] text-[#B2BEC3]">
        <span>本内容由 AI 生成 · 已通过内容安全检测</span>
        <button
          id="btn-report-content"
          onClick={toggle}
          className="inline-flex items-center gap-1 text-[#8A8F98] hover:text-[#1A1A1A] font-medium cursor-pointer"
        >
          <Flag className="w-3 h-3" />
          <span>{SAFETY_COPY.reportEntry}</span>
        </button>
      </div>

      {open && (
        <div id="report-panel" className="mt-2 rounded-2xl border border-[#EEECE6] bg-white p-3 text-left">
          <div className="flex items-start justify-between">
            <div>
              <h4 className="text-xs font-semibold text-[#2D3436]">{SAFETY_COPY.reportTitle}</h4>
              <p className="text-[10px] text-[#B2BEC3] mt-0.5">{SAFETY_COPY.reportSubtitle}</p>
            </div>
            <button
              onClick={() => setOpen(false)}
              aria-label="关闭"
              className="text-[#B2BEC3] hover:text-[#2D3436] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div id="report-reasons" className="mt-2 flex flex-wrap gap-1.5">
            {REPORT_REASONS.map((r) => (
              <button
                key={r}
                data-reason={r}
                onClick={() => setReason(r)}
                className={`px-2 py-1 rounded-full text-[10px] border cursor-pointer transition-colors ${
                  reason === r
                    ? 'bg-[#1A1A1A] text-white border-[#1A1A1A]'
                    : 'bg-[#F7F6F3] text-[#636E72] border-[#EEECE6] hover:border-[#C8CDD0]'
                }`}
              >
                {r}
              </button>
            ))}
          </div>

          <textarea
            id="report-detail"
            value={detail}
            onChange={(e) => setDetail(e.target.value)}
            placeholder={SAFETY_COPY.reportPlaceholder}
            rows={2}
            className="mt-2 w-full rounded-xl border border-[#EEECE6] bg-[#FDFCFB] p-2 text-[11px] text-[#2D3436] outline-none focus:border-[#00B894] resize-none"
          />

          <button
            id="btn-report-submit"
            onClick={handleSubmit}
            disabled={submitting}
            className="mt-2 w-full py-2 rounded-xl bg-[#1A1A1A] hover:bg-black text-white text-[11px] font-medium cursor-pointer disabled:opacity-60"
          >
            {submitting ? '提交中…' : '提交举报'}
          </button>
        </div>
      )}

      {result && (
        <p id="report-result" className="mt-1.5 text-center text-[10px] text-[#00B894] font-medium">
          {result}
        </p>
      )}
    </div>
  );
};

export default ContentSafetyNotice;
