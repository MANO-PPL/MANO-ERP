import React, { createContext, useState, useEffect, useContext } from 'react';
import { authApi } from '../services/authApi';
import { setAccessToken, refreshAccessToken } from '../services/api';

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
    const [user, setUser] = useState(null);
    const [loading, setLoading] = useState(true);

    const clearClientCaches = () => {
        try {
            sessionStorage.clear();
            const theme = localStorage.getItem('theme');
            const token = localStorage.getItem('mano_access_token');
            localStorage.clear();
            if (theme) localStorage.setItem('theme', theme);
            if (token) localStorage.setItem('mano_access_token', token);
        } catch (e) {
            console.warn('Failed to clear client caches:', e);
        }
    };

    const refreshUser = async () => {
        const hasUserTypeCookie = document.cookie.split(';').some((item) => item.trim().startsWith('userType='));
        let storedToken = localStorage.getItem('mano_access_token');

        // If no stored access token in memory/localStorage, but user has an active session cookie,
        // proactively refresh the access token first to avoid an unnecessary 401 roundtrip
        if (!storedToken && hasUserTypeCookie) {
            storedToken = await refreshAccessToken();
        }

        if (!storedToken && !hasUserTypeCookie) {
            setUser(null);
            setAccessToken(null);
            setLoading(false);
            return;
        }

        try {
            const data = await authApi.getMe();
            if (data?.success && data?.user) {
                setUser(data.user);
            } else {
                // Clear state if failed
                setUser(null);
                setAccessToken(null);
            }
        } catch (err) {
            console.error('Failed to retrieve user profile:', err);
            // If the error is auth-related or unrecoverable, clear stale credentials
            if (err.response?.status === 401 || err.response?.status === 403 || err.response?.status === 500) {
                setUser(null);
                setAccessToken(null);
                try {
                    localStorage.removeItem('mano_access_token');
                    document.cookie = 'userType=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT; max-age=0';
                } catch (e) {}
            }
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        refreshUser();
    }, []);

    const login = (token, userData) => {
        setAccessToken(token);
        setUser(userData);
    };

    const logout = async () => {
        try {
            await authApi.logout();
        } catch (err) {
            console.error('Logout request failed:', err);
        } finally {
            setUser(null);
            setAccessToken(null);
            localStorage.removeItem('mano_access_token');
            sessionStorage.clear();
            sessionStorage.setItem('logged_out', 'true');
            window.location.href = '/login';
        }
    };

    const userType = (user?.user_type || '').toLowerCase();
    const isAdmin = userType === 'admin' || userType === 'superadmin' || userType === 'super_admin' || userType === 'owner' || Boolean(user?.is_super_admin) || Boolean(user?.isAdmin);
    const isClient = userType === 'client';
    const isEmployee = userType === 'employee';

    // Helper to check user system_permissions
    // Levels: None = 0, Read = 1, Write = 2, Full = 3
    const hasPermission = (pageId, requiredLevel = 1) => {
        if (!user) return false;
        
        // Dashboard is universal for all authenticated users who have access to ERP
        if (!pageId || pageId === 'dashboard' || pageId === 'Dashboard') {
            return true;
        }

        // Admins have absolute access to everything
        if (isAdmin) {
            return true;
        }

        // Parse system_permissions if stored as string JSON
        let permissions = user.system_permissions || {};
        if (typeof permissions === 'string') {
            try {
                permissions = JSON.parse(permissions);
            } catch (e) {
                permissions = {};
            }
        }

        const parseLevel = (rawVal) => {
            if (typeof rawVal === 'number') return rawVal;
            if (typeof rawVal === 'boolean') return rawVal ? 1 : 0;
            if (typeof rawVal === 'string') {
                const map = {
                    'none': 0, '0': 0,
                    'view': 1, 'read': 1, '1': 1,
                    'edit': 2, 'write': 2, '2': 2,
                    'full': 3, 'admin': 3, '3': 3,
                    'true': 1
                };
                return map[rawVal.toLowerCase().trim()] ?? 0;
            }
            return 0;
        };

        const lookupKey = (k) => parseLevel(permissions[k] ?? permissions[String(k).toLowerCase().trim()]);

        // Case-insensitive key resolution with grouped parent support
        const normKey = String(pageId).toLowerCase().trim();
        let userLevel = 0;

        const hasCollabChildren =
            permissions['collaboration.chat'] !== undefined ||
            permissions['collaboration.calendar'] !== undefined;
        const hasPartiesChildren =
            permissions.clients !== undefined ||
            permissions.vendors !== undefined;

        if (normKey === 'collaboration') {
            userLevel = hasCollabChildren
                ? Math.max(lookupKey('collaboration.chat'), lookupKey('collaboration.calendar'))
                : lookupKey('collaboration');
        } else if (normKey === 'collaboration.chat' || normKey === 'collaboration.calendar') {
            userLevel = hasCollabChildren
                ? lookupKey(normKey)
                : lookupKey('collaboration');
        } else if (normKey === 'parties') {
            userLevel = hasPartiesChildren
                ? Math.max(lookupKey('clients'), lookupKey('vendors'))
                : lookupKey('parties');
        } else if (normKey === 'resources' || normKey === 'catalog') {
            const rawResources = permissions.resources ?? permissions.Resources;
            const hasExplicitResources =
                rawResources !== undefined && rawResources !== null && rawResources !== '';
            userLevel = hasExplicitResources
                ? parseLevel(rawResources)
                : Math.max(lookupKey('catalog'), lookupKey('units'));
        } else if (normKey === 'admin' || normKey === 'employee') {
            userLevel = Math.max(lookupKey('admin'), lookupKey('employee'));
        } else {
            userLevel = lookupKey(pageId);
        }

        return Number(userLevel) >= Number(requiredLevel);
    };

    return (
        <AuthContext.Provider value={{ user, loading, login, logout, refreshUser, hasPermission, isAdmin, isClient, isEmployee }}>
            {children}
        </AuthContext.Provider>
    );
};

export const useAuth = () => {
    const context = useContext(AuthContext);
    if (!context) {
        throw new Error('useAuth must be used within an AuthProvider');
    }
    return context;
};
