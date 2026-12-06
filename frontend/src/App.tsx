import React from 'react';
import { BrowserRouter, Routes, Route, Navigate, Link } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { AuthProvider, useAuth, User } from './context/AuthContext';
import { Navbar } from './components/Navbar';
import { Sidebar } from './components/Sidebar';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { UploadPage } from './pages/UploadPage';
import { JobsPage } from './pages/JobsPage';
import { VideoAnalysisPage } from './pages/VideoAnalysisPage';
import { RiskEventsPage } from './pages/RiskEventsPage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/SettingsPage';
import { AdminUsersPage } from './pages/AdminUsersPage';

interface ProtectedLayoutProps {
  children: React.ReactNode;
  allowedRoles?: Array<User['role']>;
}

const ProtectedLayout: React.FC<ProtectedLayoutProps> = ({ children, allowedRoles }) => {
  const { token, user, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: 'var(--bg-canvas)',
          color: 'var(--text-secondary)',
          padding: '24px',
        }}
      >
        <div className="surface-card" style={{ padding: '24px 32px', display: 'flex', alignItems: 'center', gap: '12px' }}>
          <span
            style={{
              width: '10px',
              height: '10px',
              borderRadius: '9999px',
              backgroundColor: 'var(--accent-forest)',
              display: 'inline-block',
            }}
          />
          <span style={{ fontSize: '0.9rem', fontWeight: 500 }}>Loading RoadSentinel workspace...</span>
        </div>
      </div>
    );
  }

  if (!token) {
    return <Navigate to="/login" replace />;
  }

  const isRoleRestricted = Boolean(allowedRoles && user && !allowedRoles.includes(user.role));

  return (
    <div className="shell-layout">
      <Navbar />
      <div className="shell-body">
        <Sidebar />
        <main className="shell-main">
          <div className="shell-container">
            {isRoleRestricted ? (
              <div
                className="surface-card"
                style={{
                  maxWidth: '600px',
                  padding: '28px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '14px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div
                    style={{
                      width: '42px',
                      height: '42px',
                      borderRadius: '12px',
                      backgroundColor: 'var(--risk-high-bg)',
                      border: '1px solid var(--risk-high-border)',
                      color: 'var(--risk-high)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <ShieldAlert style={{ width: '20px', height: '20px' }} />
                  </div>
                  <div>
                    <h2 className="brand-font" style={{ fontSize: '1.18rem', fontWeight: 800, color: 'var(--text-ink)', margin: 0 }}>
                      Access Restricted for Current Role
                    </h2>
                    <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', margin: '3px 0 0' }}>
                      Your active role ({user?.role.replace(/_/g, ' ')}) does not have permission to open this workspace.
                    </p>
                  </div>
                </div>
                <div>
                  <Link to="/dashboard" className="btn-secondary" style={{ textDecoration: 'none' }}>
                    Return to Fleet Overview
                  </Link>
                </div>
              </div>
            ) : (
              children
            )}
          </div>
        </main>
      </div>
    </div>
  );
};

export const App: React.FC = () => {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />

          <Route path="/dashboard" element={<ProtectedLayout><DashboardPage /></ProtectedLayout>} />
          <Route path="/upload" element={<ProtectedLayout allowedRoles={['TRAFFIC_OPERATOR', 'ADMINISTRATOR']}><UploadPage /></ProtectedLayout>} />
          <Route path="/jobs" element={<ProtectedLayout allowedRoles={['TRAFFIC_OPERATOR', 'ADMINISTRATOR']}><JobsPage /></ProtectedLayout>} />
          <Route path="/videos/:id" element={<ProtectedLayout><VideoAnalysisPage /></ProtectedLayout>} />
          <Route path="/risk-events" element={<ProtectedLayout><RiskEventsPage /></ProtectedLayout>} />
          <Route path="/reports" element={<ProtectedLayout><ReportsPage /></ProtectedLayout>} />
          <Route path="/settings" element={<ProtectedLayout><SettingsPage /></ProtectedLayout>} />
          <Route path="/admin/users" element={<ProtectedLayout allowedRoles={['ADMINISTRATOR']}><AdminUsersPage /></ProtectedLayout>} />

          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
};
