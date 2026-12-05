import React from 'react';
import { useAuth } from '../context/AuthContext';
import { LogOut, Shield } from 'lucide-react';

const getInitials = (username: string): string => {
  const parts = username.trim().split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return username.slice(0, 2).toUpperCase() || 'RS';
};

const getRoleBadgeClass = (role: string): string => {
  if (role === 'ADMINISTRATOR') return 'badge-high';
  if (role === 'GOVERNMENT_AUTHORITY') return 'pill-warm';
  return 'pill-forest';
};

export const Navbar: React.FC = () => {
  const { user, logout } = useAuth();

  return (
    <header className="app-navbar">
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
        <div
          style={{
            width: '36px',
            height: '36px',
            borderRadius: '9px',
            backgroundColor: 'var(--accent-forest)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            boxShadow: '0 2px 6px rgba(31, 78, 61, 0.22)',
          }}
        >
          <Shield style={{ color: '#FCFBF7', width: '19px', height: '19px' }} />
        </div>

        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <h1
              className="brand-font"
              style={{
                fontSize: '1.1rem',
                fontWeight: 800,
                letterSpacing: '-0.02em',
                color: 'var(--text-ink)',
                lineHeight: 1.15,
              }}
            >
              ROADSENTINEL AI
            </h1>
            <span className="pill-forest" style={{ fontSize: '0.68rem', padding: '2px 8px' }}>
              <span
                style={{
                  width: '6px',
                  height: '6px',
                  borderRadius: '9999px',
                  backgroundColor: 'var(--risk-low)',
                  display: 'inline-block',
                }}
              />
              YOLO26 + Hybrid ML
            </span>
          </div>
          <p style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 500, marginTop: '2px' }}>
            Aerial Traffic Risk Assessment &amp; Safety Operations
          </p>
        </div>
      </div>

      {user && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              aria-hidden="true"
              style={{
                width: '32px',
                height: '32px',
                borderRadius: '9999px',
                backgroundColor: 'var(--accent-forest-soft)',
                border: '1px solid #C6DDD2',
                color: 'var(--accent-forest)',
                fontSize: '0.75rem',
                fontWeight: 700,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              {getInitials(user.username)}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '2px' }}>
              <span style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-ink)', lineHeight: 1.1 }}>
                {user.username}
              </span>
              <span className={getRoleBadgeClass(user.role)} style={{ fontSize: '0.64rem', padding: '1px 7px' }}>
                {user.role.replace(/_/g, ' ')}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={logout}
            className="btn-secondary"
            style={{ padding: '7px 12px', fontSize: '0.8rem' }}
            title="Logout"
          >
            <LogOut style={{ width: '15px', height: '15px', color: 'var(--text-secondary)' }} />
            <span>Logout</span>
          </button>
        </div>
      )}
    </header>
  );
};
