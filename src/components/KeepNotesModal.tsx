import React from 'react';
import { AppSettings, CalendarEvent } from '../types/calendar';
import { BACK_PRIORITY, useSystemBackLayer } from '../utils/systemBack';
import { AppleNotesWorkspace } from './AppleNotesWorkspace';
import type { NoteOpenIntent } from '../utils/notesDb';

interface KeepNotesModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AppSettings;
  initialIntent?: NoteOpenIntent | null;
  onAddScheduleEvent?: (event: CalendarEvent) => void;
  onOpenArticle?: (articleId: string) => void;
}

export const KeepNotesModal: React.FC<KeepNotesModalProps> = ({
  isOpen,
  onClose,
  settings,
  initialIntent = null,
  onAddScheduleEvent,
  onOpenArticle,
}) => {
  useSystemBackLayer(
    isOpen,
    onClose,
    BACK_PRIORITY.MODAL,
    'keep-notes-modal'
  );

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[105] flex items-center justify-center bg-black/55 backdrop-blur-sm p-2 sm:p-4 pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))]"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl h-[calc(100dvh-1rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] sm:h-[88dvh] rounded-3xl overflow-hidden border border-white/25 dark:border-white/15 bg-white dark:bg-neutral-950 shadow-2xl"
      >
        <AppleNotesWorkspace
          settings={settings}
          onClose={onClose}
          headerTitle="备忘录"
          initialIntent={initialIntent}
          onAddScheduleEvent={onAddScheduleEvent}
          onOpenArticle={onOpenArticle}
        />
      </div>
    </div>
  );
};
