import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
    Plus,
    Download,
    Layers,
    Edit2,
    Trash2,
    Archive,
    RotateCcw,
    GitCompare,
    Eye,
    Calculator,
    X
} from 'lucide-react';
import catalogApi from '../../services/resourcesApi';
import { useAuth } from '../../context/AuthContext';
import catalogCache from './resourcesCache';
import { showCatalogErrorToast } from './resourcesErrors';
import { CATALOG_CATEGORY_OPTIONS } from './resourcesFormat';
import { customToast } from '../../utils/toast';
import CatalogDetailPage from './CatalogDetailPage';
import ImportMasterDialog from './ImportMasterDialog';
import SyncReviewModal from './SyncReviewModal';
import ReasonModal from './ReasonModal';
import CatalogToolbar from './ResourcesToolbar';
import ImportFromProjectDialog from './ImportFromProjectDialog';
import CategoryBadge from './CategoryBadge';
import CustomTable from '../../components/CustomTable';
import FilterPopover, {
    DEFAULT_CATALOG_FILTERS,
    buildCatalogFilterProps,
    matchesCatalogFilters
} from '../../components/FilterPopover';
import SortableColumnHeader, {
    DEFAULT_CATALOG_SORT,
    NAME_SORT_OPTIONS,
    sortCatalogItems
} from '../../components/SortableColumnHeader';

export default function ActivitiesTab({
    scope = 'master',
    projectId = null,
    projectName = '',
    units = [],
    canWrite: propCanWrite,
    setExtraBreadcrumbs,
    viewToggle = null
}) {
    const { isAdmin, hasPermission } = useAuth();
    const canWrite = typeof propCanWrite === 'boolean' ? propCanWrite : (isAdmin || hasPermission('resources', 2));
    const [searchParams, setSearchParams] = useSearchParams();
    const [activities, setActivities] = useState([]);
    const [loading, setLoading] = useState(true);

    // Filters (performed 100% in frontend memory for instant responsiveness)
    const [searchTerm, setSearchTerm] = useState('');
    const [statusFilter, setStatusFilter] = useState('active'); // 'all' | 'active' | 'archived'
    const [filters, setFilters] = useState(() => ({ ...DEFAULT_CATALOG_FILTERS }));
    const [sortConfig, setSortConfig] = useState(() => ({ ...DEFAULT_CATALOG_SORT }));
    const [categories, setCategories] = useState(CATALOG_CATEGORY_OPTIONS);

    useEffect(() => {
        catalogApi.listCategories().then(list => {
            if (Array.isArray(list) && list.length > 0) setCategories(list);
        }).catch(() => { });
    }, []);

    // Modals & Details
    const [selectedActivity, setSelectedActivity] = useState(null); // for detail view
    const [isImportModalOpen, setIsImportModalOpen] = useState(false);
    const [isImportFromProjectOpen, setIsImportFromProjectOpen] = useState(false);
    const [syncItem, setSyncItem] = useState(null); // for sync review modal

    // Reason modals for delete / archive / restore
    const [actionActivity, setActionActivity] = useState(null);
    const [actionType, setActionType] = useState(null); // 'delete' | 'archive' | 'restore'
    const [isReasonModalOpen, setIsReasonModalOpen] = useState(false);

    // Image Preview Lightbox State
    const [previewImage, setPreviewImage] = useState(null); // { url, name, code }

    useEffect(() => {
        const handleKeyDown = (e) => {
            if (e.key === 'Escape') setPreviewImage(null);
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, []);

    // Load Activities (uses in-memory cache on tab switch; fetches once per scope)
    const loadActivities = useCallback(async (forceRefresh = false) => {
        if (!forceRefresh) {
            const cached = catalogCache.getActivities(scope, projectId);
            if (cached) {
                setActivities(cached);
                setLoading(false);
                return;
            }
        }

        if (activities.length === 0) {
            setLoading(true);
        }

        try {
            const data = await catalogApi.listActivities({
                scope,
                projectId: scope === 'project' ? projectId : undefined
            });
            const list = data || [];
            catalogCache.setActivities(scope, projectId, list);
            setActivities(list);
        } catch (err) {
            showCatalogErrorToast(err, 'Failed to load activities');
        } finally {
            setLoading(false);
        }
    }, [scope, projectId, activities.length]);

    useEffect(() => {
        loadActivities();
    }, [loadActivities]);

    // Handlers for opening and closing activity detail page
    const handleSelectActivity = useCallback((a, extra = {}) => {
        setSelectedActivity({ ...a, ...extra });
        const p = new URLSearchParams(searchParams);
        p.set('act', a.code);
        setSearchParams(p);
    }, [searchParams, setSearchParams]);

    const handleBackFromDetail = useCallback(() => {
        setSelectedActivity(null);
        const p = new URLSearchParams(searchParams);
        p.delete('act');
        setSearchParams(p);
        loadActivities(true);
    }, [searchParams, setSearchParams, loadActivities]);

    // Sync selectedActivity with URL param 'act'
    useEffect(() => {
        const actCode = searchParams.get('act');
        if (actCode && activities.length > 0) {
            const found = activities.find(a => a.code === actCode || String(a.id) === actCode);
            if (found && selectedActivity?.id !== found.id) {
                setSelectedActivity(found);
            }
        } else if (!actCode && selectedActivity && !selectedActivity.isNew) {
            setSelectedActivity(null);
        }
    }, [searchParams, activities, selectedActivity]);

    useEffect(() => {
        if (!selectedActivity && setExtraBreadcrumbs) {
            setExtraBreadcrumbs([]);
        }
    }, [selectedActivity, setExtraBreadcrumbs]);

    // In-memory instant filtering & sorting
    const filteredActivities = useMemo(() => {
        const filtered = activities.filter((a) =>
            matchesCatalogFilters(a, {
                filters,
                statusFilter,
                searchTerm,
                unitField: 'output_unit_code',
                extraSearchFields: ['description', 'output_unit_code']
            })
        );
        return sortCatalogItems(filtered, sortConfig);
    }, [activities, statusFilter, filters, searchTerm, sortConfig]);

    const activityColumns = useMemo(() => ([
        { key: 'sno', label: 'S.NO', resizable: false, width: 56, minWidth: 56, headerClassName: 'w-14 text-center' },
        {
            key: 'code',
            width: 120,
            minWidth: 90,
            label: (
                <SortableColumnHeader
                    label="Code"
                    sortKey="code"
                    sortConfig={sortConfig}
                    onSortChange={setSortConfig}
                    defaultSort={DEFAULT_CATALOG_SORT}
                />
            )
        },
        {
            key: 'name',
            width: 300,
            minWidth: 200,
            label: (
                <SortableColumnHeader
                    label="Name"
                    sortKey="name"
                    sortConfig={sortConfig}
                    onSortChange={setSortConfig}
                    defaultSort={DEFAULT_CATALOG_SORT}
                    options={NAME_SORT_OPTIONS}
                    menuWidth={176}
                />
            )
        },
        {
            key: 'category',
            width: 160,
            minWidth: 110,
            label: (
                <SortableColumnHeader
                    label="Category"
                    sortKey="category"
                    sortConfig={sortConfig}
                    onSortChange={setSortConfig}
                    defaultSort={DEFAULT_CATALOG_SORT}
                />
            )
        },
        {
            key: 'output_unit_code',
            width: 125,
            minWidth: 95,
            label: (
                <SortableColumnHeader
                    label="Output Unit"
                    sortKey="output_unit_code"
                    sortConfig={sortConfig}
                    onSortChange={setSortConfig}
                    defaultSort={DEFAULT_CATALOG_SORT}
                />
            )
        },
        {
            key: 'status',
            width: 105,
            minWidth: 85,
            label: (
                <SortableColumnHeader
                    label="Status"
                    sortKey="status"
                    sortConfig={sortConfig}
                    onSortChange={setSortConfig}
                    defaultSort={DEFAULT_CATALOG_SORT}
                />
            )
        },
        ...(scope === 'project' ? [{ key: 'sync_status', label: 'Sync Status', width: 145, minWidth: 120 }] : []),
        {
            key: 'actions',
            label: 'Actions',
            resizable: false,
            width: 124,
            minWidth: 124,
            headerClassName:
                'w-32 text-center sticky right-0 z-20 bg-gray-50 dark:bg-[#161b22] shadow-[-1px_0_0_0_rgba(229,231,235,1),-4px_0_8px_-4px_rgba(0,0,0,0.06)] dark:shadow-[-1px_0_0_0_rgba(255,255,255,0.1),-4px_0_8px_-4px_rgba(0,0,0,0.35)]'
        }
    ]), [sortConfig, scope]);

    const handleOpenAction = (act, type) => {
        setActionActivity(act);
        setActionType(type);
        setIsReasonModalOpen(true);
    };

    const handleConfirmAction = async (reason) => {
        if (!actionActivity || !actionType) return;
        try {
            if (actionType === 'archive') {
                await catalogApi.archiveActivity(actionActivity.id, reason);
                customToast.success(`Activity ${actionActivity.code} archived`, 'Archived');
            } else if (actionType === 'restore') {
                await catalogApi.restoreActivity(actionActivity.id, reason);
                customToast.success(`Activity ${actionActivity.code} restored to active`, 'Restored');
            } else if (actionType === 'delete') {
                await catalogApi.deleteActivity(actionActivity.id, reason);
                customToast.success(`Activity ${actionActivity.code} deleted permanently`, 'Deleted');
            }
            setIsReasonModalOpen(false);
            setActionActivity(null);
            catalogCache.invalidateActivities(scope, projectId);
            await loadActivities(true);
        } catch (err) {
            showCatalogErrorToast(err, `Failed to ${actionType} activity`);
            throw err;
        }
    };

    // When an activity is selected, enter full-page CatalogDetailPage
    if (selectedActivity) {
        return (
            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-4 pb-16">
                <CatalogDetailPage
                    type="activity"
                    entity={selectedActivity}
                    scope={scope}
                    projectId={projectId}
                    units={units}
                    canWrite={canWrite}
                    onBack={handleBackFromDetail}
                    onUpdated={(fresh) => {
                        catalogCache.invalidateActivities(scope, projectId);
                        loadActivities(true);
                        if (fresh?.code) {
                            setSelectedActivity(fresh);
                            const p = new URLSearchParams(searchParams);
                            p.set('act', fresh.code);
                            setSearchParams(p);
                        }
                    }}
                    onCreated={(created) => {
                        catalogCache.invalidateActivities(scope, projectId);
                        loadActivities(true);
                        if (created?.code) {
                            setSelectedActivity(created);
                            const p = new URLSearchParams(searchParams);
                            p.set('act', created.code);
                            setSearchParams(p);
                        }
                    }}
                    onAction={canWrite ? handleOpenAction : undefined}
                    onSync={canWrite ? setSyncItem : undefined}
                />

                {/* Reason Modal (Archive / Restore / Delete) */}
                <ReasonModal
                    isOpen={isReasonModalOpen}
                    title={`${actionType === 'delete' ? 'Delete' : actionType === 'archive' ? 'Archive' : 'Restore'} Activity`}
                    subtitle={`Target: ${actionActivity?.code} - ${actionActivity?.name}`}
                    confirmText={actionType === 'delete' ? 'Delete Permanently' : actionType === 'archive' ? 'Archive Activity' : 'Restore Activity'}
                    confirmCls={actionType === 'delete' ? 'bg-red-600 hover:bg-red-700 text-white' : actionType === 'archive' ? 'bg-amber-600 hover:bg-amber-700 text-white' : 'bg-teal-600 hover:bg-teal-700 text-white'}
                    onClose={() => {
                        setIsReasonModalOpen(false);
                        setActionActivity(null);
                        setActionType(null);
                    }}
                    onConfirm={handleConfirmAction}
                />

                {/* Sync Review Modal */}
                {syncItem && (
                    <SyncReviewModal
                        isOpen={Boolean(syncItem)}
                        entityType="activity"
                        itemId={syncItem.id}
                        itemName={syncItem.name}
                        itemCode={syncItem.code}
                        onClose={() => setSyncItem(null)}
                        onSuccess={() => {
                            catalogCache.invalidateActivities(scope, projectId);
                            loadActivities(true);
                        }}
                    />
                )}
            </div>
        );
    }

    return (
        <div className="flex-1 min-h-0 flex flex-col bg-white dark:bg-[#0d1117]">
            {/* Top Unified Header Bar */}
            <CatalogToolbar
                viewToggle={viewToggle}
                searchTerm={searchTerm}
                onSearchChange={setSearchTerm}
                searchPlaceholder="Search activities..."
                filters={(
                    <FilterPopover
                        {...buildCatalogFilterProps({
                            catalogType: 'activities',
                            scope,
                            records: activities,
                            units,
                            filters,
                            setFilters,
                            categoryOptions: categories,
                            statusFilter,
                            onStatusChange: setStatusFilter
                        })}
                    />
                )}
                actions={canWrite ? (
                    <>
                        <button
                            type="button"
                            onClick={() => setSelectedActivity({ isNew: true })}
                            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold transition shadow-xs cursor-pointer flex items-center gap-1"
                        >
                            <Plus size={13} className="stroke-[3]" />
                            <span>New Activity</span>
                        </button>

                        {scope === 'master' && (
                            <button
                                type="button"
                                onClick={() => setIsImportFromProjectOpen(true)}
                                className="flex items-center gap-1.5 px-2.5 py-1.5 bg-gray-100 hover:bg-gray-200 dark:bg-white/5 dark:hover:bg-white/10 border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-300 rounded-lg text-xs font-bold transition cursor-pointer"
                            >
                                <Download size={13} className="text-indigo-500" />
                                <span>Import</span>
                            </button>
                        )}

                        {scope === 'project' && (
                            <button
                                type="button"
                                onClick={() => setIsImportModalOpen(true)}
                                className="flex items-center gap-1.5 px-2.5 py-1.5 bg-gray-100 hover:bg-gray-200 dark:bg-white/5 dark:hover:bg-white/10 border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-300 rounded-lg text-xs font-bold transition cursor-pointer"
                            >
                                <Download size={13} className="text-blue-500" />
                                <span>Import from Master</span>
                            </button>
                        )}
                    </>
                ) : null}
            />

            {/* Activities Table */}
            <CustomTable
                columns={activityColumns}
                isLoading={loading}
                loadingText="Loading catalog activities..."
                skeletonRows={8}
                isEmpty={filteredActivities.length === 0}
                emptyText={activities.length === 0 ? 'No activities found.' : 'No activities match the current filter.'}
                emptyColSpan={activityColumns.length}
                stickyHeader={true}
                density="compact"
                containerClassName="flex-1 min-h-0 overflow-auto"
                minWidth={scope === 'project' ? 1160 : 1020}
                storageKey={`mano_activities_table_widths_v1:${scope}`}
            >
                {filteredActivities.map((a, idx) => {
                    const isBehind = scope === 'project' && a.parent_id && Number(a.master_version) > Number(a.synced_version || 0);

                    return (
                        <tr
                            key={a.id}
                            onClick={() => {
                                if (window.getSelection?.()?.toString().trim()) return;
                                handleSelectActivity(a);
                            }}
                            className="hover:bg-gray-50/80 dark:hover:bg-white/[0.02] transition-colors group cursor-pointer"
                        >
                            <td className="px-3 py-2.5 text-center align-top tabular-nums text-gray-400 dark:text-gray-500 font-medium">
                                {idx + 1}
                            </td>
                            <td className="px-3 py-2.5 font-mono font-bold text-gray-900 dark:text-gray-100 align-top">
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        handleSelectActivity(a);
                                    }}
                                    className="hover:text-blue-600 hover:underline text-left cursor-pointer"
                                    title="Click to view norms and dynamic cost calculator"
                                >
                                    {a.code}
                                </button>
                            </td>
                            <td className="px-3 py-2.5 text-gray-800 dark:text-gray-200 align-top">
                                <div className="flex items-center gap-2.5 min-w-0">
                                    {a.image_url ? (
                                        <div className="relative w-7 h-7 rounded-lg shrink-0 overflow-hidden border border-gray-200 dark:border-gh-border bg-gray-50 dark:bg-gh-subtle group/img">
                                            <img
                                                src={a.image_url}
                                                alt={a.name}
                                                loading="lazy"
                                                decoding="async"
                                                className="w-full h-full object-contain"
                                            />
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    setPreviewImage({ url: a.image_url, name: a.name, code: a.code });
                                                }}
                                                className="absolute inset-0 bg-black/55 opacity-0 group-hover/img:opacity-100 flex items-center justify-center transition-opacity cursor-pointer text-white"
                                                title="View full image"
                                            >
                                                <Eye size={13} />
                                            </button>
                                        </div>
                                    ) : (
                                        <div className="w-7 h-7 rounded-lg shrink-0 flex items-center justify-center bg-blue-50 dark:bg-blue-950/30 border border-blue-200/50 dark:border-blue-800/40 text-blue-500">
                                            <Layers size={14} />
                                        </div>
                                    )}
                                    <div className="min-w-0">
                                        <div
                                            className="font-medium hover:text-blue-600 transition-colors truncate"
                                            title="Open Activity Details & Recipe"
                                        >
                                            {a.name}
                                        </div>
                                        {a.description && (
                                            <div className="text-[11px] text-gray-400 truncate max-w-sm mt-0.5">
                                                {a.description}
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </td>
                            <td className="px-3 py-2.5 align-top">
                                <CategoryBadge category={a.category} categories={categories} />
                            </td>
                            <td className="px-3 py-2.5 font-mono text-gray-700 dark:text-gray-300 align-top">
                                {a.output_unit_code || '—'}
                            </td>
                            <td className="px-3 py-2.5 align-top">
                                {a.status === 'active' ? (
                                    <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 uppercase">
                                        Active
                                    </span>
                                ) : (
                                    <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-400 uppercase">
                                        Archived
                                    </span>
                                )}
                            </td>
                            {scope === 'project' && (
                                <td className="px-3 py-2.5 align-top" onClick={(e) => e.stopPropagation()}>
                                    {a.parent_id ? (
                                        isBehind ? (
                                            canWrite ? (
                                                <button
                                                    type="button"
                                                    onClick={() => setSyncItem(a)}
                                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 hover:bg-amber-200 transition-colors uppercase tracking-wider cursor-pointer"
                                                    title="Master has been updated. Click to review differences and sync."
                                                >
                                                    <GitCompare size={12} /> Master Changed
                                                </button>
                                            ) : (
                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 uppercase tracking-wider">
                                                    <GitCompare size={12} /> Master Changed
                                                </span>
                                            )
                                        ) : (
                                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                                                In Sync (v{a.synced_version})
                                            </span>
                                        )
                                    ) : (
                                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium bg-gray-100 dark:bg-white/5 text-gray-600 dark:text-gray-400 border border-gray-200 dark:border-white/10">
                                            Project Local
                                        </span>
                                    )}
                                </td>
                            )}
                            <td
                                onClick={(e) => e.stopPropagation()}
                                className="sticky right-0 z-[1] px-3 py-2.5 text-center align-top transition-colors bg-white dark:bg-[#0d1117] group-hover:bg-gray-50 dark:group-hover:bg-[#131820] shadow-[-1px_0_0_0_rgba(229,231,235,0.9),-4px_0_8px_-4px_rgba(0,0,0,0.06)] dark:shadow-[-1px_0_0_0_rgba(255,255,255,0.08),-4px_0_8px_-4px_rgba(0,0,0,0.35)]"
                            >
                                <div className="inline-flex items-center justify-center gap-1">
                                    <button
                                        type="button"
                                        onClick={() => handleSelectActivity(a)}
                                        className="p-1 rounded text-gray-500 hover:text-blue-600 hover:bg-gray-100 dark:hover:bg-gh-hover transition-colors cursor-pointer"
                                        title="View Norms & Cost Calculator"
                                    >
                                        <Calculator size={15} />
                                    </button>
                                    {canWrite && (
                                        <>
                                            <button
                                                type="button"
                                                onClick={() => handleSelectActivity(a, { startEditing: true })}
                                                className="p-1 rounded text-gray-500 hover:text-blue-600 hover:bg-gray-100 dark:hover:bg-gh-hover transition-colors cursor-pointer"
                                                title="Edit Activity"
                                            >
                                                <Edit2 size={15} />
                                            </button>
                                            {a.status === 'active' ? (
                                                <button
                                                    type="button"
                                                    onClick={() => handleOpenAction(a, 'archive')}
                                                    className="p-1 rounded text-gray-500 hover:text-amber-600 hover:bg-gray-100 dark:hover:bg-gh-hover transition-colors cursor-pointer"
                                                    title="Archive Activity"
                                                >
                                                    <Archive size={15} />
                                                </button>
                                            ) : (
                                                <button
                                                    type="button"
                                                    onClick={() => handleOpenAction(a, 'restore')}
                                                    className="p-1 rounded text-gray-500 hover:text-teal-600 hover:bg-gray-100 dark:hover:bg-gh-hover transition-colors cursor-pointer"
                                                    title="Restore Activity"
                                                >
                                                    <RotateCcw size={15} />
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => handleOpenAction(a, 'delete')}
                                                className="p-1 rounded text-gray-500 hover:text-red-600 hover:bg-gray-100 dark:hover:bg-gh-hover transition-colors cursor-pointer"
                                                title="Delete Activity (Blocked if in use)"
                                            >
                                                <Trash2 size={15} />
                                            </button>
                                        </>
                                    )}
                                </div>
                            </td>
                        </tr>
                    );
                })}
            </CustomTable>

            {/* Import from Master Dialog */}
            {canWrite && (
                <ImportMasterDialog
                    isOpen={isImportModalOpen}
                    entityType="activity"
                    projectId={projectId}
                    projectName={projectName}
                    existingProjectItems={activities}
                    onClose={() => setIsImportModalOpen(false)}
                    onSuccess={() => {
                        catalogCache.invalidateActivities(scope, projectId);
                        loadActivities(true);
                    }}
                />
            )}

            {/* Import from Project Dialog (Master Scope) */}
            {canWrite && (
                <ImportFromProjectDialog
                    isOpen={isImportFromProjectOpen}
                    entityType="activity"
                    existingMasterItems={activities}
                    onClose={() => setIsImportFromProjectOpen(false)}
                    onSuccess={() => {
                        catalogCache.invalidateActivities('master');
                        loadActivities(true);
                    }}
                />
            )}

            {/* Sync Review Modal */}
            {canWrite && syncItem && (
                <SyncReviewModal
                    isOpen={Boolean(syncItem)}
                    entityType="activity"
                    itemId={syncItem.id}
                    itemName={syncItem.name}
                    itemCode={syncItem.code}
                    onClose={() => setSyncItem(null)}
                    onSuccess={() => {
                        catalogCache.invalidateActivities(scope, projectId);
                        loadActivities(true);
                    }}
                />
            )}

            {/* Reason Modal (Archive / Restore / Delete) */}
            <ReasonModal
                isOpen={isReasonModalOpen}
                title={`${actionType === 'delete' ? 'Delete' : actionType === 'archive' ? 'Archive' : 'Restore'} Activity`}
                subtitle={`Target: ${actionActivity?.code} - ${actionActivity?.name}`}
                confirmText={actionType === 'delete' ? 'Delete Permanently' : actionType === 'archive' ? 'Archive Activity' : 'Restore Activity'}
                confirmCls={actionType === 'delete' ? 'bg-red-600 hover:bg-red-700 text-white' : actionType === 'archive' ? 'bg-amber-600 hover:bg-amber-700 text-white' : 'bg-teal-600 hover:bg-teal-700 text-white'}
                onClose={() => {
                    setIsReasonModalOpen(false);
                    setActionActivity(null);
                    setActionType(null);
                }}
                onConfirm={handleConfirmAction}
            />

            {/* Fullscreen Image Lightbox Modal */}
            {previewImage && (
                <div
                    className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex flex-col items-center justify-center p-4 animate-fade-in"
                    onClick={() => setPreviewImage(null)}
                >
                    <div className="absolute top-4 right-4 flex items-center gap-2 z-10" onClick={(e) => e.stopPropagation()}>
                        <button
                            type="button"
                            onClick={() => setPreviewImage(null)}
                            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
                            title="Close (Esc)"
                        >
                            <X size={20} />
                        </button>
                    </div>

                    <div className="max-w-4xl max-h-[85vh] flex flex-col items-center justify-center select-none" onClick={(e) => e.stopPropagation()}>
                        <img
                            src={previewImage.url}
                            alt={previewImage.name || 'Activity photo'}
                            className="max-w-full max-h-[75vh] object-contain rounded-xl shadow-2xl"
                        />
                        <div className="mt-3 text-center">
                            <span className="text-white text-sm font-semibold block">{previewImage.name}</span>
                            <span className="text-white/60 text-xs font-mono">{previewImage.code}</span>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}


