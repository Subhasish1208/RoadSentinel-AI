import React, { useState, useEffect } from 'react';
import api from '../api/client';
import { FileText, Download, FileSpreadsheet } from 'lucide-react';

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
}

export const ReportsPage: React.FC = () => {
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [videos, setVideos] = useState<VideoOption[]>([]);
  const [selectedVideoId, setSelectedVideoId] = useState<number | ''>('');
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);

  const fetchReports = () => {
    api.get('/reports/')
      .then((res) => setReports(res.data.results || res.data))
      .catch((err) => console.error(err))
      .finally(() => setLoading(false));
  };

  const fetchVideos = () => {
    api.get('/videos/')
      .then((res) => {
        const list: VideoOption[] = res.data.results || res.data || [];
        setVideos(list);
        if (list.length > 0) {
          setSelectedVideoId((prev) => (prev === '' ? list[0].id : prev));
        }
      })
      .catch((err) => console.error(err));
  };

  useEffect(() => {
    fetchReports();
    fetchVideos();
  }, []);

  const handleGenerateReport = async (reportType: 'PDF' | 'CSV') => {
    if (!selectedVideoId) return;
    setGenerating(true);
    try {
      await api.post(`/videos/${selectedVideoId}/reports/`, { report_type: reportType });
      fetchReports();
    } catch (err) {
      console.error(err);
    } finally {
      setGenerating(false);
    }
  };

  const handleDownloadReport = async (rep: ReportItem) => {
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
    } catch (err) {
      console.error(err);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 700, color: '#f8fafc' }}>Reports & Data Export</h2>
          <p style={{ fontSize: '0.85rem', color: '#94a3b8', marginTop: '2px' }}>Download executive PDF summaries and raw CSV risk logs</p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <select
            aria-label="Select video for report"
            value={selectedVideoId}
            onChange={(e) => setSelectedVideoId(e.target.value ? Number(e.target.value) : '')}
            disabled={videos.length === 0}
            style={{
              background: 'rgba(15, 23, 42, 0.85)',
              color: '#f8fafc',
              border: '1px solid rgba(255, 255, 255, 0.15)',
              borderRadius: '8px',
              padding: '8px 12px',
              fontSize: '0.85rem',
              minWidth: '220px',
              outline: 'none',
            }}
          >
            {videos.length === 0 ? (
              <option value="">No videos available</option>
            ) : (
              videos.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.filename} (#{v.id})
                </option>
              ))
            )}
          </select>

          <button
            type="button"
            onClick={() => handleGenerateReport('PDF')}
            disabled={!selectedVideoId || generating}
            className="btn-primary"
            style={{
              fontSize: '0.85rem',
              opacity: !selectedVideoId || generating ? 0.6 : 1,
              cursor: !selectedVideoId || generating ? 'not-allowed' : 'pointer',
            }}
          >
            <FileText style={{ width: '16px', height: '16px' }} />
            Generate PDF Summary
          </button>
          <button
            type="button"
            onClick={() => handleGenerateReport('CSV')}
            disabled={!selectedVideoId || generating}
            className="glass-card"
            style={{
              padding: '8px 14px',
              color: '#10b981',
              border: '1px solid rgba(16,185,129,0.3)',
              cursor: !selectedVideoId || generating ? 'not-allowed' : 'pointer',
              opacity: !selectedVideoId || generating ? 0.6 : 1,
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              fontWeight: 600,
            }}
          >
            <FileSpreadsheet style={{ width: '16px', height: '16px' }} />
            Export CSV
          </button>
        </div>
      </div>

      <div className="glass-panel" style={{ padding: '20px' }}>
        {loading ? (
          <div style={{ padding: '20px', color: '#94a3b8' }}>Loading generated reports...</div>
        ) : reports.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '40px', color: '#64748b' }}>
            No reports generated yet. Click "Generate PDF Summary" to create your first report.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {reports.map((rep) => (
              <div key={rep.id} className="glass-card" style={{ padding: '16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  {rep.report_type === 'PDF' ? (
                    <FileText style={{ width: '24px', height: '24px', color: '#f43f5e' }} />
                  ) : (
                    <FileSpreadsheet style={{ width: '24px', height: '24px', color: '#10b981' }} />
                  )}
                  <div>
                    <div style={{ fontSize: '0.9rem', fontWeight: 600, color: '#f8fafc' }}>
                      Report #{rep.id} ({rep.report_type}) — {rep.video_filename || 'traffic.mp4'}
                    </div>
                    <div style={{ fontSize: '0.75rem', color: '#64748b' }}>
                      Created at: {new Date(rep.created_at).toLocaleString()}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleDownloadReport(rep)}
                  className="btn-primary"
                  style={{ padding: '6px 12px', fontSize: '0.8rem' }}
                >
                  <Download style={{ width: '14px', height: '14px' }} />
                  Download
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
