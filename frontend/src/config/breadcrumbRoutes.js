import { projectApi } from '../services/projectApi';

const HOME_SECTION_DEFS = [
    { label: 'Dashboard', to: '/', pageId: 'dashboard' },
    { label: 'Projects', to: '/projects', pageId: 'projects' },
    { label: 'Vendors', to: '/vendors', pageId: 'vendors' },
    { label: 'Clients', to: '/clients', pageId: 'clients' },
    { label: 'Parties', to: '/vendor-client-list', pageIds: ['clients', 'vendors'] },
    { label: 'Interactions', to: '/interactions', pageIds: ['clients', 'vendors'] },
    { label: 'Resources', to: '/resources', pageId: 'resources' },
    { label: 'Units', to: '/units', pageId: 'units' },
    { label: 'Catalog', to: '/catalog', pageId: 'dashboard' },
    { label: 'Spreadsheets', to: '/spreadsheets', pageId: 'spreadsheets' },
    { label: 'Collaboration', to: '/collaboration', pageId: 'collaboration' },
    { label: 'Employee', to: '/admin', pageId: 'admin' },
    { label: 'Settings', to: '/settings', pageId: 'admin' }
];

export const CATALOG_TAB_ITEMS = [
    { id: 'resources', label: 'Master Resources', to: '/catalog?tab=resources' },
    { id: 'activities', label: 'Master Activities & Norms', to: '/catalog?tab=activities' },
    { id: 'units', label: 'Units & Conversions', to: '/catalog?tab=units' }
];

export const RESOURCE_TAB_ITEMS = [
    { id: 'directory', label: 'Resource Directory', to: '/resources?tab=directory' },
    { id: 'recipes', label: 'Recipes & History', to: '/resources?tab=recipes' },
    { id: 'rates', label: 'Rates', to: '/resources?tab=rates' },
    { id: 'conversions', label: 'Conversions', to: '/resources?tab=conversions' },
    { id: 'bulk-upload', label: 'Bulk Upload', to: '/resources/bulk-upload', minLevel: 2, pageId: 'resources' }
];

const STATIC_ROUTE_LABELS = {
    '/': 'Dashboard',
    '/units': 'Units',
    '/spreadsheets': 'Spreadsheets',
    '/settings': 'Settings',
    '/profile': 'My Profile'
};

const canAccessItem = (item, hasPermission) => {
    if (!hasPermission) return true;
    const min = item.minLevel || 1;
    if (Array.isArray(item.pageIds)) return item.pageIds.some((id) => hasPermission(id, min));
    return item.pageId ? hasPermission(item.pageId, min) : true;
};

const toAccessibleLinks = (items, hasPermission) =>
    items.filter((item) => canAccessItem(item, hasPermission)).map(({ label, to }) => ({ label, to }));

export const getProjectRootChildren = (hasPermission) =>
    toAccessibleLinks(
        [
            { label: 'Projects List', to: '/projects', pageId: 'projects' },
            { label: 'Create Project', to: '/projects/create', pageId: 'projects', minLevel: 2 }
        ],
        hasPermission
    );

export const getPartiesChildren = (hasPermission) =>
    toAccessibleLinks(
        [
            { label: 'Clients', to: '/vendor-client-list?tab=client', pageId: 'clients' },
            { label: 'Vendors', to: '/vendor-client-list?tab=vendor', pageId: 'vendors' },
            { label: 'Interactions', to: '/interactions', pageIds: ['clients', 'vendors'] }
        ],
        hasPermission
    );

export const loadProjectBreadcrumbs = async (hasPermission, baseItems = getProjectRootChildren(hasPermission)) => {
    try {
        const res = await projectApi.listProjects();
        const projects = (Array.isArray(res?.projects) ? res.projects : [])
            .filter((p) => p?.id && p?.name)
            .sort((a, b) => String(a.project_code || a.name).trim().localeCompare(String(b.project_code || b.name).trim()))
            .map((p) => ({ label: p.project_code ? `${p.project_code} - ${p.name}` : p.name, to: `/projects/${p.id}` }));
        if (!projects.length) return baseItems;
        if (!baseItems.length) return projects;
        return [...baseItems.map((item, idx) => (idx === baseItems.length - 1 ? { ...item, dividerAfter: true } : item)), ...projects];
    } catch {
        return baseItems;
    }
};

export const buildProjectsCrumb = (hasPermission) => ({
    label: 'Projects',
    to: '/projects',
    children: getProjectRootChildren(hasPermission),
    cacheKey: 'projects',
    loadChildren: () => loadProjectBreadcrumbs(hasPermission)
});

export const buildPartiesCrumb = (hasPermission) => ({
    label: 'Parties',
    to: '/vendor-client-list',
    children: getPartiesChildren(hasPermission)
});

export const buildPartyTypeCrumb = (partyType = 'client', onClick) => ({
    label: partyType === 'vendor' ? 'Vendors' : 'Clients',
    to: `/vendor-client-list?tab=${partyType}`,
    ...(onClick ? { onClick } : {})
});

export const buildHomeCrumb = (hasPermission) => ({
    id: 'home',
    label: 'Home',
    iconOnly: true,
    to: '/',
    children: toAccessibleLinks(HOME_SECTION_DEFS, hasPermission)
});

/**
 * Resolve default breadcrumb trail from current router location and permissions.
 */
export const buildRouteBreadcrumbs = ({ pathname = '/', search = '', hash = '', hasPermission }) => {
    const home = buildHomeCrumb(hasPermission);
    const params = new URLSearchParams(search);
    const wrap = (trail) => [home, ...trail];

    if (STATIC_ROUTE_LABELS[pathname]) return wrap([{ label: STATIC_ROUTE_LABELS[pathname], to: pathname }]);
    if (pathname === '/projects') return wrap([buildProjectsCrumb(hasPermission)]);
    if (pathname === '/projects/create' || pathname === '/projects/new') {
        return wrap([buildProjectsCrumb(hasPermission), { label: 'Create Project', to: pathname }]);
    }
    if (pathname.startsWith('/projects/')) {
        const projectId = pathname.split('/')[2];
        return wrap([buildProjectsCrumb(hasPermission), { label: `Project ${projectId}`, to: `/projects/${projectId}` }]);
    }
    if (pathname === '/drawing-test') return wrap([buildProjectsCrumb(hasPermission), { label: 'Drawing Viewer', to: pathname }]);

    if (pathname === '/vendor-client-list') {
        const tab = params.get('tab') === 'vendor' ? 'vendor' : 'client';
        return wrap([buildPartiesCrumb(hasPermission), buildPartyTypeCrumb(tab)]);
    }
    if (pathname === '/interactions') return wrap([buildPartiesCrumb(hasPermission), { label: 'Interactions', to: pathname }]);

    if (pathname.startsWith('/vendors') || pathname.startsWith('/clients')) {
        const label = pathname.startsWith('/vendors') ? 'Vendors' : 'Clients';
        const base = `/${label.toLowerCase()}`;
        const children = toAccessibleLinks(
            [{ label: `${label} List`, to: base }, { label: 'Bulk Upload', to: `${base}/bulk-upload`, pageId: label.toLowerCase(), minLevel: 2 }],
            hasPermission
        );
        const crumb = { label, to: base, children };
        return wrap(pathname.endsWith('/bulk-upload') ? [crumb, { label: 'Bulk Upload', to: pathname }] : [crumb]);
    }

    if (pathname === '/catalog') {
        const tab = CATALOG_TAB_ITEMS.find((t) => t.id === (params.get('tab') || 'resources')) || CATALOG_TAB_ITEMS[0];
        return wrap([{ label: 'Catalog', to: '/catalog', children: CATALOG_TAB_ITEMS.map(({ label, to }) => ({ label, to })) }, { label: tab.label, to: tab.to }]);
    }

    if (pathname === '/resources' || pathname === '/resources/bulk-upload') {
        const children = toAccessibleLinks(RESOURCE_TAB_ITEMS, hasPermission);
        const tail = pathname.endsWith('/bulk-upload')
            ? { label: 'Bulk Upload', to: pathname }
            : RESOURCE_TAB_ITEMS.find((t) => t.id === (params.get('tab') || 'directory')) || RESOURCE_TAB_ITEMS[0];
        return wrap([{ label: 'Resources', to: '/resources', children }, { label: tail.label, to: tail.to }]);
    }

    if (pathname === '/collaboration') {
        return wrap([
            { label: 'Collaboration', to: '/collaboration', children: [{ label: 'Chat', to: '/collaboration' }, { label: 'Calendar', to: '/collaboration#calendar' }] },
            { label: hash === '#calendar' ? 'Calendar' : 'Chat', to: `/collaboration${hash || ''}` }
        ]);
    }

    if (pathname === '/admin' || pathname === '/employees/bulk' || pathname === '/admin/bulk') {
        const children = toAccessibleLinks(
            [{ label: 'Employee Directory', to: '/admin' }, { label: 'Bulk Import', to: '/employees/bulk', pageId: 'admin', minLevel: 2 }],
            hasPermission
        );
        const trail = [{ label: 'Employee', to: '/admin', children }];
        return wrap(pathname === '/admin' ? trail : [...trail, { label: 'Bulk Import', to: pathname }]);
    }

    const seg = pathname.split('/').filter(Boolean)[0] || '';
    return wrap([{ label: seg ? seg.charAt(0).toUpperCase() + seg.slice(1).replace(/-/g, ' ') : 'Dashboard', to: pathname }]);
};
