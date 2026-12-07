import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  FileVideo,
  Info,
  Loader2,
  ShieldAlert,
  Trash2,
  UploadCloud,
} from 'lucide-react';

interface VideoPreviewMeta {
  width: number;
  height: number;
  duration: number;
}

const ALLOWED_EXTENSIONS = new Set(['mp4', 'avi', 'mov', 'mkv']);
const MAX_UPLOAD_MB = 500;
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;

export const UploadPage: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const redirectTimerRef = useRef<number | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewMeta, setPreviewMeta] = useState<VideoPreviewMeta | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [loadedBytes, setLoadedBytes] = useState(0);
  const [totalBytes, setTotalBytes] = useState(0);
  const [error, setError] = useState('');
  const [uploadedJobId, setUploadedJobId] = useState<number | null>(null);
  const [uploadSucceeded, setUploadSucceeded] = useState(false);

  const canUpload = !user || user.role === 'TRAFFIC_OPERATOR' || user.role === 'ADMINISTRATOR';

  // Manage object URL lifecycle cleanly
  useEffect(() => {
    if (!selectedFile) {
      setPreviewUrl(null);
      setPreviewMeta(null);
      return undefined;
    }

    const objectUrl = URL.createObjectURL(selectedFile);
    setPreviewUrl(objectUrl);
    setPreviewMeta(null);

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [selectedFile]);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current !== null) {
        window.clearTimeout(redirectTimerRef.current);
      }
    };
  }, []);

  const validateAndSelectFile = (file: File | undefined | null) => {
    if (!file) return;
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      setError('Invalid file format. Please upload an MP4, MOV, AVI, or MKV video.');
      setSelectedFile(null);
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setError(
        `File exceeds the ${MAX_UPLOAD_MB} MB upload limit (${(file.size / (1024 * 1024)).toFixed(1)} MB selected).`
      );
      setSelectedFile(null);
      return;
    }
    setError('');
    setUploadSucceeded(false);
    setUploadedJobId(null);
    setProgress(0);
    setLoadedBytes(0);
    setTotalBytes(file.size);
    setSelectedFile(file);
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    validateAndSelectFile(e.target.files?.[0]);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (isUploading) return;
    const droppedFile = e.dataTransfer.files?.[0];
    validateAndSelectFile(droppedFile);
  };

  const handleClearFile = () => {
    if (isUploading) return;
    setSelectedFile(null);
    setError('');
    setUploadSucceeded(false);
    setUploadedJobId(null);
    setProgress(0);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleUpload = async () => {
    if (!selectedFile || isUploading || uploadSucceeded) return;

    setIsUploading(true);
    setError('');
    setProgress(0);
    setLoadedBytes(0);
    setTotalBytes(selectedFile.size);

    const formData = new FormData();
    formData.append('file', selectedFile);

    try {
      const res = await api.post('/videos/', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (evt) => {
          const total = evt.total || selectedFile.size;
          setTotalBytes(total);
          setLoadedBytes(evt.loaded);
          if (total > 0) {
            const pct = Math.min(95, Math.round((evt.loaded * 95) / total));
            setProgress(pct);
          }
        },
      });
      setProgress(100);
      setLoadedBytes(selectedFile.size);
      setUploadSucceeded(true);
      setUploadedJobId(res.data?.job_id ?? null);

      redirectTimerRef.current = window.setTimeout(() => {
        navigate('/jobs');
      }, 1500);
    } catch (err: any) {
      setError(
        err?.response?.data?.message ||
          err?.response?.data?.detail ||
          'Video upload failed. Please verify the file and try again.'
      );
      setProgress(0);
    } finally {
      setIsUploading(false);
    }
  };

  const formatMb = (bytes: number): string => (bytes / (1024 * 1024)).toFixed(2);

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
            Upload Traffic Footage
          </h2>
          <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
            Ingest aerial MP4/MOV/AVI recordings into the YOLO26 + Hybrid ML pipeline
          </p>
        </div>

        <Link to="/jobs" className="btn-secondary" style={{ textDecoration: 'none' }}>
          <Cpu style={{ width: '15px', height: '15px', color: 'var(--accent-forest)' }} />
          <span>View Processing Monitor</span>
        </Link>
      </div>

      {/* RBAC Guard for Read-Only Authority Role */}
      {!canUpload ? (
        <div
          className="surface-card"
          style={{
            padding: '36px 24px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            textAlign: 'center',
            gap: '12px',
          }}
        >
          <div
            style={{
              width: '44px',
              height: '44px',
              borderRadius: '12px',
              backgroundColor: 'var(--accent-warm)',
              color: '#6B4D0E',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <ShieldAlert style={{ width: '22px', height: '22px' }} />
          </div>
          <h3 className="brand-font" style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--text-ink)' }}>
            Upload Restricted to Operators &amp; Administrators
          </h3>
          <p style={{ fontSize: '0.86rem', color: 'var(--text-secondary)', maxWidth: '460px' }}>
            Government Authority accounts have read-only oversight access to Risk Events and Reports.
          </p>
          <div style={{ display: 'flex', gap: '10px', marginTop: '4px' }}>
            <Link to="/risk-events" className="btn-secondary" style={{ textDecoration: 'none' }}>
              Risk Events
            </Link>
            <Link to="/reports" className="btn-primary" style={{ textDecoration: 'none' }}>
              Reports &amp; Export
            </Link>
          </div>
        </div>
      ) : (
        /* 2. Spacious Single-Column Ingest Workspace */
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '920px', width: '100%' }}>
          <div className="surface-card" style={{ padding: '28px', display: 'flex', flexDirection: 'column', gap: '18px' }}>
            {/* Error Banner */}
            {error && (
              <div
                role="alert"
                style={{
                  backgroundColor: 'var(--risk-high-bg)',
                  border: '1px solid var(--risk-high-border)',
                  color: 'var(--risk-high)',
                  padding: '12px 14px',
                  borderRadius: '10px',
                  fontSize: '0.84rem',
                  fontWeight: 500,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '9px',
                }}
              >
                <AlertCircle style={{ width: '17px', height: '17px', flexShrink: 0 }} />
                <span>{error}</span>
              </div>
            )}

            {/* Success Banner */}
            {uploadSucceeded && (
              <div
                role="status"
                style={{
                  backgroundColor: 'var(--risk-low-bg)',
                  border: '1px solid var(--risk-low-border)',
                  color: 'var(--risk-low)',
                  padding: '13px 16px',
                  borderRadius: '10px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '9px', fontSize: '0.85rem', fontWeight: 600 }}>
                  <CheckCircle2 style={{ width: '18px', height: '18px', flexShrink: 0 }} />
                  <span>
                    Footage uploaded &amp; pipeline queued{uploadedJobId ? ` (Job #${uploadedJobId})` : ''}.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/jobs')}
                  className="btn-primary"
                  style={{ padding: '7px 12px', fontSize: '0.78rem' }}
                >
                  <span>Track in Processing Monitor</span>
                  <ArrowRight style={{ width: '14px', height: '14px' }} />
                </button>
              </div>
            )}

            {/* Hidden File Input */}
            <input
              ref={fileInputRef}
              type="file"
              accept="video/mp4,video/avi,video/quicktime,video/x-matroska,.mp4,.avi,.mov,.mkv"
              onChange={handleFileInputChange}
              style={{ display: 'none' }}
              id="video-upload-input"
              disabled={isUploading}
            />

            {/* Tactile Drag-and-Drop Zone */}
            {!selectedFile ? (
              <div
                onDragEnter={handleDragOver}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={`upload-dropzone${isDragging ? ' dragging' : ''}`}
                style={{ padding: '48px 24px' }}
                aria-label="Drag and drop traffic footage or browse files"
              >
                <div
                  style={{
                    width: '58px',
                    height: '58px',
                    borderRadius: '14px',
                    backgroundColor: isDragging ? 'var(--accent-forest)' : 'var(--accent-forest-soft)',
                    border: '1px solid #C6DDD2',
                    color: isDragging ? '#FFFFFF' : 'var(--accent-forest)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    transition: 'all 0.18s ease',
                  }}
                >
                  <UploadCloud style={{ width: '28px', height: '28px' }} />
                </div>

                <div>
                  <h3 className="brand-font" style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--text-ink)' }}>
                    Drag &amp; drop traffic footage here, or{' '}
                    <span style={{ color: 'var(--accent-forest)', textDecoration: 'underline' }}>Browse Files</span>
                  </h3>
                  <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
                    Supports 4K &amp; HD overhead recordings up to 500 MB
                  </p>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', justifyContent: 'center', marginTop: '4px' }}>
                  {['MP4', 'MOV', 'AVI', 'MKV'].map((fmt) => (
                    <span key={fmt} className="pill-neutral" style={{ fontSize: '0.7rem', padding: '2px 9px' }}>
                      {fmt}
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              /* Live Pre-Flight File Preview Card */
              <div
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  border: '1px solid var(--border-hairline)',
                  borderRadius: '12px',
                  padding: '16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '14px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                    <div
                      style={{
                        width: '36px',
                        height: '36px',
                        borderRadius: '9px',
                        backgroundColor: 'var(--accent-forest-soft)',
                        color: 'var(--accent-forest)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <FileVideo style={{ width: '18px', height: '18px' }} />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div
                        className="brand-font"
                        style={{
                          fontSize: '0.96rem',
                          fontWeight: 700,
                          color: 'var(--text-ink)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {selectedFile.name}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                        Ready for pipeline ingest
                      </div>
                    </div>
                  </div>

                  {!isUploading && !uploadSucceeded && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="btn-secondary"
                        style={{ padding: '6px 11px', fontSize: '0.76rem' }}
                      >
                        Change File
                      </button>
                      <button
                        type="button"
                        onClick={handleClearFile}
                        className="btn-secondary"
                        style={{
                          padding: '6px 10px',
                          fontSize: '0.76rem',
                          color: 'var(--risk-high)',
                          borderColor: 'var(--risk-high-border)',
                        }}
                        title="Remove selected file"
                      >
                        <Trash2 style={{ width: '14px', height: '14px' }} />
                        <span>Remove</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Miniature Preview Frame + Client-Side Metadata Pills */}
                <div style={{ display: 'flex', gap: '16px', alignItems: 'center', flexWrap: 'wrap' }}>
                  {previewUrl && (
                    <div
                      style={{
                        width: '210px',
                        maxWidth: '100%',
                        borderRadius: '8px',
                        overflow: 'hidden',
                        backgroundColor: '#141A17',
                        border: '1px solid #26312C',
                        flexShrink: 0,
                      }}
                    >
                      <video
                        src={previewUrl}
                        muted
                        playsInline
                        preload="metadata"
                        onLoadedMetadata={(e) => {
                          const v = e.currentTarget;
                          setPreviewMeta({
                            width: v.videoWidth || 0,
                            height: v.videoHeight || 0,
                            duration: Number.isFinite(v.duration) ? v.duration : 0,
                          });
                        }}
                        style={{ width: '100%', height: '122px', objectFit: 'cover', display: 'block' }}
                      />
                    </div>
                  )}

                  <div style={{ flex: '1 1 200px', display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '8px' }}>
                    <div className="forensic-inset-tile" style={{ backgroundColor: 'var(--bg-elevated)' }}>
                      <span style={{ fontSize: '0.64rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)', display: 'block' }}>
                        File Size
                      </span>
                      <span className="tabular-nums" style={{ fontSize: '0.92rem', fontWeight: 700, color: 'var(--text-ink)' }}>
                        {formatMb(selectedFile.size)} MB
                      </span>
                    </div>

                    <div className="forensic-inset-tile" style={{ backgroundColor: 'var(--bg-elevated)' }}>
                      <span style={{ fontSize: '0.64rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)', display: 'block' }}>
                        Resolution
                      </span>
                      <span className="tabular-nums" style={{ fontSize: '0.92rem', fontWeight: 700, color: 'var(--text-ink)' }}>
                        {previewMeta && previewMeta.width > 0
                          ? `${previewMeta.width}×${previewMeta.height}`
                          : 'Detecting...'}
                      </span>
                    </div>

                    <div className="forensic-inset-tile" style={{ backgroundColor: 'var(--bg-elevated)' }}>
                      <span style={{ fontSize: '0.64rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)', display: 'block' }}>
                        Duration
                      </span>
                      <span className="tabular-nums" style={{ fontSize: '0.92rem', fontWeight: 700, color: 'var(--text-ink)' }}>
                        {previewMeta && previewMeta.duration > 0
                          ? `${previewMeta.duration.toFixed(1)}s`
                          : 'Detecting...'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Real Upload Progress Bar */}
            {(isUploading || uploadSucceeded) && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                <div
                  className="tabular-nums"
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: '0.8rem',
                    color: 'var(--text-secondary)',
                    gap: '10px',
                    flexWrap: 'wrap',
                  }}
                >
                  <span style={{ fontWeight: 600, color: uploadSucceeded ? 'var(--risk-low)' : 'var(--text-ink)' }}>
                    {uploadSucceeded
                      ? 'Upload complete & Celery job queued'
                      : 'Uploading footage & queuing analysis job...'}
                  </span>
                  <span>
                    {formatMb(loadedBytes)} / {formatMb(totalBytes)} MB ({progress}%)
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
                    style={{
                      width: `${progress}%`,
                      height: '100%',
                      backgroundColor: 'var(--accent-forest)',
                      borderRadius: '9999px',
                      transition: 'width 0.2s ease',
                    }}
                  />
                </div>
              </div>
            )}

            {/* Submit Button */}
            <button
              type="button"
              onClick={handleUpload}
              disabled={!selectedFile || isUploading || uploadSucceeded}
              className="btn-primary"
              style={{ width: '100%', padding: '12px 18px', fontSize: '0.9rem' }}
            >
              {isUploading ? (
                <>
                  <Loader2 className="spin" style={{ width: '17px', height: '17px' }} />
                  <span>Uploading &amp; Queuing Pipeline...</span>
                </>
              ) : uploadSucceeded ? (
                <>
                  <CheckCircle2 style={{ width: '17px', height: '17px' }} />
                  <span>Pipeline Queued</span>
                </>
              ) : (
                <>
                  <UploadCloud style={{ width: '17px', height: '17px' }} />
                  <span>Start Pipeline Processing</span>
                </>
              )}
            </button>

            {/* Concise Recommended Footage Specs Note */}
            <div
              style={{
                backgroundColor: 'var(--bg-canvas)',
                border: '1px solid var(--border-hairline)',
                borderRadius: '10px',
                padding: '12px 16px',
                display: 'flex',
                alignItems: 'flex-start',
                gap: '10px',
              }}
            >
              <Info style={{ width: '15px', height: '15px', color: 'var(--accent-forest)', flexShrink: 0, marginTop: '2px' }} />
              <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                <strong style={{ color: 'var(--text-ink)' }}>Recommended Footage Specs:</strong>{' '}
                MP4, MOV, AVI, or MKV (H.264 / MP4V), elevated or overhead drone/CCTV perspective, 24–60 FPS at 720p–4K resolution.
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
