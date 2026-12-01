import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { membershipsApi } from '../../api/membershipsApi';
import { useAuth } from '../../context/AuthContext';
import { PATHS } from '../../routes/paths';
import '../../styles/users.css';
import ClientTrainerQrModal from '../ClientTrainerQrModal';
import ManagerOnboardingModal from '../ManagerOnboardingModal';
import UserDropdown from '../common/UserDropdown';

export default function DashboardLayout({ title, children }) {
  const { user, logout } = useAuth();
  const location = useLocation();

  const [showTrainerQrModal, setShowTrainerQrModal] = useState(false);
  const [hasActiveMembership, setHasActiveMembership] = useState(false);
  const [hasAnyMembership, setHasAnyMembership] = useState(false);

  useEffect(() => {
    if (user?.role !== 'CLIENT') {
      setHasActiveMembership(false);
      setHasAnyMembership(false);
      return;
    }

    let cancelled = false;
    membershipsApi
      .getMyMemberships()
      .then((res) => {
        if (cancelled) return;
        const list = res?.memberships || [];
        setHasAnyMembership(list.length > 0);
        setHasActiveMembership(list.some((m) => m.status === 'ACTIVE'));
      })
      .catch(() => {
        if (cancelled) return;
        setHasAnyMembership(false);
        setHasActiveMembership(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user?.id, user?.role]);

  const navItems = [
    {
      name: 'Inicio',
      path: PATHS.INICIO,
      roles: ['CLIENT', 'TRAINER'],
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path>
        </svg>
      ),
    },
    {
      name: 'Estadísticas',
      path: PATHS.STATS,
      roles: ['MANAGER'],
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="3" y="3" width="7" height="9"></rect>
          <rect x="14" y="3" width="7" height="5"></rect>
          <rect x="14" y="12" width="7" height="9"></rect>
          <rect x="3" y="16" width="7" height="5"></rect>
        </svg>
      ),
    },
    {
      name: 'Usuarios',
      path: PATHS.USERS,
      roles: ['MANAGER'],
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path>
          <circle cx="9" cy="7" r="4"></circle>
          <path d="M23 21v-2a4 4 0 0 0-3-3.87"></path>
          <path d="M16 3.13a4 4 0 0 1 0 7.75"></path>
        </svg>
      ),
    },
    {
      name: 'Entrenadores',
      path: PATHS.TRAINERS,
      roles: ['MANAGER'],
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"></path>
          <circle cx="9" cy="7" r="4"></circle>
          <path d="M22 21v-2a4 4 0 0 0-3-3.87"></path>
          <path d="M16 3.13a4 4 0 0 1 0 7.75"></path>
        </svg>
      ),
    },
    {
      name: 'Clientes',
      path: PATHS.CLIENTS,
      roles: ['MANAGER', 'RECEPTIONIST'],
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
          <circle cx="12" cy="7" r="4"></circle>
        </svg>
      ),
    },
    {
      name: 'Cobro en Efectivo',
      path: PATHS.CASH_CHARGE,
      roles: ['RECEPTIONIST'],
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="2" y="6" width="20" height="12" rx="2"></rect>
          <circle cx="12" cy="12" r="2"></circle>
          <path d="M6 12h.01M18 12h.01"></path>
        </svg>
      ),
    },
        {
      name: user?.role === 'TRAINER' ? 'Mis Clases' : 'Clases',
      path: PATHS.CLASSES,
      roles: ['MANAGER', 'CLIENT', 'TRAINER'],
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
          <line x1="16" y1="2" x2="16" y2="6"></line>
          <line x1="8" y1="2" x2="8" y2="6"></line>
          <line x1="3" y1="10" x2="21" y2="10"></line>
        </svg>
      ),
    },
    {
      name: 'Escanear QR',
      path: PATHS.TRAINER_SCANNER,
      roles: ['TRAINER'],
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="3" y="3" width="7" height="7"></rect>
          <rect x="14" y="3" width="7" height="7"></rect>
          <rect x="14" y="14" width="7" height="7"></rect>
          <rect x="3" y="14" width="7" height="7"></rect>
        </svg>
      ),
    },
    {
      name: user?.role === 'CLIENT' ? 'Información de la Membresía' : 'Historial de Membresías',
      path: PATHS.MEMBERSHIPS,
      roles: ['MANAGER', 'CLIENT'],
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="1" y="4" width="22" height="16" rx="2" ry="2"></rect>
          <line x1="1" y1="10" x2="23" y2="10"></line>
        </svg>
      ),
    },
    {
      name: 'Mis Asistencias',
      path: PATHS.ATTENDANCES,
      roles: ['CLIENT'],
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M9 11l3 3L22 4"></path>
          <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path>
        </svg>
      ),
    },
    {
      name: 'Planes',
      path: PATHS.PLANS_ADMIN,
      roles: ['MANAGER'],
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="3" y="3" width="7" height="7"></rect>
          <rect x="14" y="3" width="7" height="7"></rect>
          <rect x="14" y="14" width="7" height="7"></rect>
          <rect x="3" y="14" width="7" height="7"></rect>
        </svg>
      ),
    },
    {
      name: 'Reclamos',
      path: PATHS.COMPLAINTS_ADMIN,
      roles: ['MANAGER'],
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
          <polyline points="14 2 14 8 20 8"></polyline>
          <line x1="16" y1="13" x2="8" y2="13"></line>
          <line x1="16" y1="17" x2="8" y2="17"></line>
        </svg>
      ),
    },
    {
      name: 'Reconocimiento Facial',
      path: PATHS.FACIAL_MANAGEMENT,
      roles: ['RECEPTIONIST'],
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M9 3H5a2 2 0 0 0-2 2v4m16-6h4a2 2 0 0 1 2 2v4M9 21H5a2 2 0 0 1-2-2v-4m16 4h4a2 2 0 0 0 2-2v-4"></path>
          <circle cx="12" cy="11" r="3"></circle>
          <path d="M6.5 19.5c1.5-1.5 3.5-2.5 5.5-2.5s4 1 5.5 2.5"></path>
        </svg>
      ),
    },
    {
      name: 'Acceso',
      path: PATHS.FACIAL_ACCESS,
      roles: ['RECEPTIONIST'],
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M15 3h4a2 2 0 0 1 2 2v4m0 6v4a2 2 0 0 1-2 2h-4M9 21H5a2 2 0 0 1-2-2v-4m0-6V5a2 2 0 0 1 2-2h4"></path>
          <circle cx="12" cy="12" r="2"></circle>
          <path d="M12 2v2m0 16v2M2 12h2m16 0h2"></path>
        </svg>
      ),
    },
    {
      name: 'Salida',
      path: PATHS.FACIAL_EXIT,
      roles: ['RECEPTIONIST'],
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>
          <polyline points="16 17 21 12 16 7"></polyline>
          <line x1="21" y1="12" x2="9" y2="12"></line>
        </svg>
      ),
    },
    {
      name: 'Configuración',
      path: PATHS.SETTINGS,
      roles: ['MANAGER'],
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="3"></circle>
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
        </svg>
      ),
    },
  ];

  const visibleNavItems = navItems.filter((item) => {
    if (!user?.role || !item.roles.includes(user.role)) return false;
    if (user.role === 'CLIENT') {
      if (item.path === PATHS.CLASSES && !hasActiveMembership) return false;
      if (item.path === PATHS.ATTENDANCES && !hasAnyMembership) return false;
    }
    return true;
  });

  const qrIcon = (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="3" y="3" width="7" height="7"></rect>
      <rect x="14" y="3" width="7" height="7"></rect>
      <rect x="14" y="14" width="7" height="7"></rect>
      <rect x="3" y="14" width="7" height="7"></rect>
    </svg>
  );

  const brandHomePath =
    user?.role === 'MANAGER'
      ? PATHS.STATS
      : user?.role === 'RECEPTIONIST'
        ? PATHS.CLIENTS
        : PATHS.INICIO;

  return (
    <div className="users-layout">
      <aside className="sidebar">
        <Link to={brandHomePath} className="sidebar-brand" style={{ textDecoration: 'none' }}>
          <div className="brand-logo-icon">
            <span style={{ fontSize: '1.35rem', fontWeight: 700, lineHeight: 1 }}>+</span>
          </div>
          <span className="brand-title">GymStark</span>
        </Link>

        <nav className="sidebar-nav">
          {visibleNavItems.map((item) => {
            const isActive =
              location.pathname === item.path ||
              (item.path !== '/' && item.path !== PATHS.INICIO && location.pathname.startsWith(item.path + '/'));
            return (
              <Link
                key={item.path}
                to={item.path}
                className={`nav-item ${isActive ? 'active' : ''}`}
              >
                {item.icon}
                <span>{item.name}</span>
              </Link>
            );
          })}

          {user?.role === 'CLIENT' && hasActiveMembership && (
            <button
              type="button"
              className="nav-item"
              onClick={() => setShowTrainerQrModal(true)}
            >
              {qrIcon}
              <span>Mi QR para Entrenador</span>
            </button>
          )}

        </nav>

        <div className="sidebar-footer">
          <button type="button" className="nav-item logout-btn" onClick={logout}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>
              <polyline points="16 17 21 12 16 7"></polyline>
              <line x1="21" y1="12" x2="9" y2="12"></line>
            </svg>
            <span>Cerrar sesión</span>
          </button>
          <div className="sidebar-legal-links">
            <Link to={PATHS.TERMS} target="_blank">Términos</Link>
            <span style={{ color: '#475569' }}>·</span>
            <Link to={PATHS.PRIVACY} target="_blank">Privacidad</Link>
            <span style={{ color: '#475569' }}>·</span>
            <Link to={PATHS.COMPLAINTS} target="_blank">Reclamos</Link>
          </div>
        </div>
      </aside>

      <main className="main-content">
        <header className="top-header">
          <h1 className="page-title">{title}</h1>
          <UserDropdown />
        </header>

        {children}
      </main>

      {user?.role === 'CLIENT' && hasActiveMembership && (
        <ClientTrainerQrModal
          isOpen={showTrainerQrModal}
          onClose={() => setShowTrainerQrModal(false)}
          user={user}
        />
      )}

      <ManagerOnboardingModal isManager={user?.role === 'MANAGER'} />

    </div>
  );
}