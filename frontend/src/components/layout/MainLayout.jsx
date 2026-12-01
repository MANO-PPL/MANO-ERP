
import React, { useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import Sidebar from './Sidebar';
import TopBar from './TopBar';
import BreadcrumbBar from './BreadcrumbBar';
import { BreadcrumbProvider } from '../../context/BreadcrumbContext';
import { recordNavigationRoute } from '../Agent/agentContext';

/**
 * Primary layout shell containing Sidebar, TopBar, global BreadcrumbBar, and main content outlet.
 */
const MainLayout = () => {
    const location = useLocation();

    useEffect(() => {
        try {
            recordNavigationRoute(location.pathname + location.search, window.sessionStorage);
        } catch { /* storage safe */ }
    }, [location.pathname, location.search]);

    return (
        <BreadcrumbProvider>
            <div className="flex w-full h-screen bg-gray-50 dark:bg-gh-bg text-gray-900 dark:text-gh-text font-sans transition-colors overflow-hidden">
                <Sidebar />
                <div className="flex-1 ml-[200px] flex flex-col min-w-0 h-full overflow-hidden">
                    <TopBar />
                    <BreadcrumbBar />
                    <main className="flex-1 min-h-0 min-w-0 w-full flex flex-col overflow-hidden">
                        <Outlet />
                    </main>
                </div>
            </div>
        </BreadcrumbProvider>
    );
};

export default MainLayout;
