import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Clock,
  Cpu,
  FileText,
  Gauge,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Video,
} from 'lucide-react';

interface SummaryData {
  total_videos: number;
  completed_jobs: number;
  processing_jobs: number;
  total_risk_events: number;
  risk_counts: {
    HIGH: number;
    MEDIUM: number;
    LOW: number;
  };
  averages: {
    avg_ttc: number;
    avg_minimum_distance: number;
    avg_risk_score: number;
  };
}

interface TimelineEventItem {
  id: number;
  event_id?: number;
  video?: number;
  video_filename?: string;
  frame_id?: number;
  start_time?: number;
  end_time?: number;
  ttc?: number | null;
  risk_level: 'HIGH' | 'MEDIUM' | 'LOW' | string;
  risk_score?: number;
  vehicles?: number[];
}

interface JobItem {
  id: number;
  video: number;
  video_filename?: string;
  status: string;
  current_stage?: string;
  started_at?: string | null;
  completed_at?: string | null;
  last_progress_update?: string | null;
}

const formatSyncTime = (date: Date): string =>
  date.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });

const formatEventWindow = (ev: TimelineEventItem): string => {
  if (typeof ev.start_time === 'number') {
    const end = typeof ev.end_time === 'number' ? ev.end_time : ev.start_time;
    return `${ev.start_time.toFixed(1)}s – ${end.toFixed(1)}s`;
  }
  if (typeof ev.frame_id === 'number') {
    return `Frame ${ev.frame_id}`;
  }
  return '—';
};

const formatJobTimestamp = (job: JobItem): string => {
  const raw = job.completed_at || job.last_progress_update || job.started_at;
  if (!raw) return 'Pending';
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const getRiskBadgeClass = (level: string): string => {
  const upper = (level || 'LOW').toUpperCase();
  if (upper === 'HIGH') return 'badge-high';
  if (upper === 'MEDIUM') return 'badge-medium';
  return 'badge-low';
};

const getJobStatusPillClass = (status: string): string => {
  const upper = (status || '').toUpperCase();
  if (upper === 'COMPLETED') return 'badge-low';
  if (upper === 'FAILED' || upper === 'CANCELLED') return 'badge-high';
  if (upper === 'PROCESSING' || upper === 'QUEUED') return 'pill-warm';
  return 'pill-neutral';
};

const DashboardSkeleton: React.FC = () => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '16px', flexWrap: 'wrap' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <div className="skeleton" style={{ width: '220px', height: '28px' }} />
        <div className="skeleton" style={{ width: '340px', height: '16px' }} />
      </div>
      <div style={{ display: 'flex', gap: '10px' }}>
        <div className="skeleton" style={{ width: '100px', height: '36px' }} />
        <div className="skeleton" style={{ width: '140px', height: '36px' }} />
      </div>
    </div>

    <div className="dashboard-kpi-grid">
      {[0, 1, 2, 3].map((idx) => (
        <div key={idx} className="surface-card" style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div className="skeleton" style={{ width: '55%', height: '14px' }} />
          <div className="skeleton" style={{ width: '40%', height: '32px' }} />
          <div className="skeleton" style={{ width: '75%', height: '14px' }} />
        </div>
      ))}
    </div>

    <div className="dashboard-two-col">
      {[0, 1].map((idx) => (
        <div key={idx} className="surface-card" style={{ padding: '24px', height: '280px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div className="skeleton" style={{ width: '48%', height: '20px' }} />
          <div className="skeleton" style={{ width: '100%', height: '190px' }} />
        </div>
      ))}
    </div>
  </div>
);

export const DashboardPage: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [summary, setSummary] = useState<SummaryData | null>(null);
  const [recentEvents, setRecentEvents] = useState<TimelineEventItem[]>([]);
  const [conflictFallbackNote, setConflictFallbackNote] = useState<string | null>(null);
  const [recentJobs, setRecentJobs] = useState<JobItem[]>([]);
  const [jobsRestricted, setJobsRestricted] = useState(false);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastSynced, setLastSynced] = useState<Date | null>(null);

  const canUpload = user?.role === 'TRAFFIC_OPERATOR' || user?.role === 'ADMINISTRATOR';
  const isAuthority = user?.role === 'GOVERNMENT_AUTHORITY';

  const fetchDashboardData = useCallback(async (isInitial = false) => {
    if (isInitial) {
      setLoading(true);
    } else {
      setRefreshing(true);
    }
    setError(null);

    try {
      const summaryPromise = api.get('/dashboard/summary/');
      const videosPromise = api.get('/videos/');
      const jobsPromise = isAuthority ? Promise.resolve(null) : api.get('/jobs/');

      const [summaryRes, videosRes, jobsRes] = await Promise.allSettled([
        summaryPromise,
        videosPromise,
        jobsPromise,
      ]);

      if (summaryRes.status === 'rejected') {
        throw summaryRes.reason;
      }
      setSummary(summaryRes.value.data);

      // Fetch real HIGH-risk events (with actual TTC) via /videos/<id>/risk-events/?level=HIGH
      let collectedEvents: TimelineEventItem[] = [];
      let fallbackLabel: string | null = null;

      if (videosRes.status === 'fulfilled') {
        const rawVideos = videosRes.value.data?.results ?? videosRes.value.data;
        const videoList: Array<{ id: number; filename?: string; status?: string }> = Array.isArray(rawVideos)
          ? rawVideos
          : [];
        const completedVideos = videoList.filter((v) => v.status === 'COMPLETED');
        const targetVideos = (completedVideos.length > 0 ? completedVideos : videoList).slice(0, 5);

        if (targetVideos.length > 0) {
          const highResponses = await Promise.allSettled(
            targetVideos.map((v) =>
              api.get(`/videos/${v.id}/risk-events/`, { params: { level: 'HIGH' } }).then((r) => ({
                video: v,
                data: r.data,
              }))
            )
          );

          highResponses.forEach((res) => {
            if (res.status === 'fulfilled') {
              const raw = res.value.data?.results ?? res.value.data;
              const items: TimelineEventItem[] = Array.isArray(raw) ? raw : [];
              items.forEach((item) => {
                collectedEvents.push({
                  ...item,
                  video: item.video ?? res.value.video.id,
                  video_filename: item.video_filename ?? res.value.video.filename,
                });
              });
            }
          });

          if (collectedEvents.length === 0) {
            const medResponses = await Promise.allSettled(
              targetVideos.map((v) =>
                api.get(`/videos/${v.id}/risk-events/`, { params: { level: 'MEDIUM' } }).then((r) => ({
                  video: v,
                  data: r.data,
                }))
              )
            );

            medResponses.forEach((res) => {
              if (res.status === 'fulfilled') {
                const raw = res.value.data?.results ?? res.value.data;
                const items: TimelineEventItem[] = Array.isArray(raw) ? raw : [];
                items.forEach((item) => {
                  collectedEvents.push({
                    ...item,
                    video: item.video ?? res.value.video.id,
                    video_filename: item.video_filename ?? res.value.video.filename,
                  });
                });
              }
            });

            if (collectedEvents.length > 0) {
              fallbackLabel = 'No HIGH-risk conflicts detected — showing latest MEDIUM-risk events.';
            }
          }
        }
      }

      // Fallback to /dashboard/timeline/ (filtering strictly HIGH then MEDIUM) when no owned videos exist
      if (collectedEvents.length === 0) {
        try {
          const timelineRes = await api.get('/dashboard/timeline/');
          const rawTimeline = timelineRes.data?.timeline_events ?? timelineRes.data?.results ?? timelineRes.data;
          const timelineList: TimelineEventItem[] = Array.isArray(rawTimeline) ? rawTimeline : [];
          const highTimeline = timelineList.filter((ev) => (ev.risk_level || '').toUpperCase() === 'HIGH');
          if (highTimeline.length > 0) {
            collectedEvents = highTimeline;
          } else {
            const medTimeline = timelineList.filter((ev) => (ev.risk_level || '').toUpperCase() === 'MEDIUM');
            if (medTimeline.length > 0) {
              collectedEvents = medTimeline;
              fallbackLabel = 'No HIGH-risk conflicts detected — showing latest MEDIUM-risk events.';
            }
          }
        } catch {
          // Ignore secondary timeline error and show clean empty state
        }
      }

      collectedEvents.sort((a, b) => (b.risk_score ?? 0) - (a.risk_score ?? 0));
      setRecentEvents(collectedEvents.slice(0, 5));
      setConflictFallbackNote(fallbackLabel);

      if (isAuthority) {
        setJobsRestricted(true);
        setRecentJobs([]);
      } else if (jobsRes.status === 'fulfilled' && jobsRes.value) {
        setJobsRestricted(false);
        const rawJobs = jobsRes.value.data?.results ?? jobsRes.value.data;
        const jobList: JobItem[] = Array.isArray(rawJobs) ? rawJobs : [];
        setRecentJobs(jobList.slice(0, 4));
      } else if (jobsRes.status === 'rejected') {
        const statusCode = jobsRes.reason?.response?.status;
        if (statusCode === 403 || statusCode === 401) {
          setJobsRestricted(true);
        }
        setRecentJobs([]);
      }

      setLastSynced(new Date());
    } catch (err: any) {
      const message =
        err?.response?.data?.detail ||
        err?.response?.data?.message ||
        'Unable to load dashboard analytics. Verify the backend API is reachable and try again.';
      setError(message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [isAuthority]);

  useEffect(() => {
    fetchDashboardData(true);
  }, [fetchDashboardData]);

  const highCount = summary?.risk_counts?.HIGH ?? 0;
  const medCount = summary?.risk_counts?.MEDIUM ?? 0;
  const lowCount = summary?.risk_counts?.LOW ?? 0;
  const totalEvents = summary?.total_risk_events ?? highCount + medCount + lowCount;

  const pct = (count: number): string =>
    totalEvents > 0 ? `${((count / totalEvents) * 100).toFixed(1)}%` : '0.0%';

  // Pure-SVG Donut geometry with minimum visible arc enforcement for minority classes
  const donutSegments = useMemo(() => {
    const defs = [
      { key: 'HIGH', label: 'High Risk', count: highCount, color: '#C94038', bg: '#FCECEB' },
      { key: 'MEDIUM', label: 'Medium Risk', count: medCount, color: '#D97706', bg: '#FEF3E2' },
      { key: 'LOW', label: 'Safe / Low', count: lowCount, color: '#1E7350', bg: '#E6F4EC' },
    ];

    const radius = 64;
    const circumference = 2 * Math.PI * radius;
    const nonZero = defs.filter((d) => d.count > 0);
    const shares = new Map<string, number>();

    if (nonZero.length === 1) {
      shares.set(nonZero[0].key, 1);
    } else if (nonZero.length > 1 && totalEvents > 0) {
      const minShare = 0.045;
      const small = nonZero.filter((d) => d.count / totalEvents < minShare);
      const large = nonZero.filter((d) => d.count / totalEvents >= minShare);
      const reserved = small.length * minShare;
      const remaining = Math.max(0, 1 - reserved);
      const largeTotal = large.reduce((acc, d) => acc + d.count, 0);

      small.forEach((d) => shares.set(d.key, minShare));
      large.forEach((d) => {
        shares.set(d.key, largeTotal > 0 ? (d.count / largeTotal) * remaining : remaining / large.length);
      });
    }

    let offset = 0;
    return defs.map((d) => {
      const share = shares.get(d.key) ?? 0;
      const arcLength = share * circumference;
      const currentOffset = offset;
      offset += arcLength;
      return {
        ...d,
        share,
        arcLength,
        offset: currentOffset,
        circumference,
        pctLabel: totalEvents > 0 ? `${((d.count / totalEvents) * 100).toFixed(1)}%` : '0.0%',
      };
    });
  }, [highCount, medCount, lowCount, totalEvents]);

  const avgTtc = summary?.averages?.avg_ttc ?? 0;
  const avgMinDist = summary?.averages?.avg_minimum_distance ?? 0;
  const avgRiskScore = summary?.averages?.avg_risk_score ?? 0;

  const ttcMarkerPct = Math.min(100, Math.max(0, (avgTtc / 6) * 100));
  const ttcContext =
    avgTtc <= 0
      ? { label: 'No TTC Data', badge: 'pill-neutral' }
      : avgTtc < 2
      ? { label: 'Critical (< 2s)', badge: 'badge-high' }
      : avgTtc <= 4
      ? { label: 'Caution (2–4s)', badge: 'badge-medium' }
      : { label: 'Safe (> 4s)', badge: 'badge-low' };

  const distMarkerPct = Math.min(100, Math.max(0, (avgMinDist / 400) * 100));
  const distContext =
    avgMinDist <= 0
      ? { label: 'Awaiting Data', badge: 'pill-neutral' }
      : avgMinDist < 80
      ? { label: 'Tight Clearance', badge: 'badge-high' }
      : avgMinDist <= 180
      ? { label: 'Moderate Buffer', badge: 'badge-medium' }
      : { label: 'Wide Clearance', badge: 'badge-low' };

  const scoreMarkerPct = Math.min(100, Math.max(0, avgRiskScore * 100));
  const scoreContext =
    avgRiskScore >= 0.7
      ? { label: 'Elevated Risk', badge: 'badge-high' }
      : avgRiskScore >= 0.35
      ? { label: 'Moderate Risk', badge: 'badge-medium' }
      : { label: 'Nominal Flow', badge: 'badge-low' };

  if (loading) {
    return <DashboardSkeleton />;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px', minWidth: 0 }}>
      {/* Tier 1: Command Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-end',
          justifyContent: 'space-between',
          gap: '16px',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ minWidth: 0 }}>
          <h2
            className="brand-font"
            style={{
              fontSize: '1.65rem',
              fontWeight: 800,
              letterSpacing: '-0.025em',
              color: 'var(--text-ink)',
              lineHeight: 1.15,
            }}
          >
            System Overview
          </h2>
          <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
            Real-time aerial traffic risk telemetry &amp; hybrid ML pipeline status
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          {lastSynced && (
            <span className="pill-neutral tabular-nums" style={{ padding: '5px 10px' }}>
              <Clock style={{ width: '13px', height: '13px', color: 'var(--accent-forest)' }} />
              Synced {formatSyncTime(lastSynced)}
            </span>
          )}

          <button
            type="button"
            onClick={() => fetchDashboardData(false)}
            disabled={refreshing}
            className="btn-secondary"
          >
            <RefreshCw
              className={refreshing ? 'spin' : undefined}
              style={{ width: '15px', height: '15px', color: 'var(--text-secondary)' }}
            />
            <span>{refreshing ? 'Syncing...' : 'Refresh'}</span>
          </button>

          {canUpload && (
            <button
              type="button"
              onClick={() => navigate('/upload')}
              className="btn-primary"
            >
              <Plus style={{ width: '16px', height: '16px' }} />
              <span>Upload Video</span>
            </button>
          )}
        </div>
      </div>

      {/* Retryable Error Banner */}
      {error && (
        <div
          role="alert"
          style={{
            backgroundColor: 'var(--risk-high-bg)',
            border: '1px solid var(--risk-high-border)',
            color: 'var(--risk-high)',
            borderRadius: '10px',
            padding: '14px 18px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '0.875rem', fontWeight: 500 }}>
            <AlertTriangle style={{ width: '18px', height: '18px', flexShrink: 0 }} />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => fetchDashboardData(false)}
            className="btn-secondary"
            style={{ borderColor: 'var(--risk-high-border)', color: 'var(--risk-high)', padding: '6px 12px' }}
          >
            Retry Sync
          </button>
        </div>
      )}

      {/* Tier 2: 4-Card Responsive KPI Strip */}
      <section aria-label="Key Performance Indicators" className="dashboard-kpi-grid">
        {/* Card 1: Ingested Videos */}
        <div
          className="surface-card"
          style={{
            padding: '20px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: '12px',
            borderTop: '3px solid var(--accent-forest)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <span style={{ fontSize: '0.75rem', fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--text-secondary)' }}>
              Ingested Videos
            </span>
            <Video style={{ width: '18px', height: '18px', color: 'var(--accent-forest)', flexShrink: 0 }} />
          </div>

          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
            <span className="tabular-nums" style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--text-ink)', lineHeight: 1 }}>
              {(summary?.total_videos ?? 0).toLocaleString()}
            </span>
            {(summary?.processing_jobs ?? 0) > 0 ? (
              <span className="pill-warm tabular-nums">
                <Activity style={{ width: '12px', height: '12px' }} />
                {summary?.processing_jobs} Processing
              </span>
            ) : (
              <span className="pill-neutral">Pipeline Idle</span>
            )}
          </div>

          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }} className="tabular-nums">
            {(summary?.completed_jobs ?? 0).toLocaleString()} completed analysis jobs
          </div>
        </div>

        {/* Card 2: High-Risk Conflicts */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => navigate('/risk-events')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              navigate('/risk-events');
            }
          }}
          className="surface-card-interactive"
          style={{
            padding: '20px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: '12px',
            borderTop: '3px solid var(--risk-high)',
            cursor: 'pointer',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <span style={{ fontSize: '0.75rem', fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--text-secondary)' }}>
              High-Risk Conflicts
            </span>
            <ShieldAlert style={{ width: '18px', height: '18px', color: 'var(--risk-high)', flexShrink: 0 }} />
          </div>

          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
            <span className="tabular-nums" style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--risk-high)', lineHeight: 1 }}>
              {highCount.toLocaleString()}
            </span>
            <span className="badge-high tabular-nums">{pct(highCount)} of total</span>
          </div>

          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Critical TTC &amp; override alerts</span>
            <ArrowRight style={{ width: '14px', height: '14px', color: 'var(--risk-high)' }} />
          </div>
        </div>

        {/* Card 3: Medium-Risk Events */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => navigate('/risk-events')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              navigate('/risk-events');
            }
          }}
          className="surface-card-interactive"
          style={{
            padding: '20px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: '12px',
            borderTop: '3px solid var(--risk-medium)',
            cursor: 'pointer',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <span style={{ fontSize: '0.75rem', fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--text-secondary)' }}>
              Medium-Risk Events
            </span>
            <AlertTriangle style={{ width: '18px', height: '18px', color: 'var(--risk-medium)', flexShrink: 0 }} />
          </div>

          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
            <span className="tabular-nums" style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--risk-medium)', lineHeight: 1 }}>
              {medCount.toLocaleString()}
            </span>
            <span className="badge-medium tabular-nums">{pct(medCount)} of total</span>
          </div>

          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Moderate proximity conflicts</span>
            <ArrowRight style={{ width: '14px', height: '14px', color: 'var(--risk-medium)' }} />
          </div>
        </div>

        {/* Card 4: Safe Interactions */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => navigate('/risk-events')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              navigate('/risk-events');
            }
          }}
          className="surface-card-interactive"
          style={{
            padding: '20px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: '12px',
            borderTop: '3px solid var(--risk-low)',
            cursor: 'pointer',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <span style={{ fontSize: '0.75rem', fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--text-secondary)' }}>
              Safe Interactions
            </span>
            <ShieldCheck style={{ width: '18px', height: '18px', color: 'var(--risk-low)', flexShrink: 0 }} />
          </div>

          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
            <span className="tabular-nums" style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--risk-low)', lineHeight: 1 }}>
              {lowCount.toLocaleString()}
            </span>
            <span className="badge-low tabular-nums">{pct(lowCount)} Safe Rate</span>
          </div>

          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Normal traffic interactions</span>
            <ArrowRight style={{ width: '14px', height: '14px', color: 'var(--risk-low)' }} />
          </div>
        </div>
      </section>

      {/* Tier 3: Visual Analytics Row */}
      <section aria-label="Visual Analytics" className="dashboard-two-col">
        {/* Risk Severity Distribution */}
        <div
          className="surface-card"
          style={{
            padding: '22px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: '18px',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
              <div>
                <h3 className="brand-font" style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--text-ink)' }}>
                  Risk Severity Distribution
                </h3>
                <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                  Hybrid ML + Rule guardrail classification breakdown
                </p>
              </div>
              <span className="pill-neutral tabular-nums">{totalEvents.toLocaleString()} events</span>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '26px',
                flexWrap: 'wrap',
              }}
            >
              {/* Pure SVG Donut */}
              <div style={{ position: 'relative', width: '172px', height: '172px', flexShrink: 0, margin: '0 auto' }}>
                <svg viewBox="0 0 180 180" width="172" height="172" role="img" aria-label="Risk severity donut chart">
                  <circle
                    cx="90"
                    cy="90"
                    r="64"
                    fill="none"
                    stroke="#E7E1CF"
                    strokeWidth="22"
                  />
                  <g transform="rotate(-90 90 90)">
                    {donutSegments.map((seg) =>
                      seg.arcLength > 0 ? (
                        <circle
                          key={seg.key}
                          cx="90"
                          cy="90"
                          r="64"
                          fill="none"
                          stroke={seg.color}
                          strokeWidth="22"
                          strokeDasharray={`${seg.arcLength} ${seg.circumference - seg.arcLength}`}
                          strokeDashoffset={-seg.offset}
                          strokeLinecap="butt"
                        />
                      ) : null
                    )}
                  </g>
                </svg>
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    pointerEvents: 'none',
                  }}
                >
                  <span className="tabular-nums" style={{ fontSize: '1.45rem', fontWeight: 800, color: 'var(--text-ink)', lineHeight: 1.1 }}>
                    {totalEvents.toLocaleString()}
                  </span>
                  <span style={{ fontSize: '0.65rem', fontWeight: 700, letterSpacing: '0.07em', color: 'var(--text-muted)', marginTop: '3px' }}>
                    TOTAL EVENTS
                  </span>
                </div>
              </div>

              {/* Legend & Proportional Share Bars */}
              <div style={{ flex: 1, minWidth: '215px', display: 'flex', flexDirection: 'column', gap: '15px' }}>
                {donutSegments.map((seg) => {
                  const rawBarPct = totalEvents > 0 ? (seg.count / totalEvents) * 100 : 0;
                  const visibleBarWidth = seg.count > 0 ? Math.max(3, rawBarPct) : 0;
                  return (
                    <div key={seg.key} style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.84rem', gap: '10px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span
                            style={{
                              width: '10px',
                              height: '10px',
                              borderRadius: '3px',
                              backgroundColor: seg.color,
                              display: 'inline-block',
                              flexShrink: 0,
                            }}
                          />
                          <span style={{ fontWeight: 600, color: 'var(--text-ink)' }}>{seg.label}</span>
                        </div>
                        <div className="tabular-nums" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ fontWeight: 700, color: 'var(--text-ink)' }}>{seg.count.toLocaleString()}</span>
                          <span
                            style={{
                              fontSize: '0.75rem',
                              fontWeight: 700,
                              color: '#53605A',
                              backgroundColor: 'var(--bg-inset)',
                              border: '1px solid var(--border-hairline)',
                              borderRadius: '6px',
                              padding: '1px 7px',
                              minWidth: '50px',
                              textAlign: 'right',
                            }}
                          >
                            {seg.pctLabel}
                          </span>
                        </div>
                      </div>

                      <div
                        style={{
                          width: '100%',
                          height: '11px',
                          borderRadius: '9999px',
                          backgroundColor: 'var(--bg-inset)',
                          border: '1px solid var(--border-hairline)',
                          overflow: 'hidden',
                        }}
                      >
                        <div
                          style={{
                            width: `${visibleBarWidth}%`,
                            height: '100%',
                            backgroundColor: seg.color,
                            borderRadius: '9999px',
                            transition: 'width 0.35s ease',
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Pinned Bottom Summary Strip */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
              gap: '12px',
              paddingTop: '14px',
              borderTop: '1px solid var(--border-hairline)',
            }}
          >
            <div
              style={{
                backgroundColor: 'var(--bg-canvas)',
                border: '1px solid var(--border-hairline)',
                borderRadius: '10px',
                padding: '12px 14px',
              }}
            >
              <div style={{ fontSize: '0.7rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)' }}>
                Actionable Alerts
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginTop: '4px', flexWrap: 'wrap' }}>
                <span className="tabular-nums" style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--text-ink)' }}>
                  {(highCount + medCount).toLocaleString()}
                </span>
                <span className="pill-warm tabular-nums">{pct(highCount + medCount)}</span>
              </div>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: '3px' }}>
                HIGH + MEDIUM conflicts
              </div>
            </div>

            <div
              style={{
                backgroundColor: 'var(--bg-canvas)',
                border: '1px solid var(--border-hairline)',
                borderRadius: '10px',
                padding: '12px 14px',
              }}
            >
              <div style={{ fontSize: '0.7rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)' }}>
                Detection Mode
              </div>
              <div style={{ fontSize: '0.98rem', fontWeight: 800, color: 'var(--accent-forest)', marginTop: '6px' }}>
                YOLO26 + Hybrid ML
              </div>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: '3px' }}>
                Rule HIGH override guardrail
              </div>
            </div>
          </div>
        </div>

        {/* Physics Telemetry Gauges */}
        <div
          className="surface-card"
          style={{
            padding: '22px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: '16px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
            <div>
              <h3 className="brand-font" style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--text-ink)' }}>
                Physics Telemetry Gauges
              </h3>
              <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                Kinematic safety thresholds across tracked interactions
              </p>
            </div>
            <div
              style={{
                width: '32px',
                height: '32px',
                borderRadius: '9px',
                backgroundColor: 'var(--accent-forest-soft)',
                border: '1px solid #C6DDD2',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Gauge style={{ width: '17px', height: '17px', color: 'var(--accent-forest)' }} />
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', flex: 1, justifyContent: 'space-between' }}>
            {/* Gauge 1: Average TTC */}
            <div style={{ backgroundColor: 'var(--bg-canvas)', border: '1px solid var(--border-hairline)', borderRadius: '10px', padding: '13px 15px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '10px' }}>
                <div>
                  <span style={{ fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-secondary)' }}>
                    Average TTC (s)
                  </span>
                  <div className="tabular-nums" style={{ fontSize: '1.22rem', fontWeight: 800, color: 'var(--text-ink)', marginTop: '2px' }}>
                    {avgTtc.toFixed(2)}s
                  </div>
                </div>
                <span className={ttcContext.badge}>{ttcContext.label}</span>
              </div>

              <div style={{ position: 'relative', height: '11px' }}>
                <div
                  style={{
                    position: 'relative',
                    width: '100%',
                    height: '100%',
                    borderRadius: '9999px',
                    display: 'flex',
                    overflow: 'hidden',
                    border: '1px solid #DDD5BF',
                  }}
                >
                  <div style={{ width: '33.33%', backgroundColor: '#F4C6C3' }} title="Critical (< 2s)" />
                  <div style={{ width: '33.33%', backgroundColor: '#F7D3A2' }} title="Caution (2–4s)" />
                  <div style={{ width: '33.34%', backgroundColor: '#B4DEC7' }} title="Safe (> 4s)" />
                </div>
                <div
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    left: `clamp(6px, ${ttcMarkerPct}%, calc(100% - 6px))`,
                    top: '50%',
                    transform: 'translate(-50%, -50%)',
                    width: '12px',
                    height: '16px',
                    borderRadius: '4px',
                    backgroundColor: 'var(--text-ink)',
                    border: '2px solid #FFFFFF',
                    boxShadow: '0 1px 3px rgba(26, 33, 30, 0.32)',
                    pointerEvents: 'none',
                  }}
                />
              </div>

              <div
                className="tabular-nums"
                style={{
                  position: 'relative',
                  height: '16px',
                  fontSize: '0.68rem',
                  fontWeight: 500,
                  color: 'var(--text-secondary)',
                  marginTop: '7px',
                }}
              >
                <span style={{ position: 'absolute', left: 0, top: 0 }}>0s (Critical)</span>
                <span style={{ position: 'absolute', left: '33.33%', top: 0, transform: 'translateX(-50%)' }}>2s</span>
                <span style={{ position: 'absolute', left: '66.67%', top: 0, transform: 'translateX(-50%)' }}>4s (Caution)</span>
                <span style={{ position: 'absolute', right: 0, top: 0 }}>6s+ (Safe)</span>
              </div>
            </div>

            {/* Gauge 2: Average Min Clearance */}
            <div style={{ backgroundColor: 'var(--bg-canvas)', border: '1px solid var(--border-hairline)', borderRadius: '10px', padding: '13px 15px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '10px' }}>
                <div>
                  <span style={{ fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-secondary)' }}>
                    Average Min Clearance (px)
                  </span>
                  <div className="tabular-nums" style={{ fontSize: '1.22rem', fontWeight: 800, color: 'var(--text-ink)', marginTop: '2px' }}>
                    {avgMinDist.toFixed(1)} px
                  </div>
                </div>
                <span className={distContext.badge}>{distContext.label}</span>
              </div>

              <div style={{ height: '11px', borderRadius: '9999px', backgroundColor: 'var(--bg-inset)', border: '1px solid var(--border-hairline)', overflow: 'hidden' }}>
                <div
                  style={{
                    width: `${distMarkerPct}%`,
                    height: '100%',
                    borderRadius: '9999px',
                    backgroundColor: 'var(--accent-forest)',
                    transition: 'width 0.35s ease',
                  }}
                />
              </div>
              <div className="tabular-nums" style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.68rem', fontWeight: 500, color: 'var(--text-secondary)', marginTop: '7px' }}>
                <span>0 px</span>
                <span>80 px (Tight)</span>
                <span>180 px (Buffer)</span>
                <span>400+ px</span>
              </div>
            </div>

            {/* Gauge 3: Average Risk Score */}
            <div style={{ backgroundColor: 'var(--bg-canvas)', border: '1px solid var(--border-hairline)', borderRadius: '10px', padding: '13px 15px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '10px' }}>
                <div>
                  <span style={{ fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-secondary)' }}>
                    Average Risk Score
                  </span>
                  <div className="tabular-nums" style={{ fontSize: '1.22rem', fontWeight: 800, color: 'var(--text-ink)', marginTop: '2px' }}>
                    {avgRiskScore.toFixed(4)}
                  </div>
                </div>
                <span className={scoreContext.badge}>{scoreContext.label}</span>
              </div>

              <div
                style={{
                  position: 'relative',
                  height: '11px',
                  borderRadius: '9999px',
                  border: '1px solid var(--border-hairline)',
                  background: 'linear-gradient(90deg, #1E7350 0%, #D97706 55%, #C94038 100%)',
                }}
              >
                <div
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    left: `clamp(7px, ${scoreMarkerPct}%, calc(100% - 7px))`,
                    top: '50%',
                    transform: 'translate(-50%, -50%)',
                    width: '14px',
                    height: '14px',
                    borderRadius: '9999px',
                    backgroundColor: '#FFFFFF',
                    border: '3px solid var(--text-ink)',
                    boxShadow: '0 1px 3px rgba(26, 33, 30, 0.28)',
                    pointerEvents: 'none',
                  }}
                />
              </div>
              <div
                className="tabular-nums"
                style={{
                  position: 'relative',
                  height: '16px',
                  fontSize: '0.68rem',
                  fontWeight: 500,
                  color: 'var(--text-secondary)',
                  marginTop: '7px',
                }}
              >
                <span style={{ position: 'absolute', left: 0, top: 0 }}>0.0000 (Safe)</span>
                <span style={{ position: 'absolute', left: '50%', top: 0, transform: 'translateX(-50%)' }}>0.5000</span>
                <span style={{ position: 'absolute', right: 0, top: 0 }}>1.0000 (Severe)</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Tier 4: Live Operational Feed */}
      <section aria-label="Live Operational Feed" className="dashboard-two-col">
        {/* Recent High-Risk Conflicts */}
        <div className="surface-card" style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
            <div>
              <h3 className="brand-font" style={{ fontSize: '1.08rem', fontWeight: 700 }}>
                Recent High-Risk Conflicts
              </h3>
              <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                Latest prioritized conflict events from the timeline feed
              </p>
            </div>
            <Link to="/risk-events" className="btn-ghost">
              View all &rarr;
            </Link>
          </div>

          {recentEvents.length === 0 ? (
            <div
              style={{
                backgroundColor: 'var(--bg-inset)',
                borderRadius: '10px',
                padding: '28px 16px',
                textAlign: 'center',
                color: 'var(--text-muted)',
                fontSize: '0.85rem',
              }}
            >
              No HIGH or MEDIUM risk conflicts recorded yet. Process a traffic video to inspect elevated conflict events.
            </div>
          ) : (
            <>
              {conflictFallbackNote && (
                <div className="pill-warm" style={{ alignSelf: 'flex-start', borderRadius: '8px', padding: '5px 10px' }}>
                  {conflictFallbackNote}
                </div>
              )}
              <div style={{ width: '100%', overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.83rem' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border-hairline)', textAlign: 'left', color: 'var(--text-muted)', fontSize: '0.72rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                      <th style={{ padding: '8px 8px 10px 0' }}>Event / Video</th>
                      <th style={{ padding: '8px' }}>Window</th>
                      <th style={{ padding: '8px' }}>TTC</th>
                      <th style={{ padding: '8px' }}>Risk</th>
                      <th style={{ padding: '8px 0 10px 8px', textAlign: 'right' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentEvents.map((ev) => {
                      const vehiclesLabel =
                        Array.isArray(ev.vehicles) && ev.vehicles.length > 0
                          ? ev.vehicles.map((v) => `V#${v}`).join(' ↔ ')
                          : 'Vehicle Pair';
                      const subLabel = ev.video_filename ? `${ev.video_filename} • ${vehiclesLabel}` : vehiclesLabel;
                      const inspectTarget = ev.video ? `/videos/${ev.video}` : '/risk-events';
                      return (
                        <tr key={`${ev.video ?? 't'}-${ev.id}`} style={{ borderBottom: '1px solid var(--border-hairline)' }}>
                          <td style={{ padding: '11px 8px 11px 0' }}>
                            <div className="tabular-nums" style={{ fontWeight: 600, color: 'var(--text-ink)' }}>
                              Event #{ev.event_id ?? ev.id}
                            </div>
                            <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                              {subLabel}
                            </div>
                          </td>
                          <td className="tabular-nums" style={{ padding: '11px 8px', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                            {formatEventWindow(ev)}
                          </td>
                          <td className="tabular-nums" style={{ padding: '11px 8px', color: 'var(--text-ink)', fontWeight: 600, whiteSpace: 'nowrap' }}>
                            {typeof ev.ttc === 'number' ? `${ev.ttc.toFixed(2)}s` : '—'}
                          </td>
                          <td style={{ padding: '11px 8px' }}>
                            <span className={getRiskBadgeClass(ev.risk_level)}>{ev.risk_level}</span>
                          </td>
                          <td style={{ padding: '11px 0 11px 8px', textAlign: 'right' }}>
                            <Link to={inspectTarget} className="btn-ghost" style={{ padding: '4px 8px', fontSize: '0.78rem' }}>
                              Inspect
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        {/* Recent Pipeline Jobs OR Reports & Governance Quick Access for GOVERNMENT_AUTHORITY */}
        {jobsRestricted ? (
          <div className="surface-card" style={{ padding: '24px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '16px' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                <div>
                  <h3 className="brand-font" style={{ fontSize: '1.08rem', fontWeight: 700 }}>
                    Reports &amp; Governance Quick Access
                  </h3>
                  <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                    Oversight tools for safety audits, compliance exports, and conflict review
                  </p>
                </div>
                <span className="pill-warm">Authority View</span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginTop: '18px' }}>
                <Link
                  to="/reports"
                  className="surface-card-interactive"
                  style={{
                    padding: '16px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    textDecoration: 'none',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <div style={{ width: '38px', height: '38px', borderRadius: '9px', backgroundColor: 'var(--accent-forest-soft)', color: 'var(--accent-forest)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      <FileText style={{ width: '18px', height: '18px' }} />
                    </div>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--text-ink)' }}>
                        Safety Audit Reports &amp; PDF Exports
                      </div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                        Download corridor risk summaries, zone metrics, and recommendations
                      </div>
                    </div>
                  </div>
                  <ArrowRight style={{ width: '16px', height: '16px', color: 'var(--accent-forest)', flexShrink: 0 }} />
                </Link>

                <Link
                  to="/risk-events"
                  className="surface-card-interactive"
                  style={{
                    padding: '16px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    textDecoration: 'none',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <div style={{ width: '38px', height: '38px', borderRadius: '9px', backgroundColor: 'var(--risk-high-bg)', color: 'var(--risk-high)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      <ShieldAlert style={{ width: '18px', height: '18px' }} />
                    </div>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--text-ink)' }}>
                        Inspect Risk Events Directory
                      </div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                        Filter HIGH/MEDIUM vehicle conflicts across monitored scenes
                      </div>
                    </div>
                  </div>
                  <ArrowRight style={{ width: '16px', height: '16px', color: 'var(--risk-high)', flexShrink: 0 }} />
                </Link>
              </div>
            </div>
          </div>
        ) : (
          <div className="surface-card" style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
              <div>
                <h3 className="brand-font" style={{ fontSize: '1.08rem', fontWeight: 700 }}>
                  Recent Pipeline Jobs
                </h3>
                <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                  Latest Celery + YOLO26 + Hybrid ML execution runs
                </p>
              </div>
              <Link to="/jobs" className="btn-ghost">
                View all &rarr;
              </Link>
            </div>

            {recentJobs.length === 0 ? (
              <div
                style={{
                  backgroundColor: 'var(--bg-inset)',
                  borderRadius: '10px',
                  padding: '28px 16px',
                  textAlign: 'center',
                  color: 'var(--text-muted)',
                  fontSize: '0.85rem',
                }}
              >
                No pipeline jobs found. Upload a traffic video to trigger analysis.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {recentJobs.map((job) => (
                  <div
                    key={job.id}
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      border: '1px solid var(--border-hairline)',
                      borderRadius: '10px',
                      padding: '12px 14px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '12px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                      <div
                        style={{
                          width: '32px',
                          height: '32px',
                          borderRadius: '8px',
                          backgroundColor: 'var(--accent-forest-soft)',
                          color: 'var(--accent-forest)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        <Cpu style={{ width: '16px', height: '16px' }} />
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            fontWeight: 600,
                            fontSize: '0.85rem',
                            color: 'var(--text-ink)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {job.video_filename || `Video #${job.video}`}
                        </div>
                        <div className="tabular-nums" style={{ fontSize: '0.73rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                          Job #{job.id} &bull; {formatJobTimestamp(job)}
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexShrink: 0 }}>
                      <span className={getJobStatusPillClass(job.status)}>{job.status}</span>
                      {job.status === 'COMPLETED' && job.video ? (
                        <Link to={`/videos/${job.video}`} className="btn-ghost" style={{ padding: '4px 8px', fontSize: '0.76rem' }}>
                          Open
                        </Link>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
