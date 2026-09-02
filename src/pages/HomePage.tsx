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
    <div className="flex-1 flex flex-col h-full bg-[#7A7E84] overflow-hidden">
      <WorkstationHardware
        onNavigate={onNavigate}
        onOpenShareModal={onOpenShareModal}
        onOpenExportPoster={onOpenExportPoster}
        onOpenPayModal={onOpenPayModal}
      />
    </div>
  );
};
