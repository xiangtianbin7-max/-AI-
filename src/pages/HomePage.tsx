import React from 'react';
import { WorkstationHardware } from '../components/WorkstationHardware';
import { PageRoute, SongWork } from '../types';

interface HomePageProps {
  onNavigate: (route: PageRoute) => void;
  onOpenShareModal?: (work: SongWork) => void;
  onOpenExportPoster?: () => void;
  onOpenPayModal?: () => void;
}

export const HomePage: React.FC<HomePageProps> = ({
  onNavigate,
  onOpenShareModal,
  onOpenExportPoster,
  onOpenPayModal,
}) => {
  return (
    <div className="flex-1 flex flex-col h-full bg-[#7A7E84] overflow-hidden lg:rounded-3xl lg:shadow-[0_30px_80px_rgba(0,0,0,0.35)] lg:border lg:border-[#555A60]">
      <WorkstationHardware
        onNavigate={onNavigate}
        onOpenShareModal={onOpenShareModal}
        onOpenExportPoster={onOpenExportPoster}
        onOpenPayModal={onOpenPayModal}
      />
    </div>
  );
};
