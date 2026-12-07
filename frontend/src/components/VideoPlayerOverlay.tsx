import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  FastForward,
  Pause,
  Play,
  RefreshCw,
  Rewind,
  VideoOff,
} from 'lucide-react';

export interface RiskEventItem {
  id: number;
  event_id: number;
  start_time: number;
  end_time: number;
  risk_level: 'LOW' | 'MEDIUM' | 'HIGH';
  risk_score: number;
  ttc?: number | null;
  closing_speed?: number | null;
  minimum_distance?: number | null;
  vehicles: number[];
  risk_reasons: string[];
  decision_source: string;
}

export interface RecommendationItem {
  id: number;
  video?: number;
  risk_event?: number | null;
  zone_id?: string | null;
  category: string;
  priority: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  title: string;
  summary: string;
  evidence: string[];
  recommended_action: string;
  limitations: string;
  source: 'RULE_BASED' | 'TELEMETRY_ENGINE' | 'AI_ENHANCED';
}

export interface ExternalSeekRequest {
  time: number;
  event?: RiskEventItem | null;
  nonce: number;
}

export interface RecommendationJumpTarget {
  time: number;
  event: RiskEventItem | null;
  label: string;
}

export const formatRecommendationCategory = (category: string): string =>
  (category || 'SAFETY_ACTION')
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());

export const getPriorityBadgeClass = (priority: string): string => {
  const u = (priority || 'MEDIUM').toUpperCase();
  if (u === 'CRITICAL' || u === 'HIGH') return 'badge-high';
  if (u === 'MEDIUM') return 'badge-medium';
  return 'badge-low';
};

export const getPriorityAccentColor = (priority: string): string => {
  const u = (priority || 'MEDIUM').toUpperCase();
  if (u === 'CRITICAL' || u === 'HIGH') return '#C94038';
  if (u === 'MEDIUM') return '#D97706';
  return '#1E7350';
};

export const resolveRecommendationTarget = (
  rec: RecommendationItem,
  riskEvents: RiskEventItem[]
): RecommendationJumpTarget | null => {
  if (!riskEvents || riskEvents.length === 0) return null;

  if (typeof rec.risk_event === 'number') {
    const linked = riskEvents.find(
      (ev) => ev.id === rec.risk_event || ev.event_id === rec.risk_event
    );
    if (linked) {
      return {
        time: linked.start_time,
        event: linked,
        label: `Jump to ${linked.start_time.toFixed(1)}s (Event #${linked.event_id})`,
      };
    }
  }

  const evidenceJoined = Array.isArray(rec.evidence) ? rec.evidence.join(' ') : '';
  const eventMatch = evidenceJoined.match(/Event\s*#?(\d+)/i);
  if (eventMatch) {
    const evNum = parseInt(eventMatch[1], 10);
    const matched = riskEvents.find((ev) => ev.event_id === evNum || ev.id === evNum);
    if (matched) {
      return {
        time: matched.start_time,
        event: matched,
        label: `Jump to ${matched.start_time.toFixed(1)}s (Event #${matched.event_id})`,
      };
    }
  }

  // Fallback to most representative conflict in the clip matching severity/category
  const rank = (lvl: string) => (lvl === 'HIGH' ? 3 : lvl === 'MEDIUM' ? 2 : 1);
  const sorted = [...riskEvents].sort((a, b) => {
    const levelDiff = rank(b.risk_level) - rank(a.risk_level);
    if (levelDiff !== 0) return levelDiff;
    if (rec.category === 'SPEED_MANAGEMENT') {
      const aTtc = typeof a.ttc === 'number' && a.ttc > 0 ? a.ttc : 999;
      const bTtc = typeof b.ttc === 'number' && b.ttc > 0 ? b.ttc : 999;
      if (aTtc !== bTtc) return aTtc - bTtc;
    }
    return (b.risk_score ?? 0) - (a.risk_score ?? 0);
  });

  const best = sorted[0];
  if (!best) return null;
  return {
    time: best.start_time,
    event: best,
    label: `Inspect Peak (${best.start_time.toFixed(1)}s)`,
  };
};

interface VideoPlayerOverlayProps {
  videoUrl: string | null;
  rawVideoUrl?: string | null;
  duration: number;
  riskEvents: RiskEventItem[];
  totalEventsCount?: number;
  initialTime?: number | null;
  externalSeekRequest?: ExternalSeekRequest | null;
  onSelectEvent?: (event: RiskEventItem) => void;
}

type SeverityFilter = 'ALL' | 'HIGH' | 'MEDIUM' | 'LOW';

const SPEED_OPTIONS = [0.5, 1, 1.5, 2] as const;

const getRiskBadgeClass = (level: string): string => {
  const u = (level || 'LOW').toUpperCase();
  if (u === 'HIGH') return 'badge-high';
  if (u === 'MEDIUM') return 'badge-medium';
  return 'badge-low';
};

const getRiskColor = (level: string): string => {
  const u = (level || 'LOW').toUpperCase();
  if (u === 'HIGH') return '#C94038';
  if (u === 'MEDIUM') return '#D97706';
  return '#1E7350';
};

const normalizeMediaPath = (url?: string | null): string => {
  if (!url) return '';
  try {
    return new URL(url, window.location.origin).pathname;
  } catch {
    return url;
  }
};

export const VideoPlayerOverlay: React.FC<VideoPlayerOverlayProps> = ({
  videoUrl,
  rawVideoUrl = null,
  duration,
  riskEvents,
  totalEventsCount,
  initialTime = null,
  externalSeekRequest = null,
  onSelectEvent,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const timelineRef = useRef<HTMLDivElement>(null);
  const appliedInitialSeekRef = useRef(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [mediaDuration, setMediaDuration] = useState<number>(duration || 10);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [sourceMode, setSourceMode] = useState<'ANNOTATED' | 'RAW'>('ANNOTATED');
  const [streamAttempt, setStreamAttempt] = useState(0);
  const [showOverlayHud, setShowOverlayHud] = useState(true);
  const [videoError, setVideoError] = useState(false);

  const [selectedEvent, setSelectedEvent] = useState<RiskEventItem | null>(null);
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>('ALL');

  const hasDistinctRawSource = Boolean(
    rawVideoUrl &&
      videoUrl &&
      normalizeMediaPath(rawVideoUrl) !== normalizeMediaPath(videoUrl)
  );
  const activeSrc =
    sourceMode === 'RAW' && rawVideoUrl ? rawVideoUrl : videoUrl || rawVideoUrl || null;
  const maxEventEnd = useMemo(
    () => riskEvents.reduce((mx, ev) => Math.max(mx, ev.end_time || ev.start_time || 0), 0),
    [riskEvents]
  );
  const effectiveDuration = Math.max(
    mediaDuration > 0 ? mediaDuration : 0,
    duration > 0 ? duration : 0,
    maxEventEnd,
    10
  );

  useEffect(() => {
    setVideoError(false);
    setIsPlaying(false);
  }, [activeSrc, streamAttempt]);

  useEffect(() => {
    if (duration > 0) {
      setMediaDuration(duration);
    }
  }, [duration]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  useEffect(() => {
    appliedInitialSeekRef.current = false;
  }, [videoUrl, initialTime]);

  useEffect(() => {
    if (!externalSeekRequest) return;
    const clamped = Math.min(effectiveDuration, Math.max(0, externalSeekRequest.time));
    if (videoRef.current) {
      videoRef.current.currentTime = clamped;
    }
    setCurrentTime(clamped);
    if (externalSeekRequest.event) {
      setSelectedEvent(externalSeekRequest.event);
    }
  }, [externalSeekRequest, effectiveDuration]);

  const isVideoAvailable = Boolean(activeSrc) && !videoError;

  const seekToTime = (timeInSeconds: number) => {
    const clamped = Math.min(effectiveDuration, Math.max(0, timeInSeconds));
    if (videoRef.current) {
      videoRef.current.currentTime = clamped;
    }
    setCurrentTime(clamped);
  };

  const togglePlay = () => {
    if (!isVideoAvailable || !videoRef.current) return;
    if (isPlaying) {
      videoRef.current.pause();
      setIsPlaying(false);
    } else {
      videoRef.current.playbackRate = playbackRate;
      videoRef.current
        .play()
        .then(() => setIsPlaying(true))
        .catch(() => setIsPlaying(false));
    }
  };

  const handleLoadedMetadata = () => {
    const el = videoRef.current;
    if (!el) return;
    if (Number.isFinite(el.duration) && el.duration > 0) {
      setMediaDuration(el.duration);
    }
    if (!appliedInitialSeekRef.current && typeof initialTime === 'number' && Number.isFinite(initialTime) && initialTime >= 0) {
      appliedInitialSeekRef.current = true;
      const target = Math.min(el.duration || effectiveDuration, Math.max(0, initialTime));
      el.currentTime = target;
      setCurrentTime(target);
      const matching = riskEvents.find((ev) => target >= ev.start_time && target <= ev.end_time);
      if (matching) {
        setSelectedEvent(matching);
      }
    }
  };

  const handleTimeUpdate = () => {
    if (videoRef.current) {
      setCurrentTime(videoRef.current.currentTime);
    }
  };

  const handleEventClick = (ev: RiskEventItem) => {
    setSelectedEvent(ev);
    seekToTime(ev.start_time);
    if (onSelectEvent) onSelectEvent(ev);
  };

  const handleTimelineTrackClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!timelineRef.current) return;
    const rect = timelineRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    seekToTime(ratio * effectiveDuration);
  };

  const handleTimelineKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      seekToTime(currentTime - 1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      seekToTime(currentTime + 1);
    }
  };

  const handleSelectSource = (mode: 'ANNOTATED' | 'RAW') => {
    setVideoError(false);
    setIsPlaying(false);
    setSourceMode(mode);
    setStreamAttempt((n) => n + 1);
  };

  const handleRetryStream = () => {
    setVideoError(false);
    setIsPlaying(false);
    setStreamAttempt((n) => n + 1);
  };

  const activeLiveEvents = useMemo(
    () =>
      riskEvents.filter(
        (ev) => currentTime >= ev.start_time && currentTime <= Math.max(ev.end_time, ev.start_time + 0.1)
      ),
    [riskEvents, currentTime]
  );

  const highestActiveEvent = useMemo(() => {
    if (activeLiveEvents.length === 0) return null;
    const rank = (lvl: string) => (lvl === 'HIGH' ? 2 : lvl === 'MEDIUM' ? 1 : 0);
    return [...activeLiveEvents].sort(
      (a, b) => rank(b.risk_level) - rank(a.risk_level) || b.risk_score - a.risk_score
    )[0];
  }, [activeLiveEvents]);

  const summaryStats = useMemo(() => {
    let highCount = 0;
    let lowestTtc: number | null = null;
    let peakScore = 0;
    for (const ev of riskEvents) {
      if ((ev.risk_level || '').toUpperCase() === 'HIGH') highCount += 1;
      if (typeof ev.ttc === 'number' && ev.ttc > 0) {
        lowestTtc = lowestTtc === null ? ev.ttc : Math.min(lowestTtc, ev.ttc);
      }
      if (typeof ev.risk_score === 'number') {
        peakScore = Math.max(peakScore, ev.risk_score);
      }
    }
    return { highCount, lowestTtc, peakScore };
  }, [riskEvents]);

  const countsByLevel = useMemo(() => {
    let HIGH = 0;
    let MEDIUM = 0;
    let LOW = 0;
    for (const ev of riskEvents) {
      const u = (ev.risk_level || 'LOW').toUpperCase();
      if (u === 'HIGH') HIGH += 1;
      else if (u === 'MEDIUM') MEDIUM += 1;
      else LOW += 1;
    }
    return { ALL: riskEvents.length, HIGH, MEDIUM, LOW };
  }, [riskEvents]);

  const filteredEvents = useMemo(() => {
    if (severityFilter === 'ALL') return riskEvents;
    return riskEvents.filter((ev) => (ev.risk_level || 'LOW').toUpperCase() === severityFilter);
  }, [riskEvents, severityFilter]);

  const playheadPct = Math.min(100, Math.max(0, (currentTime / effectiveDuration) * 100));

  return (
    <div className="forensic-split-grid">
      {/* Left Stage (~65%): Video Theater & Interactive Conflict Timeline */}
      <div className="surface-card" style={{ padding: '18px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
        {/* Charcoal Video Bezel */}
        {isVideoAvailable ? (
          <div
            style={{
              position: 'relative',
              width: '100%',
              borderRadius: '10px',
              overflow: 'hidden',
              backgroundColor: '#141A17',
              border: '1px solid #26312C',
              boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.04)',
            }}
          >
            <video
              key={`${activeSrc}-${streamAttempt}`}
              ref={videoRef}
              src={activeSrc!}
              onLoadedMetadata={handleLoadedMetadata}
              onTimeUpdate={handleTimeUpdate}
              onEnded={() => setIsPlaying(false)}
              onError={() => {
                setVideoError(true);
                setIsPlaying(false);
              }}
              style={{ width: '100%', display: 'block', maxHeight: '480px', objectFit: 'contain' }}
              controls={false}
              playsInline
            />

            {/* Optional Live HUD Pill Overlay */}
            {showOverlayHud && highestActiveEvent && (
              <div
                style={{
                  position: 'absolute',
                  top: '12px',
                  left: '12px',
                  backgroundColor: 'rgba(20, 26, 23, 0.86)',
                  backdropFilter: 'blur(6px)',
                  border: `1px solid ${getRiskColor(highestActiveEvent.risk_level)}`,
                  borderRadius: '8px',
                  padding: '6px 11px',
                  color: '#FCFBF7',
                  fontSize: '0.75rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <span className={getRiskBadgeClass(highestActiveEvent.risk_level)}>
                  {highestActiveEvent.risk_level}
                </span>
                <span className="tabular-nums" style={{ fontWeight: 700 }}>
                  Event #{highestActiveEvent.event_id}
                </span>
                <span style={{ color: '#E8D6BE' }}>
                  {highestActiveEvent.vehicles.map((v) => `V#${v}`).join(' ↔ ')}
                </span>
                {typeof highestActiveEvent.ttc === 'number' && (
                  <span className="tabular-nums" style={{ color: '#FEF3E2', fontWeight: 700 }}>
                    TTC {highestActiveEvent.ttc.toFixed(2)}s
                  </span>
                )}
              </div>
            )}
          </div>
        ) : (
          <div
            role="alert"
            style={{
              width: '100%',
              minHeight: '320px',
              borderRadius: '10px',
              backgroundColor: videoError ? 'var(--risk-high-bg)' : 'var(--bg-canvas)',
              border: `1px ${videoError ? 'solid var(--risk-high-border)' : 'dashed var(--border-hover)'}`,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '32px 24px',
              textAlign: 'center',
              gap: '12px',
            }}
          >
            <VideoOff
              style={{
                width: '36px',
                height: '36px',
                color: videoError ? 'var(--risk-high)' : 'var(--text-muted)',
              }}
            />
            <div style={{ fontWeight: 700, fontSize: '0.96rem', color: videoError ? 'var(--risk-high)' : 'var(--text-ink)' }}>
              {videoError
                ? 'Video stream could not be loaded in this browser'
                : 'Processed video file is not available locally'}
            </div>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', maxWidth: '460px', lineHeight: 1.5 }}>
              {videoError
                ? 'The annotated H.264 stream failed to load or is unavailable. You can inspect all risk events on the timeline or switch to the raw upload.'
                : 'Processed video file is not available locally. Upload and process a video to enable annotated playback.'}
            </p>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', justifyContent: 'center', marginTop: '4px' }}>
              {videoError && activeSrc && (
                <button type="button" onClick={handleRetryStream} className="btn-secondary">
                  <RefreshCw style={{ width: '14px', height: '14px' }} />
                  <span>Retry Stream</span>
                </button>
              )}
              {hasDistinctRawSource && (
                <button
                  type="button"
                  onClick={() => handleSelectSource(sourceMode === 'RAW' ? 'ANNOTATED' : 'RAW')}
                  className="btn-primary"
                >
                  {sourceMode === 'RAW' ? 'Switch to Annotated Stream' : 'Switch to Raw Upload'}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Playback & Source Toolbar (Warm Linen #FCFBF7) */}
        <div
          style={{
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-hairline)',
            borderRadius: '10px',
            padding: '10px 12px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={togglePlay}
              disabled={!isVideoAvailable}
              className="btn-primary"
              style={{ padding: '7px 12px', borderRadius: '8px' }}
              aria-label={isPlaying ? 'Pause video' : 'Play video'}
            >
              {isPlaying ? <Pause style={{ width: '16px', height: '16px' }} /> : <Play style={{ width: '16px', height: '16px' }} />}
              <span>{isPlaying ? 'Pause' : 'Play'}</span>
            </button>

            <button
              type="button"
              onClick={() => seekToTime(currentTime - 5)}
              disabled={!isVideoAvailable}
              className="btn-secondary"
              style={{ padding: '6px 10px', fontSize: '0.78rem' }}
              title="Rewind 5 seconds"
            >
              <Rewind style={{ width: '14px', height: '14px' }} />
              <span>-5s</span>
            </button>

            <button
              type="button"
              onClick={() => seekToTime(currentTime + 5)}
              disabled={!isVideoAvailable}
              className="btn-secondary"
              style={{ padding: '6px 10px', fontSize: '0.78rem' }}
              title="Forward 5 seconds"
            >
              <span>+5s</span>
              <FastForward style={{ width: '14px', height: '14px' }} />
            </button>

            <span
              className="tabular-nums"
              style={{
                fontSize: '0.82rem',
                fontWeight: 700,
                color: 'var(--text-ink)',
                marginLeft: '4px',
              }}
            >
              {currentTime.toFixed(1)}s{' '}
              <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}>/ {effectiveDuration.toFixed(1)}s</span>
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            {/* Playback Speed Pills */}
            <div className="jobs-filter-bar" style={{ padding: '2px' }} role="group" aria-label="Playback speed">
              {SPEED_OPTIONS.map((spd) => {
                const active = playbackRate === spd;
                return (
                  <button
                    key={spd}
                    type="button"
                    onClick={() => setPlaybackRate(spd)}
                    className={`jobs-filter-tab tabular-nums${active ? ' active' : ''}`}
                    style={{ padding: '4px 8px', fontSize: '0.74rem' }}
                  >
                    {spd}×
                  </button>
                );
              })}
            </div>

            {/* HUD Overlay Toggle */}
            <button
              type="button"
              onClick={() => setShowOverlayHud((v) => !v)}
              className="btn-secondary"
              style={{
                padding: '6px 10px',
                fontSize: '0.76rem',
                backgroundColor: showOverlayHud ? 'var(--accent-forest-soft)' : 'var(--bg-elevated)',
                borderColor: showOverlayHud ? '#C6DDD2' : 'var(--border-hairline)',
                color: showOverlayHud ? 'var(--accent-forest)' : 'var(--text-secondary)',
              }}
              title="Toggle live conflict HUD overlay"
            >
              {showOverlayHud ? <Eye style={{ width: '14px', height: '14px' }} /> : <EyeOff style={{ width: '14px', height: '14px' }} />}
              <span>HUD</span>
            </button>

            {/* Annotated / Raw Segmented Toggle (when both distinct URLs exist) */}
            {hasDistinctRawSource && (
              <div className="jobs-filter-bar" style={{ padding: '2px' }} role="group" aria-label="Video stream source">
                <button
                  type="button"
                  onClick={() => handleSelectSource('ANNOTATED')}
                  className={`jobs-filter-tab${sourceMode === 'ANNOTATED' ? ' active' : ''}`}
                  style={{ padding: '4px 9px', fontSize: '0.74rem' }}
                  aria-pressed={sourceMode === 'ANNOTATED'}
                >
                  Annotated
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectSource('RAW')}
                  className={`jobs-filter-tab${sourceMode === 'RAW' ? ' active' : ''}`}
                  style={{ padding: '4px 9px', fontSize: '0.74rem' }}
                  aria-pressed={sourceMode === 'RAW'}
                >
                  Raw
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Interactive Risk Timeline Scrubber */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', paddingTop: '2px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
            <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Interactive Risk Timeline Scrubber
            </span>
            <span className="tabular-nums" style={{ color: 'var(--text-muted)' }}>
              {totalEventsCount && totalEventsCount > riskEvents.length
                ? `All HIGH & MEDIUM across 0.0s–${effectiveDuration.toFixed(1)}s • ${riskEvents.length.toLocaleString()} / ${totalEventsCount.toLocaleString()} loaded`
                : `${riskEvents.length.toLocaleString()} conflict ${riskEvents.length === 1 ? 'marker' : 'markers'} • Click any marker to seek`}
            </span>
          </div>

          <div
            ref={timelineRef}
            onClick={handleTimelineTrackClick}
            onKeyDown={handleTimelineKeyDown}
            role="slider"
            aria-label="Interactive risk timeline scrubber"
            aria-valuemin={0}
            aria-valuemax={effectiveDuration}
            aria-valuenow={Number(currentTime.toFixed(1))}
            tabIndex={0}
            style={{
              position: 'relative',
              width: '100%',
              height: '28px',
              backgroundColor: 'var(--bg-inset)',
              border: '1px solid var(--border-hairline)',
              borderRadius: '8px',
              cursor: 'pointer',
              overflow: 'visible',
            }}
          >
            {/* Elapsed Forest Fill */}
            <div
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                bottom: 0,
                width: `${playheadPct}%`,
                backgroundColor: 'rgba(31, 78, 61, 0.14)',
                borderRadius: playheadPct >= 99 ? '7px' : '7px 0 0 7px',
                pointerEvents: 'none',
              }}
            />

            {/* Severity Markers */}
            {riskEvents.map((ev) => {
              const markerLeftPct = Math.min(98.5, Math.max(1.5, (ev.start_time / effectiveDuration) * 100));
              const isSelected = selectedEvent?.id === ev.id;
              const markerColor = getRiskColor(ev.risk_level);
              return (
                <button
                  key={ev.id}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleEventClick(ev);
                  }}
                  title={`Event #${ev.event_id} • ${ev.start_time.toFixed(1)}s • ${ev.risk_level}`}
                  aria-label={`Seek to Event #${ev.event_id} at ${ev.start_time.toFixed(1)}s`}
                  style={{
                    position: 'absolute',
                    left: `${markerLeftPct}%`,
                    top: '4px',
                    bottom: '4px',
                    width: isSelected ? '7px' : '5px',
                    transform: 'translateX(-50%)',
                    backgroundColor: markerColor,
                    border: isSelected ? '1.5px solid #1A211E' : 'none',
                    borderRadius: '3px',
                    cursor: 'pointer',
                    zIndex: ev.risk_level === 'HIGH' ? 4 : 3,
                    padding: 0,
                  }}
                />
              );
            })}

            {/* Forest-Green Playhead (clamped inside track bounds) */}
            <div
              style={{
                position: 'absolute',
                left: `clamp(4px, ${playheadPct}%, calc(100% - 4px))`,
                top: '-3px',
                bottom: '-3px',
                width: '3px',
                transform: 'translateX(-50%)',
                backgroundColor: 'var(--accent-forest)',
                borderRadius: '9999px',
                pointerEvents: 'none',
                zIndex: 5,
                boxShadow: '0 0 0 2px #FCFBF7',
              }}
            />
          </div>

          <div className="tabular-nums" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.7rem', color: 'var(--text-muted)' }}>
            <span>0.0s</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <span style={{ width: '8px', height: '8px', borderRadius: '2px', backgroundColor: '#C94038', display: 'inline-block' }} />
                High
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <span style={{ width: '8px', height: '8px', borderRadius: '2px', backgroundColor: '#D97706', display: 'inline-block' }} />
                Medium
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <span style={{ width: '8px', height: '8px', borderRadius: '2px', backgroundColor: '#1E7350', display: 'inline-block' }} />
                Low
              </span>
            </div>
            <span>{effectiveDuration.toFixed(1)}s</span>
          </div>
        </div>
      </div>

      {/* Right Panel (~35%): Live Conflict Events Inspector */}
      <div className="surface-card" style={{ padding: '18px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
        {/* Panel Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <div
              style={{
                width: '28px',
                height: '28px',
                borderRadius: '8px',
                backgroundColor: 'var(--accent-forest-soft)',
                border: '1px solid #C6DDD2',
                color: 'var(--accent-forest)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <AlertTriangle style={{ width: '15px', height: '15px' }} />
            </div>
            <h3 className="brand-font" style={{ fontSize: '1.02rem', fontWeight: 700, color: 'var(--text-ink)', margin: 0 }}>
              Live Conflict Inspector
            </h3>
          </div>

          <span className="pill-neutral tabular-nums" style={{ fontSize: '0.72rem' }}>
            {riskEvents.length.toLocaleString()} {riskEvents.length === 1 ? 'event' : 'events'}
          </span>
        </div>

        {/* Video Telemetry Strip */}
        <div className="forensic-summary-strip">
          <div className="forensic-inset-tile">
            <span style={{ fontSize: '0.64rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)', display: 'block' }}>
              HIGH Count
            </span>
            <span className="tabular-nums" style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--risk-high)' }}>
              {summaryStats.highCount.toLocaleString()}
            </span>
          </div>

          <div className="forensic-inset-tile">
            <span style={{ fontSize: '0.64rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)', display: 'block' }}>
              Lowest TTC
            </span>
            <span
              className="tabular-nums"
              style={{
                fontSize: '1.15rem',
                fontWeight: 800,
                color: summaryStats.lowestTtc !== null && summaryStats.lowestTtc < 2 ? 'var(--risk-high)' : 'var(--text-ink)',
              }}
            >
              {summaryStats.lowestTtc !== null ? `${summaryStats.lowestTtc.toFixed(2)}s` : 'N/A'}
            </span>
          </div>

          <div className="forensic-inset-tile">
            <span style={{ fontSize: '0.64rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)', display: 'block' }}>
              Peak Score
            </span>
            <span className="tabular-nums" style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--text-ink)' }}>
              {summaryStats.peakScore.toFixed(3)}
            </span>
          </div>
        </div>

        {/* Severity Filter Tabs */}
        <div className="jobs-filter-bar" role="tablist" aria-label="Filter video conflicts by severity" style={{ width: '100%', justifyContent: 'space-between' }}>
          {(
            [
              { key: 'ALL', label: 'All', count: countsByLevel.ALL },
              { key: 'HIGH', label: 'High', count: countsByLevel.HIGH },
              { key: 'MEDIUM', label: 'Med', count: countsByLevel.MEDIUM },
              { key: 'LOW', label: 'Low', count: countsByLevel.LOW },
            ] as const
          ).map((tab) => {
            const active = severityFilter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSeverityFilter(tab.key)}
                className={`jobs-filter-tab${active ? ' active' : ''}`}
                style={{ padding: '5px 8px', fontSize: '0.75rem', flex: 1, justifyContent: 'center' }}
              >
                <span>{tab.label}</span>
                <span className="tabular-nums" style={{ fontSize: '0.68rem', opacity: 0.8 }}>
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Playhead-Synced Event Feed */}
        {riskEvents.length === 0 ? (
          <div
            style={{
              backgroundColor: 'var(--bg-canvas)',
              border: '1px solid var(--border-hairline)',
              borderRadius: '10px',
              padding: '32px 16px',
              textAlign: 'center',
              color: 'var(--text-secondary)',
              fontSize: '0.83rem',
            }}
          >
            <CheckCircle2 style={{ width: '28px', height: '28px', color: 'var(--risk-low)', margin: '0 auto 8px' }} />
            No risk events recorded for this video yet.
          </div>
        ) : filteredEvents.length === 0 ? (
          <div
            style={{
              backgroundColor: 'var(--bg-canvas)',
              border: '1px solid var(--border-hairline)',
              borderRadius: '10px',
              padding: '28px 16px',
              textAlign: 'center',
              color: 'var(--text-secondary)',
              fontSize: '0.82rem',
            }}
          >
            No {severityFilter} events in this video.
          </div>
        ) : (
          <div className="forensic-event-feed" aria-label="Playhead-synced conflict events">
            {filteredEvents.map((ev) => {
              const isLive =
                currentTime >= ev.start_time &&
                currentTime <= Math.max(ev.end_time, ev.start_time + 0.1);
              const isSelected = selectedEvent?.id === ev.id;
              const scorePct = Math.min(100, Math.max(0, (ev.risk_score ?? 0) * 100));
              const barColor = getRiskColor(ev.risk_level);

              return (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => handleEventClick(ev)}
                  className={`forensic-event-card${isLive ? ' live' : ''}${isSelected ? ' selected' : ''}`}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', width: '100%' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span className="tabular-nums" style={{ fontWeight: 700, fontSize: '0.84rem', color: 'var(--text-ink)' }}>
                        Event #{ev.event_id}
                      </span>
                      {isLive && (
                        <span className="pill-warm" style={{ padding: '1px 7px', fontSize: '0.64rem' }}>
                          LIVE
                        </span>
                      )}
                    </div>
                    <span className={getRiskBadgeClass(ev.risk_level)} style={{ fontSize: '0.66rem', padding: '2px 7px' }}>
                      {ev.risk_level}
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', fontSize: '0.75rem', width: '100%' }}>
                    <span className="tabular-nums" style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>
                      {ev.vehicles && ev.vehicles.length > 0
                        ? ev.vehicles.map((v) => `V#${v}`).join(' ↔ ')
                        : 'Vehicle Pair'}
                    </span>
                    <span className="tabular-nums" style={{ color: 'var(--text-muted)' }}>
                      {ev.start_time.toFixed(1)}s – {ev.end_time.toFixed(1)}s
                    </span>
                  </div>

                  <div className="tabular-nums" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', fontSize: '0.74rem', width: '100%' }}>
                    <span style={{ color: typeof ev.ttc === 'number' && ev.ttc < 2 ? 'var(--risk-high)' : 'var(--text-secondary)', fontWeight: 600 }}>
                      TTC {typeof ev.ttc === 'number' ? `${ev.ttc.toFixed(2)}s` : '—'}
                    </span>
                    <span style={{ color: 'var(--text-muted)' }}>
                      Dist {typeof ev.minimum_distance === 'number' ? `${ev.minimum_distance.toFixed(1)} px` : '—'}
                    </span>
                    <span style={{ fontWeight: 800, color: 'var(--text-ink)' }}>
                      {(ev.risk_score ?? 0).toFixed(3)}
                    </span>
                  </div>

                  {/* Risk Score Bar */}
                  <div
                    style={{
                      width: '100%',
                      height: '5px',
                      borderRadius: '9999px',
                      backgroundColor: 'var(--bg-inset)',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        width: `${scorePct}%`,
                        height: '100%',
                        backgroundColor: barColor,
                        borderRadius: '9999px',
                      }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
