import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import api from '../api/client';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  LayoutGrid,
  List,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';

interface VideoOption {
  id: number;
  filename: string;
  status?: string;
}

interface ReportItem {
  id: number;
  video: number;
  video_filename?: string;
  report_type: 'PDF' | 'CSV' | string;
  created_at: string;
  status?: string;
}

type FormatFilter = 'ALL' | 'PDF' | 'CSV';
type ViewMode = 'GRID' | 'LIST';

interface StatusToast {
  kind: 'success' | 'error';
  message: string;
}

interface RiskEventTelemetry {
  id: number;
  event_id?: number;
  start_time?: number;
  end_time?: number;
  vehicles?: number[];
  risk_level: string;
  risk_score: number;
  ttc?: number | null;
  minimum_distance?: number | null;
}

interface VideoTelemetryMetrics {
  totalEvents: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  highDensity: number;
  avgRiskScore: number;
  avgTtc: number | null;
  avgMinDist: number | null;
  worstEvent: RiskEventTelemetry | null;
}

const isAbortError = (err: unknown): boolean => {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: string };
  return e.name === 'CanceledError' || e.name === 'AbortError' || e.code === 'ERR_CANCELED';
};

const computeMetricsFromEvents = (events: RiskEventTelemetry[]): VideoTelemetryMetrics => {
  const totalEvents = events.length;
  let highCount = 0;
  let mediumCount = 0;
  let lowCount = 0;
  let riskSum = 0;
  let ttcSum = 0;
  let ttcCnt = 0;
  let distSum = 0;
  let distCnt = 0;
  let worstEvent: RiskEventTelemetry | null = null;

  const sevRank = (lvl: string): number => {
    const u = (lvl || 'LOW').toUpperCase();
    if (u === 'HIGH') return 2;
    if (u === 'MEDIUM') return 1;
    return 0;
  };

  for (const ev of events) {
    const upper = (ev.risk_level || 'LOW').toUpperCase();
    if (upper === 'HIGH') highCount += 1;
    else if (upper === 'MEDIUM') mediumCount += 1;
    else lowCount += 1;

    riskSum += typeof ev.risk_score === 'number' ? ev.risk_score : 0;
    if (typeof ev.ttc === 'number' && !Number.isNaN(ev.ttc)) {
      ttcSum += ev.ttc;
      ttcCnt += 1;
    }
    if (typeof ev.minimum_distance === 'number' && !Number.isNaN(ev.minimum_distance)) {
      distSum += ev.minimum_distance;
      distCnt += 1;
    }

    if (!worstEvent) {
      worstEvent = ev;
    } else {
      const evRank = sevRank(ev.risk_level);
      const wRank = sevRank(worstEvent.risk_level);
      if (
        evRank > wRank ||
        (evRank === wRank && (ev.risk_score ?? 0) > (worstEvent.risk_score ?? 0)) ||
        (evRank === wRank &&
          (ev.risk_score ?? 0) === (worstEvent.risk_score ?? 0) &&
          (ev.ttc ?? Number.POSITIVE_INFINITY) < (worstEvent.ttc ?? Number.POSITIVE_INFINITY))
      ) {
        worstEvent = ev;
      }
    }
  }

  return {
    totalEvents,
    highCount,
    mediumCount,
    lowCount,
    highDensity: totalEvents > 0 ? (highCount / totalEvents) * 100 : 0,
    avgRiskScore: totalEvents > 0 ? riskSum / totalEvents : 0,
    avgTtc: ttcCnt > 0 ? ttcSum / ttcCnt : null,
    avgMinDist: distCnt > 0 ? distSum / distCnt : null,
    worstEvent,
  };
};

const fetchVideoTelemetryMetrics = async (
  videoId: number,
  signal: AbortSignal
): Promise<VideoTelemetryMetrics> => {
  const allEvents: RiskEventTelemetry[] = [];
  let page = 1;
  const maxPages = 25;

  while (page <= maxPages) {
    const res = await api.get(`/videos/${videoId}/risk-events/`, {
      params: { page },
      signal,
    });
    const raw = res.data?.results ?? res.data;
    const batch: RiskEventTelemetry[] = Array.isArray(raw) ? raw : [];
    allEvents.push(...batch);
    if (!res.data?.next || batch.length === 0) {
      break;
    }
    page += 1;
  }

  return computeMetricsFromEvents(allEvents);
};

const computeSafetyScoreAndGrade = (
  m: VideoTelemetryMetrics | null
): { index: number | null; grade: 'A' | 'B' | 'C' | 'D' | 'F' | 'N/A'; stampClass: string } => {
  if (!m || m.totalEvents === 0) {
    return { index: null, grade: 'N/A', stampClass: 'grade-stamp-na' };
  }
  const highPenalty = Math.min(45, m.highDensity * 1.4);
  const riskPenalty = Math.min(35, m.avgRiskScore * 45);
  const ttcPenalty =
    m.avgTtc !== null && m.avgTtc > 0 ? Math.max(0, Math.min(20, (3.5 - m.avgTtc) * 8)) : 0;
  const index = Math.round(Math.max(0, Math.min(100, 100 - highPenalty - riskPenalty - ttcPenalty)));

  if (index >= 90) return { index, grade: 'A', stampClass: 'grade-stamp-ab' };
  if (index >= 80) return { index, grade: 'B', stampClass: 'grade-stamp-ab' };
  if (index >= 65) return { index, grade: 'C', stampClass: 'grade-stamp-c' };
  if (index >= 50) return { index, grade: 'D', stampClass: 'grade-stamp-df' };
  return { index, grade: 'F', stampClass: 'grade-stamp-df' };
};

const computeComparisonDelta = (
  videoVal: number | null,
  baseVal: number | null,
  higherIsSafer: boolean
): { label: string; sentiment: 'safer' | 'riskier' | 'neutral'; halfBarPct: number } => {
  if (videoVal === null || baseVal === null) {
    return { label: 'N/A', sentiment: 'neutral', halfBarPct: 0 };
  }
  if (Math.abs(videoVal - baseVal) < 1e-6) {
    return { label: 'On par', sentiment: 'neutral', halfBarPct: 0 };
  }

  const improvementPct = higherIsSafer
    ? baseVal > 0
      ? ((videoVal - baseVal) / baseVal) * 100
      : videoVal > 0
      ? 100
      : 0
    : baseVal > 0
    ? ((baseVal - videoVal) / baseVal) * 100
    : videoVal > 0
    ? -100
    : 0;

  if (Math.abs(improvementPct) < 3) {
    return { label: 'On par', sentiment: 'neutral', halfBarPct: 0 };
  }

  const clampedHalf = Math.min(100, Math.max(10, Math.abs(improvementPct))) * 0.5;

  if (improvementPct >= 3) {
    const arrow = higherIsSafer ? '↑' : '↓';
    return {
      label: `${arrow} ${Math.round(improvementPct)}% safer`,
      sentiment: 'safer',
      halfBarPct: clampedHalf,
    };
  }

  // Worse than baseline
  if (!higherIsSafer) {
    const label =
      baseVal > 0 && videoVal / baseVal >= 1.5
        ? `↑ ${(videoVal / baseVal).toFixed(1)}× riskier`
        : `↑ ${Math.round(Math.abs(improvementPct))}% riskier`;
    return { label, sentiment: 'riskier', halfBarPct: clampedHalf };
  }

  const label =
    videoVal > 0 && baseVal / videoVal >= 1.5
      ? `↓ ${(baseVal / videoVal).toFixed(1)}× riskier`
      : `↓ ${Math.round(Math.abs(improvementPct))}% riskier`;
  return { label, sentiment: 'riskier', halfBarPct: clampedHalf };
};

const formatDisplayDate = (iso: string): string => {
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

const ArchiveSkeleton: React.FC = () => (
  <div className="reports-archive-grid">
    {[0, 1, 2].map((idx) => (
      <div
        key={idx}
        className="surface-card"
        style={{ padding: '18px', display: 'flex', flexDirection: 'column', gap: '14px' }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div className="skeleton" style={{ width: '80px', height: '24px', borderRadius: '9999px' }} />
          <div className="skeleton" style={{ width: '36px', height: '36px', borderRadius: '8px' }} />
        </div>
        <div className="skeleton" style={{ width: '85%', height: '20px' }} />
        <div className="skeleton" style={{ width: '60%', height: '14px' }} />
        <div className="skeleton" style={{ width: '100%', height: '36px', marginTop: '6px' }} />
      </div>
    ))}
  </div>
);

export const ReportsPage: React.FC = () => {
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [videos, setVideos] = useState<VideoOption[]>([]);
  const [selectedVideoId, setSelectedVideoId] = useState<number | ''>('');
  const [activeFormat, setActiveFormat] = useState<'PDF' | 'CSV'>('PDF');

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<StatusToast | null>(null);
  const [sessionReportIds, setSessionReportIds] = useState<number[]>([]);

  const [formatFilter, setFormatFilter] = useState<FormatFilter>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [viewMode, setViewMode] = useState<ViewMode>('GRID');

  // Scorecard & Comparative Briefing state
  const [fleetBaseline, setFleetBaseline] = useState<VideoTelemetryMetrics | null>(null);
  const [videoMetrics, setVideoMetrics] = useState<VideoTelemetryMetrics | null>(null);
  const [metricsLoading, setMetricsLoading] = useState(false);
  const [metricsError, setMetricsError] = useState<string | null>(null);
  const [compareTarget, setCompareTarget] = useState<string>('FLEET');
  const [compareVideoMetrics, setCompareVideoMetrics] = useState<VideoTelemetryMetrics | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);
  const [copiedBriefing, setCopiedBriefing] = useState(false);

  const videoReqIdRef = useRef(0);
  const compareReqIdRef = useRef(0);
  const copyTimerRef = useRef<number | null>(null);

  const fetchAll = useCallback(async (isInitial = false) => {
    if (isInitial) {
      setLoading(true);
    } else {
      setRefreshing(true);
    }
    setError(null);

    try {
      const [reportsRes, videosRes, summaryRes] = await Promise.allSettled([
        api.get('/reports/'),
        api.get('/videos/'),
        api.get('/dashboard/summary/'),
      ]);

      if (reportsRes.status === 'rejected') {
        throw reportsRes.reason;
      }

      const rawReports = reportsRes.value.data?.results ?? reportsRes.value.data;
      setReports(Array.isArray(rawReports) ? rawReports : []);

      if (videosRes.status === 'fulfilled') {
        const rawVideos = videosRes.value.data?.results ?? videosRes.value.data;
        const videoList: VideoOption[] = Array.isArray(rawVideos) ? rawVideos : [];
        setVideos(videoList);
        if (videoList.length > 0) {
          setSelectedVideoId((prev) => (prev === '' ? videoList[0].id : prev));
        }
      }

      if (summaryRes.status === 'fulfilled' && summaryRes.value?.data) {
        const s = summaryRes.value.data;
        const high = s.risk_counts?.HIGH ?? 0;
        const med = s.risk_counts?.MEDIUM ?? 0;
        const low = s.risk_counts?.LOW ?? 0;
        const total = s.total_risk_events ?? high + med + low;
        const avgTtcRaw = s.averages?.avg_ttc;
        const avgDistRaw = s.averages?.avg_minimum_distance;
        setFleetBaseline({
          totalEvents: total,
          highCount: high,
          mediumCount: med,
          lowCount: low,
          highDensity: total > 0 ? (high / total) * 100 : 0,
          avgRiskScore: s.averages?.avg_risk_score ?? 0,
          avgTtc: typeof avgTtcRaw === 'number' && avgTtcRaw > 0 ? avgTtcRaw : null,
          avgMinDist: typeof avgDistRaw === 'number' && avgDistRaw > 0 ? avgDistRaw : null,
          worstEvent: null,
        });
      }
    } catch (err: any) {
      const msg =
        err?.response?.data?.detail ||
        err?.response?.data?.message ||
        'Unable to load published reports. Verify the backend server is reachable.';
      setError(msg);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchAll(true);
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, [fetchAll]);

  // Fetch per-video telemetry whenever SOURCE FOOTAGE changes (AbortController + request-id guard)
  useEffect(() => {
    if (!selectedVideoId) {
      setVideoMetrics(null);
      setMetricsError(null);
      setMetricsLoading(false);
      return undefined;
    }

    if (compareTarget === String(selectedVideoId)) {
      setCompareTarget('FLEET');
    }

    const controller = new AbortController();
    const reqId = ++videoReqIdRef.current;
    setMetricsLoading(true);
    setMetricsError(null);

    fetchVideoTelemetryMetrics(Number(selectedVideoId), controller.signal)
      .then((metrics) => {
        if (videoReqIdRef.current === reqId) {
          setVideoMetrics(metrics);
        }
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        if (videoReqIdRef.current === reqId) {
          setVideoMetrics(null);
          setMetricsError('Unable to load telemetry metrics for this video.');
        }
      })
      .finally(() => {
        if (videoReqIdRef.current === reqId) {
          setMetricsLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [selectedVideoId, compareTarget]);

  // Fetch comparison video telemetry when comparing against another video
  useEffect(() => {
    if (compareTarget === 'FLEET' || !compareTarget) {
      setCompareVideoMetrics(null);
      setCompareLoading(false);
      return undefined;
    }

    const targetId = Number(compareTarget);
    if (Number.isNaN(targetId)) {
      setCompareVideoMetrics(null);
      return undefined;
    }

    const controller = new AbortController();
    const reqId = ++compareReqIdRef.current;
    setCompareLoading(true);

    fetchVideoTelemetryMetrics(targetId, controller.signal)
      .then((metrics) => {
        if (compareReqIdRef.current === reqId) {
          setCompareVideoMetrics(metrics);
        }
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        if (compareReqIdRef.current === reqId) {
          setCompareVideoMetrics(null);
        }
      })
      .finally(() => {
        if (compareReqIdRef.current === reqId) {
          setCompareLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [compareTarget]);

  const handleGenerateReport = async (reportType: 'PDF' | 'CSV') => {
    if (!selectedVideoId) return;
    setGenerating(true);
    setToast(null);
    try {
      const res = await api.post(`/videos/${selectedVideoId}/reports/`, { report_type: reportType });
      const createdId = res.data?.id;
      if (typeof createdId === 'number') {
        setSessionReportIds((prev) => (prev.includes(createdId) ? prev : [...prev, createdId]));
      }
      setToast({
        kind: 'success',
        message: `${reportType} dossier generated successfully${createdId ? ` (Report #${createdId})` : ''}.`,
      });
      await fetchAll(false);
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        err?.response?.data?.detail ||
        `Failed to generate ${reportType} report. Please try again.`;
      setToast({ kind: 'error', message: msg });
    } finally {
      setGenerating(false);
    }
  };

  const handleDownloadReport = async (rep: ReportItem) => {
    setDownloadingId(rep.id);
    setToast(null);
    try {
      const res = await api.get(`/reports/${rep.id}/download/`, { responseType: 'blob' });
      const ext = rep.report_type?.toUpperCase() === 'CSV' ? 'csv' : 'pdf';
      const filename = rep.video ? `report_video_${rep.video}_${rep.id}.${ext}` : `report_${rep.id}.${ext}`;
      const blobUrl = window.URL.createObjectURL(res.data);
      try {
        const link = document.createElement('a');
        link.href = blobUrl;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      } finally {
        window.URL.revokeObjectURL(blobUrl);
      }
    } catch (err: any) {
      let msg =
        err?.response?.data?.message ||
        err?.response?.data?.detail ||
        `Unable to download Report #${rep.id}.`;

      if (err?.response?.data instanceof Blob) {
        try {
          const text = await err.response.data.text();
          const parsed = JSON.parse(text) as { message?: string; detail?: string };
          msg = parsed?.message || parsed?.detail || msg;
        } catch {
          // Keep fallback error message if response blob is not JSON
        }
      }

      setToast({ kind: 'error', message: msg });
    } finally {
      setDownloadingId(null);
    }
  };

  const selectedVideo = useMemo(
    () => videos.find((v) => v.id === selectedVideoId) || null,
    [videos, selectedVideoId]
  );

  const counts = useMemo(() => {
    const pdf = reports.filter((r) => (r.report_type || '').toUpperCase() === 'PDF').length;
    const csv = reports.filter((r) => (r.report_type || '').toUpperCase() === 'CSV').length;
    return { ALL: reports.length, PDF: pdf, CSV: csv };
  }, [reports]);

  const filteredReports = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return reports.filter((rep) => {
      const rType = (rep.report_type || '').toUpperCase();
      if (formatFilter !== 'ALL' && rType !== formatFilter) return false;
      if (!q) return true;
      const idMatch = String(rep.id).includes(q) || `report #${rep.id}`.includes(q);
      const videoMatch = (rep.video_filename || '').toLowerCase().includes(q);
      return idMatch || videoMatch;
    });
  }, [reports, formatFilter, searchTerm]);

  const altFormat: 'PDF' | 'CSV' = activeFormat === 'PDF' ? 'CSV' : 'PDF';
  const sessionSet = useMemo(() => new Set(sessionReportIds), [sessionReportIds]);

  const compareVideoOptions = useMemo(() => {
    const others = videos.filter((v) => v.id !== selectedVideoId);
    const completed = others.filter((v) => v.status === 'COMPLETED');
    return completed.length > 0 ? completed : others;
  }, [videos, selectedVideoId]);

  const activeBaseline = compareTarget === 'FLEET' ? fleetBaseline : compareVideoMetrics;
  const baselineLabel = useMemo(() => {
    if (compareTarget === 'FLEET') return 'Fleet Baseline';
    const match = videos.find((v) => String(v.id) === compareTarget);
    return match ? match.filename : `Video #${compareTarget}`;
  }, [compareTarget, videos]);

  const gradeInfo = useMemo(() => computeSafetyScoreAndGrade(videoMetrics), [videoMetrics]);

  const tugRows = useMemo(() => {
    const v = videoMetrics;
    const b = activeBaseline;
    return [
      {
        key: 'high_density',
        label: 'High-Risk Density',
        videoText: v ? `${v.highDensity.toFixed(1)}%` : '—',
        baseText: b ? `${b.highDensity.toFixed(1)}%` : '—',
        delta: computeComparisonDelta(v ? v.highDensity : null, b ? b.highDensity : null, false),
      },
      {
        key: 'avg_score',
        label: 'Average Risk Score',
        videoText: v ? v.avgRiskScore.toFixed(3) : '—',
        baseText: b ? b.avgRiskScore.toFixed(3) : '—',
        delta: computeComparisonDelta(v ? v.avgRiskScore : null, b ? b.avgRiskScore : null, false),
      },
      {
        key: 'avg_ttc',
        label: 'Average TTC',
        videoText: v && v.avgTtc !== null ? `${v.avgTtc.toFixed(2)}s` : '—',
        baseText: b && b.avgTtc !== null ? `${b.avgTtc.toFixed(2)}s` : '—',
        delta: computeComparisonDelta(v ? v.avgTtc : null, b ? b.avgTtc : null, true),
      },
      {
        key: 'avg_dist',
        label: 'Avg Min Clearance',
        videoText: v && v.avgMinDist !== null ? `${v.avgMinDist.toFixed(1)} px` : '—',
        baseText: b && b.avgMinDist !== null ? `${b.avgMinDist.toFixed(1)} px` : '—',
        delta: computeComparisonDelta(v ? v.avgMinDist : null, b ? b.avgMinDist : null, true),
      },
    ];
  }, [videoMetrics, activeBaseline]);

  const briefingText = useMemo(() => {
    if (!selectedVideo || !videoMetrics || videoMetrics.totalEvents === 0) return '';
    const vName = selectedVideo.filename;
    const { grade, index } = gradeInfo;
    const densityText = tugRows[0]?.delta.label || 'On par';
    const baseDensity = activeBaseline ? `${activeBaseline.highDensity.toFixed(1)}%` : 'N/A';
    const avgTtcStr = videoMetrics.avgTtc !== null ? `${videoMetrics.avgTtc.toFixed(2)}s` : 'N/A';

    let summary = `${vName} achieved Safety Grade ${grade} (Index ${index}/100) across ${videoMetrics.totalEvents.toLocaleString()} analyzed interactions, including ${videoMetrics.highCount.toLocaleString()} HIGH-risk conflicts (${videoMetrics.highDensity.toFixed(1)}%). `;
    summary += `Against ${baselineLabel}, high-risk density is ${densityText} (${videoMetrics.highDensity.toFixed(1)}% vs ${baseDensity}) with an average TTC of ${avgTtcStr}.`;

    const worst = videoMetrics.worstEvent;
    if (worst) {
      const pair =
        Array.isArray(worst.vehicles) && worst.vehicles.length > 0
          ? worst.vehicles.map((id) => `V#${id}`).join(' ↔ ')
          : 'vehicle pair';
      const win =
        typeof worst.start_time === 'number'
          ? `${worst.start_time.toFixed(1)}s–${(worst.end_time ?? worst.start_time).toFixed(1)}s`
          : 'recorded window';
      const worstTtc = typeof worst.ttc === 'number' ? `, TTC ${worst.ttc.toFixed(2)}s` : '';
      summary += ` Peak incident: Event #${worst.event_id ?? worst.id} involving ${pair} at ${win} (risk score ${(worst.risk_score ?? 0).toFixed(3)}${worstTtc}).`;
    }

    return summary;
  }, [selectedVideo, videoMetrics, gradeInfo, tugRows, activeBaseline, baselineLabel]);

  const handleCopyBriefing = async () => {
    if (!briefingText) return;
    try {
      await navigator.clipboard.writeText(briefingText);
      setCopiedBriefing(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedBriefing(false);
      }, 2000);
    } catch {
      setToast({ kind: 'error', message: 'Clipboard copy was blocked by browser permissions.' });
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px', minWidth: 0 }}>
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
            Safety Dossier &amp; Export Studio
          </h2>
          <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
            Publish executive PDF safety briefs and raw CSV conflict ledgers
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <span className="pill-neutral tabular-nums" style={{ padding: '6px 11px' }}>
            {reports.length.toLocaleString()} Published {reports.length === 1 ? 'Report' : 'Reports'}
          </span>

          <button
            type="button"
            onClick={() => fetchAll(false)}
            disabled={refreshing}
            className="btn-secondary"
          >
            <RefreshCw
              className={refreshing ? 'spin' : undefined}
              style={{ width: '15px', height: '15px', color: 'var(--text-secondary)' }}
            />
            <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Retryable Fetch Error Banner */}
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
            onClick={() => fetchAll(false)}
            className="btn-secondary"
            style={{ borderColor: 'var(--risk-high-border)', color: 'var(--risk-high)', padding: '6px 12px' }}
          >
            Retry
          </button>
        </div>
      )}

      {/* 2. Interactive Dossier Studio */}
      <section aria-label="Interactive Dossier Studio" className="surface-card" style={{ padding: '24px' }}>
        <div className="studio-split-grid">
          {/* Left Column: Publisher Controls */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '18px', minWidth: 0 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
              {/* Source Footage Selector */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                <label
                  htmlFor="source-footage-select"
                  style={{
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    letterSpacing: '0.07em',
                    textTransform: 'uppercase',
                    color: 'var(--text-secondary)',
                  }}
                >
                  Source Footage
                </label>
                <select
                  id="source-footage-select"
                  aria-label="Select source footage for report"
                  value={selectedVideoId}
                  onChange={(e) => setSelectedVideoId(e.target.value ? Number(e.target.value) : '')}
                  disabled={videos.length === 0}
                  className="select-warm"
                  style={{ width: '100%', padding: '10px 12px', fontWeight: 600 }}
                >
                  {videos.length === 0 ? (
                    <option value="">No source videos available for export</option>
                  ) : (
                    videos.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.filename} (Video #{v.id})
                      </option>
                    ))
                  )}
                </select>
              </div>

              {/* Selectable Format Cards */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                <span
                  style={{
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    letterSpacing: '0.07em',
                    textTransform: 'uppercase',
                    color: 'var(--text-secondary)',
                  }}
                >
                  Output Format
                </span>
                <div className="format-cards-grid">
                  {/* Executive PDF Brief Card */}
                  <button
                    type="button"
                    onClick={() => setActiveFormat('PDF')}
                    className={`format-card${activeFormat === 'PDF' ? ' active' : ''}`}
                    aria-pressed={activeFormat === 'PDF'}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                      <span className="badge-high" style={{ fontSize: '0.68rem', padding: '2px 8px' }}>
                        <FileText style={{ width: '12px', height: '12px' }} />
                        PDF
                      </span>
                      {activeFormat === 'PDF' && (
                        <span
                          style={{
                            width: '20px',
                            height: '20px',
                            borderRadius: '9999px',
                            backgroundColor: 'var(--accent-forest)',
                            color: '#FFFFFF',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <Check style={{ width: '12px', height: '12px' }} />
                        </span>
                      )}
                    </div>
                    <div style={{ fontWeight: 700, fontSize: '0.92rem', color: 'var(--text-ink)' }}>
                      Executive PDF Brief
                    </div>
                    <p style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                      Executive KPI summary, severity breakdown, Top-50 critical conflict table.
                    </p>
                  </button>

                  {/* Telemetry CSV Ledger Card */}
                  <button
                    type="button"
                    onClick={() => setActiveFormat('CSV')}
                    className={`format-card${activeFormat === 'CSV' ? ' active' : ''}`}
                    aria-pressed={activeFormat === 'CSV'}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                      <span className="badge-low" style={{ fontSize: '0.68rem', padding: '2px 8px' }}>
                        <FileSpreadsheet style={{ width: '12px', height: '12px' }} />
                        CSV
                      </span>
                      {activeFormat === 'CSV' && (
                        <span
                          style={{
                            width: '20px',
                            height: '20px',
                            borderRadius: '9999px',
                            backgroundColor: 'var(--accent-forest)',
                            color: '#FFFFFF',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <Check style={{ width: '12px', height: '12px' }} />
                        </span>
                      )}
                    </div>
                    <div style={{ fontWeight: 700, fontSize: '0.92rem', color: 'var(--text-ink)' }}>
                      Telemetry CSV Ledger
                    </div>
                    <p style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                      Full risk event rows, TTC &amp; min clearance, Hybrid ML &amp; rule scores.
                    </p>
                  </button>
                </div>
              </div>

              {/* Auto-Generated Executive Briefing */}
              {briefingText && (
                <div
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    border: '1px solid var(--border-hairline)',
                    borderRadius: '10px',
                    padding: '12px 14px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                    <span style={{ fontSize: '0.69rem', fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--accent-forest)' }}>
                      Auto-Briefing Summary
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyBriefing}
                      className="btn-secondary"
                      style={{ padding: '4px 10px', fontSize: '0.73rem' }}
                    >
                      {copiedBriefing ? (
                        <>
                          <Check style={{ width: '13px', height: '13px', color: 'var(--risk-low)' }} />
                          <span style={{ color: 'var(--risk-low)' }}>✓ Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy style={{ width: '13px', height: '13px', color: 'var(--text-secondary)' }} />
                          <span>Copy Briefing</span>
                        </>
                      )}
                    </button>
                  </div>

                  <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                    {briefingText}
                  </p>
                </div>
              )}
            </div>

            {/* Action Bar + Inline Toast */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => handleGenerateReport(activeFormat)}
                  disabled={!selectedVideoId || generating}
                  className="btn-primary"
                  style={{ flex: '1 1 220px', padding: '11px 18px' }}
                >
                  {generating ? (
                    <Loader2 className="spin" style={{ width: '16px', height: '16px' }} />
                  ) : activeFormat === 'PDF' ? (
                    <FileText style={{ width: '16px', height: '16px' }} />
                  ) : (
                    <FileSpreadsheet style={{ width: '16px', height: '16px' }} />
                  )}
                  <span>
                    {generating
                      ? `Publishing ${activeFormat}...`
                      : activeFormat === 'PDF'
                      ? 'Generate Executive PDF'
                      : 'Export Raw CSV Ledger'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => handleGenerateReport(altFormat)}
                  disabled={!selectedVideoId || generating}
                  className="btn-secondary"
                  style={{ padding: '10px 14px' }}
                  title={`Quick export ${altFormat}`}
                >
                  {altFormat === 'CSV' ? (
                    <FileSpreadsheet style={{ width: '15px', height: '15px', color: 'var(--risk-low)' }} />
                  ) : (
                    <FileText style={{ width: '15px', height: '15px', color: 'var(--risk-high)' }} />
                  )}
                  <span>Quick {altFormat}</span>
                </button>
              </div>

              {toast && (
                <div
                  role="status"
                  style={{
                    backgroundColor: toast.kind === 'success' ? 'var(--risk-low-bg)' : 'var(--risk-high-bg)',
                    border: `1px solid ${toast.kind === 'success' ? 'var(--risk-low-border)' : 'var(--risk-high-border)'}`,
                    color: toast.kind === 'success' ? 'var(--risk-low)' : 'var(--risk-high)',
                    borderRadius: '8px',
                    padding: '9px 12px',
                    fontSize: '0.8rem',
                    fontWeight: 600,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                  }}
                >
                  {toast.kind === 'success' ? (
                    <CheckCircle2 style={{ width: '15px', height: '15px', flexShrink: 0 }} />
                  ) : (
                    <AlertTriangle style={{ width: '15px', height: '15px', flexShrink: 0 }} />
                  )}
                  <span>{toast.message}</span>
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Safety Grade Scorecard & Comparative Briefing */}
          <div className="scorecard-panel" aria-label="Safety Grade Scorecard and Comparative Briefing">
            {/* Compare Selector Top Bar */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '0.7rem', fontWeight: 700, letterSpacing: '0.07em', textTransform: 'uppercase', color: 'var(--text-muted)' }}>
                Live Safety Scorecard &bull; {activeFormat} Brief
              </span>

              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <label htmlFor="compare-baseline-select" style={{ fontSize: '0.73rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
                  Compare vs.
                </label>
                <select
                  id="compare-baseline-select"
                  value={compareTarget}
                  onChange={(e) => setCompareTarget(e.target.value)}
                  className="select-warm"
                  style={{ padding: '5px 9px', fontSize: '0.76rem', maxWidth: '185px' }}
                >
                  <option value="FLEET">Fleet Baseline (All Videos)</option>
                  {compareVideoOptions.map((v) => (
                    <option key={v.id} value={String(v.id)}>
                      {v.filename} (#{v.id})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {metricsLoading ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div className="skeleton" style={{ width: '46px', height: '46px', borderRadius: '10px' }} />
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <div className="skeleton" style={{ width: '55%', height: '16px' }} />
                    <div className="skeleton" style={{ width: '75%', height: '13px' }} />
                  </div>
                </div>
                <div className="skeleton" style={{ width: '100%', height: '150px', borderRadius: '10px' }} />
                <div className="skeleton" style={{ width: '100%', height: '82px', borderRadius: '10px' }} />
              </div>
            ) : metricsError ? (
              <div
                role="alert"
                style={{
                  backgroundColor: 'var(--risk-high-bg)',
                  border: '1px solid var(--risk-high-border)',
                  color: 'var(--risk-high)',
                  borderRadius: '10px',
                  padding: '16px',
                  fontSize: '0.82rem',
                  fontWeight: 500,
                }}
              >
                {metricsError}
              </div>
            ) : !selectedVideo || !videoMetrics || videoMetrics.totalEvents === 0 ? (
              <div
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  border: '1px solid var(--border-hairline)',
                  borderRadius: '10px',
                  padding: '28px 18px',
                  textAlign: 'center',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '10px',
                }}
              >
                <div className="grade-stamp grade-stamp-na" style={{ fontSize: '0.95rem' }}>
                  N/A
                </div>
                <div style={{ fontWeight: 700, fontSize: '0.92rem', color: 'var(--text-ink)' }}>
                  {selectedVideo ? `No analyzed risk events for ${selectedVideo.filename}` : 'No source video selected'}
                </div>
                <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', maxWidth: '340px' }}>
                  {selectedVideo
                    ? 'This footage has zero recorded conflict events yet. Process the video to unlock its Safety Grade and comparative briefing.'
                    : 'Upload and process a traffic video to populate live scorecard telemetry.'}
                </p>
              </div>
            ) : (
              <>
                {/* 2. Safety Grade Header */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                    <div
                      className={`grade-stamp ${gradeInfo.stampClass}`}
                      aria-label={`Safety Grade ${gradeInfo.grade}`}
                    >
                      {gradeInfo.grade}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div
                        className="brand-font"
                        style={{
                          fontSize: '0.98rem',
                          fontWeight: 800,
                          color: 'var(--text-ink)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {selectedVideo.filename}
                      </div>
                      <div className="tabular-nums" style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                        Safety Index: <strong style={{ color: 'var(--text-ink)' }}>{gradeInfo.index}/100</strong>
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <span className="pill-neutral tabular-nums" style={{ fontSize: '0.7rem' }}>
                      {videoMetrics.totalEvents.toLocaleString()} events
                    </span>
                    <span className={videoMetrics.highCount > 0 ? 'badge-high tabular-nums' : 'badge-low tabular-nums'} style={{ fontSize: '0.7rem' }}>
                      {videoMetrics.highCount.toLocaleString()} HIGH
                    </span>
                  </div>
                </div>

                {/* 3. Video-vs-Baseline Tug-of-War Delta Bars */}
                <div className="tug-container" aria-label="Video versus baseline telemetry comparison">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.67rem', fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--text-muted)' }}>
                    <span>Metric vs. {baselineLabel}</span>
                    <span>{compareLoading ? 'Updating comparison...' : '← Riskier | Safer →'}</span>
                  </div>

                  {tugRows.map((row) => {
                    const pillClass =
                      row.delta.sentiment === 'safer'
                        ? 'badge-low'
                        : row.delta.sentiment === 'riskier'
                        ? 'badge-high'
                        : 'pill-neutral';

                    return (
                      <div key={row.key} className="tug-row">
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', fontSize: '0.76rem' }}>
                          <span style={{ fontWeight: 600, color: 'var(--text-ink)' }}>{row.label}</span>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                            <span className="tabular-nums" style={{ fontWeight: 700, color: 'var(--text-ink)' }}>
                              {row.videoText}
                            </span>
                            <span className="tabular-nums" style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                              vs {row.baseText}
                            </span>
                            <span className={`${pillClass} tabular-nums`} style={{ fontSize: '0.65rem', padding: '1px 7px' }}>
                              {row.delta.label}
                            </span>
                          </div>
                        </div>

                        <div className="tug-track">
                          <div className="tug-center-tick" />
                          {row.delta.sentiment === 'safer' && row.delta.halfBarPct > 0 && (
                            <div
                              style={{
                                position: 'absolute',
                                left: '50%',
                                top: 0,
                                bottom: 0,
                                width: `${row.delta.halfBarPct}%`,
                                backgroundColor: 'var(--risk-low)',
                                transition: 'width 0.3s ease',
                              }}
                            />
                          )}
                          {row.delta.sentiment === 'riskier' && row.delta.halfBarPct > 0 && (
                            <div
                              style={{
                                position: 'absolute',
                                right: '50%',
                                top: 0,
                                bottom: 0,
                                width: `${row.delta.halfBarPct}%`,
                                backgroundColor: 'var(--risk-high)',
                                transition: 'width 0.3s ease',
                              }}
                            />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* 4. Peak Incident Callout */}
                {videoMetrics.worstEvent && (() => {
                  const worst = videoMetrics.worstEvent;
                  const isWorstHigh = (worst.risk_level || '').toUpperCase() === 'HIGH';
                  const pair =
                    Array.isArray(worst.vehicles) && worst.vehicles.length > 0
                      ? worst.vehicles.map((id) => `V#${id}`).join(' ↔ ')
                      : 'Vehicle Pair';
                  const win =
                    typeof worst.start_time === 'number'
                      ? `${worst.start_time.toFixed(1)}s–${(worst.end_time ?? worst.start_time).toFixed(1)}s`
                      : '—';

                  return (
                    <div
                      style={{
                        backgroundColor: isWorstHigh ? 'var(--risk-high-bg)' : 'var(--accent-warm)',
                        border: `1px solid ${isWorstHigh ? 'var(--risk-high-border)' : '#E5D69B'}`,
                        borderRadius: '8px',
                        padding: '9px 12px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '10px',
                        flexWrap: 'wrap',
                        fontSize: '0.76rem',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '7px', color: isWorstHigh ? 'var(--risk-high)' : '#6B4D0E', fontWeight: 700 }}>
                        {isWorstHigh ? (
                          <ShieldAlert style={{ width: '15px', height: '15px', flexShrink: 0 }} />
                        ) : (
                          <ShieldCheck style={{ width: '15px', height: '15px', flexShrink: 0 }} />
                        )}
                        <span>
                          Peak Incident: Event #{worst.event_id ?? worst.id} &bull; {pair}
                        </span>
                      </div>

                      <div className="tabular-nums" style={{ display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--text-ink)', fontWeight: 600 }}>
                        <span>{win}</span>
                        <span>{typeof worst.ttc === 'number' ? `TTC ${worst.ttc.toFixed(2)}s` : 'TTC N/A'}</span>
                        <span>Score {(worst.risk_score ?? 0).toFixed(3)}</span>
                      </div>
                    </div>
                  );
                })()}
              </>
            )}
          </div>
        </div>
      </section>

      {/* 3. Tactile Dossier Archive */}
      <section aria-label="Published Dossiers Archive" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        {/* Archive Toolbar */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}>
            <h3 className="brand-font" style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--text-ink)' }}>
              Published Dossiers
            </h3>

            <div className="jobs-filter-bar" role="tablist" aria-label="Filter published reports by format">
              {(
                [
                  { key: 'ALL', label: 'All', count: counts.ALL },
                  { key: 'PDF', label: 'PDF', count: counts.PDF },
                  { key: 'CSV', label: 'CSV', count: counts.CSV },
                ] as const
              ).map((tab) => {
                const isSelected = formatFilter === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => setFormatFilter(tab.key)}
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
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <div style={{ position: 'relative', minWidth: '210px' }}>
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
                placeholder="Search report ID or video..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="input-warm"
                style={{ width: '100%', padding: '8px 12px 8px 34px' }}
                aria-label="Search published reports"
              />
            </div>

            <div className="jobs-filter-bar" role="group" aria-label="Toggle archive layout">
              <button
                type="button"
                onClick={() => setViewMode('GRID')}
                className={`jobs-filter-tab${viewMode === 'GRID' ? ' active' : ''}`}
                style={{ padding: '6px 10px' }}
                title="Grid view"
                aria-pressed={viewMode === 'GRID'}
              >
                <LayoutGrid style={{ width: '15px', height: '15px' }} />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('LIST')}
                className={`jobs-filter-tab${viewMode === 'LIST' ? ' active' : ''}`}
                style={{ padding: '6px 10px' }}
                title="List view"
                aria-pressed={viewMode === 'LIST'}
              >
                <List style={{ width: '15px', height: '15px' }} />
              </button>
            </div>
          </div>
        </div>

        {/* Archive Content */}
        {loading ? (
          <ArchiveSkeleton />
        ) : filteredReports.length === 0 ? (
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
                width: '46px',
                height: '46px',
                borderRadius: '12px',
                backgroundColor: 'var(--accent-forest-soft)',
                color: 'var(--accent-forest)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <FileText style={{ width: '22px', height: '22px' }} />
            </div>
            <h4 className="brand-font" style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--text-ink)' }}>
              {reports.length === 0 ? 'No published dossiers yet' : 'No dossiers match your filters'}
            </h4>
            <p style={{ fontSize: '0.86rem', color: 'var(--text-secondary)', maxWidth: '420px' }}>
              {reports.length === 0
                ? 'Select a source video in the Export Studio above and generate your first executive PDF brief or CSV ledger.'
                : 'Adjust your format filter or search query to inspect other published safety dossiers.'}
            </p>
            {(formatFilter !== 'ALL' || searchTerm.trim() !== '') && (
              <button
                type="button"
                onClick={() => {
                  setFormatFilter('ALL');
                  setSearchTerm('');
                }}
                className="btn-secondary"
              >
                <RotateCcw style={{ width: '15px', height: '15px' }} />
                <span>Reset Filters</span>
              </button>
            )}
          </div>
        ) : viewMode === 'GRID' ? (
          <div className="reports-archive-grid">
            {filteredReports.map((rep) => {
              const isPdf = (rep.report_type || '').toUpperCase() === 'PDF';
              const isJustGenerated = sessionSet.has(rep.id);
              const isDownloading = downloadingId === rep.id;

              return (
                <article
                  key={rep.id}
                  className="surface-card-elevated"
                  style={{
                    padding: '18px 20px',
                    borderTop: `3px solid ${isPdf ? 'var(--risk-high)' : 'var(--accent-forest)'}`,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: '14px',
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span className={isPdf ? 'badge-high' : 'badge-low'}>
                          {isPdf ? 'PDF' : 'CSV'}
                        </span>
                        {isJustGenerated && (
                          <span className="pill-warm">
                            <Sparkles style={{ width: '11px', height: '11px' }} />
                            Just Generated
                          </span>
                        )}
                      </div>

                      <div
                        style={{
                          width: '34px',
                          height: '34px',
                          borderRadius: '8px',
                          backgroundColor: isPdf ? 'var(--risk-high-bg)' : 'var(--risk-low-bg)',
                          border: `1px solid ${isPdf ? 'var(--risk-high-border)' : 'var(--risk-low-border)'}`,
                          color: isPdf ? 'var(--risk-high)' : 'var(--risk-low)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        {isPdf ? (
                          <FileText style={{ width: '17px', height: '17px' }} />
                        ) : (
                          <FileSpreadsheet style={{ width: '17px', height: '17px' }} />
                        )}
                      </div>
                    </div>

                    <div>
                      <h4
                        className="brand-font"
                        style={{
                          fontSize: '0.98rem',
                          fontWeight: 700,
                          color: 'var(--text-ink)',
                          lineHeight: 1.3,
                          wordBreak: 'break-word',
                        }}
                      >
                        Report #{rep.id} &mdash; {rep.video_filename || `Video #${rep.video}`}
                      </h4>
                      <p className="tabular-nums" style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
                        Published {formatDisplayDate(rep.created_at)}
                      </p>
                    </div>
                  </div>

                  <div
                    style={{
                      paddingTop: '12px',
                      borderTop: '1px dashed var(--border-hairline)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '10px',
                    }}
                  >
                    <span className="tabular-nums" style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                      Video #{rep.video}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleDownloadReport(rep)}
                      disabled={isDownloading}
                      className="btn-primary"
                      style={{ padding: '7px 13px', fontSize: '0.78rem' }}
                    >
                      {isDownloading ? (
                        <Loader2 className="spin" style={{ width: '14px', height: '14px' }} />
                      ) : (
                        <Download style={{ width: '14px', height: '14px' }} />
                      )}
                      <span>{isDownloading ? 'Downloading...' : 'Download'}</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="surface-card" style={{ padding: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {filteredReports.map((rep) => {
              const isPdf = (rep.report_type || '').toUpperCase() === 'PDF';
              const isJustGenerated = sessionSet.has(rep.id);
              const isDownloading = downloadingId === rep.id;

              return (
                <div
                  key={rep.id}
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    border: '1px solid var(--border-hairline)',
                    borderLeft: `3px solid ${isPdf ? 'var(--risk-high)' : 'var(--accent-forest)'}`,
                    borderRadius: '10px',
                    padding: '13px 16px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '14px',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                    <div
                      style={{
                        width: '36px',
                        height: '36px',
                        borderRadius: '8px',
                        backgroundColor: isPdf ? 'var(--risk-high-bg)' : 'var(--risk-low-bg)',
                        border: `1px solid ${isPdf ? 'var(--risk-high-border)' : 'var(--risk-low-border)'}`,
                        color: isPdf ? 'var(--risk-high)' : 'var(--risk-low)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      {isPdf ? (
                        <FileText style={{ width: '18px', height: '18px' }} />
                      ) : (
                        <FileSpreadsheet style={{ width: '18px', height: '18px' }} />
                      )}
                    </div>

                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span className="brand-font" style={{ fontSize: '0.94rem', fontWeight: 700, color: 'var(--text-ink)' }}>
                          Report #{rep.id} &mdash; {rep.video_filename || `Video #${rep.video}`}
                        </span>
                        <span className={isPdf ? 'badge-high' : 'badge-low'}>{isPdf ? 'PDF' : 'CSV'}</span>
                        {isJustGenerated && (
                          <span className="pill-warm">
                            <Sparkles style={{ width: '11px', height: '11px' }} />
                            Just Generated
                          </span>
                        )}
                      </div>
                      <div className="tabular-nums" style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                        Published {formatDisplayDate(rep.created_at)} &bull; Video #{rep.video}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleDownloadReport(rep)}
                    disabled={isDownloading}
                    className="btn-primary"
                    style={{ padding: '7px 14px', fontSize: '0.8rem' }}
                  >
                    {isDownloading ? (
                      <Loader2 className="spin" style={{ width: '14px', height: '14px' }} />
                    ) : (
                      <Download style={{ width: '14px', height: '14px' }} />
                    )}
                    <span>{isDownloading ? 'Downloading...' : 'Download'}</span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
