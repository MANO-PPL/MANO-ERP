import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'react-toastify';
import { projectApi } from '../../services/projectApi';
import { useAuth } from '../../context/AuthContext';
import { useBreadcrumbs } from '../../context/BreadcrumbContext';
import { buildProjectsCrumb } from '../../config/breadcrumbRoutes';
import PageSkeleton from '../../components/PageSkeleton';
import LogoLoader from '../../components/LogoLoader';

// Tab Components
import Dashboard from './Dashboard';
import Tasks from './Tasks';
import WIP from './WIP';
import Reports from './Reports';
import GeneralDocuments from './GeneralDocuments/GeneralDocumentsIndex';
import Drawings from './Drawings/DrawingsIndex';
import Planning from './Planning/PlanningIndex';
import Phases from './Phases';
import Contracts from './Contracts/ContractsIndex';
import Quality from './Quality/Quality';
import Safety from './Safety/SafetyIndex';
import Billing from './Billing/BillingIndex';
import MaterialManagement from './MaterialManagement/MaterialManagementIndex';
import Approvals from './Approvals/Approvals';
import ProjectSettings from './Settings/ProjectSettings';
import Transactions from './Transactions/TransactionsIndex';
import ProjectSpreadsheets from './Spreadsheets/ProjectSpreadsheets';
import ProjectCatalog from '../Catalog/ProjectCatalog';

const ProjectDetails = () => {
    const { id } = useParams();
    return <ProjectWorkspace key={id} />;
};

const ProjectWorkspace = () => {
    const { id } = useParams();
    const navigate = useNavigate();
    const { user, isAdmin, hasPermission } = useAuth();
    const [searchParams, setSearchParams] = useSearchParams();
    const activeTab = searchParams.get('tab') || 'Dashboard';
    const catalogDetailParam = activeTab === 'Catalog' ? (searchParams.get('res') || searchParams.get('act')) : null;

    const [project, setProject] = useState(null);
    const [projectPermissions, setProjectPermissions] = useState(null);
    const [loading, setLoading] = useState(true);
    const [extraBreadcrumbs, setExtraBreadcrumbs] = useState([]); // Array of { label, onClick }

    // Sanitize extraBreadcrumbs to remove duplicates of activeTab
    const sanitizedExtraBreadcrumbs = useMemo(() => {
        if (!Array.isArray(extraBreadcrumbs)) return [];
        return extraBreadcrumbs.filter(bc => bc && bc.label && bc.label.trim().toLowerCase() !== activeTab.trim().toLowerCase());
    }, [extraBreadcrumbs, activeTab]);

    const loadProject = async () => {
        setLoading(true);
        try {
            const res = await projectApi.getProject(id);
            if (res.success) {
                setProject(res.project);
                try {
                    sessionStorage.setItem(`active_project_info_${id}`, JSON.stringify({ name: res.project.name, project_code: res.project.project_code }));
                    window.dispatchEvent(new CustomEvent('active-project-updated', { detail: { id, name: res.project.name, project_code: res.project.project_code } }));
                } catch (e) { }
                
                // Normalize permission levels from string format to numbers
                const rawPerms = res.projectPermissions || {};
                const normalizedPerms = {};
                const map = { 'none': 0, 'view': 1, 'edit': 2, 'read': 1, 'write': 2 };
                for (const [k, v] of Object.entries(rawPerms)) {
                    if (typeof v === 'string') {
                        normalizedPerms[k] = map[v.toLowerCase()] ?? 0;
                    } else {
                        normalizedPerms[k] = v;
                    }
                }
                setProjectPermissions(normalizedPerms);
            }
        } catch (err) {
            console.error(err);
            toast.error(err.response?.data?.message || 'Failed to load project');
            if (err.response?.status === 403 || err.response?.status === 401) {
                navigate('/projects');
            }
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        loadProject();
    }, [id, navigate]);

    const setActiveTab = useCallback((tab) => {
        setSearchParams({ tab });
        setExtraBreadcrumbs([]); // Clear on tab switch
    }, [setSearchParams]);

    const clearExtraNavigation = useCallback(() => {
        setExtraBreadcrumbs([]);
        const newParams = new URLSearchParams(searchParams);
        newParams.delete('view');
        newParams.delete('report');
        newParams.delete('aid');
        newParams.delete('mid');
        newParams.delete('res');
        newParams.delete('act');
        setSearchParams(newParams);
    }, [searchParams, setSearchParams]);

    const allowedTabs = useMemo(() => {
        const allTabs = [
            'Dashboard', 'Tasks', 'WIP', 'Reports', 'General Documents', 'Spreadsheets', 'Drawings',
            'Planning', 'Phases', 'Contracts', 'Quality', 'Safety', 'Billing', 'Material Management', 'Catalog',
            'Transactions', 'Approvals', 'Settings'
        ];
        return allTabs.filter(tab => {
            // Admins see everything
            if (isAdmin) return true;
            // If no permissions object at all, or it's empty -> no access
            if (!projectPermissions || Object.keys(projectPermissions).length === 0) return false;
            // Check the permission level for this tab (try exact key, lowercase, and underscore variant)
            const lvl = projectPermissions?.[tab]
                ?? projectPermissions?.[tab.toLowerCase()]
                ?? projectPermissions?.[tab.replace(/\s+/g, '_').toLowerCase()]
                ?? (tab === 'Catalog' ? (projectPermissions?.['Material Management'] ?? projectPermissions?.['material_management'] ?? 1) : undefined);
            // If the key is not present at all, deny (explicit grant required)
            if (lvl === undefined || lvl === null) return false;
            return lvl >= 1;
        });
    }, [isAdmin, projectPermissions]);

    useBreadcrumbs(() => {
        const projectLabel = `${project?.project_code || id}${project?.name ? ` - ${project.name}` : ''}`;
        const hasSubNavigation = sanitizedExtraBreadcrumbs.length > 0 || Boolean(catalogDetailParam);

        const items = [
            buildProjectsCrumb(hasPermission),
            {
                label: projectLabel,
                to: `/projects/${id}?tab=Dashboard`,
                onClick: activeTab !== 'Dashboard' || hasSubNavigation
                    ? () => setActiveTab('Dashboard')
                    : undefined,
                children: allowedTabs.map(tab => ({
                    label: tab,
                    to: `/projects/${id}?tab=${encodeURIComponent(tab)}`,
                    active: tab === activeTab,
                    onClick: () => setActiveTab(tab)
                }))
            },
            {
                label: activeTab,
                to: `/projects/${id}?tab=${encodeURIComponent(activeTab)}`,
                onClick: hasSubNavigation ? clearExtraNavigation : undefined
            }
        ];

        if (catalogDetailParam) {
            items.push({ label: catalogDetailParam });
        }

        sanitizedExtraBreadcrumbs.forEach((bc) => {
            if (!bc?.label) return;
            items.push({
                label: bc.label,
                to: bc.path,
                onClick: bc.onClick
            });
        });

        return items;
    }, [
        id,
        project?.project_code,
        project?.name,
        hasPermission,
        allowedTabs,
        activeTab,
        catalogDetailParam,
        sanitizedExtraBreadcrumbs,
        setActiveTab,
        clearExtraNavigation
    ]);

    useEffect(() => {
        if (!loading && allowedTabs.length > 0 && !allowedTabs.includes(activeTab)) {
            setSearchParams({ tab: allowedTabs[0] });
        }
    }, [activeTab, allowedTabs, loading, setSearchParams]);

    if (loading) {
        return (
            <div className="flex-1 w-full h-full min-h-[400px] flex items-center justify-center bg-white dark:bg-[#0d1117]">
                <LogoLoader text="Rendering Project Workspace..." size="lg" fullPage={false} />
            </div>
        );
    }

    if (!project || !allowedTabs.length) return <p className="p-6">No project pages are available to this account.</p>;
    if (!allowedTabs.includes(activeTab)) return null;

    const renderTabContent = () => {
        const tabKey = activeTab;
        const activeTabLvl = isAdmin 
            ? 2 
            : (projectPermissions?.[tabKey] ?? projectPermissions?.[tabKey.toLowerCase()] ?? projectPermissions?.[tabKey.replace(/\s+/g, '_').toLowerCase()] ?? 0);
        const canWrite = isAdmin || activeTabLvl >= 2;
        const props = { setExtraBreadcrumbs, project, projectPermissions, isAdmin, user, canWrite, setActiveTab };
        switch (activeTab) {
            case 'Dashboard':
                return <Dashboard {...props} />;
            case 'Tasks':
                return <Tasks {...props} />;
            case 'WIP':
                return <WIP {...props} />;
            case 'Reports':
                return <Reports {...props} />;
            case 'General Documents':
                return <GeneralDocuments {...props} />;
            case 'Spreadsheets':
                return <ProjectSpreadsheets {...props} />;
            case 'Drawings':
                return <Drawings {...props} />;
            case 'Planning':
                return <Planning {...props} />;
            case 'Phases':
                return <Phases {...props} />;
            case 'Contracts':
                return <Contracts {...props} />;
            case 'Quality':
                return <Quality {...props} />;
            case 'Safety':
                return <Safety {...props} />;
            case 'Billing':
                return <Billing {...props} />;
            case 'Material Management':
                return <MaterialManagement {...props} />;
            case 'Catalog':
                return <ProjectCatalog projectId={id} project={project} {...props} />;
            case 'Transactions':
                return <Transactions {...props} />;
            case 'Approvals':
                return <Approvals {...props} />;
            case 'Settings':
                return <ProjectSettings {...props} reloadProject={loadProject} />;
            default:
                return <Dashboard {...props} />;
        }
    };

    return (
        <div className="flex flex-col h-full w-full text-gray-900 dark:text-gray-300 bg-white dark:bg-[#0d1117] font-sans">
            {/* Sub-Navigation Tabs (Dashboard, WIP, Material Management, etc.) */}
            <div className="h-10 flex items-center px-3 border-b border-gray-200 dark:border-gh-border bg-[#f9fafb] dark:bg-gh-bg transition-colors overflow-x-auto custom-scrollbar shrink-0 select-none">
                {allowedTabs.map((tab) => (
                    <button
                        key={tab}
                        onClick={() => setActiveTab(tab)}
                        className={`h-full inline-flex items-center justify-center px-3.5 text-xs font-semibold border-b-2 -mb-px transition-colors duration-200 whitespace-nowrap cursor-pointer ${activeTab === tab
                            ? 'border-blue-600 text-blue-600 dark:border-blue-500 dark:text-blue-400'
                            : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200 hover:border-gray-300 dark:hover:border-gray-500'
                            }`}
                    >
                        {tab}
                    </button>
                ))}
            </div>

            {/* Content Area */}
            {renderTabContent()}
        </div>
    );
};

export default ProjectDetails;
