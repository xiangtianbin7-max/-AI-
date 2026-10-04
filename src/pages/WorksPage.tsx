import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Play,
  Pause,
  Trash2,
  Share2,
  Sparkles,
  Music2,
  Heart,
  Disc3,
  ChevronRight,
  Plus,
  Video,
  FileAudio,
} from 'lucide-react';
import { audioEngine } from '../services/audioEngine';
import AiGeneratedBadge from '../components/AiGeneratedBadge';
import { appStore } from '../services/store';
import { PageRoute, SongWork } from '../types';

interface WorksPageProps {
  onNavigate: (route: PageRoute) => void;
  onOpenShareModal: (work: SongWork) => void;
  onOpenMVMaker?: (work: SongWork) => void;
  onOpenAudioExport?: (work: SongWork) => void;
}

export const WorksPage: React.FC<WorksPageProps> = ({
  onNavigate,
  onOpenShareModal,
  onOpenMVMaker,
  onOpenAudioExport,
}) => {
  const works = appStore.getWorks();
  const currentTask = appStore.getCurrentTask();
  const [playingWorkId, setPlayingWorkId] = useState<string | null>(null);
  const [deletingWorkId, setDeletingWorkId] = useState<string | null>(null);

  const handleTogglePlay = (e: React.MouseEvent, work: SongWork) => {
    e.stopPropagation();
    // 音频已被清理的作品没有可播内容，点了只会白等 —— 直接拦掉
    if (work.archived) return;
    if (playingWorkId === work.id) {
      audioEngine.stopPlayback();
      setPlayingWorkId(null);
    } else {
      audioEngine.stopPlayback();
      setPlayingWorkId(work.id);
      audioEngine.playSong(
        { audioUrl: work.audioUrl, styleKey: work.styleKey },
        Math.round(work.durationMs / 1000) || 45,
        undefined,
        () => setPlayingWorkId(null)
      );
    }
  };

  const handleOpenSongDetail = (work: SongWork) => {
    appStore.setCurrentPlayingWork(work);
    onNavigate('song');
  };

  const handleConfirmDelete = () => {
    if (deletingWorkId) {
      if (playingWorkId === deletingWorkId) {
        audioEngine.stopPlayback();
        setPlayingWorkId(null);
      }
      appStore.deleteWork(deletingWorkId);
      setDeletingWorkId(null);
    }
  };

  return (
    <div className="flex-1 flex flex-col p-5 pb-8">
      {/* Header */}
      <div className="flex items-center justify-between pt-1 mb-4">
        <div>
          <h2 className="text-xl font-light text-[#2D3436] tracking-tight">
            我的<span className="font-semibold text-[#1A1A1A]">声音作品</span>
          </h2>
          <p className="text-xs text-[#636E72] mt-0.5">已创作保存 {works.length} 首专属歌曲</p>
        </div>
        <button
          onClick={() => onNavigate('home')}
          className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#1A1A1A] hover:bg-black text-white text-xs font-medium shadow-xs transition-transform active:scale-95 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>去创作</span>
        </button>
      </div>

      {/* In-progress Task Card if any */}
      {currentTask && currentTask.status !== 'succeeded' && (
        <div
          onClick={() => onNavigate('generating')}
          className="mb-4 p-3.5 rounded-2xl bg-[#F0EFEC] border border-[#EEECE6] flex items-center justify-between cursor-pointer shadow-xs hover:bg-[#E0DED7]/50 transition-colors"
        >
          <div className="flex items-center gap-3">
            <Disc3 className="w-6 h-6 text-[#1A1A1A] animate-spin-slow" />
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-[#2D3436]">正在创作中</span>
                <span className="text-[10px] px-2 py-0.2 rounded-full bg-white text-[#636E72] border border-[#EEECE6] font-mono">
                  {currentTask.progressPercent}%
                </span>
              </div>
              <p className="text-[11px] text-[#636E72] mt-0.5">{currentTask.statusMessage}</p>
            </div>
          </div>
          <ChevronRight className="w-4 h-4 text-[#1A1A1A]" />
        </div>
      )}

      {/* Works List */}
      {works.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center p-8 bg-white rounded-3xl border border-[#EEECE6] shadow-[0_20px_50px_rgba(0,0,0,0.02)]">
          <Music2 className="w-12 h-12 text-[#B2BEC3] mb-3" />
          <h3 className="font-semibold text-[#2D3436] text-sm">还没有属于您的歌曲</h3>
          <p className="text-xs text-[#636E72] mt-1 max-w-xs leading-relaxed">
            按住麦克风哼两句、说句话，或录下窗外的雨声，立刻拥有第一首完整短歌！
          </p>
          <button
            onClick={() => onNavigate('home')}
            className="mt-5 px-6 py-3 rounded-2xl bg-[#1A1A1A] hover:bg-black text-white font-medium text-xs shadow-[0_10px_25px_rgba(0,0,0,0.12)] active:scale-95 transition-transform cursor-pointer"
          >
            开启第一次免费创作
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 flex-1 overflow-y-auto pr-0.5 content-start">
          {works.map((work) => {
            const isPlaying = playingWorkId === work.id;
            return (
              <motion.div
                key={work.id}
                layout
                onClick={() => handleOpenSongDetail(work)}
                className="bg-white rounded-3xl p-3.5 border border-[#EEECE6] shadow-[0_20px_50px_rgba(0,0,0,0.02)] hover:border-[#1A1A1A] transition-all cursor-pointer flex items-center justify-between group"
              >
                {/* Left Album Cover & Play Button */}
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="relative w-14 h-14 rounded-2xl overflow-hidden shadow-2xs shrink-0 group-hover:scale-102 transition-transform">
                    <img
                      src={work.coverUrl}
                      alt={work.title}
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                    {/* Floating Play/Pause overlay */}
                    <button
                      onClick={(e) => handleTogglePlay(e, work)}
                      disabled={work.archived}
                      className={`absolute inset-0 m-auto w-8 h-8 rounded-full flex items-center justify-center transition-all ${
                        isPlaying
                          ? 'bg-[#1A1A1A] text-white shadow-md'
                          : 'bg-black/40 text-white hover:bg-black/60'
                      }`}
                    >
                      {isPlaying ? (
                        <Pause className="w-4 h-4 fill-current" />
                      ) : (
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      )}
                    </button>
                  </div>

                  {/* Title & Info */}
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <h4 className="font-semibold text-sm text-[#2D3436] truncate">{work.title}</h4>
                      {work.isLiked && <Heart className="w-3 h-3 text-[#E15B64] fill-current shrink-0" />}
                    </div>
                    <p className="text-xs text-[#636E72] mt-0.5 flex items-center gap-1">
                      <span className="text-[#00B894] font-medium">{work.styleName}</span>
                      <span>·</span>
                      <span>{Math.round(work.durationMs / 1000)}秒</span>
                      {work.isSimulated && (
                        <span className="px-1.5 py-[1px] rounded-full bg-[#FFF6E5] text-[#8A5B00] border border-[#F0DCB0] text-[9px] font-medium">
                          演示
                        </span>
                      )}
                      {/* 未标星作品超过保留期后音频会被清理：保留记录、如实告知，
                          而不是让作品凭空消失或变成一个点了没反应的卡片 */}
                      {work.archived && (
                        <span
                          data-testid={`works-archived-badge-${work.id}`}
                          title="未标星的作品超过保留期后，音频会被自动清理以释放存储空间；标星可永久保留"
                          className="px-1.5 py-[1px] rounded-full bg-[#F1EFE8] text-[#8A7F6B] border border-[#E3DFD4] text-[9px] font-medium"
                        >
                          音频已清理
                        </span>
                      )}
                      {/* ⚠️ 合规件：作品库逐条展示 AI 产物，每条都要带标注 */}
                      <AiGeneratedBadge size="sm" testId={`works-ai-badge-${work.id}`} />
                    </p>
                    <p className="text-[10px] text-[#B2BEC3] truncate mt-0.5">
                      {work.inputDescription} · {work.createdAt.slice(5)}
                    </p>
                  </div>
                </div>

                {/* Right Action buttons */}
                <div className="flex items-center gap-1.5 shrink-0">
                  {onOpenMVMaker && (
                    <button
                      id={`btn-works-make-mv-${work.id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenMVMaker(work);
                      }}
                      className="flex items-center gap-1 px-2.5 py-1 rounded-xl bg-[#F0FDF4] hover:bg-[#DCFCE7] text-[#00B894] border border-[#BBF7D0] text-[11px] font-bold transition-all active:scale-95 cursor-pointer"
                      title="创作 9:16 专属歌词短视频 MV"
                    >
                      <Video className="w-3.5 h-3.5" />
                      <span>创作MV</span>
                    </button>
                  )}

                  {onOpenAudioExport && (
                    <button
                      id={`btn-works-export-audio-${work.id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenAudioExport(work);
                      }}
                      className="p-1.5 text-[#B2BEC3] hover:text-[#00B894] rounded-full hover:bg-[#F0EFEC] transition-colors"
                      title="导出 WAV / MP3 音频"
                    >
                      <FileAudio className="w-4 h-4" />
                    </button>
                  )}

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenShareModal(work);
                    }}
                    className="p-1.5 text-[#B2BEC3] hover:text-[#2D3436] rounded-full hover:bg-[#F0EFEC] transition-colors"
                    title="分享海报与口令"
                  >
                    <Share2 className="w-4 h-4" />
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setDeletingWorkId(work.id);
                    }}
                    className="p-1.5 text-[#B2BEC3] hover:text-[#E15B64] rounded-full hover:bg-[#F0EFEC] transition-colors"
                    title="删除"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </motion.div>
            );
          })}
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingWorkId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <motion.div
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            className="bg-white rounded-3xl p-5 max-w-xs w-full shadow-2xl text-[#2D3436] border border-[#EEECE6]"
          >
            <div className="w-10 h-10 rounded-full bg-[#F0EFEC] text-[#E15B64] flex items-center justify-center mx-auto mb-3">
              <Trash2 className="w-5 h-5" />
            </div>
            <h3 className="font-semibold text-sm text-center text-[#2D3436]">确认删除该作品？</h3>
            <p className="text-xs text-[#636E72] text-center mt-1">
              删除后将无法恢复，关联的音频和封面也将一并清除。
            </p>
            <div className="flex gap-2 mt-4">
              <button
                onClick={() => setDeletingWorkId(null)}
                className="flex-1 py-2 rounded-xl bg-[#F0EFEC] text-[#636E72] text-xs font-medium cursor-pointer"
              >
                取消
              </button>
              <button
                id="btn-confirm-delete"
                onClick={handleConfirmDelete}
                className="flex-1 py-2 rounded-xl bg-[#1A1A1A] hover:bg-black text-white text-xs font-medium cursor-pointer"
              >
                确认删除
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </div>
  );
};
