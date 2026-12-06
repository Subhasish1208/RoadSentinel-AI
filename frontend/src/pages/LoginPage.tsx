import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import api from '../api/client';
import {
  Activity,
  AlertCircle,
  Cpu,
  Eye,
  EyeOff,
  FileText,
  Loader2,
  Lock,
  Shield,
  ShieldCheck,
  User,
} from 'lucide-react';

const CAPABILITIES = [
  {
    icon: Activity,
    title: 'TTC & Clearance Conflict Telemetry',
    desc: 'Frame-level Time-to-Collision, minimum distance, and hybrid XGBoost + rule guardrail scoring.',
  },
  {
    icon: Cpu,
    title: 'Async Celery Job Monitor',
    desc: 'Live pipeline stage tracking, processing throughput (FPS), ETA telemetry, and annotated playback.',
  },
  {
    icon: FileText,
    title: 'Executive Safety Dossiers & CSV Exports',
    desc: 'Automated safety grade scorecards, printable PDF safety briefs, and raw conflict ledgers.',
  },
] as const;

export const LoginPage: React.FC = () => {
  const [username, setUsername] = useState('operator');
  const [password, setPassword] = useState('operator123');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const { login } = useAuth();
  const navigate = useNavigate();

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError('Please enter both your username and password.');
      return;
    }

    setError('');
    setLoading(true);

    try {
      const res = await api.post('/auth/login/', { username: username.trim(), password });
      login(res.data.token, res.data.user);
      navigate('/dashboard');
    } catch (err: any) {
      setError(
        err?.response?.data?.message ||
          err?.response?.data?.detail ||
          'Login failed. Please check your credentials and try again.'
      );
    } finally {
      setLoading(false);
    }
  };

  const setRoleDemo = (roleUsername: string) => {
    setError('');
    setUsername(roleUsername);
    setPassword(`${roleUsername}123`);
  };

  return (
    <div className="auth-viewport">
      <div className="auth-card-grid">
        {/* Left Column: Sign-In Form */}
        <section
          aria-label="Sign in to RoadSentinel AI"
          className="surface-card"
          style={{
            padding: '32px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: '24px',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '22px' }}>
            {/* Brand Header */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '13px' }}>
              <div
                style={{
                  width: '44px',
                  height: '44px',
                  borderRadius: '11px',
                  backgroundColor: 'var(--accent-forest)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                  boxShadow: '0 3px 10px rgba(31, 78, 61, 0.22)',
                }}
              >
                <Shield style={{ width: '23px', height: '23px', color: '#FCFBF7' }} />
              </div>
              <div style={{ minWidth: 0 }}>
                <h1
                  className="brand-font"
                  style={{
                    fontSize: '1.45rem',
                    fontWeight: 800,
                    letterSpacing: '-0.025em',
                    color: 'var(--text-ink)',
                    lineHeight: 1.15,
                  }}
                >
                  ROADSENTINEL AI
                </h1>
                <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                  Aerial Traffic Risk Assessment &amp; Safety Operations
                </p>
              </div>
            </div>

            {/* Terracotta Error Banner */}
            {error && (
              <div
                role="alert"
                style={{
                  backgroundColor: 'var(--risk-high-bg)',
                  border: '1px solid var(--risk-high-border)',
                  color: 'var(--risk-high)',
                  padding: '11px 13px',
                  borderRadius: '9px',
                  fontSize: '0.83rem',
                  fontWeight: 500,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <AlertCircle style={{ width: '17px', height: '17px', flexShrink: 0 }} />
                <span>{error}</span>
              </div>
            )}

            {/* Login Form */}
            <form onSubmit={handleLogin} noValidate style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <label
                  htmlFor="login-username"
                  style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-secondary)', letterSpacing: '0.02em' }}
                >
                  Username or Email
                </label>
                <div style={{ position: 'relative' }}>
                  <User
                    style={{
                      position: 'absolute',
                      left: '12px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      width: '16px',
                      height: '16px',
                      color: 'var(--text-muted)',
                      pointerEvents: 'none',
                    }}
                  />
                  <input
                    id="login-username"
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Enter username or email"
                    autoComplete="username"
                    className="input-warm"
                    style={{ width: '100%', padding: '10px 12px 10px 38px', fontSize: '0.9rem' }}
                    required
                  />
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <label
                  htmlFor="login-password"
                  style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-secondary)', letterSpacing: '0.02em' }}
                >
                  Password
                </label>
                <div style={{ position: 'relative' }}>
                  <Lock
                    style={{
                      position: 'absolute',
                      left: '12px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      width: '16px',
                      height: '16px',
                      color: 'var(--text-muted)',
                      pointerEvents: 'none',
                    }}
                  />
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    autoComplete="current-password"
                    className="input-warm"
                    style={{ width: '100%', padding: '10px 40px 10px 38px', fontSize: '0.9rem' }}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    title={showPassword ? 'Hide password' : 'Show password'}
                    style={{
                      position: 'absolute',
                      right: '8px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      background: 'transparent',
                      border: 'none',
                      padding: '4px',
                      borderRadius: '6px',
                      cursor: 'pointer',
                      color: 'var(--text-muted)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {showPassword ? (
                      <EyeOff style={{ width: '16px', height: '16px' }} />
                    ) : (
                      <Eye style={{ width: '16px', height: '16px' }} />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="btn-primary"
                style={{ width: '100%', padding: '11px 18px', marginTop: '4px', fontSize: '0.92rem' }}
              >
                {loading ? (
                  <>
                    <Loader2 className="spin" style={{ width: '16px', height: '16px' }} />
                    <span>Signing In...</span>
                  </>
                ) : (
                  <span>Sign In to Command Portal</span>
                )}
              </button>
            </form>
          </div>

          {/* Quick Demo Roles */}
          <div style={{ paddingTop: '18px', borderTop: '1px solid var(--border-hairline)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <span style={{ fontSize: '0.7rem', fontWeight: 700, letterSpacing: '0.07em', textTransform: 'uppercase', color: 'var(--text-muted)', textAlign: 'center' }}>
              Quick Demo Role Credentials
            </span>
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => setRoleDemo('operator')}
                className="btn-secondary"
                style={{ padding: '5px 11px', fontSize: '0.76rem' }}
              >
                Operator
              </button>
              <button
                type="button"
                onClick={() => setRoleDemo('admin')}
                className="btn-secondary"
                style={{ padding: '5px 11px', fontSize: '0.76rem' }}
              >
                Admin
              </button>
              <button
                type="button"
                onClick={() => setRoleDemo('authority')}
                className="btn-secondary"
                style={{ padding: '5px 11px', fontSize: '0.76rem' }}
              >
                Authority
              </button>
            </div>
          </div>
        </section>

        {/* Right Column: Platform Capability Brief */}
        <aside
          aria-label="Platform Capabilities"
          className="surface-card-elevated"
          style={{
            padding: '32px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: '22px',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
              <span className="pill-warm" style={{ padding: '4px 11px' }}>
                <span
                  style={{
                    width: '7px',
                    height: '7px',
                    borderRadius: '9999px',
                    backgroundColor: 'var(--accent-forest)',
                    display: 'inline-block',
                  }}
                />
                YOLO26 + Hybrid ML Pipeline
              </span>
              <span className="pill-neutral" style={{ fontSize: '0.68rem' }}>v2.0 Ops</span>
            </div>

            <div>
              <h2 className="brand-font" style={{ fontSize: '1.3rem', fontWeight: 800, color: 'var(--text-ink)', lineHeight: 1.25 }}>
                Operational Traffic Safety Intelligence
              </h2>
              <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginTop: '6px', lineHeight: 1.5 }}>
                Transform overhead traffic recordings into audited near-miss telemetry, trajectory diagnostics, and compliance-ready dossiers.
              </p>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {CAPABILITIES.map((item) => {
                const Icon = item.icon;
                return (
                  <div key={item.title} style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
                    <div
                      style={{
                        width: '34px',
                        height: '34px',
                        borderRadius: '9px',
                        backgroundColor: 'var(--accent-forest-soft)',
                        border: '1px solid #C6DDD2',
                        color: 'var(--accent-forest)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <Icon style={{ width: '17px', height: '17px' }} />
                    </div>
                    <div>
                      <div style={{ fontSize: '0.88rem', fontWeight: 700, color: 'var(--text-ink)' }}>
                        {item.title}
                      </div>
                      <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', lineHeight: 1.45, marginTop: '2px' }}>
                        {item.desc}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Role-Based Access Note */}
          <div
            style={{
              backgroundColor: 'var(--bg-canvas)',
              border: '1px solid var(--border-hairline)',
              borderRadius: '10px',
              padding: '14px 16px',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '0.76rem', fontWeight: 700, color: 'var(--accent-forest)' }}>
              <ShieldCheck style={{ width: '15px', height: '15px', flexShrink: 0 }} />
              <span>Role-Based Access Control</span>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
              <span className="pill-forest" style={{ fontSize: '0.7rem' }}>Traffic Operator</span>
              <span className="badge-high" style={{ fontSize: '0.68rem', textTransform: 'none' }}>Administrator</span>
              <span className="pill-warm" style={{ fontSize: '0.7rem' }}>Government Authority</span>
            </div>
            <p style={{ fontSize: '0.74rem', color: 'var(--text-muted)', lineHeight: 1.4 }}>
              Workspace permissions automatically scope video uploads, job monitors, user administration, and oversight reports.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
};
