import React, { useState, useEffect } from 'react';
import { NavLink } from 'react-router-dom';
import {
    LayoutDashboard,
    Briefcase,
    Map,
    Box,
    MessageCircle,
    Users,
    Search,
    Shield,
    Package,
    FileSpreadsheet,
    ArrowLeftRight,
    FlaskConical,
    Settings,
    Building2
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { projectApi } from '../../services/projectApi';

const Sidebar = () => {
    const { user, hasPermission } = useAuth();
    const canSeeProjects = hasPermission('projects');
    const [projects, setProjects] = useState([]);

    useEffect(() => {
        const fetchProjects = async () => {
            try {
                const res = await projectApi.listProjects();
                if (res.success && res.projects) {
                    setProjects(res.projects);
                }
            } catch (err) {
                console.error("Failed to load sidebar projects:", err);
            }
        };
        if (canSeeProjects) fetchProjects();
    }, [canSeeProjects, user?.id]);

    const navItems = [
        { icon: LayoutDashboard, label: 'Dashboard',     path: '/',             pageId: 'dashboard' },
        { icon: Briefcase,       label: 'Projects',      path: '/projects',      pageId: 'projects' },
        { icon: Map,             label: 'Vendors',       path: '/vendors',       pageId: 'vendors' },
        { icon: Users,           label: 'Clients',       path: '/clients',       pageId: 'clients' },
        { icon: Building2,       label: 'Parties',              path: '/vendor-client-list', pageIds: ['clients', 'vendors'] },
        { icon: Package,         label: 'Resources',     path: '/resources',     pageId: 'resources' },
        { icon: ArrowLeftRight, label: 'Units', path: '/units', pageId: 'units' },
        { icon: Box,             label: 'Catalog',       path: '/catalog',       pageId: 'dashboard' },
        { icon: FileSpreadsheet, label: 'Spreadsheets',  path: '/spreadsheets',  pageId: 'spreadsheets' },
        { icon: MessageCircle,   label: 'Collaboration', path: '/collaboration', pageId: 'collaboration' },
        { icon: Shield,          label: 'Employee',      path: '/admin',         pageId: 'admin' },
        { icon: Settings,        label: 'Settings',      path: '/settings',      pageId: 'admin' },
    ];

    const filteredNavItems = navItems.filter(item => {
        if (Array.isArray(item.pageIds)) {
            return item.pageIds.some(id => hasPermission(id, 1));
        }
        return hasPermission(item.pageId, 1);
    });

    return (
        <div className="w-[200px] bg-white dark:bg-gh-subtle text-gray-900 dark:text-gh-text h-screen flex flex-col fixed left-0 top-0 overflow-y-auto border-r border-gray-200 dark:border-gh-border transition-colors z-20">
            {/* Logo Area */}
            <div className="h-11 min-h-[44px] flex items-center px-5 border-b border-gray-200 dark:border-gray-800 space-x-2.5">
                <img src="/mano-logo.svg" alt="MANO ERP Logo" className="w-8 h-8 object-contain" />
                <span className="text-base font-bold bg-gradient-to-r from-blue-400 to-teal-400 bg-clip-text text-transparent">
                    MANO-ERP
                </span>
            </div>

            {/* Navigation & Recent */}
            <div className="flex-1 flex flex-col overflow-y-auto">
                <nav className="py-3 space-y-1">
                    {filteredNavItems.map((item) => (
                        <NavLink
                            key={item.path}
                            to={item.path}
                            end={item.path === '/'}
                            className={({ isActive }) =>
                                `flex items-center mx-3 px-4 py-2 text-sm font-medium rounded-lg transition-all ${isActive
                                    ? 'bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400 font-semibold shadow-sm'
                                    : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gh-hover/50 dark:hover:text-gray-200'
                                }`
                            }
                        >
                            <item.icon size={18} className="mr-3 opacity-80" />
                            {item.label}
                        </NavLink>
                    ))}
                </nav>

                {/* Recent Projects Section — visible when user has any assigned projects */}
                {canSeeProjects && projects.length > 0 && (
                    <div className="mt-6 mb-4">
                        <div className="px-6 mb-2 flex justify-between items-center group cursor-pointer">
                            <span className="text-xs font-semibold text-gray-500 dark:text-gray-500 uppercase tracking-wider group-hover:text-gray-700 dark:group-hover:text-gray-300 transition-colors">Recent Projects</span>
                            <div className="flex space-x-2 text-gray-400 opacity-0 group-hover:opacity-100 transition-opacity">
                                <Search size={14} className="hover:text-gray-600 dark:hover:text-gray-300" />
                            </div>
                        </div>
                        <div className="space-y-0.5 px-3">
                            {projects.slice(0, 5).map(proj => (
                                <NavLink
                                    key={proj.id}
                                    to={`/projects/${proj.id}`}
                                    className={({ isActive }) =>
                                        `flex items-center px-3 py-2 text-xs rounded-md transition-colors ${isActive ? 'bg-blue-50 text-blue-600 dark:bg-blue-900/20 dark:text-blue-400' : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gh-hover'}`
                                    }
                                >
                                    <Box size={13} className="mr-3 text-blue-500/80" />
                                    <span className="truncate">{proj.name}</span>
                                </NavLink>
                            ))}
                            {projects.length === 0 && (
                                <p className="text-[10px] text-gray-400 px-3 py-1">No assigned projects</p>
                            )}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};

export default Sidebar;
