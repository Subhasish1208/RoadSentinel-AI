import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Cpu,
  ExternalLink,
  FileText,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
} from 'lucide-react';

interface RiskEventRecord {
  id: number;
  video?: number;
  video_filename?: string;
  event_id: number;
  start_time: number;
  end_time: number;
  vehicles?: number[];
  vehicle_classes?: string[];
  risk_level: 'HIGH' | 'MEDIUM' | 'LOW' | string;
  risk_score: number;
  ttc?: number | null;
  pet?: number | null;
  minimum_distance?: number | null;
  closing_speed?: number | null;
  risk_reasons?: string[];
  ml_prediction?: string | null;
  ml_confidence?: number | null;
  final_risk?: string;
  decision_source?: string;
  created_at?: string;
}

interface VideoOption {
  id: number;
  filename: string;
  status?: string;
}

interface LevelCounts {
  ALL: number | null;
  HIGH: number | null;
  MEDIUM: number | null;
  LOW: number | null;
}

type SeverityFilter = 'ALL' | 'HIGH' | 'MEDIUM' | 'LOW';
type SortOption = 'SCORE_DESC' | 'TTC_ASC' | 'CHRONOLOGICAL';

const PAGE_SIZE = 25;

const getRiskBadgeClass = (level: string): string => {
  const upper = (level || 'LOW').toUpperCase();
  if (upper === 'HIGH') return 'badge-high';
  if (upper === 'MEDIUM') return 'badge-medium';
  return 'badge-low';
};

const getRiskBarColor = (level: string): string => {
  const upper = (level || 'LOW').toUpperCase();
  if (upper === 'HIGH') return 'var(--risk-high)';
  if (upper === 'MEDIUM') return 'var(--risk-medium)';
  return 'var(--risk-low)';
};

const TableSkeleton: React.FC = () => (
  <div className="surface-card" style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
    <div className="skeleton" style={{ width: '100%', height: '38px' }} />
    {[0, 1, 2, 3, 4, 5].map((idx) => (
      <div key={idx} className="skeleton" style={{ width: '100%', height: '52px' }} />
    ))}
  </div>
);

export const RiskEventsPage: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [events, setEvents] = useState<RiskEventRecord[]>([]);
  const [videos, setVideos] = useState<VideoOption[]>([]);
  const [levelCounts, setLevelCounts] = useState<LevelCounts>({
    ALL: null,
    HIGH: null,
    MEDIUM: null,
    LOW: null,
  });

  const [filterLevel, setFilterLevel] = useState<SeverityFilter>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('SCORE_DESC');
  const [selectedVideoId, setSelectedVideoId] = useState<string>('ALL');
  const [currentPage, setCurrentPage] = useState(1);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSeeJobs = user?.role === 'TRAFFIC_OPERATOR' || user?.role === 'ADMINISTRATOR';

  const fetchRiskEvents = useCallback(
    async (isInitial = false) => {
      if (isInitial) {
        setLoading(true);
      } else {
        setRefreshing(true);
      }
      setError(null);

      try {
        // 1. Load accessible videos and global summary counts in parallel
        const [videosRes, summaryRes] = await Promise.allSettled([
          api.get('/videos/'),
          selectedVideoId === 'ALL'
            ? api.get('/dashboard/summary/')
            : api.get(`/videos/${selectedVideoId}/risk-summary/`),
        ]);

        let videoList: VideoOption[] = [];
        if (videosRes.status === 'fulfilled') {
          const rawVideos = videosRes.value.data?.results ?? videosRes.value.data;
          videoList = Array.isArray(rawVideos) ? rawVideos : [];
          setVideos(videoList);
        }

        if (summaryRes.status === 'fulfilled' && summaryRes.value?.data) {
          const d = summaryRes.value.data;
          if (d.risk_counts) {
            setLevelCounts({
              ALL: d.total_risk_events ?? null,
              HIGH: d.risk_counts.HIGH ?? null,
              MEDIUM: d.risk_counts.MEDIUM ?? null,
              LOW: d.risk_counts.LOW ?? null,
            });
          } else if (d.risk_distribution) {
            setLevelCounts({
              ALL: d.risk_distribution.total ?? null,
              HIGH: d.risk_distribution.high ?? null,
              MEDIUM: d.risk_distribution.medium ?? null,
              LOW: d.risk_distribution.low ?? null,
            });
          }
        }

        // 2. Fetch rich RiskEventSerializer records from /videos/<id>/risk-events/
        const targetVideos =
          selectedVideoId !== 'ALL'
            ? videoList.filter((v) => String(v.id) === selectedVideoId)
            : videoList.slice(0, 8);

        let collected: RiskEventRecord[] = [];

        if (targetVideos.length > 0) {
          const queryParams = filterLevel !== 'ALL' ? { level: filterLevel } : {};
          const perVideoResponses = await Promise.allSettled(
            targetVideos.map(async (v) => {
              const items: RiskEventRecord[] = [];
              let page = 1;
              const maxPages = selectedVideoId !== 'ALL' ? 8 : 3;

              while (page <= maxPages) {
                const res = await api.get(`/videos/${v.id}/risk-events/`, {
                  params: { ...queryParams, page },
                });
                const raw = res.data?.results ?? res.data;
                const batch: RiskEventRecord[] = Array.isArray(raw) ? raw : [];
                batch.forEach((ev) => {
                  items.push({
                    ...ev,
                    video: ev.video ?? v.id,
                    video_filename: ev.video_filename ?? v.filename,
                  });
                });
                if (!res.data?.next || batch.length === 0) {
                  break;
                }
                page += 1;
              }
              return items;
            })
          );

          perVideoResponses.forEach((res) => {
            if (res.status === 'fulfilled') {
              collected = collected.concat(res.value);
            }
          });
        } else if (selectedVideoId === 'ALL') {
          // Fallback to /dashboard/timeline/ when no owned videos are listed (e.g., authority role)
          const tlRes = await api.get('/dashboard/timeline/');
          const rawTl = tlRes.data?.timeline_events ?? tlRes.data?.results ?? tlRes.data;
          const tlList: RiskEventRecord[] = Array.isArray(rawTl) ? rawTl : [];
          collected =
            filterLevel === 'ALL'
              ? tlList
              : tlList.filter((ev) => (ev.risk_level || '').toUpperCase() === filterLevel);
        }

        setEvents(collected);
      } catch (err: any) {
        const msg =
          err?.response?.data?.detail ||
          err?.response?.data?.message ||
          'Unable to load risk events. Verify the backend API is running and try again.';
        setError(msg);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [filterLevel, selectedVideoId]
  );

  useEffect(() => {
    fetchRiskEvents(true);
  }, [fetchRiskEvents]);

  // Reset pagination whenever filters or sort change
  useEffect(() => {
    setCurrentPage(1);
    setExpandedKey(null);
  }, [filterLevel, searchTerm, sortBy, selectedVideoId]);

  const filteredAndSortedEvents = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();

    const filtered = events.filter((ev) => {
      const level = (ev.risk_level || 'LOW').toUpperCase();
      if (filterLevel !== 'ALL' && level !== filterLevel) return false;
      if (selectedVideoId !== 'ALL' && ev.video != null && String(ev.video) !== selectedVideoId) {
        return false;
      }
      if (!query) return true;

      const idMatch = String(ev.event_id ?? ev.id).toLowerCase().includes(query);
      const levelMatch = level.toLowerCase().includes(query);
      const videoMatch = (ev.video_filename || '').toLowerCase().includes(query);
      const vehiclesMatch = Array.isArray(ev.vehicles)
        ? ev.vehicles.some((v) => `v#${v}`.includes(query) || String(v).includes(query))
        : false;
      const reasonMatch = Array.isArray(ev.risk_reasons)
        ? ev.risk_reasons.some((r) => String(r).toLowerCase().includes(query))
        : false;

      return idMatch || levelMatch || videoMatch || vehiclesMatch || reasonMatch;
    });

    const sorted = [...filtered];
    if (sortBy === 'SCORE_DESC') {
      sorted.sort((a, b) => (b.risk_score ?? 0) - (a.risk_score ?? 0));
    } else if (sortBy === 'TTC_ASC') {
      sorted.sort((a, b) => {
        const aTtc = typeof a.ttc === 'number' ? a.ttc : Number.POSITIVE_INFINITY;
        const bTtc = typeof b.ttc === 'number' ? b.ttc : Number.POSITIVE_INFINITY;
        if (aTtc !== bTtc) return aTtc - bTtc;
        return (b.risk_score ?? 0) - (a.risk_score ?? 0);
      });
    } else {
      sorted.sort((a, b) => {
        const timeDiff = (a.start_time ?? 0) - (b.start_time ?? 0);
        if (timeDiff !== 0) return timeDiff;
        return (a.event_id ?? a.id) - (b.event_id ?? b.id);
      });
    }

    return sorted;
  }, [events, filterLevel, selectedVideoId, searchTerm, sortBy]);

  const totalMatching = filteredAndSortedEvents.length;
  const totalPages = Math.max(1, Math.ceil(totalMatching / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const startIdx = (safePage - 1) * PAGE_SIZE;
  const pagedEvents = filteredAndSortedEvents.slice(startIdx, startIdx + PAGE_SIZE);

  const hasActiveFilters =
    filterLevel !== 'ALL' || searchTerm.trim() !== '' || selectedVideoId !== 'ALL';

  const handleResetFilters = () => {
    setFilterLevel('ALL');
    setSearchTerm('');
    setSelectedVideoId('ALL');
    setSortBy('SCORE_DESC');
    setCurrentPage(1);
    setExpandedKey(null);
  };

  const severityTabs: Array<{ key: SeverityFilter; label: string; count: number | null }> = [
    { key: 'ALL', label: 'All', count: levelCounts.ALL },
    { key: 'HIGH', label: 'High', count: levelCounts.HIGH },
    { key: 'MEDIUM', label: 'Medium', count: levelCounts.MEDIUM },
    { key: 'LOW', label: 'Low', count: levelCounts.LOW },
  ];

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
            Risk Events Directory
          </h2>
          <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
            Search, filter, and inspect detected vehicle conflict interactions
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <span className="pill-neutral tabular-nums" style={{ padding: '6px 11px' }}>
            {totalMatching.toLocaleString()} {totalMatching === 1 ? 'matching event' : 'matching events'}
          </span>

          <button
            type="button"
            onClick={() => fetchRiskEvents(false)}
            disabled={refreshing}
            className="btn-secondary"
          >
            <RefreshCw
              className={refreshing ? 'spin' : undefined}
              style={{ width: '15px', height: '15px', color: 'var(--text-secondary)' }}
            />
            <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
          </button>

          <Link to="/reports" className="btn-secondary" style={{ textDecoration: 'none' }}>
            <FileText style={{ width: '15px', height: '15px', color: 'var(--accent-forest)' }} />
            <span>Export Reports</span>
          </Link>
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
            onClick={() => fetchRiskEvents(false)}
            className="btn-secondary"
            style={{ borderColor: 'var(--risk-high-border)', color: 'var(--risk-high)', padding: '6px 12px' }}
          >
            Retry
          </button>
        </div>
      )}

      {/* 2. Warm Linen Triage & Filter Toolbar */}
      <div
        className="surface-card"
        style={{
          padding: '14px 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <div className="jobs-filter-bar" role="tablist" aria-label="Filter risk events by severity">
          {severityTabs.map((tab) => {
            const isSelected = filterLevel === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setFilterLevel(tab.key)}
                className={`jobs-filter-tab${isSelected ? ' active' : ''}`}
              >
                <span>{tab.label}</span>
                {tab.count !== null && (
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
                    {tab.count.toLocaleString()}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', flex: '1 1 320px', justifyContent: 'flex-end' }}>
          <div style={{ position: 'relative', flex: '1 1 220px', maxWidth: '300px', minWidth: '180px' }}>
            <Search
              style={{
                position: 'absolute',
                left: '11px',
                top: '50%',
                transform: 'translateY(-50%)',
                width: '15px',
                height: '15px',
                color: 'var(--text-muted)',
                pointerEvents: 'none',
              }}
            />
            <input
              type="text"
              placeholder="Search event ID, vehicle, or video..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="input-warm"
              style={{ width: '100%', padding: '8px 12px 8px 34px' }}
              aria-label="Search risk events"
            />
          </div>

          {videos.length > 1 && (
            <select
              value={selectedVideoId}
              onChange={(e) => setSelectedVideoId(e.target.value)}
              className="select-warm"
              style={{ padding: '8px 12px', maxWidth: '210px' }}
              aria-label="Filter by video"
            >
              <option value="ALL">All Videos ({videos.length})</option>
              {videos.map((v) => (
                <option key={v.id} value={String(v.id)}>
                  {v.filename}
                </option>
              ))}
            </select>
          )}

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortOption)}
            className="select-warm"
            style={{ padding: '8px 12px' }}
            aria-label="Sort risk events"
          >
            <option value="SCORE_DESC">Sort: Highest Risk Score</option>
            <option value="TTC_ASC">Sort: Lowest TTC</option>
            <option value="CHRONOLOGICAL">Sort: Chronological (Event ID)</option>
          </select>
        </div>
      </div>

      {/* 3, 4 & 5. Conflict Table / Loading / Empty / Pagination */}
      {loading ? (
        <TableSkeleton />
      ) : pagedEvents.length === 0 ? (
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
            <ShieldCheck style={{ width: '22px', height: '22px' }} />
          </div>
          <h3 className="brand-font" style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--text-ink)' }}>
            No matching risk events
          </h3>
          <p style={{ fontSize: '0.86rem', color: 'var(--text-secondary)', maxWidth: '420px' }}>
            {hasActiveFilters
              ? 'No conflict records matched your current severity, video, or search filters.'
              : 'No risk events have been recorded yet. Process a traffic video to populate conflict telemetry.'}
          </p>
          {hasActiveFilters && (
            <button type="button" onClick={handleResetFilters} className="btn-secondary" style={{ marginTop: '4px' }}>
              <RotateCcw style={{ width: '15px', height: '15px' }} />
              <span>Reset Filters</span>
            </button>
          )}
        </div>
      ) : (
        <div className="surface-card" style={{ overflow: 'hidden' }}>
          <div style={{ width: '100%', overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
              <thead className="risk-table-head">
                <tr>
                  <th>Event</th>
                  <th>Time Window</th>
                  <th>Vehicles Involved</th>
                  <th>Physics Telemetry</th>
                  <th>Risk Level</th>
                  <th>Risk Score</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {pagedEvents.map((ev) => {
                  const rowKey = `${ev.video ?? 'tl'}-${ev.id}`;
                  const isExpanded = expandedKey === rowKey;
                  const scoreNum = typeof ev.risk_score === 'number' ? ev.risk_score : 0;
                  const scorePct = Math.min(100, Math.max(0, scoreNum * 100));
                  const barColor = getRiskBarColor(ev.risk_level);
                  const hasCriticalTtc = typeof ev.ttc === 'number' && ev.ttc < 2.0;

                  const videoRoute = ev.video
                    ? `/videos/${ev.video}${typeof ev.start_time === 'number' ? `?t=${ev.start_time.toFixed(1)}` : ''}`
                    : null;

                  return (
                    <React.Fragment key={rowKey}>
                      <tr
                        className={`risk-table-row${isExpanded ? ' expanded' : ''}`}
                        onClick={() => setExpandedKey(isExpanded ? null : rowKey)}
                      >
                        {/* Event */}
                        <td style={{ padding: '13px 14px' }}>
                          <div className="tabular-nums" style={{ fontWeight: 700, color: 'var(--text-ink)' }}>
                            Event #{ev.event_id ?? ev.id}
                          </div>
                          {(ev.video_filename || ev.video) && (
                            <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                              {ev.video_filename || `Video #${ev.video}`}
                            </div>
                          )}
                        </td>

                        {/* Time Window */}
                        <td className="tabular-nums" style={{ padding: '13px 14px', color: 'var(--text-ink)', whiteSpace: 'nowrap' }}>
                          {typeof ev.start_time === 'number'
                            ? `${ev.start_time.toFixed(1)}s – ${(ev.end_time ?? ev.start_time).toFixed(1)}s`
                            : '—'}
                        </td>

                        {/* Vehicles Involved */}
                        <td style={{ padding: '13px 14px' }}>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                            {(ev.vehicles && ev.vehicles.length > 0 ? ev.vehicles : [1, 2]).map((v, idx, arr) => (
                              <React.Fragment key={`${v}-${idx}`}>
                                <span
                                  className="tabular-nums"
                                  style={{
                                    backgroundColor: 'var(--bg-inset)',
                                    border: '1px solid var(--border-hairline)',
                                    color: 'var(--text-ink)',
                                    borderRadius: '6px',
                                    padding: '2px 7px',
                                    fontSize: '0.74rem',
                                    fontWeight: 600,
                                  }}
                                >
                                  V#{v}
                                </span>
                                {idx < arr.length - 1 && (
                                  <span style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>&harr;</span>
                                )}
                              </React.Fragment>
                            ))}
                          </div>
                        </td>

                        {/* Physics Telemetry (TTC & Min Dist) */}
                        <td className="tabular-nums" style={{ padding: '13px 14px', whiteSpace: 'nowrap' }}>
                          <div
                            style={{
                              fontWeight: 700,
                              color: hasCriticalTtc
                                ? 'var(--risk-high)'
                                : typeof ev.ttc === 'number'
                                ? 'var(--text-ink)'
                                : 'var(--text-muted)',
                            }}
                          >
                            {typeof ev.ttc === 'number' ? `TTC ${ev.ttc.toFixed(2)}s` : 'TTC —'}
                          </div>
                          {typeof ev.minimum_distance === 'number' && (
                            <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                              Dist {ev.minimum_distance.toFixed(1)} px
                            </div>
                          )}
                        </td>

                        {/* Risk Level */}
                        <td style={{ padding: '13px 14px' }}>
                          <span className={getRiskBadgeClass(ev.risk_level)}>{ev.risk_level}</span>
                        </td>

                        {/* Risk Score + Meter */}
                        <td style={{ padding: '13px 14px', minWidth: '130px' }}>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                            <span className="tabular-nums" style={{ fontWeight: 800, color: 'var(--text-ink)' }}>
                              {scoreNum.toFixed(3)}
                            </span>
                            <div
                              style={{
                                width: '100%',
                                maxWidth: '110px',
                                height: '6px',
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
                          </div>
                        </td>

                        {/* Actions */}
                        <td
                          style={{ padding: '13px 14px', textAlign: 'right', whiteSpace: 'nowrap' }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                            <button
                              type="button"
                              onClick={() => setExpandedKey(isExpanded ? null : rowKey)}
                              className="btn-ghost"
                              style={{ padding: '5px 9px', fontSize: '0.78rem' }}
                              aria-expanded={isExpanded}
                            >
                              <span>Details</span>
                              {isExpanded ? (
                                <ChevronUp style={{ width: '14px', height: '14px' }} />
                              ) : (
                                <ChevronDown style={{ width: '14px', height: '14px' }} />
                              )}
                            </button>

                            {videoRoute && (
                              <button
                                type="button"
                                onClick={() => navigate(videoRoute)}
                                className="btn-secondary"
                                style={{ padding: '5px 10px', fontSize: '0.76rem' }}
                              >
                                <span>Open Video</span>
                                <ArrowRight style={{ width: '13px', height: '13px', color: 'var(--accent-forest)' }} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>

                      {/* 4. Inline Expandable Event Inspector */}
                      {isExpanded && (
                        <tr>
                          <td colSpan={7} className="risk-inspector-panel">
                            <div className="risk-inspector-grid">
                              {/* Hybrid Decision Audit */}
                              <div
                                style={{
                                  backgroundColor: 'var(--bg-elevated)',
                                  border: '1px solid var(--border-hairline)',
                                  borderRadius: '10px',
                                  padding: '12px 14px',
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: '6px',
                                }}
                              >
                                <div style={{ fontSize: '0.7rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)' }}>
                                  Hybrid ML Decision Audit
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem' }}>
                                  <span style={{ color: 'var(--text-secondary)' }}>Decision Source</span>
                                  <strong style={{ color: 'var(--accent-forest)' }}>{ev.decision_source || 'Rule_Override'}</strong>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem' }}>
                                  <span style={{ color: 'var(--text-secondary)' }}>Final Risk</span>
                                  <strong style={{ color: 'var(--text-ink)' }}>{ev.final_risk || ev.risk_level}</strong>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem' }}>
                                  <span style={{ color: 'var(--text-secondary)' }}>ML Prediction</span>
                                  <strong className="tabular-nums" style={{ color: 'var(--text-ink)' }}>
                                    {ev.ml_prediction || 'N/A'}
                                    {typeof ev.ml_confidence === 'number'
                                      ? ` (${(ev.ml_confidence * 100).toFixed(1)}%)`
                                      : ''}
                                  </strong>
                                </div>
                              </div>

                              {/* Kinematic Telemetry */}
                              <div
                                style={{
                                  backgroundColor: 'var(--bg-elevated)',
                                  border: '1px solid var(--border-hairline)',
                                  borderRadius: '10px',
                                  padding: '12px 14px',
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: '6px',
                                }}
                              >
                                <div style={{ fontSize: '0.7rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)' }}>
                                  Kinematic &amp; Spatial Telemetry
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem' }}>
                                  <span style={{ color: 'var(--text-secondary)' }}>Closing Speed</span>
                                  <strong className="tabular-nums" style={{ color: 'var(--text-ink)' }}>
                                    {typeof ev.closing_speed === 'number' ? `${ev.closing_speed.toFixed(1)} px/s` : 'N/A'}
                                  </strong>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem' }}>
                                  <span style={{ color: 'var(--text-secondary)' }}>Min Distance / PET</span>
                                  <strong className="tabular-nums" style={{ color: 'var(--text-ink)' }}>
                                    {typeof ev.minimum_distance === 'number' ? `${ev.minimum_distance.toFixed(1)} px` : 'N/A'}
                                    {typeof ev.pet === 'number' ? ` • PET ${ev.pet.toFixed(2)}s` : ''}
                                  </strong>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem' }}>
                                  <span style={{ color: 'var(--text-secondary)' }}>Vehicle Classes</span>
                                  <strong style={{ color: 'var(--text-ink)' }}>
                                    {Array.isArray(ev.vehicle_classes) && ev.vehicle_classes.length > 0
                                      ? ev.vehicle_classes.join(', ')
                                      : 'N/A'}
                                  </strong>
                                </div>
                              </div>

                              {/* Risk Reasons & Quick Links */}
                              <div
                                style={{
                                  backgroundColor: 'var(--bg-elevated)',
                                  border: '1px solid var(--border-hairline)',
                                  borderRadius: '10px',
                                  padding: '12px 14px',
                                  display: 'flex',
                                  flexDirection: 'column',
                                  justifyContent: 'space-between',
                                  gap: '8px',
                                }}
                              >
                                <div>
                                  <div style={{ fontSize: '0.7rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)', marginBottom: '6px' }}>
                                    Risk Reasons &amp; Context
                                  </div>
                                  {Array.isArray(ev.risk_reasons) && ev.risk_reasons.length > 0 ? (
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px' }}>
                                      {ev.risk_reasons.map((reason, rIdx) => (
                                        <span key={rIdx} className="pill-neutral" style={{ fontSize: '0.72rem' }}>
                                          {reason}
                                        </span>
                                      ))}
                                    </div>
                                  ) : (
                                    <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                                      No additional risk reason tags recorded.
                                    </span>
                                  )}
                                </div>

                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', paddingTop: '4px' }}>
                                  {videoRoute && (
                                    <Link to={videoRoute} className="btn-ghost" style={{ padding: '4px 8px', fontSize: '0.76rem' }}>
                                      <ExternalLink style={{ width: '13px', height: '13px' }} />
                                      <span>Open Video Workspace</span>
                                    </Link>
                                  )}
                                  {canSeeJobs && (
                                    <Link to="/jobs" className="btn-ghost" style={{ padding: '4px 8px', fontSize: '0.76rem' }}>
                                      <Cpu style={{ width: '13px', height: '13px' }} />
                                      <span>View Pipeline Jobs</span>
                                    </Link>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* 5. Pagination Controls */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              padding: '14px 18px',
              backgroundColor: 'var(--bg-canvas)',
              borderTop: '1px solid var(--border-hairline)',
              flexWrap: 'wrap',
            }}
          >
            <span className="tabular-nums" style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              Showing {(startIdx + 1).toLocaleString()}–{Math.min(startIdx + PAGE_SIZE, totalMatching).toLocaleString()} of{' '}
              {totalMatching.toLocaleString()} events (Page {safePage} of {totalPages})
            </span>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="btn-secondary"
                style={{ padding: '6px 12px', fontSize: '0.8rem' }}
              >
                <ChevronLeft style={{ width: '15px', height: '15px' }} />
                <span>Previous</span>
              </button>

              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="btn-secondary"
                style={{ padding: '6px 12px', fontSize: '0.8rem' }}
              >
                <span>Next</span>
                <ChevronRight style={{ width: '15px', height: '15px' }} />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
