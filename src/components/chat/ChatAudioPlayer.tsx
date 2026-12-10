import React, { useEffect, useRef, useState } from 'react';
import { Mic, Music, Pause, Play } from 'lucide-react';
import { formatMediaDuration } from '../../lib/chatMedia.ts';

interface ChatAudioPlayerProps {
  src?: string;
  title?: string;
  durationSec?: number;
  isVoiceNote?: boolean;
  appMode?: 'consumer' | 'business';
  compact?: boolean;
}

export const ChatAudioPlayer: React.FC<ChatAudioPlayerProps> = ({
  src,
  title,
  durationSec,
  isVoiceNote = false,
  appMode = 'consumer',
  compact = false,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState<number>(
    durationSec && Number.isFinite(durationSec) ? durationSec : 0
  );
  const [playbackRate, setPlaybackRate] = useState<1 | 1.5 | 2>(1);
  const [audioError, setAudioError] = useState<string | null>(null);

  useEffect(() => {
    if (durationSec && Number.isFinite(durationSec) && durationSec > 0) {
      setDuration(durationSec);
    }
  }, [durationSec]);

  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setAudioError(null);
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.currentTime = 0;
    }
  }, [src]);

  useEffect(() => {
    const el = audioRef.current;
    if (el) {
      el.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el || !src) return;
    setAudioError(null);
    if (playing) {
      el.pause();
      setPlaying(false);
      return;
    }
    try {
      await el.play();
      setPlaying(true);
    } catch {
      setPlaying(false);
      setAudioError('Audio playback unavailable in this browser.');
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextTime = Number(e.target.value);
    setCurrentTime(nextTime);
    if (audioRef.current) {
      audioRef.current.currentTime = nextTime;
    }
  };

  const cycleRate = () => {
    setPlaybackRate((prev) => (prev === 1 ? 1.5 : prev === 1.5 ? 2 : 1));
  };

  const accentBtn =
    appMode === 'business'
      ? 'bg-[#25D366] text-slate-950 hover:bg-emerald-400'
      : 'bg-sky-400 text-slate-950 hover:bg-sky-300';
  const accentRange = appMode === 'business' ? 'accent-[#25D366]' : 'accent-sky-400';
  const effectiveDuration = duration > 0 ? duration : 0;

  return (
    <div
      className={`rounded-2xl border border-white/15 bg-black/25 ${
        compact ? 'px-2.5 py-2' : 'px-3 py-2.5'
      } flex flex-col gap-1.5 min-w-[210px] sm:min-w-[250px]`}
    >
      {src && (
        <audio
          ref={audioRef}
          src={src}
          preload="metadata"
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDuration(d);
          }}
          onDurationChange={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDuration(d);
          }}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onEnded={() => {
            setPlaying(false);
            setCurrentTime(0);
          }}
          onPause={() => setPlaying(false)}
          onPlay={() => setPlaying(true)}
          onError={() => {
            setPlaying(false);
            setAudioError('Audio format could not be decoded.');
          }}
        />
      )}

      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={togglePlay}
          disabled={!src}
          aria-label={playing ? 'Pause audio' : 'Play audio'}
          className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-colors disabled:opacity-40 shadow-sm ${accentBtn}`}
        >
          {playing ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-white/90 truncate">
              {isVoiceNote ? (
                <Mic className="w-3 h-3 text-emerald-300 shrink-0" />
              ) : (
                <Music className="w-3 h-3 text-sky-300 shrink-0" />
              )}
              <span className="truncate">{title || (isVoiceNote ? 'Voice Note' : 'Audio File')}</span>
            </span>

            {isVoiceNote && (
              <button
                type="button"
                onClick={cycleRate}
                aria-label="Change playback speed"
                className="px-1.5 py-0.5 rounded-md bg-white/12 hover:bg-white/20 text-[10px] font-bold text-white/90 tabular-nums shrink-0 transition-colors"
              >
                {playbackRate}x
              </button>
            )}
          </div>

          <input
            type="range"
            min={0}
            max={effectiveDuration > 0 ? effectiveDuration : 1}
            step={0.05}
            value={Math.min(currentTime, effectiveDuration > 0 ? effectiveDuration : 1)}
            disabled={!src || effectiveDuration <= 0}
            onChange={handleSeek}
            aria-label="Audio playback position"
            className={`w-full h-1.5 cursor-pointer rounded-full bg-white/20 ${accentRange}`}
          />

          <div className="flex items-center justify-between text-[10px] text-white/70 tabular-nums mt-0.5">
            <span>{formatMediaDuration(currentTime)}</span>
            <span>{formatMediaDuration(effectiveDuration || durationSec || 0)}</span>
          </div>
        </div>
      </div>

      {audioError && <p className="text-[10px] text-red-200">{audioError}</p>}
    </div>
  );
};
