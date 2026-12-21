'use client';

import { useSelectPanel } from '@/components/selection/Select';
import { BrandLogo } from '@/components/BrandLogo';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { LayoutGroup, motion, useReducedMotion } from 'framer-motion';
import {
  Building,
  Building2,
  CalendarDays,
  Clock3,
  ChevronDown,
  FileText,
  LayoutDashboard,
  PanelLeftClose,
  PanelLeftOpen,
  FileSpreadsheet,
  LoaderCircle,
  LogOut,
  Settings,
  Shield,
  UserRound,
  Users,
  WalletCards,
} from 'lucide-react';
import { useStore } from '@/store/useStore';
import { canPerformAction, canViewPermission } from '@/lib/permissions';
import { logoutCurrentSession } from '@/lib/auth/logout';
import UserAvatar from './UserAvatar';
import MobileStaffNavigation from './MobileStaffNavigation';
import styles from './DashboardNavigation.module.css';

const operationalItems = [
  { name: 'Dashboard', shortName: 'Início', href: '/dashboard', icon: LayoutDashboard, permission: 'dashboard' },
  { name: 'Médicos', shortName: 'Médicos', href: '/medicos', icon: Users, permission: 'medicos' },
  { name: 'Escalas', shortName: 'Escalas', href: '/escala', icon: CalendarDays, permission: 'escala' },
  { name: 'Check-in / Check-out', shortName: 'Presença', href: '/escala/check-in', icon: Clock3, permission: 'escala' },
  { name: 'Unidades', shortName: 'Unidades', href: '/unidades', icon: Building2, permission: 'unidades' },
  { name: 'Documentos', shortName: 'Docs', href: '/documentos', icon: FileText, permission: 'documentos' },
  { name: 'Financeiro', shortName: 'Financeiro', href: '/financeiro', icon: WalletCards, permission: 'financeiro' },
  { name: 'Relatórios', shortName: 'Relatórios', href: '/relatorios', icon: FileSpreadsheet, permission: 'relatorios' },
  { name: 'Perfil da empresa', shortName: 'Empresa', href: '/configuracoes', icon: Settings, permission: 'configuracoes' },
];

const adminItems = [
  { name: 'Visão SaaS', shortName: 'SaaS', href: '/admin', icon: LayoutDashboard, permission: 'admin' },
  { name: 'Empresas', shortName: 'Empresas', href: '/admin/empresas', icon: Building, permission: 'empresas' },
  { name: 'Usuários', shortName: 'Usuários', href: '/admin/usuarios', icon: Users, permission: 'usuarios' },
  { name: 'Permissões', shortName: 'Acessos', href: '/admin/permissoes', icon: Shield, permission: 'permissoes' },
];

export default function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const organizationPicker = useSelectPanel();
  const orgMenuOpen = Boolean(organizationPicker.anchor);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [logoutPending, setLogoutPending] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const [tooltip, setTooltip] = useState<{ label: string; top: number; left: number } | null>(null);
  const profileMenu = useRef<HTMLDivElement>(null);
  const profileTrigger = useRef<HTMLButtonElement>(null);
  const navigation = useRef<HTMLElement>(null);
  const activeLink = useRef<HTMLAnchorElement>(null);
  const reduceMotion = useReducedMotion();
  const {
    activeOrganizationId,
    organizations,
    setActiveOrganizationId,
    currentUser,
    sidebarCollapsed,
    setSidebarCollapsed,
  } = useStore();

  const activeOrg = organizations.find((org) => org.id === activeOrganizationId) || organizations[0];
  const items = [
    ...(currentUser.type === 'saas_admin' ? adminItems : []),
    ...operationalItems,
  ].filter((item) => item.href === '/escala/check-in' ? canPerformAction(currentUser, 'escala', 'approve')
    : canViewPermission(currentUser, item.permission));
  // Only the most specific route is active (e.g. /admin/usuarios, not /admin as well).
  const activeHref = items.reduce((selected, item) =>
    (pathname === item.href || pathname.startsWith(`${item.href}/`)) && item.href.length > selected.length
      ? item.href : selected, '');
  const groups = [
    { label: 'Administração', items: items.filter((item) => item.href.startsWith('/admin')) },
    { label: 'Operação', items: items.filter((item) => !item.href.startsWith('/admin')) },
  ].filter((group) => group.items.length > 0);

  const showTooltip = (label: string, element: HTMLElement) => {
    if (!sidebarCollapsed || orgMenuOpen || profileMenuOpen) return;
    const bounds = element.getBoundingClientRect();
    setTooltip({ label, top: bounds.top + bounds.height / 2, left: bounds.right + 12 });
  };
  const closeMenus = () => {
    setProfileMenuOpen(false);
    setTooltip(null);
  };

  const switchOrganization = (organizationId: string) => {
    setActiveOrganizationId(organizationId);
    organizationPicker.close();
    router.refresh();
  };

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Tab') {
      profileTrigger.current?.focus();
      setProfileMenuOpen(false);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const options = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
      '[role="menuitem"]:not(:disabled), [role="menuitemradio"]:not(:disabled)',
    ));
    if (!options.length) return;
    event.preventDefault();
    const index = options.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
    options[next].focus();
  };

  useEffect(() => {
    const menuId = profileMenuOpen ? 'sidebar-profile-menu' : null;
    if (!menuId) return;
    const menu = document.getElementById(menuId);
    const frame = requestAnimationFrame(() => {
      const selected = menu?.querySelector<HTMLElement>('[aria-checked="true"]');
      const first = menu?.querySelector<HTMLElement>('[role="menuitem"], [role="menuitemradio"]');
      (selected || first)?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [profileMenuOpen]);

  useEffect(() => {
    const nav = navigation.current;
    const link = activeLink.current;
    if (!nav || !link) return;
    const bounds = nav.getBoundingClientRect();
    const item = link.getBoundingClientRect();
    if (item.top < bounds.top + 16) nav.scrollTop -= bounds.top + 16 - item.top;
    else if (item.bottom > bounds.bottom - 16) nav.scrollTop += item.bottom - bounds.bottom + 16;
  }, [activeHref]);

  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (!profileMenu.current?.contains(event.target as Node)) setProfileMenuOpen(false);
    };
    const closeWithKeyboard = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (profileMenuOpen) profileTrigger.current?.focus();
      setProfileMenuOpen(false);
      setTooltip(null);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', closeWithKeyboard);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', closeWithKeyboard);
    };
  }, [profileMenuOpen]);

  const logout = async () => {
    setLogoutPending(true);
    setLogoutError('');
    try {
      await logoutCurrentSession();
    } catch (error) {
      setLogoutError(error instanceof Error ? error.message : 'Não foi possível sair da conta.');
      setLogoutPending(false);
    }
  };

  return (
    <>
      <motion.aside layoutRoot className={styles.sidebar} data-collapsed={sidebarCollapsed} aria-label="Menu do NV Med">
        <div className={styles.brand}>
          <Link href="/dashboard" onNavigate={closeMenus} className={styles.brandLink} aria-label="NV Med — início" tabIndex={sidebarCollapsed ? -1 : undefined} aria-hidden={sidebarCollapsed}>
            <BrandLogo size={156} label="" />
          </Link>
          <button
            type="button"
            onClick={() => { closeMenus(); setSidebarCollapsed(!sidebarCollapsed); }}
            className={styles.toggle}
            aria-label={sidebarCollapsed ? 'Expandir menu' : 'Recolher menu'}
            aria-expanded={!sidebarCollapsed}
            aria-controls="desktop-navigation"
            title={sidebarCollapsed ? 'Expandir menu' : 'Recolher menu'}
          >
            {sidebarCollapsed ? <>
              <BrandLogo variant="monogram" size={36} className={styles.toggleBrandIcon} label="" />
              <PanelLeftOpen className={styles.toggleExpandIcon} aria-hidden="true" />
            </> : <PanelLeftClose className="pointer-events-none h-[18px] w-[18px]" aria-hidden="true" />}
          </button>
        </div>

        <div className={styles.organization}>
          {currentUser.type === 'saas_admin' ? (
            <button
              {...organizationPicker.trigger}
              type="button"
              onClick={event => { organizationPicker.trigger.onClick(event); setProfileMenuOpen(false); setTooltip(null); }}
              onMouseEnter={(event) => showTooltip(activeOrg?.name || 'Selecionar empresa', event.currentTarget)}
              onMouseLeave={() => setTooltip(null)}
              onFocus={(event) => showTooltip(activeOrg?.name || 'Selecionar empresa', event.currentTarget)}
              onBlur={() => setTooltip(null)}
              className={styles.organizationControl}
              aria-label={`Selecionar empresa. Empresa ativa: ${activeOrg?.name || 'nenhuma'}`}
            >
              <Building2 className="h-[18px] w-[18px] shrink-0 text-primary" />
              {!sidebarCollapsed && <>
                <span className="min-w-0 flex-1">
                  <span className="block text-[9px] font-semibold uppercase tracking-wider text-sidebar-text-muted">Empresa ativa</span>
                  <span className="block truncate text-xs font-semibold">{activeOrg?.name || 'Sem empresa'}</span>
                </span>
                <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-sidebar-text-muted transition-transform ${orgMenuOpen ? 'rotate-180' : ''}`} />
              </>}
            </button>
          ) : (
            <div className={styles.organizationControl} title={activeOrg?.name || 'Sem empresa'} aria-label={`Empresa ativa: ${activeOrg?.name || 'nenhuma'}`}>
              <Building2 className="h-[18px] w-[18px] shrink-0 text-primary" />
              {!sidebarCollapsed && <span className="min-w-0">
                <span className="block text-[9px] font-semibold uppercase tracking-wider text-sidebar-text-muted">Empresa ativa</span>
                <span className="block truncate text-xs font-semibold">{activeOrg?.name || 'Sem empresa'}</span>
              </span>}
            </div>
          )}

          {currentUser.type === 'saas_admin' && organizationPicker.render({
            label: 'Selecionar empresa',
            options: organizations.map(org => ({ value: org.id, label: org.name })),
            selected: new Set(activeOrg ? [activeOrg.id] : []),
            choose: switchOrganization,
          })}
        </div>

        <LayoutGroup id="nv-med-sidebar">
          <motion.nav layoutScroll ref={navigation} id="desktop-navigation" className={styles.navigation} aria-label="Navegação principal" onScroll={() => setTooltip(null)}>
            {groups.map((group) => (
              <div key={group.label} className={styles.navigationGroup}>
                <p className={styles.groupLabel} aria-hidden={sidebarCollapsed}>{group.label}</p>
                {group.items.map((item) => {
                  const active = activeHref === item.href;
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.href}
                      ref={active ? activeLink : undefined}
                      href={item.href}
                      onNavigate={closeMenus}
                      aria-label={item.name}
                      aria-describedby={sidebarCollapsed && tooltip?.label === item.name ? 'sidebar-navigation-tooltip' : undefined}
                      aria-current={active ? 'page' : undefined}
                      onMouseEnter={(event) => showTooltip(item.name, event.currentTarget)}
                      onMouseLeave={() => setTooltip(null)}
                      onFocus={(event) => showTooltip(item.name, event.currentTarget)}
                      onBlur={() => setTooltip(null)}
                      className={styles.navItem}
                    >
                      {active && <motion.span
                        layoutId="active-navigation"
                        className={styles.activeIndicator}
                        aria-hidden="true"
                        transition={reduceMotion ? { duration: 0 } : { duration: .16, ease: 'easeOut' }}
                      />}
                      <span className={styles.navIconWell}>
                        <Icon className={`${styles.navIcon} h-[19px] w-[19px]`} aria-hidden="true" />
                      </span>
                      <span className={styles.navLabel} aria-hidden={sidebarCollapsed}>{item.name}</span>
                    </Link>
                  );
                })}
              </div>
            ))}
          </motion.nav>
        </LayoutGroup>

        <div className={styles.footer}>
          <div ref={profileMenu} className="relative">
            <button
              ref={profileTrigger}
              type="button"
              onClick={() => { setProfileMenuOpen((open) => !open); setLogoutError(''); setTooltip(null); }}
              onMouseEnter={(event) => showTooltip('Abrir perfil', event.currentTarget)}
              onMouseLeave={() => setTooltip(null)}
              onFocus={(event) => showTooltip('Abrir perfil', event.currentTarget)}
              onBlur={() => setTooltip(null)}
              className={`group/profile relative flex w-full items-center rounded-xl text-left transition hover:bg-state-hover ${sidebarCollapsed ? 'h-11 justify-center' : 'gap-2.5 p-2'}`}
              aria-label="Abrir menu do perfil"
              aria-haspopup="menu"
              aria-expanded={profileMenuOpen}
              aria-controls="sidebar-profile-menu"
            >
              <UserAvatar name={currentUser.name} src={currentUser.avatar} className="h-8 w-8" />
              {!sidebarCollapsed && (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-semibold text-sidebar-text">{currentUser.name}</span>
                    <span className="block truncate text-[10px] text-sidebar-text-muted">Minha conta</span>
                  </span>
                  <ChevronDown className={`h-3.5 w-3.5 text-sidebar-text-muted transition-transform duration-150 ${profileMenuOpen ? 'rotate-180' : ''}`} />
                </>
              )}
            </button>

            {profileMenuOpen && (
              <div id="sidebar-profile-menu" role="menu" aria-label="Menu do perfil" onKeyDown={handleMenuKeyDown} className={`absolute bottom-[calc(100%+0.5rem)] z-50 w-64 rounded-2xl border border-border bg-surface-elevated p-2 shadow-strong ${sidebarCollapsed ? 'left-full ml-3' : 'left-0'}`}>
                <div className="border-b border-border px-2 pb-2.5 pt-1">
                  <p className="truncate text-sm font-semibold text-text-primary">{currentUser.name}</p>
                  <p className="mt-0.5 truncate text-[11px] text-text-muted">{currentUser.email}</p>
                </div>
                <Link role="menuitem" href="/perfil" onNavigate={closeMenus} className="mt-1 flex min-h-11 items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm text-text-secondary transition hover:bg-state-hover hover:text-text-primary">
                  <UserRound className="h-4 w-4" /> Minha conta
                </Link>
                <button role="menuitem" type="button" onClick={logout} disabled={logoutPending} className="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm text-danger transition hover:bg-danger/10 disabled:cursor-wait disabled:opacity-60">
                  {logoutPending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />} {logoutPending ? 'Saindo…' : 'Sair da conta'}
                </button>
                {logoutError && <p role="alert" className="px-3 pb-1 pt-2 text-xs leading-relaxed text-danger">{logoutError}</p>}
              </div>
            )}
          </div>
        </div>
      </motion.aside>

      <MobileStaffNavigation key={pathname} items={items} activeHref={activeHref} pathname={pathname}
        onLogout={logout} logoutPending={logoutPending} logoutError={logoutError}/>
      {sidebarCollapsed && tooltip && createPortal(
        <span id="sidebar-navigation-tooltip" role="tooltip" className={styles.tooltip} style={{ top: tooltip.top, left: tooltip.left }}>{tooltip.label}</span>,
        document.body,
      )}
    </>
  );
}
