import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Users,
  ShieldAlert,
  UserPlus,
  Search,
  CheckCircle2,
  XCircle,
  X,
  RotateCcw,
  Info,
} from 'lucide-react';
import { useAuth, User as AuthUser } from '../context/AuthContext';

type UserRole = AuthUser['role'];
type UserStatus = 'Active' | 'Inactive';
type RoleFilter = 'ALL' | UserRole;

interface DirectoryUser {
  id: number;
  username: string;
  email: string;
  role: UserRole;
  organization: string;
  status: UserStatus;
}

const DIRECTORY_STORAGE_KEY = 'roadsentinel_admin_directory_v1';

const DEFAULT_DIRECTORY_USERS: DirectoryUser[] = [
  {
    id: 1,
    username: 'operator',
    email: 'operator@roadsentinel.ai',
    role: 'TRAFFIC_OPERATOR',
    organization: 'City Traffic Control',
    status: 'Active',
  },
  {
    id: 2,
    username: 'admin',
    email: 'admin@roadsentinel.ai',
    role: 'ADMINISTRATOR',
    organization: 'RoadSentinel HQ',
    status: 'Active',
  },
  {
    id: 3,
    username: 'authority',
    email: 'authority@roadsentinel.ai',
    role: 'GOVERNMENT_AUTHORITY',
    organization: 'Dept of Transportation',
    status: 'Active',
  },
];

const buildInitialDirectory = (currentUser: AuthUser | null): DirectoryUser[] => {
  let base = DEFAULT_DIRECTORY_USERS;
  try {
    const raw = localStorage.getItem(DIRECTORY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DirectoryUser[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        base = parsed;
      }
    }
  } catch {
    base = DEFAULT_DIRECTORY_USERS;
  }

  if (currentUser && !base.some((item) => item.username === currentUser.username)) {
    return [
      ...base,
      {
        id: currentUser.id,
        username: currentUser.username,
        email: currentUser.email || `${currentUser.username}@roadsentinel.ai`,
        role: currentUser.role,
        organization: currentUser.organization || 'RoadSentinel HQ',
        status: 'Active',
      },
    ];
  }
  return base;
};

const getRoleBadgeClass = (role: UserRole): string => {
  if (role === 'ADMINISTRATOR') return 'pill-forest';
  if (role === 'GOVERNMENT_AUTHORITY') return 'badge-medium';
  return 'pill-neutral';
};

const getRoleShortLabel = (role: UserRole): string => {
  if (role === 'ADMINISTRATOR') return 'ADMIN';
  if (role === 'GOVERNMENT_AUTHORITY') return 'AUTHORITY';
  return 'OPERATOR';
};

const getInitials = (username: string): string => {
  const clean = username.trim();
  if (!clean) return 'U';
  const parts = clean.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
};

export const AdminUsersPage: React.FC = () => {
  const { user: currentUser } = useAuth();
  const [directory, setDirectory] = useState<DirectoryUser[]>(() => buildInitialDirectory(currentUser));
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | UserStatus>('ALL');

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('TRAFFIC_OPERATOR');
  const [newOrganization, setNewOrganization] = useState('City Traffic Control');
  const [newStatus, setNewStatus] = useState<UserStatus>('Active');
  const [formError, setFormError] = useState<string | null>(null);

  const persistDirectory = (next: DirectoryUser[]) => {
    setDirectory(next);
    try {
      localStorage.setItem(DIRECTORY_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors in restricted browsers
    }
  };

  const roleCounts = useMemo(() => {
    return directory.reduce(
      (acc, entry) => {
        acc.ALL += 1;
        acc[entry.role] += 1;
        if (entry.status === 'Active') acc.ACTIVE += 1;
        return acc;
      },
      {
        ALL: 0,
        ACTIVE: 0,
        ADMINISTRATOR: 0,
        TRAFFIC_OPERATOR: 0,
        GOVERNMENT_AUTHORITY: 0,
      }
    );
  }, [directory]);

  const filteredUsers = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return directory.filter((entry) => {
      if (roleFilter !== 'ALL' && entry.role !== roleFilter) return false;
      if (statusFilter !== 'ALL' && entry.status !== statusFilter) return false;
      if (!query) return true;
      return (
        entry.username.toLowerCase().includes(query) ||
        entry.email.toLowerCase().includes(query) ||
        entry.organization.toLowerCase().includes(query) ||
        String(entry.id).includes(query)
      );
    });
  }, [directory, roleFilter, statusFilter, searchQuery]);

  // Admin-only RBAC guard
  if (currentUser?.role !== 'ADMINISTRATOR') {
    return (
      <div
        className="surface-card"
        style={{
          maxWidth: '620px',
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
              backgroundColor: '#FDECEB',
              border: '1px solid #F3C4BF',
              color: '#9F2B21',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <ShieldAlert style={{ width: '20px', height: '20px' }} />
          </div>
          <div>
            <h1 style={{ fontSize: '1.2rem', fontWeight: 800, color: '#1A211E', margin: 0 }}>
              Administrator Access Required
            </h1>
            <p style={{ fontSize: '0.85rem', color: '#53605A', margin: '3px 0 0' }}>
              Role &amp; Access Control Directory is restricted to Administrator accounts.
            </p>
          </div>
        </div>
        <div>
          <Link to="/dashboard" className="btn-secondary">
            Return to Fleet Overview
          </Link>
        </div>
      </div>
    );
  }

  const handleRoleChange = (targetId: number, nextRole: UserRole) => {
    persistDirectory(
      directory.map((entry) => (entry.id === targetId ? { ...entry, role: nextRole } : entry))
    );
  };

  const handleStatusToggle = (targetId: number) => {
    persistDirectory(
      directory.map((entry) =>
        entry.id === targetId
          ? { ...entry, status: entry.status === 'Active' ? 'Inactive' : 'Active' }
          : entry
      )
    );
  };

  const handleResetDefaults = () => {
    try {
      localStorage.removeItem(DIRECTORY_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    setDirectory(buildInitialDirectory(currentUser));
  };

  const openAddModal = () => {
    setFormError(null);
    setNewUsername('');
    setNewEmail('');
    setNewRole('TRAFFIC_OPERATOR');
    setNewOrganization('City Traffic Control');
    setNewStatus('Active');
    setIsAddModalOpen(true);
  };

  const handleAddUser = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUsername = newUsername.trim();
    const cleanEmail = newEmail.trim();
    const cleanOrg = newOrganization.trim() || 'City Traffic Control';

    if (!cleanUsername) {
      setFormError('Username is required.');
      return;
    }
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setFormError('Please enter a valid email address.');
      return;
    }
    if (directory.some((entry) => entry.username.toLowerCase() === cleanUsername.toLowerCase())) {
      setFormError(`Account "${cleanUsername}" already exists in the directory.`);
      return;
    }

    const maxId = directory.reduce((max, entry) => Math.max(max, entry.id), 0);
    const created: DirectoryUser = {
      id: maxId + 1,
      username: cleanUsername,
      email: cleanEmail,
      role: newRole,
      organization: cleanOrg,
      status: newStatus,
    };

    persistDirectory([...directory, created]);
    setIsAddModalOpen(false);
  };

  const roleTabs: Array<{ id: RoleFilter; label: string; count: number }> = [
    { id: 'ALL', label: 'All Roles', count: roleCounts.ALL },
    { id: 'ADMINISTRATOR', label: 'Admin', count: roleCounts.ADMINISTRATOR },
    { id: 'TRAFFIC_OPERATOR', label: 'Operator', count: roleCounts.TRAFFIC_OPERATOR },
    { id: 'GOVERNMENT_AUTHORITY', label: 'Authority', count: roleCounts.GOVERNMENT_AUTHORITY },
  ];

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
            Role & Access Control Directory
          </h1>
          <p style={{ fontSize: '0.88rem', color: '#53605A', marginTop: '4px', marginBottom: 0 }}>
            Administrator directory for operator roles, organization assignments, and account status
          </p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px' }}>
          <span className="pill-warm" style={{ fontSize: '0.74rem', fontWeight: 700 }}>
            <Info style={{ width: '13px', height: '13px' }} />
            Local Browser Session
          </span>

          <span className="pill-forest" style={{ fontSize: '0.76rem', fontWeight: 700 }}>
            <Users style={{ width: '13px', height: '13px' }} />
            {roleCounts.ACTIVE} Active Users
          </span>

          <button type="button" className="btn-secondary" onClick={handleResetDefaults} title="Restore default accounts">
            <RotateCcw style={{ width: '14px', height: '14px' }} />
            Reset Directory
          </button>

          <button type="button" className="btn-primary" onClick={openAddModal}>
            <UserPlus style={{ width: '15px', height: '15px' }} />
            + Add User
          </button>
        </div>
      </div>

      {/* Session Directory Note */}
      <div
        style={{
          backgroundColor: '#F3EBC8',
          border: '1px solid #DFD3A0',
          borderRadius: '12px',
          padding: '11px 16px',
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          fontSize: '0.81rem',
          color: '#1A211E',
        }}
      >
        <Info style={{ width: '16px', height: '16px', color: '#1F4E3D', flexShrink: 0 }} />
        <span>
          <strong>Local Admin Directory Preview:</strong> Authentication runs via{' '}
          <code>/api/auth/</code> session endpoints; role, status, and new account edits made here persist in your browser session directory.
        </span>
      </div>

      {/* Warm Linen Triage & Filter Toolbar */}
      <div
        className="surface-card"
        style={{
          padding: '14px 16px',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
        }}
      >
        <div className="jobs-filter-bar" role="tablist" aria-label="Filter users by role">
          {roleTabs.map((tab) => {
            const active = roleFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`jobs-filter-tab ${active ? 'jobs-filter-tab-active' : ''}`}
                onClick={() => setRoleFilter(tab.id)}
              >
                <span>{tab.label}</span>
                <span className="jobs-filter-count">{tab.count}</span>
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px', flex: '1 1 280px', justifyContent: 'flex-end' }}>
          <div style={{ position: 'relative', flex: '1 1 220px', maxWidth: '320px' }}>
            <Search
              style={{
                width: '15px',
                height: '15px',
                color: '#7A857F',
                position: 'absolute',
                left: '12px',
                top: '50%',
                transform: 'translateY(-50%)',
                pointerEvents: 'none',
              }}
            />
            <input
              type="text"
              className="input-warm"
              placeholder="Search user, email, org..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ paddingLeft: '36px' }}
            />
          </div>

          <select
            className="select-warm"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | UserStatus)}
            aria-label="Filter by account status"
            style={{ width: 'auto', minWidth: '140px' }}
          >
            <option value="ALL">All Statuses</option>
            <option value="Active">Active Only</option>
            <option value="Inactive">Inactive Only</option>
          </select>
        </div>
      </div>

      {/* Light Warm Linen Data Table */}
      <div className="surface-card" style={{ overflow: 'hidden' }}>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem', textAlign: 'left' }}>
            <thead>
              <tr className="risk-table-head">
                <th style={{ padding: '13px 16px', fontWeight: 700 }}>ID</th>
                <th style={{ padding: '13px 16px', fontWeight: 700 }}>Operator</th>
                <th style={{ padding: '13px 16px', fontWeight: 700 }}>Email</th>
                <th style={{ padding: '13px 16px', fontWeight: 700 }}>Role</th>
                <th style={{ padding: '13px 16px', fontWeight: 700 }}>Organization</th>
                <th style={{ padding: '13px 16px', fontWeight: 700 }}>Status</th>
                <th style={{ padding: '13px 16px', fontWeight: 700, textAlign: 'right' }}>Controls</th>
              </tr>
            </thead>
            <tbody>
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ padding: '32px 16px', textAlign: 'center', color: '#53605A' }}>
                    No accounts match your current search or role filter.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((entry) => {
                  const isSelf = entry.username === currentUser.username;
                  return (
                    <tr key={entry.id} className="risk-table-row">
                      <td style={{ padding: '14px 16px', fontWeight: 700, color: '#53605A' }}>#{entry.id}</td>
                      <td style={{ padding: '14px 16px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <div
                            aria-hidden="true"
                            style={{
                              width: '32px',
                              height: '32px',
                              borderRadius: '9px',
                              backgroundColor: entry.role === 'ADMINISTRATOR' ? '#E5EFEA' : '#EFEADF',
                              color: entry.role === 'ADMINISTRATOR' ? '#1F4E3D' : '#1A211E',
                              border: '1px solid #E3DEC9',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontSize: '0.75rem',
                              fontWeight: 800,
                              flexShrink: 0,
                            }}
                          >
                            {getInitials(entry.username)}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '7px', flexWrap: 'wrap' }}>
                            <span style={{ fontWeight: 700, color: '#1A211E' }}>{entry.username}</span>
                            {isSelf && (
                              <span className="pill-warm" style={{ fontSize: '0.68rem', padding: '2px 7px', fontWeight: 700 }}>
                                You
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td style={{ padding: '14px 16px', color: '#53605A' }}>{entry.email}</td>
                      <td style={{ padding: '14px 16px' }}>
                        <span className={getRoleBadgeClass(entry.role)} style={{ fontSize: '0.72rem', fontWeight: 700 }}>
                          {getRoleShortLabel(entry.role)}
                        </span>
                      </td>
                      <td style={{ padding: '14px 16px', color: '#1A211E', fontWeight: 500 }}>{entry.organization}</td>
                      <td style={{ padding: '14px 16px' }}>
                        {entry.status === 'Active' ? (
                          <span className="badge-low" style={{ fontSize: '0.72rem' }}>
                            <CheckCircle2 style={{ width: '12px', height: '12px' }} />
                            Active
                          </span>
                        ) : (
                          <span className="badge-high" style={{ fontSize: '0.72rem' }}>
                            <XCircle style={{ width: '12px', height: '12px' }} />
                            Inactive
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '14px 16px', textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                          <select
                            className="select-warm"
                            aria-label={`Change role for ${entry.username}`}
                            value={entry.role}
                            disabled={isSelf}
                            onChange={(e) => handleRoleChange(entry.id, e.target.value as UserRole)}
                            style={{
                              width: 'auto',
                              minWidth: '155px',
                              padding: '6px 10px',
                              fontSize: '0.78rem',
                              opacity: isSelf ? 0.65 : 1,
                              cursor: isSelf ? 'not-allowed' : 'pointer',
                            }}
                          >
                            <option value="TRAFFIC_OPERATOR">Traffic Operator</option>
                            <option value="ADMINISTRATOR">Administrator</option>
                            <option value="GOVERNMENT_AUTHORITY">Gov. Authority</option>
                          </select>

                          <button
                            type="button"
                            className="btn-secondary"
                            disabled={isSelf}
                            onClick={() => handleStatusToggle(entry.id)}
                            style={{
                              padding: '6px 11px',
                              fontSize: '0.76rem',
                              opacity: isSelf ? 0.55 : 1,
                              cursor: isSelf ? 'not-allowed' : 'pointer',
                            }}
                          >
                            {entry.status === 'Active' ? 'Suspend' : 'Activate'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* + Add User Modal */}
      {isAddModalOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-user-modal-title"
          onClick={() => setIsAddModalOpen(false)}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', marginBottom: '18px' }}>
              <div>
                <h2 id="add-user-modal-title" style={{ fontSize: '1.15rem', fontWeight: 800, color: '#1A211E', margin: 0 }}>
                  Add Operator Account
                </h2>
                <p style={{ fontSize: '0.81rem', color: '#53605A', margin: '4px 0 0' }}>
                  Provision a role entry in the local administrator directory
                </p>
              </div>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setIsAddModalOpen(false)}
                aria-label="Close add user modal"
                style={{ padding: '6px' }}
              >
                <X style={{ width: '18px', height: '18px' }} />
              </button>
            </div>

            <form onSubmit={handleAddUser} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {formError && (
                <div
                  style={{
                    backgroundColor: '#FDECEB',
                    border: '1px solid #F3C4BF',
                    color: '#9F2B21',
                    borderRadius: '10px',
                    padding: '10px 12px',
                    fontSize: '0.82rem',
                    fontWeight: 600,
                  }}
                >
                  {formError}
                </div>
              )}

              <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#1A211E' }}>Username</span>
                <input
                  type="text"
                  className="input-warm"
                  placeholder="e.g. north_corridor_op"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  autoFocus
                />
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#1A211E' }}>Email Address</span>
                <input
                  type="email"
                  className="input-warm"
                  placeholder="operator@roadsentinel.ai"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                />
              </label>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '12px' }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#1A211E' }}>Assigned Role</span>
                  <select
                    className="select-warm"
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as UserRole)}
                  >
                    <option value="TRAFFIC_OPERATOR">Traffic Operator</option>
                    <option value="ADMINISTRATOR">Administrator</option>
                    <option value="GOVERNMENT_AUTHORITY">Gov. Authority</option>
                  </select>
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#1A211E' }}>Initial Status</span>
                  <select
                    className="select-warm"
                    value={newStatus}
                    onChange={(e) => setNewStatus(e.target.value as UserStatus)}
                  >
                    <option value="Active">Active</option>
                    <option value="Inactive">Inactive</option>
                  </select>
                </label>
              </div>

              <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#1A211E' }}>Organization</span>
                <input
                  type="text"
                  className="input-warm"
                  placeholder="City Traffic Control"
                  value={newOrganization}
                  onChange={(e) => setNewOrganization(e.target.value)}
                />
              </label>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
                <button type="button" className="btn-secondary" onClick={() => setIsAddModalOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary">
                  <UserPlus style={{ width: '15px', height: '15px' }} />
                  Add Account
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
