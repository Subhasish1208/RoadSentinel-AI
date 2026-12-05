import React from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { LayoutDashboard, UploadCloud, Cpu, AlertTriangle, FileText, Settings, Users } from 'lucide-react';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ style?: React.CSSProperties }>;
  roles: Array<'TRAFFIC_OPERATOR' | 'ADMINISTRATOR' | 'GOVERNMENT_AUTHORITY'>;
}

interface NavGroup {
  section: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    section: 'OVERVIEW',
    items: [
      {
        to: '/dashboard',
        label: 'Dashboard',
        icon: LayoutDashboard,
        roles: ['TRAFFIC_OPERATOR', 'ADMINISTRATOR', 'GOVERNMENT_AUTHORITY'],
      },
    ],
  },
  {
    section: 'PIPELINE',
    items: [
      {
        to: '/upload',
        label: 'Upload Video',
        icon: UploadCloud,
        roles: ['TRAFFIC_OPERATOR', 'ADMINISTRATOR'],
      },
      {
        to: '/jobs',
        label: 'Processing Jobs',
        icon: Cpu,
        roles: ['TRAFFIC_OPERATOR', 'ADMINISTRATOR'],
      },
    ],
  },
  {
    section: 'ANALYTICS',
    items: [
      {
        to: '/risk-events',
        label: 'Risk Events',
        icon: AlertTriangle,
        roles: ['TRAFFIC_OPERATOR', 'ADMINISTRATOR', 'GOVERNMENT_AUTHORITY'],
      },
      {
        to: '/reports',
        label: 'Reports & Export',
        icon: FileText,
        roles: ['TRAFFIC_OPERATOR', 'ADMINISTRATOR', 'GOVERNMENT_AUTHORITY'],
      },
      {
        to: '/settings',
        label: 'Settings',
        icon: Settings,
        roles: ['TRAFFIC_OPERATOR', 'ADMINISTRATOR', 'GOVERNMENT_AUTHORITY'],
      },
    ],
  },
  {
    section: 'ADMIN',
    items: [
      {
        to: '/admin/users',
        label: 'User Admin',
        icon: Users,
        roles: ['ADMINISTRATOR'],
      },
    ],
  },
];

export const Sidebar: React.FC = () => {
  const { user } = useAuth();

  return (
    <aside className="app-sidebar" aria-label="Primary Navigation">
      {NAV_GROUPS.map((group) => {
        const visibleItems = group.items.filter(
          (item) => !user || item.roles.includes(user.role)
        );
        if (visibleItems.length === 0) return null;

        return (
          <div key={group.section} style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <div className="sidebar-section-label">{group.section}</div>
            {visibleItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) => `sidebar-link${isActive ? ' active' : ''}`}
                >
                  <Icon style={{ width: '17px', height: '17px', flexShrink: 0 }} />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
          </div>
        );
      })}
    </aside>
  );
};
