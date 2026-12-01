import React, { useState, useEffect, useRef, useMemo } from 'react';
import ReactDOM from 'react-dom';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ChevronRight, Check, Loader2, Home } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useBreadcrumbItems } from '../../context/BreadcrumbContext';

/**
 * Always-visible 32px global breadcrumb bar rendered directly below TopBar in MainLayout.
 * Crumbs with `children` or `loadChildren` use their trailing `>` separator as a portal dropdown trigger.
 */
export default function BreadcrumbBar() {
    const breadcrumbs = useBreadcrumbItems();
    const { user } = useAuth();
    const location = useLocation();
    const navigate = useNavigate();

    const [openKey, setOpenKey] = useState(null);
    const [coords, setCoords] = useState({ top: 0, left: 0 });
    const [menuCache, setMenuCache] = useState({});
    const [loadingKey, setLoadingKey] = useState(null);
    const triggerRefs = useRef({});
    const menuRef = useRef(null);

    const openCrumb = breadcrumbs.find((c, idx) => `${idx}:${c.label}` === openKey) || null;
    const activeCacheKey = openCrumb ? openCrumb.cacheKey || openKey : null;
    const hasLoader = typeof openCrumb?.loadChildren === 'function';
    const loadChildrenRef = useRef(openCrumb?.loadChildren);
    loadChildrenRef.current = openCrumb?.loadChildren;

    useEffect(() => {
        setMenuCache({});
        setLoadingKey(null);
    }, [user?.org_id, user?.id]);

    useEffect(() => {
        setOpenKey(null);
    }, [location.pathname, location.search, location.hash]);

    useEffect(() => {
        if (!openKey || !hasLoader || typeof loadChildrenRef.current !== 'function') return undefined;
        let cancelled = false;
        const key = activeCacheKey || openKey;
        setLoadingKey(key);
        Promise.resolve(loadChildrenRef.current())
            .then((items) => {
                if (!cancelled) setMenuCache((prev) => ({ ...prev, [key]: Array.isArray(items) ? items : [] }));
            })
            .catch(() => {})
            .finally(() => {
                if (!cancelled) setLoadingKey((prev) => (prev === key ? null : prev));
            });
        return () => { cancelled = true; };
    }, [openKey, activeCacheKey, hasLoader]);

    useEffect(() => {
        if (!openKey) return undefined;
        const rect = triggerRefs.current[openKey]?.getBoundingClientRect();
        if (rect) {
            setCoords({ top: rect.bottom + 4, left: Math.min(Math.max(8, rect.left), window.innerWidth - 258) });
        }
        const onMouseDown = (e) => {
            if (!triggerRefs.current[openKey]?.contains(e.target) && !menuRef.current?.contains(e.target)) setOpenKey(null);
        };
        const onKeyDown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpenKey(null); } };
        const onViewport = (e) => { if (!e?.target || !menuRef.current?.contains(e.target)) setOpenKey(null); };

        document.addEventListener('mousedown', onMouseDown);
        document.addEventListener('keydown', onKeyDown);
        window.addEventListener('resize', onViewport);
        window.addEventListener('scroll', onViewport, true);
        return () => {
            document.removeEventListener('mousedown', onMouseDown);
            document.removeEventListener('keydown', onKeyDown);
            window.removeEventListener('resize', onViewport);
            window.removeEventListener('scroll', onViewport, true);
        };
    }, [openKey]);

    const isChildActive = (child) => {
        if (typeof child.active === 'boolean') return child.active;
        if (!child.to) return false;
        const url = new URL(child.to, 'http://local');
        if (location.pathname !== url.pathname) return false;
        if (url.hash) return location.hash === url.hash;
        if (url.search) {
            const current = new URLSearchParams(location.search);
            for (const [k, v] of url.searchParams.entries()) {
                if (current.get(k) !== v) return false;
            }
            return true;
        }
        if (url.pathname === '/collaboration') return !location.hash;
        if (url.pathname.startsWith('/projects/') && url.pathname !== '/projects/create' && url.pathname !== '/projects/new') {
            return true;
        }
        return !location.search && !location.hash;
    };

    const menuItems = useMemo(() => {
        if (!openCrumb) return [];
        if (hasLoader && activeCacheKey && menuCache[activeCacheKey]) return menuCache[activeCacheKey];
        return Array.isArray(openCrumb.children) ? openCrumb.children : [];
    }, [openCrumb, hasLoader, activeCacheKey, menuCache]);

    const isMenuLoading = Boolean(hasLoader && activeCacheKey && loadingKey === activeCacheKey && !menuCache[activeCacheKey]);

    return (
        <nav
            aria-label="Breadcrumb"
            className="h-8 min-h-[32px] px-4 sm:px-5 border-b border-gray-200 dark:border-gh-border bg-gray-50/80 dark:bg-[#161b22]/50 flex items-center text-xs shrink-0 select-none overflow-x-auto no-scrollbar transition-colors"
        >
            <ol className="flex items-center gap-1 min-w-0">
                {breadcrumbs.map((crumb, idx) => {
                    const isLast = idx === breadcrumbs.length - 1;
                    const hasChildren = (Array.isArray(crumb.children) && crumb.children.length > 0) || typeof crumb.loadChildren === 'function';
                    const crumbKey = `${idx}:${crumb.label}`;
                    const isOpen = openKey === crumbKey;
                    const content = crumb.iconOnly || crumb.id === 'home' ? <Home size={14} aria-hidden="true" /> : crumb.label;
                    const labelClass = `inline-flex items-center truncate max-w-[200px] sm:max-w-[280px] rounded px-1 py-0.5 transition-colors text-blue-600 dark:text-blue-400 ${
                        isLast ? 'font-semibold' : 'font-medium'
                    } ${crumb.onClick || crumb.to ? 'hover:text-blue-800 dark:hover:text-blue-300 hover:bg-gray-200/60 dark:hover:bg-white/5 cursor-pointer' : ''}`;

                    return (
                        <li key={crumbKey} className="inline-flex items-center shrink-0">
                            {crumb.onClick ? (
                                <button type="button" onClick={() => { setOpenKey(null); crumb.onClick(); }} className={labelClass} title={crumb.label} aria-label={crumb.label}>
                                    {content}
                                </button>
                            ) : crumb.to ? (
                                <Link to={crumb.to} onClick={() => setOpenKey(null)} className={labelClass} title={crumb.label} aria-label={crumb.label}>
                                    {content}
                                </Link>
                            ) : (
                                <span className={labelClass} title={crumb.label}>{content}</span>
                            )}

                            {hasChildren ? (
                                <button
                                    ref={(el) => { triggerRefs.current[crumbKey] = el; }}
                                    type="button"
                                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpenKey((prev) => (prev === crumbKey ? null : crumbKey)); }}
                                    className={`mx-0.5 p-0.5 rounded inline-flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                                        isOpen ? 'bg-blue-100 text-blue-600 dark:bg-blue-500/20 dark:text-blue-400' : 'text-gray-400 hover:text-blue-600 dark:text-gray-500 dark:hover:text-blue-400 hover:bg-gray-200/70 dark:hover:bg-white/10'
                                    }`}
                                    title={`Open ${crumb.label} routes`}
                                    aria-label={`Open ${crumb.label} routes`}
                                    aria-haspopup="menu"
                                    aria-expanded={isOpen}
                                >
                                    <ChevronRight size={13} className={`transition-transform duration-150 ${isOpen ? 'rotate-90' : ''}`} />
                                </button>
                            ) : (
                                !isLast && <ChevronRight size={13} className="text-gray-400 dark:text-gray-600 mx-0.5 shrink-0" aria-hidden="true" />
                            )}
                        </li>
                    );
                })}
            </ol>

            {openKey && openCrumb && (menuItems.length > 0 || isMenuLoading || hasLoader) && ReactDOM.createPortal(
                <div
                    ref={menuRef}
                    role="menu"
                    style={{ top: coords.top, left: coords.left, width: 250 }}
                    className="fixed z-[7500] bg-white dark:bg-[#161b22] border border-gray-200 dark:border-white/10 rounded-lg shadow-xl py-1 max-h-80 overflow-y-auto custom-scrollbar text-xs text-gray-700 dark:text-gray-200 select-none animate-in fade-in zoom-in-95"
                >
                    {menuItems.map((child, childIdx) => {
                        const active = isChildActive(child);
                        return (
                            <React.Fragment key={`${child.label}-${childIdx}`}>
                                <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => { setOpenKey(null); child.onClick ? child.onClick() : child.to && navigate(child.to); }}
                                    className={`w-full text-left px-3 py-1.5 flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                                        active ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 font-semibold' : 'hover:bg-gray-100 dark:hover:bg-white/5'
                                    }`}
                                >
                                    <span className="truncate">{child.label}</span>
                                    {active && <Check size={12} className="stroke-[2.5] shrink-0" />}
                                </button>
                                {child.dividerAfter && <div className="my-1 border-t border-gray-100 dark:border-white/10" />}
                            </React.Fragment>
                        );
                    })}
                    {isMenuLoading && (
                        <div className="px-3 py-2 flex items-center gap-2 text-[11px] text-gray-400">
                            <Loader2 size={12} className="animate-spin text-blue-500" />
                            <span>Loading...</span>
                        </div>
                    )}
                    {!isMenuLoading && menuItems.length === 0 && (
                        <div className="px-3 py-2 text-[11px] text-gray-400 text-center">No items found</div>
                    )}
                </div>,
                document.body
            )}
        </nav>
    );
}
