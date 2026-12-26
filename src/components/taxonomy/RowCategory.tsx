import React from 'react';

interface Props {
  /** Category already chosen for this row, if any. */
  current?: string;
  suggestion?: string;
  onChoose: () => void;
  onUseSuggestion: () => void;
}

/** The category line on a product row: tap to choose, or take the suggestion. */
export const RowCategory: React.FC<Props> = ({ current, suggestion, onChoose, onUseSuggestion }) => (
  <span className="inline-flex flex-wrap items-center gap-2">
    <button
      type="button"
      onClick={onChoose}
      className="min-h-11 rounded-[8px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-3 text-xs font-semibold text-[var(--maze-text)]"
    >
      {current || 'Choose category'}
    </button>
    {!current && suggestion && (
      <button type="button" onClick={onUseSuggestion} className="min-h-11 px-2 text-xs font-semibold underline text-[var(--maze-text)]">
        Use {suggestion}
      </button>
    )}
  </span>
);
