import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import api, { resolveMediaUrl } from '../api/client';
import { useAuth } from '../context/AuthContext';
import {
  ExternalSeekRequest,
  RecommendationItem,
  RiskEventItem,
  VideoPlayerOverlay,
  formatRecommendationCategory,
  getPriorityAccentColor,
  getPriorityBadgeClass,
  resolveRecommendationTarget,
} from '../components/VideoPlayerOverlay';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Crosshair,
  FileText,
  Lightbulb,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';

interface VideoDetail {
  id: number;
  filename: string;
  file?: string | null;
  processed_video?: string | null;
  processed_video_url?: string | null;
  video_available?: boolean;
  duration?: number;
  fps?: number;
  resolution?: string;
  total_frames?: number;
  status?: string;
  created_at?: string;
  processing_job_id?: number | null;
}

interface RiskSummaryData {
  video_id: number;
  overall_risk_score: number;
  overall_risk_level: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  risk_distribution: {
    high: number;
    medium: number;
    low: number;
    total: number;
  };
  critical_metrics: {
    minimum_ttc: number | null;
    minimum_distance: number | null;
    maximum_closing_speed: number | null;
  };
  dominant_risk_patterns: string[];
  recommendation_count?: number;
}

type RecPriorityFilter = 'ALL' | 'HIGH_CRITICAL' | 'MEDIUM' | 'LOW';

const getStatusBadgeClass = (status?: string): string => {
  const u = (status || '').toUpperCase();
  if (u === 'COMPLETED') return 'badge-low';
  if (u === 'FAILED' || u === 'CANCELLED') return 'badge-high';
  if (u === 'PROCESSING' || u === 'QUEUED') return 'pill-warm';
  return 'pill-neutral';
};

const normalizeMediaPath = (url?: string | null): string => {
  if (!url) return '';
  try {
    return new URL(url, window.location.origin).pathname;
  } catch {
    return url;
  }
};

const formatDateShort = (iso?: string): string => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const VideoWorkspaceSkeleton: React.FC = () => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '16px', flexWrap: 'wrap' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <div className="skeleton" style={{ width: '210px', height: '16px' }} />
        <div className="skeleton" style={{ width: '320px', height: '28px' }} />
      </div>
      <div style={{ display: 'flex', gap: '10px' }}>
        <div className="skeleton" style={{ width: '130px', height: '36px' }} />
        <div className="skeleton" style={{ width: '130px', height: '36px' }} />
      </div>
    </div>

    <div className="ai-usp-hero">
      <div className="skeleton" style={{ width: '340px', height: '24px' }} />
      <div className="skeleton" style={{ width: '100%', height: '38px' }} />
      <div className="ai-recs-grid">
        <div className="skeleton" style={{ width: '100%', height: '210px' }} />
        <div className="skeleton" style={{ width: '100%', height: '210px' }} />
      </div>
    </div>

    <div className="forensic-split-grid">
      <div className="surface-card" style={{ padding: '18px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <div className="skeleton" style={{ width: '100%', height: '360px' }} />
        <div className="skeleton" style={{ width: '100%', height: '48px' }} />
        <div className="skeleton" style={{ width: '100%', height: '44px' }} />
      </div>
      <div className="surface-card" style={{ padding: '18px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div className="skeleton" style={{ width: '60%', height: '22px' }} />
        <div className="skeleton" style={{ width: '100%', height: '64px' }} />
        <div className="skeleton" style={{ width: '100%', height: '340px' }} />
      </div>
    </div>
  </div>
);

export const VideoAnalysisPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const playerSectionRef = useRef<HTMLDivElement>(null);

  const [video, setVideo] = useState<VideoDetail | null>(null);
  const [riskSummary, setRiskSummary] = useState<RiskSummaryData | null>(null);
  const [riskEvents, setRiskEvents] = useState<RiskEventItem[]>([]);
  const [recommendations, setRecommendations] = useState<RecommendationItem[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [totalApiEvents, setTotalApiEvents] = useState<number | null>(null);
  const [showEvidenceTable, setShowEvidenceTable] = useState(false);
  const [recFilter, setRecFilter] = useState<RecPriorityFilter>('ALL');
  const [externalSeekRequest, setExternalSeekRequest] = useState<ExternalSeekRequest | null>(null);

  const canAccessJobs = user?.role === 'TRAFFIC_OPERATOR' || user?.role === 'ADMINISTRATOR';
  const rawTimestampParam = searchParams.get('t');
  const parsedSeekTime = rawTimestampParam !== null ? parseFloat(rawTimestampParam) : NaN;
  const initialSeekTime = Number.isFinite(parsedSeekTime) && parsedSeekTime >= 0 ? parsedSeekTime : null;

  const fetchWorkspaceData = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);

    try {
      const videoRes = await api.get(`/videos/${id}/`);
      setVideo(videoRes.data);

      const fetchEventsByLevel = async (
        level: 'HIGH' | 'MEDIUM' | 'LOW',
        maxPages: number
      ): Promise<{ items: RiskEventItem[]; count: number | null }> => {
        const items: RiskEventItem[] = [];
        let page = 1;
        let totalCount: number | null = null;
        while (page <= maxPages) {
          const res = await api.get(`/videos/${id}/risk-events/`, {
            params: { level, page },
          });
          if (totalCount === null && typeof res.data?.count === 'number') {
            totalCount = res.data.count;
          }
          const raw = res.data?.results ?? res.data;
          const batch: RiskEventItem[] = Array.isArray(raw) ? raw : [];
          items.push(...batch);
          if (!res.data?.next || batch.length === 0) break;
          page += 1;
        }
        return { items, count: totalCount };
      };

      const fetchBalancedRiskEvents = async (): Promise<{
        merged: RiskEventItem[];
        totalCount: number | null;
      }> => {
        // Fetch all HIGH & MEDIUM across the full video duration, plus a bounded sample of LOW events
        const [highRes, medRes, lowRes] = await Promise.all([
          fetchEventsByLevel('HIGH', 25),
          fetchEventsByLevel('MEDIUM', 20),
          fetchEventsByLevel('LOW', 6),
        ]);

        const byId = new Map<number, RiskEventItem>();
        [...highRes.items, ...medRes.items, ...lowRes.items].forEach((ev) => {
          byId.set(ev.id, ev);
        });

        const merged = Array.from(byId.values()).sort(
          (a, b) => (a.start_time - b.start_time) || ((a.event_id ?? a.id) - (b.event_id ?? b.id))
        );

        const levelCountSum =
          highRes.count !== null && medRes.count !== null && lowRes.count !== null
            ? highRes.count + medRes.count + lowRes.count
            : null;

        return { merged, totalCount: levelCountSum };
      };

      const [sumRes, eventsRes, recRes] = await Promise.allSettled([
        api.get(`/videos/${id}/risk-summary/`),
        fetchBalancedRiskEvents(),
        api.get(`/videos/${id}/recommendations/`),
      ]);

      const summaryObj: RiskSummaryData | null = sumRes.status === 'fulfilled' ? sumRes.value.data : null;
      setRiskSummary(summaryObj);

      if (eventsRes.status === 'fulfilled') {
        setRiskEvents(eventsRes.value.merged);
        setTotalApiEvents(
          summaryObj?.risk_distribution?.total ?? eventsRes.value.totalCount ?? eventsRes.value.merged.length
        );
      } else {
        setRiskEvents([]);
        setTotalApiEvents(summaryObj?.risk_distribution?.total ?? 0);
      }

      if (recRes.status === 'fulfilled') {
        const rawRecs = recRes.value.data?.results ?? recRes.value.data;
        setRecommendations(Array.isArray(rawRecs) ? rawRecs : []);
      } else {
        setRecommendations([]);
      }
    } catch (err: any) {
      const msg =
        err?.response?.data?.detail ||
        err?.response?.data?.message ||
        'Unable to load video analysis workspace. Check permissions or video ID.';
      setError(msg);
      setVideo(null);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchWorkspaceData();
  }, [fetchWorkspaceData]);

  const clipTelemetry = useMemo(() => {
    let highCount = 0;
    let lowestTtc: number | null = riskSummary?.critical_metrics?.minimum_ttc ?? null;
    let maxClosingSpeed: number | null = riskSummary?.critical_metrics?.maximum_closing_speed ?? null;
    let peakScore = 0;

    for (const ev of riskEvents) {
      if ((ev.risk_level || '').toUpperCase() === 'HIGH') highCount += 1;
      if (typeof ev.ttc === 'number' && ev.ttc > 0) {
        lowestTtc = lowestTtc === null ? ev.ttc : Math.min(lowestTtc, ev.ttc);
      }
      if (typeof ev.closing_speed === 'number' && ev.closing_speed > 0) {
        maxClosingSpeed = maxClosingSpeed === null ? ev.closing_speed : Math.max(maxClosingSpeed, ev.closing_speed);
      }
      if (typeof ev.risk_score === 'number') {
        peakScore = Math.max(peakScore, ev.risk_score);
      }
    }

    return {
      highCount: riskSummary?.risk_distribution?.high ?? highCount,
      lowestTtc,
      maxClosingSpeed,
      peakScore,
    };
  }, [riskEvents, riskSummary]);

  const recCounts = useMemo(() => {
    let HIGH_CRITICAL = 0;
    let MEDIUM = 0;
    let LOW = 0;
    let TELEMETRY_ENGINE = 0;
    for (const rec of recommendations) {
      const p = (rec.priority || 'MEDIUM').toUpperCase();
      if (p === 'CRITICAL' || p === 'HIGH') HIGH_CRITICAL += 1;
      else if (p === 'MEDIUM') MEDIUM += 1;
      else LOW += 1;
      if (rec.source === 'TELEMETRY_ENGINE' || rec.source === 'AI_ENHANCED') TELEMETRY_ENGINE += 1;
    }
    return { ALL: recommendations.length, HIGH_CRITICAL, MEDIUM, LOW, TELEMETRY_ENGINE };
  }, [recommendations]);

  const filteredRecommendations = useMemo(() => {
    if (recFilter === 'ALL') return recommendations;
    if (recFilter === 'HIGH_CRITICAL') {
      return recommendations.filter((r) => r.priority === 'CRITICAL' || r.priority === 'HIGH');
    }
    return recommendations.filter((r) => r.priority === recFilter);
  }, [recommendations, recFilter]);

  const handleJumpToRecommendation = (rec: RecommendationItem) => {
    const target = resolveRecommendationTarget(rec, riskEvents);
    if (!target) return;
    setExternalSeekRequest({
      time: target.time,
      event: target.event,
      nonce: Date.now(),
    });
    playerSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  if (loading) {
    return <VideoWorkspaceSkeleton />;
  }

  if (error || !video) {
    return (
      <div className="surface-card" style={{ padding: '36px 24px', display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: '12px' }}>
        <div
          style={{
            width: '44px',
            height: '44px',
            borderRadius: '12px',
            backgroundColor: 'var(--risk-high-bg)',
            border: '1px solid var(--risk-high-border)',
            color: 'var(--risk-high)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <AlertTriangle style={{ width: '22px', height: '22px' }} />
        </div>
        <h2 className="brand-font" style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--text-ink)' }}>
          {error || 'Video not found'}
        </h2>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', justifyContent: 'center', marginTop: '4px' }}>
          <button type="button" onClick={fetchWorkspaceData} className="btn-secondary">
            <RefreshCw style={{ width: '15px', height: '15px' }} />
            <span>Retry</span>
          </button>
          <button
            type="button"
            onClick={() => navigate(canAccessJobs ? '/jobs' : '/risk-events')}
            className="btn-primary"
          >
            <ArrowLeft style={{ width: '15px', height: '15px' }} />
            <span>{canAccessJobs ? 'Back to Jobs' : 'Back to Risk Events'}</span>
          </button>
        </div>
      </div>
    );
  }

  // Preserve exact H.264 processed_video fallback logic & distinguish annotated vs raw URLs
  const rawVideoUrl: string | null = resolveMediaUrl(video.file || null);
  const resolvedProcessedVideo = resolveMediaUrl(video.processed_video || null);
  const resolvedProcessedUrl = resolveMediaUrl(video.processed_video_url || null);
  const processedCandidate: string | null =
    resolvedProcessedVideo ||
    (resolvedProcessedUrl &&
    normalizeMediaPath(resolvedProcessedUrl) !== normalizeMediaPath(rawVideoUrl)
      ? resolvedProcessedUrl
      : null);
  const primaryVideoUrl: string | null =
    processedCandidate || resolvedProcessedUrl || rawVideoUrl || null;
  const totalEventsCount = riskSummary?.risk_distribution?.total ?? totalApiEvents ?? riskEvents.length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', minWidth: 0 }}>
      {/* 1. Command Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-end',
          justifyContent: 'space-between',
          gap: '16px',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            <Link
              to={canAccessJobs ? '/jobs' : '/risk-events'}
              className="btn-ghost"
              style={{ padding: '4px 8px', fontSize: '0.78rem' }}
            >
              <ArrowLeft style={{ width: '14px', height: '14px' }} />
              <span>{canAccessJobs ? 'Back to Jobs' : 'Risk Events'}</span>
            </Link>
            {canAccessJobs && (
              <Link
                to="/risk-events"
                className="btn-ghost"
                style={{ padding: '4px 8px', fontSize: '0.78rem', color: 'var(--text-secondary)' }}
              >
                <span>&larr; Risk Events</span>
              </Link>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <h2
              className="brand-font"
              style={{
                fontSize: '1.6rem',
                fontWeight: 800,
                letterSpacing: '-0.025em',
                color: 'var(--text-ink)',
                lineHeight: 1.15,
                wordBreak: 'break-word',
              }}
            >
              {video.filename}
            </h2>
            <span className="pill-neutral tabular-nums">Video #{video.id}</span>
            {video.status && <span className={getStatusBadgeClass(video.status)}>{video.status}</span>}
            {recommendations.length > 0 && (
              <span className="pill-warm tabular-nums">
                <Sparkles style={{ width: '12px', height: '12px', color: '#D97706' }} />
                {recommendations.length} AI {recommendations.length === 1 ? 'Suggestion' : 'Suggestions'}
              </span>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <Link to="/reports" className="btn-secondary" style={{ textDecoration: 'none' }}>
            <FileText style={{ width: '15px', height: '15px', color: 'var(--accent-forest)' }} />
            <span>Export Dossier</span>
          </Link>
          <Link to="/risk-events" className="btn-secondary" style={{ textDecoration: 'none' }}>
            <AlertTriangle style={{ width: '15px', height: '15px', color: 'var(--risk-medium)' }} />
            <span>View All Risks</span>
          </Link>
        </div>
      </div>

      {/* 2. Single Primary Hero USP Section: AI Safety Engineering Suggestions */}
      <section aria-label="AI Safety Engineering Suggestions" className="ai-usp-hero">
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '16px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', minWidth: 0 }}>
            <div
              style={{
                width: '42px',
                height: '42px',
                borderRadius: '11px',
                backgroundColor: '#FEF3E2',
                border: '1px solid #F3D1A5',
                color: '#B45309',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Sparkles style={{ width: '21px', height: '21px', color: '#D97706' }} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <h3 className="brand-font" style={{ fontSize: '1.22rem', fontWeight: 800, color: 'var(--text-ink)', margin: 0 }}>
                  AI Safety Engineering Suggestions
                </h3>
                <span className="pill-warm" style={{ fontSize: '0.7rem', fontWeight: 800 }}>
                  <Sparkles style={{ width: '11px', height: '11px', color: '#D97706' }} />
                  {recCounts.TELEMETRY_ENGINE > 0 ? 'TELEMETRY_ENGINE • CORE USP' : 'RULE_ENGINE • CORE USP'}
                </span>
                <span className="pill-forest tabular-nums" style={{ fontSize: '0.72rem', fontWeight: 700 }}>
                  {recommendations.length} {recommendations.length === 1 ? 'Intervention' : 'Interventions'}
                </span>
              </div>
              <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginTop: '4px', marginBottom: 0 }}>
                Telemetry-grounded traffic engineering, speed management, signage, and calibration actions derived from detected conflict patterns
              </p>
            </div>
          </div>

          {recommendations.length > 0 && (
            <div className="jobs-filter-bar" role="tablist" aria-label="Filter suggestions by priority">
              {(
                [
                  { id: 'ALL', label: 'All', count: recCounts.ALL },
                  { id: 'HIGH_CRITICAL', label: 'Critical / High', count: recCounts.HIGH_CRITICAL },
                  { id: 'MEDIUM', label: 'Medium', count: recCounts.MEDIUM },
                  { id: 'LOW', label: 'Low', count: recCounts.LOW },
                ] as const
              ).map((tab) => {
                const active = recFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setRecFilter(tab.id)}
                    className={`jobs-filter-tab${active ? ' active' : ''}`}
                    style={{ padding: '5px 10px', fontSize: '0.76rem' }}
                  >
                    <span>{tab.label}</span>
                    <span className="tabular-nums" style={{ fontSize: '0.7rem', opacity: 0.8 }}>
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Real Clip Telemetry Anchor Strip */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            flexWrap: 'wrap',
            padding: '10px 14px',
            backgroundColor: 'rgba(255, 255, 255, 0.78)',
            border: '1px solid var(--border-hairline)',
            borderRadius: '10px',
            fontSize: '0.78rem',
          }}
        >
          <span style={{ fontWeight: 700, color: 'var(--text-ink)', textTransform: 'uppercase', letterSpacing: '0.04em', fontSize: '0.7rem' }}>
            Clip Evidence Basis:
          </span>
          <span className="pill-neutral tabular-nums">
            <strong style={{ color: 'var(--risk-high)' }}>{clipTelemetry.highCount.toLocaleString()}</strong> HIGH conflicts
          </span>
          <span className="pill-neutral tabular-nums">
            Lowest TTC:{' '}
            <strong style={{ color: clipTelemetry.lowestTtc !== null && clipTelemetry.lowestTtc < 2 ? 'var(--risk-high)' : 'var(--text-ink)' }}>
              {clipTelemetry.lowestTtc !== null ? `${clipTelemetry.lowestTtc.toFixed(2)}s` : 'N/A'}
            </strong>
          </span>
          <span className="pill-neutral tabular-nums">
            Peak Score: <strong style={{ color: 'var(--text-ink)' }}>{clipTelemetry.peakScore.toFixed(3)}</strong>
          </span>
          {clipTelemetry.maxClosingSpeed !== null && (
            <span className="pill-neutral tabular-nums">
              Max Closing Speed: <strong style={{ color: 'var(--text-ink)' }}>{clipTelemetry.maxClosingSpeed.toFixed(1)} px/s</strong>
            </span>
          )}
          {riskSummary?.overall_risk_level && (
            <span className={getPriorityBadgeClass(riskSummary.overall_risk_level)} style={{ fontSize: '0.68rem' }}>
              Clip Risk: {riskSummary.overall_risk_level}
            </span>
          )}
        </div>

        {/* Structured AI Recommendation Cards Grid */}
        {recommendations.length === 0 ? (
          <div
            style={{
              backgroundColor: 'var(--bg-elevated)',
              border: '1px solid var(--border-hairline)',
              borderRadius: '12px',
              padding: '28px 20px',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <Lightbulb style={{ width: '28px', height: '28px', color: '#D97706' }} />
            <div style={{ fontWeight: 700, fontSize: '0.96rem', color: 'var(--text-ink)' }}>
              No Engineering Interventions Flagged Yet
            </div>
            <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', maxWidth: '520px', margin: 0 }}>
              Once the hybrid risk and recommendation engine completes analysis for this clip, prioritized corrective suggestions will appear here with telemetry evidence and timestamp links.
            </p>
          </div>
        ) : filteredRecommendations.length === 0 ? (
          <div
            style={{
              backgroundColor: 'var(--bg-elevated)',
              border: '1px solid var(--border-hairline)',
              borderRadius: '12px',
              padding: '24px 18px',
              textAlign: 'center',
              color: 'var(--text-secondary)',
              fontSize: '0.84rem',
            }}
          >
            No recommendations match the selected priority filter.
          </div>
        ) : (
          <div className={filteredRecommendations.length === 1 ? 'ai-recs-grid-single' : 'ai-recs-grid'}>
            {filteredRecommendations.map((rec, recIdx) => {
              const accentColor = getPriorityAccentColor(rec.priority);
              const isTelemetryEngine = rec.source === 'TELEMETRY_ENGINE' || rec.source === 'AI_ENHANCED';
              const displaySource = isTelemetryEngine ? 'TELEMETRY_ENGINE' : rec.source;
              const target = resolveRecommendationTarget(rec, riskEvents);
              const evidenceList = Array.isArray(rec.evidence) ? rec.evidence.filter(Boolean) : [];
              const hasSpatialZone = Boolean(rec.zone_id && /^Zone [A-D]$/i.test(rec.zone_id));
              const telemetryContextLabel =
                target?.event && typeof target.event.ttc === 'number'
                  ? `TTC ${target.event.ttc.toFixed(2)}s`
                  : target?.event && typeof target.event.closing_speed === 'number'
                  ? `Closing ${target.event.closing_speed.toFixed(1)} px/s`
                  : clipTelemetry.lowestTtc !== null
                  ? `Lowest TTC ${clipTelemetry.lowestTtc.toFixed(2)}s`
                  : clipTelemetry.maxClosingSpeed !== null
                  ? `Max Closing ${clipTelemetry.maxClosingSpeed.toFixed(1)} px/s`
                  : null;
              const isOddLastCard =
                filteredRecommendations.length > 1 &&
                filteredRecommendations.length % 2 === 1 &&
                recIdx === filteredRecommendations.length - 1;
              const isWideCard = filteredRecommendations.length === 1 || isOddLastCard;

              return (
                <article
                  key={rec.id}
                  className="ai-rec-card"
                  style={{
                    borderLeft: `4px solid ${accentColor}`,
                    ...(isOddLastCard ? { gridColumn: '1 / -1' } : {}),
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    {/* Card Header Badges */}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span className={getPriorityBadgeClass(rec.priority)}>
                          {rec.priority}
                        </span>
                        <span className="pill-neutral" style={{ fontSize: '0.7rem' }}>
                          {formatRecommendationCategory(rec.category)}
                        </span>
                        {hasSpatialZone ? (
                          <span className="pill-neutral" style={{ fontSize: '0.7rem' }}>
                            <MapPin style={{ width: '11px', height: '11px', color: 'var(--accent-forest)' }} />
                            {rec.zone_id}
                          </span>
                        ) : telemetryContextLabel ? (
                          <span className="pill-neutral tabular-nums" style={{ fontSize: '0.7rem' }}>
                            <Crosshair style={{ width: '11px', height: '11px', color: 'var(--accent-forest)' }} />
                            {telemetryContextLabel}
                          </span>
                        ) : null}
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span className={isTelemetryEngine ? 'pill-warm' : 'pill-forest'} style={{ fontSize: '0.68rem', fontWeight: 700 }}>
                          {isTelemetryEngine && <Sparkles style={{ width: '11px', height: '11px', color: '#D97706' }} />}
                          {displaySource}
                        </span>
                        <span className="pill-neutral" style={{ fontSize: '0.67rem' }}>
                          <ShieldCheck style={{ width: '11px', height: '11px', color: 'var(--accent-forest)' }} />
                          {rec.confidence}
                        </span>
                      </div>
                    </div>

                    {/* Title & Summary */}
                    <div>
                      <h4 className="brand-font" style={{ fontSize: '1.05rem', fontWeight: 800, color: 'var(--text-ink)', margin: 0, lineHeight: 1.25 }}>
                        {rec.title}
                      </h4>
                      <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.5, marginTop: '4px', marginBottom: 0 }}>
                        {rec.summary}
                      </p>
                    </div>

                    {/* Evidence & Recommended Action (side-by-side when spanning full width) */}
                    <div
                      className={isWideCard ? 'ai-rec-body-split' : undefined}
                      style={!isWideCard ? { display: 'flex', flexDirection: 'column', gap: '10px' } : undefined}
                    >
                      {/* Why It Matters / Telemetry Evidence */}
                      <div className="ai-rec-evidence-box">
                        <div style={{ fontSize: '0.7rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#9A4D09' }}>
                          Why It Matters &bull; Telemetry Evidence
                        </div>
                        {evidenceList.length > 0 ? (
                          <ul style={{ margin: 0, paddingLeft: '16px', display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.8rem', color: 'var(--text-ink)', lineHeight: 1.45 }}>
                            {evidenceList.map((item, idx) => (
                              <li key={idx}>{item}</li>
                            ))}
                          </ul>
                        ) : (
                          <div className="tabular-nums" style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                            Backed by {clipTelemetry.highCount} HIGH conflicts, peak score {clipTelemetry.peakScore.toFixed(3)}
                            {clipTelemetry.lowestTtc !== null ? `, and lowest TTC ${clipTelemetry.lowestTtc.toFixed(2)}s` : ''}.
                          </div>
                        )}
                      </div>

                      {/* Recommended Action */}
                      <div className="ai-rec-action-box">
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.7rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--accent-forest)' }}>
                          <Wrench style={{ width: '12px', height: '12px' }} />
                          <span>Recommended Action</span>
                        </div>
                        <p style={{ fontSize: '0.83rem', fontWeight: 600, color: 'var(--text-ink)', lineHeight: 1.45, margin: 0 }}>
                          {rec.recommended_action}
                        </p>
                        {rec.limitations && (
                          <p style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', lineHeight: 1.4, margin: '4px 0 0' }}>
                            <strong>Calibration Note:</strong> {rec.limitations}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Interactive Footer */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap', paddingTop: '8px', borderTop: '1px solid var(--border-hairline)' }}>
                    <span className="tabular-nums" style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                      Recommendation #{rec.id}
                      {target?.event ? ` • Linked Peak TTC ${typeof target.event.ttc === 'number' ? `${target.event.ttc.toFixed(2)}s` : 'N/A'}` : ''}
                    </span>

                    {target && (
                      <button
                        type="button"
                        onClick={() => handleJumpToRecommendation(rec)}
                        className="btn-primary"
                        style={{ padding: '7px 14px', fontSize: '0.79rem' }}
                      >
                        <Crosshair style={{ width: '14px', height: '14px' }} />
                        <span>{target.label}</span>
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. 2-Column Tracking Video & Live Conflict Events Inspector */}
      <div ref={playerSectionRef}>
        <VideoPlayerOverlay
          videoUrl={primaryVideoUrl}
          rawVideoUrl={rawVideoUrl}
          duration={video.duration && video.duration > 0 ? video.duration : 10.0}
          riskEvents={riskEvents}
          totalEventsCount={totalEventsCount}
          initialTime={initialSeekTime}
          externalSeekRequest={externalSeekRequest}
        />
      </div>

      {/* 4. Bottom Video Metadata & Pipeline Strip (real API fields only) */}
      <section aria-label="Video Metadata and Pipeline Summary" className="surface-card" style={{ padding: '16px 18px' }}>
        <div className="forensic-metadata-grid">
          <div className="forensic-inset-tile">
            <span style={{ fontSize: '0.67rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)', display: 'block' }}>
              Total Events
            </span>
            <span className="tabular-nums" style={{ fontSize: '0.96rem', fontWeight: 700, color: 'var(--text-ink)' }}>
              {totalEventsCount.toLocaleString()}
            </span>
          </div>

          {typeof video.duration === 'number' && video.duration > 0 && (
            <div className="forensic-inset-tile">
              <span style={{ fontSize: '0.67rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)', display: 'block' }}>
                Duration
              </span>
              <span className="tabular-nums" style={{ fontSize: '0.96rem', fontWeight: 700, color: 'var(--text-ink)' }}>
                {video.duration.toFixed(2)}s
              </span>
            </div>
          )}

          {((typeof video.fps === 'number' && video.fps > 0) ||
            (typeof video.total_frames === 'number' && video.total_frames > 0)) && (
            <div className="forensic-inset-tile">
              <span style={{ fontSize: '0.67rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)', display: 'block' }}>
                FPS / Frames
              </span>
              <span className="tabular-nums" style={{ fontSize: '0.96rem', fontWeight: 700, color: 'var(--text-ink)' }}>
                {video.fps ? `${video.fps} FPS` : '—'}
                {video.total_frames ? ` • ${video.total_frames.toLocaleString()}f` : ''}
              </span>
            </div>
          )}

          {video.resolution && (
            <div className="forensic-inset-tile">
              <span style={{ fontSize: '0.67rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)', display: 'block' }}>
                Resolution
              </span>
              <span className="tabular-nums" style={{ fontSize: '0.96rem', fontWeight: 700, color: 'var(--text-ink)' }}>
                {video.resolution}
              </span>
            </div>
          )}

          {video.status && (
            <div className="forensic-inset-tile">
              <span style={{ fontSize: '0.67rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)', display: 'block' }}>
                Job Status
              </span>
              <span className="tabular-nums" style={{ fontSize: '0.96rem', fontWeight: 700, color: 'var(--accent-forest)' }}>
                {video.status}
                {video.processing_job_id ? ` (Job #${video.processing_job_id})` : ''}
              </span>
            </div>
          )}

          {video.created_at && (
            <div className="forensic-inset-tile">
              <span style={{ fontSize: '0.67rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)', display: 'block' }}>
                Upload Date
              </span>
              <span className="tabular-nums" style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--text-ink)' }}>
                {formatDateShort(video.created_at)}
              </span>
            </div>
          )}
        </div>
      </section>

      {/* Collapsible Full Evidence Table */}
      <div className="surface-card" style={{ padding: '18px 20px' }}>
        <button
          type="button"
          onClick={() => setShowEvidenceTable((v) => !v)}
          style={{
            width: '100%',
            background: 'none',
            border: 'none',
            color: 'var(--text-ink)',
            fontSize: '0.95rem',
            fontWeight: 700,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <span className="brand-font" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <AlertTriangle style={{ width: '17px', height: '17px', color: 'var(--accent-forest)' }} />
            Detailed Conflict Evidence Ledger ({riskEvents.length.toLocaleString()} events)
          </span>
          {showEvidenceTable ? (
            <ChevronUp style={{ width: '18px', height: '18px', color: 'var(--text-secondary)' }} />
          ) : (
            <ChevronDown style={{ width: '18px', height: '18px', color: 'var(--text-secondary)' }} />
          )}
        </button>

        {showEvidenceTable && (
          <div style={{ marginTop: '14px', overflowX: 'auto' }}>
            {riskEvents.length === 0 ? (
              <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)', padding: '12px 0' }}>
                No conflict evidence rows recorded for this video.
              </div>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                <thead className="risk-table-head">
                  <tr>
                    <th>Event ID</th>
                    <th>Timestamp</th>
                    <th>Vehicles</th>
                    <th>Risk Level</th>
                    <th>Risk Score</th>
                    <th>TTC (s)</th>
                    <th>Closing Speed</th>
                    <th>Reasons</th>
                  </tr>
                </thead>
                <tbody>
                  {riskEvents.map((ev) => (
                    <tr key={ev.id} style={{ borderBottom: '1px solid var(--border-hairline)' }}>
                      <td className="tabular-nums" style={{ padding: '10px 14px', fontWeight: 700, color: 'var(--text-ink)' }}>
                        #{ev.event_id}
                      </td>
                      <td className="tabular-nums" style={{ padding: '10px 14px', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                        {ev.start_time.toFixed(1)}s &ndash; {ev.end_time.toFixed(1)}s
                      </td>
                      <td className="tabular-nums" style={{ padding: '10px 14px', color: 'var(--text-ink)', fontWeight: 600 }}>
                        {ev.vehicles.map((v) => `V#${v}`).join(' ↔ ')}
                      </td>
                      <td style={{ padding: '10px 14px' }}>
                        <span className={ev.risk_level === 'HIGH' ? 'badge-high' : ev.risk_level === 'MEDIUM' ? 'badge-medium' : 'badge-low'}>
                          {ev.risk_level}
                        </span>
                      </td>
                      <td className="tabular-nums" style={{ padding: '10px 14px', fontWeight: 700, color: 'var(--text-ink)' }}>
                        {ev.risk_score.toFixed(3)}
                      </td>
                      <td className="tabular-nums" style={{ padding: '10px 14px', color: 'var(--text-secondary)' }}>
                        {typeof ev.ttc === 'number' ? `${ev.ttc.toFixed(2)}s` : 'N/A'}
                      </td>
                      <td className="tabular-nums" style={{ padding: '10px 14px', color: 'var(--text-secondary)' }}>
                        {typeof ev.closing_speed === 'number' ? `${ev.closing_speed.toFixed(1)} px/s` : 'N/A'}
                      </td>
                      <td style={{ padding: '10px 14px', color: 'var(--text-secondary)' }}>
                        {Array.isArray(ev.risk_reasons) && ev.risk_reasons.length > 0 ? ev.risk_reasons.join(', ') : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
