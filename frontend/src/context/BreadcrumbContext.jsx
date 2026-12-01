import React, { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { buildHomeCrumb, buildRouteBreadcrumbs } from '../config/breadcrumbRoutes';

const BreadcrumbValueContext = createContext([]);
const BreadcrumbActionsContext = createContext(null);

export function BreadcrumbProvider({ children }) {
    const { pathname, search, hash } = useLocation();
    const { hasPermission } = useAuth();
    const [dynamicEntry, setDynamicEntry] = useState(null);

    const setPageBreadcrumbs = useCallback((routePath, items, token) => {
        setDynamicEntry({ routePath, items: Array.isArray(items) ? items : [], token });
    }, []);

    const clearPageBreadcrumbs = useCallback((token) => {
        setDynamicEntry((prev) => (prev?.token === token ? null : prev));
    }, []);

    const actions = useMemo(() => ({ setPageBreadcrumbs, clearPageBreadcrumbs }), [setPageBreadcrumbs, clearPageBreadcrumbs]);
    const homeCrumb = useMemo(() => buildHomeCrumb(hasPermission), [hasPermission]);
    const routeBreadcrumbs = useMemo(
        () => buildRouteBreadcrumbs({ pathname, search, hash, hasPermission }),
        [pathname, search, hash, hasPermission]
    );

    const breadcrumbs = useMemo(() => {
        if (dynamicEntry?.routePath === pathname && dynamicEntry.items.length > 0) {
            const first = dynamicEntry.items[0];
            return first?.id === 'home' || first?.to === '/' ? dynamicEntry.items : [homeCrumb, ...dynamicEntry.items];
        }
        return routeBreadcrumbs;
    }, [dynamicEntry, pathname, homeCrumb, routeBreadcrumbs]);

    return (
        <BreadcrumbActionsContext.Provider value={actions}>
            <BreadcrumbValueContext.Provider value={breadcrumbs}>{children}</BreadcrumbValueContext.Provider>
        </BreadcrumbActionsContext.Provider>
    );
}

export const useBreadcrumbItems = () => useContext(BreadcrumbValueContext);

export function useBreadcrumbs(itemsOrFactory, deps = []) {
    const actions = useContext(BreadcrumbActionsContext);
    const { pathname } = useLocation();
    const tokenRef = useRef(Symbol('breadcrumb-owner'));
    const latestRef = useRef(itemsOrFactory);
    latestRef.current = itemsOrFactory;

    useLayoutEffect(() => {
        if (!actions) return undefined;
        const resolved = typeof latestRef.current === 'function' ? latestRef.current() : latestRef.current;
        if (!resolved) {
            actions.clearPageBreadcrumbs(tokenRef.current);
            return undefined;
        }
        actions.setPageBreadcrumbs(pathname, resolved, tokenRef.current);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [actions, pathname, ...deps]);

    useLayoutEffect(() => {
        if (!actions) return undefined;
        const token = tokenRef.current;
        return () => actions.clearPageBreadcrumbs(token);
    }, [actions]);
}
