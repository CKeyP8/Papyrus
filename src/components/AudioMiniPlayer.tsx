import React from 'react';
import { Pause, Play, RotateCcw, RotateCw, X } from 'lucide-react';
import type { ThemePalette } from '../core/themes';

interface AudioMiniPlayerProps {
  theme: ThemePalette;
  playing: boolean;
  rate: number;
  currentParagraph: number;
  totalParagraphs: number;
  voiceLabel: string;
  onTogglePlay: () => void;
  onStep: (delta: number) => void;
  onCycleSpeed: () => void;
  onClose: () => void;
}

export const AudioMiniPlayer: React.FC<AudioMiniPlayerProps> = ({
  theme,
  playing,
  rate,
  currentParagraph,
  totalParagraphs,
  voiceLabel,
  onTogglePlay,
  onStep,
  onCycleSpeed,
  onClose
}) => {
  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className={`fixed left-3 right-3 max-w-xl mx-auto rounded-2xl px-4 py-3 z-40 ${theme.glassClass}`}
      style={{
        bottom: 'max(env(safe-area-inset-bottom), 14px)',
        border: `1px solid ${theme.border}`,
        boxShadow: `0 12px 30px rgba(0,0,0,${theme.dark ? '0.48' : '0.16'})`
      }}
    >
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-end gap-[2.5px] h-3.5 shrink-0">
            <span
              className={`w-[2.5px] rounded-full ${playing ? 'eq-bar-1' : ''}`}
              style={{ background: theme.accent, height: playing ? '100%' : '40%' }}
            />
            <span
              className={`w-[2.5px] rounded-full ${playing ? 'eq-bar-2' : ''}`}
              style={{ background: theme.accent, height: playing ? '100%' : '70%' }}
            />
            <span
              className={`w-[2.5px] rounded-full ${playing ? 'eq-bar-3' : ''}`}
              style={{ background: theme.accent, height: playing ? '100%' : '50%' }}
            />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold truncate" style={{ color: theme.text }}>
              {voiceLabel || 'iOS Native Voice'}
            </div>
            <div className="text-[11px]" style={{ color: theme.muted }}>
              Paragraph {Math.min(totalParagraphs, currentParagraph + 1)} of {Math.max(1, totalParagraphs)} · Screen stays awake
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="w-7 h-7 rounded-full flex items-center justify-center cursor-pointer"
          style={{ background: theme.surface, color: theme.muted }}
          aria-label="Close audio player"
        >
          <X size={15} />
        </button>
      </div>

      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onCycleSpeed}
          className="px-2.5 py-1.5 rounded-xl text-xs font-semibold tabular-nums cursor-pointer"
          style={{ background: theme.surface, color: theme.text }}
        >
          {rate.toFixed(rate % 1 === 0 ? 1 : 2)}x
        </button>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onStep(-1)}
            className="w-9 h-9 rounded-xl flex items-center justify-center cursor-pointer"
            style={{ background: theme.surface, color: theme.text }}
            title="Previous paragraph"
          >
            <RotateCcw size={16} />
          </button>

          <button
            type="button"
            onClick={onTogglePlay}
            className="w-11 h-11 rounded-full flex items-center justify-center cursor-pointer shadow-md active:scale-95 transition"
            style={{ background: theme.accent, color: '#fff' }}
            aria-label={playing ? 'Pause reading aloud' : 'Play reading aloud'}
          >
            {playing ? <Pause size={18} /> : <Play size={18} className="translate-x-[1px]" />}
          </button>

          <button
            type="button"
            onClick={() => onStep(1)}
            className="w-9 h-9 rounded-xl flex items-center justify-center cursor-pointer"
            style={{ background: theme.surface, color: theme.text }}
            title="Next paragraph"
          >
            <RotateCw size={16} />
          </button>
        </div>

        <span
          className="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold"
          style={{ background: theme.surface, color: theme.accent }}
        >
          iOS Voice
        </span>
      </div>
    </div>
  );
};
