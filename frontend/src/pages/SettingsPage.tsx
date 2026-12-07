import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Shield,
  Cpu,
  Sliders,
  FileText,
  Activity,
  CheckCircle2,
  Building2,
  Mail,
  UserCheck,
  ArrowUpRight,
} from 'lucide-react';
import { useAuth, User as AuthUser } from '../context/AuthContext';

type DefaultExportFormat = 'pdf' | 'csv';
type DefaultSeverityFocus = 'ALL' | 'HIGH';

const PREFS_STORAGE_KEY = 'roadsentinel_operator_prefs_v1';

interface OperatorPrefs {
  defaultExportFormat: DefaultExportFormat;
  defaultSeverityFocus: DefaultSeverityFocus;
}

const loadPrefs = (): OperatorPrefs => {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) {
      return { defaultExportFormat: 'pdf', defaultSeverityFocus: 'ALL' };
    }
    const parsed = JSON.parse(raw) as Partial<OperatorPrefs>;
    return {
      defaultExportFormat: parsed.defaultExportFormat === 'csv' ? 'csv' : 'pdf',
      defaultSeverityFocus: parsed.defaultSeverityFocus === 'HIGH' ? 'HIGH' : 'ALL',
    };
  } catch {
    return { defaultExportFormat: 'pdf', defaultSeverityFocus: 'ALL' };
  }
};

const getRoleBadgeClass = (role?: AuthUser['role']): string => {
  if (role === 'ADMINISTRATOR') return 'pill-forest';
  if (role === 'GOVERNMENT_AUTHORITY') return 'badge-medium';
  return 'pill-neutral';
};

const formatRoleLabel = (role?: AuthUser['role']): string => {
  if (role === 'ADMINISTRATOR') return 'Administrator';
  if (role === 'GOVERNMENT_AUTHORITY') return 'Government Authority';
  if (role === 'TRAFFIC_OPERATOR') return 'Traffic Operator';
  return 'Operator';
};

const getRoleScopeSummary = (role?: AuthUser['role']): string => {
  if (role === 'ADMINISTRATOR') {
    return 'Full system access: footage ingest, pipeline job monitor, risk triage, dossier export, and user directory control.';
  }
  if (role === 'GOVERNMENT_AUTHORITY') {
    return 'Oversight access: fleet safety telemetry, risk event inspection, and executive dossier exports (read-only pipeline).';
  }
  return 'Operations access: aerial footage ingest, live job tracking, forensic video triage, and safety dossier exports.';
};

const getInitials = (username?: string): string => {
  const clean = (username || 'RS').trim();
  if (!clean) return 'RS';
  const parts = clean.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
};

export const SettingsPage: React.FC = () => {
  const { user } = useAuth();
  const [prefs, setPrefs] = useState<OperatorPrefs>(loadPrefs);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const canAccessPipeline = user?.role !== 'GOVERNMENT_AUTHORITY';

  const updatePref = <K extends keyof OperatorPrefs>(key: K, value: OperatorPrefs[K]) => {
    const next = { ...prefs, [key]: value };
    setPrefs(next);
    try {
      localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
      setSavedNotice('Workspace defaults saved locally');
      window.setTimeout(() => setSavedNotice(null), 2200);
    } catch {
      setSavedNotice(null);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', maxWidth: '100%', minWidth: 0 }}>
      {/* Command Header */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: '16px',
        }}
      >
        <div style={{ minWidth: 0 }}>
          <h1
            style={{
              fontSize: '1.6rem',
              fontWeight: 800,
              color: '#1A211E',
              letterSpacing: '-0.02em',
              margin: 0,
            }}
          >
            System Settings & Profile
          </h1>
          <p style={{ fontSize: '0.88rem', color: '#53605A', marginTop: '4px', marginBottom: 0 }}>
            Operator credentials, active role permissions, and frozen ML pipeline parameters
          </p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px' }}>
          <span className="pill-warm" style={{ fontSize: '0.74rem', fontWeight: 700 }}>
            Local Browser Session
          </span>
          <span className={getRoleBadgeClass(user?.role)} style={{ fontSize: '0.76rem', fontWeight: 700 }}>
            <Shield style={{ width: '13px', height: '13px' }} />
            {user?.role || 'SESSION_ACTIVE'}
          </span>

          {canAccessPipeline && (
            <Link to="/jobs" className="btn-secondary">
              <Activity style={{ width: '15px', height: '15px' }} />
              Processing Monitor
            </Link>
          )}

          <Link to="/reports" className="btn-secondary">
            <FileText style={{ width: '15px', height: '15px' }} />
            Safety Dossiers
          </Link>
        </div>
      </div>

      {/* 2-Column Warm Linen Grid */}
      <div className="settings-split-grid">
        {/* Left Column: Operator Profile */}
        <section
          className="surface-card"
          style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '18px', minWidth: 0 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}>
            <div
              aria-hidden="true"
              style={{
                width: '52px',
                height: '52px',
                borderRadius: '14px',
                backgroundColor: '#E5EFEA',
                border: '1px solid #C3D8CE',
                color: '#1F4E3D',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '1.05rem',
                fontWeight: 800,
                letterSpacing: '0.03em',
                flexShrink: 0,
              }}
            >
              {getInitials(user?.username)}
            </div>

            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <h2 style={{ fontSize: '1.1rem', fontWeight: 700, color: '#1A211E', margin: 0 }}>
                  {user?.username || 'Active Operator'}
                </h2>
                <span className="badge-low" style={{ fontSize: '0.7rem' }}>
                  <CheckCircle2 style={{ width: '12px', height: '12px' }} />
                  Active Session
                </span>
              </div>
              <p style={{ fontSize: '0.82rem', color: '#53605A', margin: '4px 0 0' }}>
                {formatRoleLabel(user?.role)} • {user?.organization || 'City Traffic Control'}
              </p>
            </div>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
              gap: '12px',
            }}
          >
            <div className="forensic-inset-tile">
              <div
                style={{
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  color: '#7A857F',
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <UserCheck style={{ width: '13px', height: '13px', color: '#1F4E3D' }} />
                Username & ID
              </div>
              <div style={{ fontSize: '0.92rem', fontWeight: 700, color: '#1A211E', marginTop: '6px' }}>
                {user?.username || '—'}
                <span style={{ fontSize: '0.78rem', fontWeight: 600, color: '#7A857F', marginLeft: '8px' }}>
                  #{user?.id ?? '—'}
                </span>
              </div>
            </div>

            <div className="forensic-inset-tile">
              <div
                style={{
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  color: '#7A857F',
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <Mail style={{ width: '13px', height: '13px', color: '#1F4E3D' }} />
                Email Address
              </div>
              <div
                style={{
                  fontSize: '0.88rem',
                  fontWeight: 600,
                  color: '#1A211E',
                  marginTop: '6px',
                  wordBreak: 'break-word',
                }}
              >
                {user?.email || 'operator@roadsentinel.ai'}
              </div>
            </div>

            <div className="forensic-inset-tile">
              <div
                style={{
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  color: '#7A857F',
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <Shield style={{ width: '13px', height: '13px', color: '#1F4E3D' }} />
                System Role
              </div>
              <div style={{ marginTop: '6px' }}>
                <span className={getRoleBadgeClass(user?.role)} style={{ fontSize: '0.74rem', fontWeight: 700 }}>
                  {user?.role || 'UNKNOWN'}
                </span>
              </div>
            </div>

            <div className="forensic-inset-tile">
              <div
                style={{
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  color: '#7A857F',
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <Building2 style={{ width: '13px', height: '13px', color: '#1F4E3D' }} />
                Organization
              </div>
              <div style={{ fontSize: '0.88rem', fontWeight: 600, color: '#1A211E', marginTop: '6px' }}>
                {user?.organization || 'City Traffic Control'}
              </div>
            </div>
          </div>

          <div
            style={{
              backgroundColor: '#F6F3E8',
              border: '1px solid #E3DEC9',
              borderRadius: '12px',
              padding: '14px 16px',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
            }}
          >
            <div style={{ fontSize: '0.76rem', fontWeight: 700, color: '#1A211E', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              RBAC Permissions Scope
            </div>
            <p style={{ fontSize: '0.83rem', color: '#53605A', lineHeight: 1.5, margin: 0 }}>
              {getRoleScopeSummary(user?.role)}
            </p>
            {user?.role === 'ADMINISTRATOR' && (
              <div style={{ marginTop: '4px' }}>
                <Link
                  to="/admin/users"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    fontSize: '0.82rem',
                    fontWeight: 700,
                    color: '#1F4E3D',
                    textDecoration: 'none',
                  }}
                >
                  Open Role & Access Control Directory
                  <ArrowUpRight style={{ width: '14px', height: '14px' }} />
                </Link>
              </div>
            )}
          </div>
        </section>

        {/* Right Column: System & Pipeline Configuration */}
        <section
          className="surface-card"
          style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '18px', minWidth: 0 }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap' }}>
            <div>
              <h2 style={{ fontSize: '1.1rem', fontWeight: 700, color: '#1A211E', margin: 0 }}>
                System & Pipeline Configuration
              </h2>
              <p style={{ fontSize: '0.82rem', color: '#53605A', margin: '4px 0 0' }}>
                Frozen detection, tracking, and risk scoring architecture
              </p>
            </div>
            <span className="pill-forest" style={{ fontSize: '0.74rem', fontWeight: 700 }}>
              <Cpu style={{ width: '13px', height: '13px' }} />
              YOLO26 + Hybrid ML
            </span>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
              gap: '12px',
            }}
          >
            <div className="forensic-inset-tile">
              <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#7A857F', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Object Detector
              </div>
              <div style={{ fontSize: '0.9rem', fontWeight: 700, color: '#1F4E3D', marginTop: '5px' }}>
                YOLO26 Small (yolo26s.pt)
              </div>
            </div>

            <div className="forensic-inset-tile">
              <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#7A857F', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Multi-Object Tracker
              </div>
              <div style={{ fontSize: '0.9rem', fontWeight: 700, color: '#1A211E', marginTop: '5px' }}>
                ByteTrack (bytetrack.yaml)
              </div>
            </div>

            <div className="forensic-inset-tile">
              <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#7A857F', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Inference Resolution
              </div>
              <div style={{ fontSize: '0.9rem', fontWeight: 700, color: '#1A211E', marginTop: '5px' }}>
                1280 px
              </div>
            </div>

            <div className="forensic-inset-tile">
              <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#7A857F', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Risk Model Classifier
              </div>
              <div style={{ fontSize: '0.9rem', fontWeight: 700, color: '#A36A00', marginTop: '5px' }}>
                XGBoost (risk_model.pkl)
              </div>
            </div>
          </div>

          {/* Alert Severity Thresholds */}
          <div
            style={{
              backgroundColor: '#F6F3E8',
              border: '1px solid #E3DEC9',
              borderRadius: '12px',
              padding: '14px 16px',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
              <span style={{ fontSize: '0.76rem', fontWeight: 700, color: '#1A211E', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Alert Severity Thresholds
              </span>
              <span style={{ fontSize: '0.74rem', color: '#7A857F', fontWeight: 600 }}>Read-only calibration</span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '0.82rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
                <span className="badge-high">HIGH SEVERITY</span>
                <span style={{ color: '#53605A', fontWeight: 500 }}>TTC &lt; 2.0s or critical proximity (ML score &ge; 0.70)</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
                <span className="badge-medium">MEDIUM SEVERITY</span>
                <span style={{ color: '#53605A', fontWeight: 500 }}>TTC 2.0s–3.5s or elevated trajectory conflict</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
                <span className="badge-low">LOW SEVERITY</span>
                <span style={{ color: '#53605A', fontWeight: 500 }}>Nominal clearance &amp; stable flow separation</span>
              </div>
            </div>
          </div>

          {/* Export & Workspace Defaults */}
          <div
            style={{
              borderTop: '1px solid #E3DEC9',
              paddingTop: '16px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '0.84rem', fontWeight: 700, color: '#1A211E' }}>
                <Sliders style={{ width: '15px', height: '15px', color: '#1F4E3D' }} />
                Operator Workspace Defaults
                <span className="pill-neutral" style={{ fontSize: '0.68rem', padding: '1px 7px' }}>
                  Local Browser Session
                </span>
              </div>
              {savedNotice && (
                <span className="pill-warm" style={{ fontSize: '0.72rem', fontWeight: 700 }}>
                  {savedNotice}
                </span>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '12px' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <span style={{ fontSize: '0.76rem', fontWeight: 600, color: '#53605A' }}>Preferred Dossier Export</span>
                <select
                  className="select-warm"
                  value={prefs.defaultExportFormat}
                  onChange={(e) => updatePref('defaultExportFormat', e.target.value as DefaultExportFormat)}
                >
                  <option value="pdf">Executive PDF Safety Brief</option>
                  <option value="csv">Raw CSV Conflict Ledger</option>
                </select>
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <span style={{ fontSize: '0.76rem', fontWeight: 600, color: '#53605A' }}>Default Triage Severity</span>
                <select
                  className="select-warm"
                  value={prefs.defaultSeverityFocus}
                  onChange={(e) => updatePref('defaultSeverityFocus', e.target.value as DefaultSeverityFocus)}
                >
                  <option value="ALL">All Conflict Severities</option>
                  <option value="HIGH">High Risk Alerts Only</option>
                </select>
              </label>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', paddingTop: '4px' }}>
              {canAccessPipeline && (
                <Link to="/jobs" className="btn-secondary">
                  <Activity style={{ width: '15px', height: '15px' }} />
                  Open Processing Monitor
                </Link>
              )}
              <Link to="/reports" className="btn-secondary">
                <FileText style={{ width: '15px', height: '15px' }} />
                Go to Dossier Studio
              </Link>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
