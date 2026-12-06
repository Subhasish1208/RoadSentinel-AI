import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Loader2,
  PlayCircle,
  Plus,
  RefreshCw,
  XCircle,
} from 'lucide-react';

interface ProcessingJob {
  id: number;
  video: number;
  video_filename: string;
  status: 'PENDING' | 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  progress: number;
  current_stage: string;
  stage_progress: number;
  overall_progress: number;
  current_frame: number;
  total_frames: number;
  video_position_seconds: number;
  video_duration_seconds: number;
  elapsed_seconds: number;
  processing_fps: number;
  eta_seconds: number | null;
  processed_detections: number;
  processed_tracks: number;
  processed_trajectories: number;
  processed_interactions: number;
  last_progress_update: string | null;
  started_at: string;
  completed_at: string | null;
  error_message: string | null;
}

type FilterTab = 'ALL' | 'ACTIVE' | 'COMPLETED' | 'FAILED';

const PIPELINE_STEPS = [
  { key: 'INGEST', label: 'Ingest' },
  { key: 'DETECTION', label: 'YOLO Detection' },
  { key: 'TRACKING', label: 'Tracking' },
  { key: 'HYBRID_ML', label: 'Hybrid ML' },
] as const;

const isActiveStatus = (status: string): boolean =>
  status === 'QUEUED' || status === 'PROCESSING' || status === 'PENDING';

const isFailedStatus = (status: string): boolean =>
  status === 'FAILED' || status === 'CANCELLED';

const resolveStageStepIndex = (job: ProcessingJob): number => {
  if (job.status === 'COMPLETED') return 4;
  const stage = (job.current_stage || '').toUpperCase();
  if (stage === 'UPLOADING' || stage === 'VALIDATING') return 0;
  if (stage === 'DETECTING') return 1;
  if (stage === 'TRACKING' || stage === 'TRAJECTORY_ANALYSIS' || stage === 'INTERACTION_ANALYSIS') return 2;
  if (stage === 'RISK_ANALYSIS' || stage === 'ML_PREDICTION' || stage === 'FINALIZING' || stage === 'COMPLETED') {
    return 3;
  }
  const pct = job.overall_progress || job.progress || 0;
  if (pct >= 70) return 3;
  if (pct >= 30) return 2;
  if (pct >= 5) return 1;
  return 0;
};

const formatTimestamp = (iso: string | null | undefined): string => {
  if (!iso) return 'Pending';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
};

const JobsSkeleton: React.FC = () => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
    {[0, 1, 2].map((idx) => (
      <div
        key={idx}
        className="surface-card"
        style={{ padding: '22px', display: 'flex', flexDirection: 'column', gap: '16px' }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div className="skeleton" style={{ width: '40px', height: '40px', borderRadius: '10px' }} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div className="skeleton" style={{ width: '210px', height: '18px' }} />
              <div className="skeleton" style={{ width: '280px', height: '13px' }} />
            </div>
          </div>
          <div className="skeleton" style={{ width: '96px', height: '26px', borderRadius: '9999px' }} />
        </div>
        <div className="skeleton" style={{ width: '100%', height: '10px' }} />
        <div className="jobs-stage-strip">
          {[0, 1, 2, 3].map((s) => (
            <div key={s} className="skeleton" style={{ height: '30px' }} />
          ))}
        </div>
        <div className="jobs-telemetry-grid">
          {[0, 1, 2, 3, 4, 5].map((t) => (
            <div key={t} className="skeleton" style={{ height: '54px' }} />
          ))}
        </div>
      </div>
    ))}
  </div>
);

export const JobsPage: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [jobs, setJobs] = useState<ProcessingJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filterTab, setFilterTab] = useState<FilterTab>('ALL');
  const [cancellingId, setCancellingId] = useState<number | null>(null);
  const [nowTs, setNowTs] = useState(Date.now());

  const canUpload = !user || user.role === 'TRAFFIC_OPERATOR' || user.role === 'ADMINISTRATOR';
  const canAccessJobs = !user || user.role === 'TRAFFIC_OPERATOR' || user.role === 'ADMINISTRATOR';

  const fetchJobs = useCallback(async (showSpinner = false) => {
    if (!canAccessJobs) {
      setLoading(false);
      return;
    }
    if (showSpinner) {
      setRefreshing(true);
    }
    try {
      const res = await api.get('/jobs/');
      const raw = res.data?.results ?? res.data;
      setJobs(Array.isArray(raw) ? raw : []);
      setError(null);
      setNowTs(Date.now());
    } catch (err: any) {
      const msg =
        err?.response?.data?.detail ||
        err?.response?.data?.message ||
        'Unable to fetch processing jobs. Verify the backend server is reachable.';
      setError(msg);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [canAccessJobs]);

  useEffect(() => {
    fetchJobs(false);
  }, [fetchJobs]);

  const hasActiveJobs = useMemo(
    () => jobs.some((job) => isActiveStatus(job.status)),
    [jobs]
  );

  // Smart polling: run every 2s only while at least one job is non-terminal
  useEffect(() => {
    if (!canAccessJobs || !hasActiveJobs) {
      return undefined;
    }
    const interval = setInterval(() => {
      fetchJobs(false);
    }, 2000);
    return () => clearInterval(interval);
  }, [canAccessJobs, hasActiveJobs, fetchJobs]);

  const handleCancel = async (jobId: number) => {
    setCancellingId(jobId);
    try {
      await api.post(`/jobs/${jobId}/cancel/`);
      await fetchJobs(false);
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        err?.response?.data?.detail ||
        `Failed to cancel Job #${jobId}.`;
      setError(msg);
    } finally {
      setCancellingId(null);
    }
  };

  const counts = useMemo(() => {
    const active = jobs.filter((j) => isActiveStatus(j.status)).length;
    const completed = jobs.filter((j) => j.status === 'COMPLETED').length;
    const failed = jobs.filter((j) => isFailedStatus(j.status)).length;
    return {
      ALL: jobs.length,
      ACTIVE: active,
      COMPLETED: completed,
      FAILED: failed,
    };
  }, [jobs]);

  const filteredJobs = useMemo(() => {
    if (filterTab === 'ALL') return jobs;
    if (filterTab === 'ACTIVE') return jobs.filter((j) => isActiveStatus(j.status));
    if (filterTab === 'COMPLETED') return jobs.filter((j) => j.status === 'COMPLETED');
    return jobs.filter((j) => isFailedStatus(j.status));
  }, [jobs, filterTab]);

  const filterTabs: Array<{ key: FilterTab; label: string; count: number }> = [
    { key: 'ALL', label: 'All', count: counts.ALL },
    { key: 'ACTIVE', label: 'Active', count: counts.ACTIVE },
    { key: 'COMPLETED', label: 'Completed', count: counts.COMPLETED },
    { key: 'FAILED', label: 'Failed', count: counts.FAILED },
  ];

  if (!canAccessJobs) {
    return (
      <div
        className="surface-card"
        style={{
          maxWidth: '600px',
          padding: '28px',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px',
        }}
      >
        <h2 className="brand-font" style={{ fontSize: '1.18rem', fontWeight: 800, color: 'var(--text-ink)', margin: 0 }}>
          Processing Monitor Restricted
        </h2>
        <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', margin: 0 }}>
          Government Authority accounts have read-only oversight access to Risk Events and Reports.
        </p>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '4px' }}>
          <Link to="/risk-events" className="btn-secondary" style={{ textDecoration: 'none' }}>
            Risk Events
          </Link>
          <Link to="/reports" className="btn-primary" style={{ textDecoration: 'none' }}>
            Reports &amp; Export
          </Link>
        </div>
      </div>
    );
  }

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
            Processing Monitor
          </h2>
          <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
            Live frame-level progress, throughput (FPS), and ETA tracker
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          {hasActiveJobs ? (
            <span className="pill-warm" style={{ padding: '6px 11px' }}>
              <span
                className="pulse-dot"
                style={{
                  width: '7px',
                  height: '7px',
                  borderRadius: '9999px',
                  backgroundColor: 'var(--risk-medium)',
                  display: 'inline-block',
                }}
              />
              Live &bull; Polling
            </span>
          ) : (
            <span className="pill-neutral" style={{ padding: '6px 11px' }}>
              All Jobs Settled
            </span>
          )}

          <button
            type="button"
            onClick={() => fetchJobs(true)}
            disabled={refreshing}
            className="btn-secondary"
          >
            <RefreshCw
              className={refreshing ? 'spin' : undefined}
              style={{ width: '15px', height: '15px', color: 'var(--text-secondary)' }}
            />
            <span>{refreshing ? 'Refreshing...' : 'Refresh Status'}</span>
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
            padding: '13px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '9px', fontSize: '0.86rem', fontWeight: 500 }}>
            <AlertTriangle style={{ width: '17px', height: '17px', flexShrink: 0 }} />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => fetchJobs(true)}
            className="btn-secondary"
            style={{ borderColor: 'var(--risk-high-border)', color: 'var(--risk-high)', padding: '6px 12px' }}
          >
            Retry
          </button>
        </div>
      )}

      {/* 3. Status Filter & Summary Strip */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
        <div className="jobs-filter-bar" role="tablist" aria-label="Filter jobs by status">
          {filterTabs.map((tab) => {
            const isSelected = filterTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setFilterTab(tab.key)}
                className={`jobs-filter-tab${isSelected ? ' active' : ''}`}
              >
                <span>{tab.label}</span>
                <span
                  className="tabular-nums"
                  style={{
                    backgroundColor: isSelected ? 'var(--accent-forest-soft)' : 'var(--bg-surface)',
                    color: isSelected ? 'var(--accent-forest)' : 'var(--text-muted)',
                    border: '1px solid var(--border-hairline)',
                    borderRadius: '9999px',
                    padding: '1px 7px',
                    fontSize: '0.72rem',
                    fontWeight: 700,
                  }}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <span className="tabular-nums" style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
          Showing {filteredJobs.length} of {jobs.length} {jobs.length === 1 ? 'job' : 'jobs'}
        </span>
      </div>

      {/* 4 & 5. Job Cards / Loading Skeleton / Empty State */}
      {loading && jobs.length === 0 ? (
        <JobsSkeleton />
      ) : filteredJobs.length === 0 ? (
        <div
          className="surface-card"
          style={{
            padding: '48px 24px',
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '12px',
          }}
        >
          <div
            style={{
              width: '44px',
              height: '44px',
              borderRadius: '12px',
              backgroundColor: 'var(--accent-forest-soft)',
              color: 'var(--accent-forest)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <CheckCircle2 style={{ width: '22px', height: '22px' }} />
          </div>
          <h3 className="brand-font" style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--text-ink)' }}>
            {jobs.length === 0 ? 'No processing jobs yet' : `No ${filterTab.toLowerCase()} jobs found`}
          </h3>
          <p style={{ fontSize: '0.86rem', color: 'var(--text-secondary)', maxWidth: '420px' }}>
            {jobs.length === 0
              ? 'Upload a traffic video to trigger YOLO26 detection, trajectory validation, and Hybrid ML risk analysis.'
              : 'Try switching to another status filter or upload a new traffic video for analysis.'}
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '4px', flexWrap: 'wrap', justifyContent: 'center' }}>
            {filterTab !== 'ALL' && (
              <button type="button" onClick={() => setFilterTab('ALL')} className="btn-secondary">
                Show All Jobs
              </button>
            )}
            {canUpload && (
              <button type="button" onClick={() => navigate('/upload')} className="btn-primary">
                <Plus style={{ width: '16px', height: '16px' }} />
                <span>Upload Video</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {filteredJobs.map((job) => {
            const isCompleted = job.status === 'COMPLETED';
            const isFailed = isFailedStatus(job.status);
            const isActive = isActiveStatus(job.status);

            const statusBadgeClass = isCompleted
              ? 'badge-low'
              : isFailed
              ? 'badge-high'
              : 'pill-warm';

            const iconTheme = isCompleted
              ? { bg: 'var(--risk-low-bg)', color: 'var(--risk-low)', border: 'var(--risk-low-border)' }
              : isFailed
              ? { bg: 'var(--risk-high-bg)', color: 'var(--risk-high)', border: 'var(--risk-high-border)' }
              : { bg: 'var(--risk-medium-bg)', color: 'var(--risk-medium)', border: 'var(--risk-medium-border)' };

            const lastUpdatedSec = job.last_progress_update
              ? `${Math.max(0, (nowTs - new Date(job.last_progress_update).getTime()) / 1000).toFixed(1)}s ago`
              : null;

            const currentStageDisplay = isCompleted
              ? 'COMPLETED'
              : (job.current_stage || 'PENDING').replace(/_/g, ' ');

            const stageProgDisplay = isCompleted
              ? '100.0'
              : (job.stage_progress ?? job.progress ?? 0).toFixed(1);

            const overallProgNum = isCompleted
              ? 100
              : Math.min(100, Math.max(0, job.overall_progress || job.progress || 0));
            const overallProgDisplay = overallProgNum.toFixed(1);

            const frameDisplay =
              job.total_frames && job.total_frames > 0
                ? `${(job.current_frame || job.total_frames).toLocaleString()} / ${job.total_frames.toLocaleString()}`
                : 'N/A';

            const videoTimeDisplay =
              job.video_duration_seconds && job.video_duration_seconds > 0
                ? `${(job.video_position_seconds || job.video_duration_seconds).toFixed(2)}s / ${job.video_duration_seconds.toFixed(2)}s`
                : 'N/A';

            const elapsedDisplay =
              job.elapsed_seconds && job.elapsed_seconds > 0
                ? `${job.elapsed_seconds.toFixed(1)}s`
                : 'N/A';

            const speedDisplay =
              job.processing_fps && job.processing_fps > 0
                ? `${job.processing_fps.toFixed(1)} FPS`
                : 'N/A';

            const etaDisplay = isCompleted
              ? 'Completed'
              : isFailed
              ? 'Stopped'
              : job.eta_seconds !== null && job.eta_seconds !== undefined
              ? `${job.eta_seconds.toFixed(1)}s`
              : 'Calculating...';

            const detectionsDisplay =
              job.processed_detections && job.processed_detections > 0
                ? job.processed_detections.toLocaleString()
                : 'N/A';

            const activeStepIdx = resolveStageStepIndex(job);
            const timestampLabel = isCompleted
              ? `Finished ${formatTimestamp(job.completed_at || job.last_progress_update)}`
              : isFailed
              ? `Stopped ${formatTimestamp(job.completed_at || job.last_progress_update || job.started_at)}`
              : lastUpdatedSec
              ? `Heartbeat ${lastUpdatedSec}`
              : `Started ${formatTimestamp(job.started_at)}`;

            return (
              <article
                key={job.id}
                className="surface-card-elevated"
                style={{ padding: '22px 24px', display: 'flex', flexDirection: 'column', gap: '16px' }}
              >
                {/* Card Header */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                    <div
                      style={{
                        width: '40px',
                        height: '40px',
                        borderRadius: '10px',
                        backgroundColor: iconTheme.bg,
                        border: `1px solid ${iconTheme.border}`,
                        color: iconTheme.color,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      {isCompleted ? (
                        <CheckCircle2 style={{ width: '20px', height: '20px' }} />
                      ) : isFailed ? (
                        <AlertCircle style={{ width: '20px', height: '20px' }} />
                      ) : (
                        <Loader2 className="spin" style={{ width: '20px', height: '20px' }} />
                      )}
                    </div>

                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <h3
                          className="brand-font"
                          style={{
                            fontSize: '1.05rem',
                            fontWeight: 700,
                            color: 'var(--text-ink)',
                            wordBreak: 'break-word',
                          }}
                        >
                          {job.video_filename || `Video #${job.video}`}
                        </h3>
                        <span className="pill-neutral tabular-nums" style={{ fontSize: '0.7rem', padding: '2px 8px' }}>
                          Job #{job.id}
                        </span>
                      </div>

                      <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '3px' }}>
                        Stage: <strong style={{ color: 'var(--text-ink)' }}>{currentStageDisplay}</strong>
                        <span style={{ color: 'var(--text-muted)' }}> &bull; {timestampLabel}</span>
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <span className={statusBadgeClass}>{job.status}</span>

                    {isActive && (
                      <button
                        type="button"
                        onClick={() => handleCancel(job.id)}
                        disabled={cancellingId === job.id}
                        className="btn-secondary"
                        style={{
                          backgroundColor: 'var(--risk-high-bg)',
                          borderColor: 'var(--risk-high-border)',
                          color: 'var(--risk-high)',
                          padding: '6px 12px',
                          fontSize: '0.78rem',
                        }}
                      >
                        <XCircle style={{ width: '14px', height: '14px' }} />
                        <span>{cancellingId === job.id ? 'Cancelling...' : 'Cancel Job'}</span>
                      </button>
                    )}

                    {isCompleted && (
                      <button
                        type="button"
                        onClick={() => navigate(`/videos/${job.video}`)}
                        className="btn-primary"
                        style={{ padding: '7px 14px', fontSize: '0.8rem' }}
                      >
                        <PlayCircle style={{ width: '15px', height: '15px' }} />
                        <span>Open Video Workspace</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Progress Bar & 4-Step Pipeline Stage Pill Strip */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <div
                    className="tabular-nums"
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '12px',
                      fontSize: '0.8rem',
                      color: 'var(--text-secondary)',
                      flexWrap: 'wrap',
                    }}
                  >
                    <span>
                      Stage Progress ({currentStageDisplay}):{' '}
                      <strong style={{ color: 'var(--text-ink)' }}>{stageProgDisplay}%</strong>
                    </span>
                    <span>
                      Overall Progress:{' '}
                      <strong style={{ color: isFailed ? 'var(--risk-high)' : 'var(--accent-forest)' }}>
                        {overallProgDisplay}%
                      </strong>
                    </span>
                  </div>

                  <div
                    style={{
                      width: '100%',
                      height: '9px',
                      backgroundColor: 'var(--bg-inset)',
                      borderRadius: '9999px',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      className={isActive ? 'progress-bar-active' : undefined}
                      style={{
                        width: `${overallProgNum}%`,
                        height: '100%',
                        backgroundColor: isFailed
                          ? 'var(--risk-high)'
                          : isCompleted
                          ? 'var(--accent-forest)'
                          : undefined,
                        borderRadius: '9999px',
                        transition: 'width 0.35s ease',
                      }}
                    />
                  </div>

                  {/* 4-Step Pipeline Stage Pill Strip */}
                  <div className="jobs-stage-strip" aria-label="Pipeline stage progression">
                    {PIPELINE_STEPS.map((step, idx) => {
                      const stepDone = isCompleted || idx < activeStepIdx;
                      const stepCurrent = !isCompleted && idx === activeStepIdx;

                      let bg = 'var(--bg-inset)';
                      let color = 'var(--text-muted)';
                      let border = 'var(--border-hairline)';

                      if (stepDone) {
                        bg = 'var(--accent-forest-soft)';
                        color = 'var(--accent-forest)';
                        border = '#C6DDD2';
                      } else if (stepCurrent && isFailed) {
                        bg = 'var(--risk-high-bg)';
                        color = 'var(--risk-high)';
                        border = 'var(--risk-high-border)';
                      } else if (stepCurrent) {
                        bg = 'var(--accent-warm)';
                        color = '#6B4D0E';
                        border = '#E5D69B';
                      }

                      return (
                        <div
                          key={step.key}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '6px',
                            padding: '6px 10px',
                            borderRadius: '8px',
                            backgroundColor: bg,
                            color,
                            border: `1px solid ${border}`,
                            fontSize: '0.75rem',
                            fontWeight: stepDone || stepCurrent ? 700 : 500,
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {stepDone ? (
                            <Check style={{ width: '13px', height: '13px', flexShrink: 0 }} />
                          ) : (
                            <span className="tabular-nums" style={{ fontSize: '0.7rem', opacity: 0.85 }}>
                              {idx + 1}.
                            </span>
                          )}
                          <span>{step.label}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Warm Telemetry Grid */}
                <div className="jobs-telemetry-grid">
                  <div className="jobs-telemetry-tile">
                    <span style={{ fontSize: '0.68rem', fontWeight: 700, letterSpacing: '0.05em', color: 'var(--text-muted)', display: 'block', marginBottom: '3px' }}>
                      FRAME COUNTER
                    </span>
                    <span className="tabular-nums" style={{ fontSize: '0.92rem', fontWeight: 700, color: 'var(--text-ink)' }}>
                      {frameDisplay}
                    </span>
                  </div>

                  <div className="jobs-telemetry-tile">
                    <span style={{ fontSize: '0.68rem', fontWeight: 700, letterSpacing: '0.05em', color: 'var(--text-muted)', display: 'block', marginBottom: '3px' }}>
                      VIDEO TIME
                    </span>
                    <span className="tabular-nums" style={{ fontSize: '0.92rem', fontWeight: 700, color: 'var(--text-ink)' }}>
                      {videoTimeDisplay}
                    </span>
                  </div>

                  <div className="jobs-telemetry-tile">
                    <span style={{ fontSize: '0.68rem', fontWeight: 700, letterSpacing: '0.05em', color: 'var(--text-muted)', display: 'block', marginBottom: '3px' }}>
                      ELAPSED TIME
                    </span>
                    <span className="tabular-nums" style={{ fontSize: '0.92rem', fontWeight: 700, color: 'var(--text-ink)' }}>
                      {elapsedDisplay}
                    </span>
                  </div>

                  <div className="jobs-telemetry-tile">
                    <span style={{ fontSize: '0.68rem', fontWeight: 700, letterSpacing: '0.05em', color: 'var(--text-muted)', display: 'block', marginBottom: '3px' }}>
                      AVG SPEED
                    </span>
                    <span
                      className="tabular-nums"
                      style={{
                        fontSize: '0.92rem',
                        fontWeight: 700,
                        color: speedDisplay === 'N/A' ? 'var(--text-muted)' : 'var(--accent-forest)',
                      }}
                    >
                      {speedDisplay}
                    </span>
                  </div>

                  <div className="jobs-telemetry-tile">
                    <span style={{ fontSize: '0.68rem', fontWeight: 700, letterSpacing: '0.05em', color: 'var(--text-muted)', display: 'block', marginBottom: '3px' }}>
                      ESTIMATED ETA
                    </span>
                    <span
                      className="tabular-nums"
                      style={{
                        fontSize: '0.92rem',
                        fontWeight: 700,
                        color: isCompleted
                          ? 'var(--risk-low)'
                          : isFailed
                          ? 'var(--risk-high)'
                          : 'var(--risk-medium)',
                      }}
                    >
                      {etaDisplay}
                    </span>
                  </div>

                  <div className="jobs-telemetry-tile">
                    <span style={{ fontSize: '0.68rem', fontWeight: 700, letterSpacing: '0.05em', color: 'var(--text-muted)', display: 'block', marginBottom: '3px' }}>
                      DETECTIONS
                    </span>
                    <span className="tabular-nums" style={{ fontSize: '0.92rem', fontWeight: 700, color: 'var(--text-ink)' }}>
                      {detectionsDisplay}
                    </span>
                  </div>
                </div>

                {/* Error Callout */}
                {isFailed && job.error_message && (
                  <div
                    role="alert"
                    style={{
                      backgroundColor: 'var(--risk-high-bg)',
                      border: '1px solid var(--risk-high-border)',
                      color: 'var(--risk-high)',
                      padding: '11px 14px',
                      borderRadius: '8px',
                      fontSize: '0.82rem',
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '8px',
                      lineHeight: 1.45,
                    }}
                  >
                    <AlertCircle style={{ width: '16px', height: '16px', flexShrink: 0, marginTop: '2px' }} />
                    <span>
                      <strong>Failure Reason:</strong> {job.error_message}
                    </span>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
