import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
    Plus,
    Download,
    Package,
    HardHat,
    Truck,
    Edit2,
    Trash2,
    Archive,
    RotateCcw,
    GitCompare,
    Loader2,
    Eye,
    X
} from 'lucide-react';
import catalogApi from '../../services/resourcesApi';
import { useAuth } from '../../context/AuthContext';
import catalogCache from './resourcesCache';
import { showCatalogErrorToast } from './resourcesErrors';
import { formatMoney, getTodayDateStr, CATALOG_CATEGORY_OPTIONS } from './resourcesFormat';
import { customToast } from '../../utils/toast';
import ResourceDetailPage from './ResourceDetailPage';
import ImportMasterDialog from './ImportMasterDialog';
import SyncReviewModal from './SyncReviewModal';
import ReasonModal from './ReasonModal';
import CatalogToolbar from './ResourcesToolbar';
import ImportFromProjectDialog from './ImportFromProjectDialog';
import CategoryBadge from './CategoryBadge';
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

export default function ResourcesTab({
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
    const [resources, setResources] = useState([]);
    const [ratesMap, setRatesMap] = useState({});
    const [loading, setLoading] = useState(true);

    // Filters (performed 100% in frontend memory for instant responsiveness)
    const [searchTerm, setSearchTerm] = useState('');
    const [filters, setFilters] = useState(() => ({ ...DEFAULT_CATALOG_FILTERS }));
    const [statusFilter, setStatusFilter] = useState('active'); // 'all' | 'active' | 'archived'
    const [sortConfig, setSortConfig] = useState(() => ({ ...DEFAULT_CATALOG_SORT }));
    const [categories, setCategories] = useState(CATALOG_CATEGORY_OPTIONS);

    useEffect(() => {
        catalogApi.listCategories().then(list => {
            if (Array.isArray(list) && list.length > 0) setCategories(list);
        }).catch(() => {});
    }, []);

    // Modals & Details
    const [selectedResource, setSelectedResource] = useState(null);
    const [isImportModalOpen, setIsImportModalOpen] = useState(false);
    const [syncItem, setSyncItem] = useState(null);
    const [isImportFromProjectOpen, setIsImportFromProjectOpen] = useState(false);

    // Reason modals for delete / archive / restore
    const [actionResource, setActionResource] = useState(null);
    const [actionType, setActionType] = useState(null);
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

    const todayStr = useMemo(() => getTodayDateStr(), []);

    // Load rates in background chunks without blocking UI
    const loadRatesInBackground = useCallback(async (resList) => {
        const initialMap = {};
        const missing = [];

        for (const r of resList) {
            const cachedRate = catalogCache.getRate(r.id, todayStr);
            if (cachedRate !== undefined) {
                initialMap[r.id] = cachedRate;
            } else {
                missing.push(r);
            }
        }

        setRatesMap(prev => ({ ...prev, ...initialMap }));

        if (missing.length === 0) return;

        // Fetch uncached rates in parallel batches of 5 to avoid overwhelming connection pool
        const batchSize = 5;
        for (let i = 0; i < missing.length; i += batchSize) {
            const batch = missing.slice(i, i + batchSize);
            await Promise.all(batch.map(async (r) => {
                try {
                    const rateRes = await catalogApi.getRate(r.id, todayStr);
                    catalogCache.setRate(r.id, todayStr, rateRes || null);
                    setRatesMap(prev => ({ ...prev, [r.id]: rateRes || null }));
                } catch (_) {
                    catalogCache.setRate(r.id, todayStr, null);
                    setRatesMap(prev => ({ ...prev, [r.id]: null }));
                }
            }));
        }
    }, [todayStr]);

    // Load Resources (uses in-memory cache on tab switch; fetches once per scope)
    const loadResources = useCallback(async (forceRefresh = false) => {
        if (!forceRefresh) {
            const cached = catalogCache.getResources(scope, projectId);
            if (cached) {
                setResources(cached);
                setLoading(false);
                loadRatesInBackground(cached);
                return;
            }
        }

        if (!forceRefresh) setLoading(true);

        try {
            const data = await catalogApi.listResources({
                scope,
                projectId: scope === 'project' ? projectId : undefined
            });

            const list = data || [];
            catalogCache.setResources(scope, projectId, list);
            setResources(list);
            setLoading(false);

            // Fetch current rates in background
            loadRatesInBackground(list);
        } catch (err) {
            showCatalogErrorToast(err, 'Failed to load resources');
            setLoading(false);
        }
    }, [scope, projectId, loadRatesInBackground]);

    useEffect(() => {
        loadResources();
    }, [loadResources]);

    // Handlers for opening and closing resource detail page
    const handleSelectResource = useCallback((r, extra = {}) => {
        setSelectedResource({ ...r, ...extra });
        const p = new URLSearchParams(searchParams);
        p.set('res', r.code);
        setSearchParams(p);
    }, [searchParams, setSearchParams]);

    const handleBackFromDetail = useCallback(() => {
        setSelectedResource(null);
        const p = new URLSearchParams(searchParams);
        p.delete('res');
        setSearchParams(p);
        loadResources(true);
    }, [searchParams, setSearchParams, loadResources]);

    // Sync selectedResource with URL param 'res'
    useEffect(() => {
        const resCode = searchParams.get('res');
        if (resCode && resources.length > 0) {
            const found = resources.find(r => r.code === resCode || String(r.id) === resCode);
            if (found && selectedResource?.id !== found.id) {
                setSelectedResource(found);
            }
        } else if (!resCode && selectedResource && !selectedResource.isNew) {
            setSelectedResource(null);
        }
    }, [searchParams, resources, selectedResource]);

    // Sync top-level project breadcrumbs (if parent provided setExtraBreadcrumbs and not already handled)
    useEffect(() => {
        if (!selectedResource && setExtraBreadcrumbs) {
            setExtraBreadcrumbs([]);
        }
    }, [selectedResource, setExtraBreadcrumbs]);

    // Client-Side In-Memory Filtering & Sorting (Instant <1ms response)
    const filteredResources = useMemo(() => {
        const filtered = resources.filter((r) =>
            matchesCatalogFilters(r, {
                filters,
                statusFilter,
                searchTerm,
                ratesMap,
                unitField: 'base_unit_code'
            })
        );
        return sortCatalogItems(filtered, sortConfig, { ratesMap });
    }, [resources, filters, statusFilter, searchTerm, ratesMap, sortConfig]);

    // Kind Badge Helper
    const renderKindBadge = (kind) => {
        switch (kind) {
            case 'material':
                return (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300">
                        <Package size={12} /> Material
                    </span>
                );
            case 'labour':
                return (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                        <HardHat size={12} /> Labour
                    </span>
                );
            case 'equipment':
                return (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-purple-50 text-purple-700 dark:bg-purple-950/50 dark:text-purple-300">
                        <Truck size={12} /> Equipment
                    </span>
                );
            default:
                return <span className="capitalize">{kind}</span>;
        }
    };

    // Actions
    const handleOpenAction = (resource, type) => {
        setActionResource(resource);
        setActionType(type);
        setIsReasonModalOpen(true);
    };

    const handleConfirmAction = async (reason) => {
        if (!actionResource || !actionType) return;
        try {
            if (actionType === 'archive') {
                await catalogApi.archiveResource(actionResource.id, reason);
                customToast.success(`Resource ${actionResource.code} archived`, 'Archived');
            } else if (actionType === 'restore') {
                await catalogApi.restoreResource(actionResource.id, reason);
                customToast.success(`Resource ${actionResource.code} restored to active`, 'Restored');
            } else if (actionType === 'delete') {
                await catalogApi.deleteResource(actionResource.id, reason);
                customToast.success(`Resource ${actionResource.code} deleted permanently`, 'Deleted');
            }
            const confirmedType = actionType;
            const deletedSelected =
                confirmedType === 'delete' && selectedResource?.id === actionResource.id;

            setIsReasonModalOpen(false);
            setActionResource(null);
            setActionType(null);
            catalogCache.invalidateResources(scope, projectId);
            if (deletedSelected) {
                handleBackFromDetail();
            } else {
                await loadResources(true);
            }
        } catch (err) {
            showCatalogErrorToast(err, `Failed to ${actionType} resource`);
            throw err;
        }
    };

    const reasonModalElement = (
        <ReasonModal
            isOpen={isReasonModalOpen}
            title={
                actionType === 'delete'
                    ? `Delete Resource "${actionResource?.name}"`
                    : actionType === 'archive'
                    ? `Archive Resource "${actionResource?.name}"`
                    : `Restore Resource "${actionResource?.name}"`
            }
            subtitle={
                actionType === 'delete'
                    ? 'Permanently deletes this resource if it has no dependent rates or norms. Requires an auditable reason.'
                    : actionType === 'archive'
                    ? 'Hides resource from new activity norms and estimations while preserving historical integrity.'
                    : 'Restores resource to active catalog status.'
            }
            confirmText={
                actionType === 'delete' ? 'Delete Resource' : actionType === 'archive' ? 'Archive Resource' : 'Restore Resource'
            }
            confirmCls={actionType === 'delete' ? 'bg-red-600 hover:bg-red-700 text-white' : undefined}
            onClose={() => {
                setIsReasonModalOpen(false);
                setActionResource(null);
                setActionType(null);
            }}
            onConfirm={handleConfirmAction}
        />
    );

    // When a resource is selected, enter full-page ResourceDetailPage
    if (selectedResource) {
        return (
            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-4 pb-16">
                <ResourceDetailPage
                    resource={selectedResource}
                    scope={scope}
                    projectId={projectId}
                    units={units}
                    canWrite={canWrite}
                    onBack={handleBackFromDetail}
                    onResourceUpdated={(fresh) => {
                        catalogCache.invalidateResources(scope, projectId);
                        loadResources(true);
                        if (fresh?.code) {
                            setSelectedResource(fresh);
                            const p = new URLSearchParams(searchParams);
                            p.set('res', fresh.code);
                            setSearchParams(p);
                        }
                    }}
                    onResourceCreated={(created) => {
                        catalogCache.invalidateResources(scope, projectId);
                        loadResources(true);
                        if (created?.code) {
                            setSelectedResource(created);
                            const p = new URLSearchParams(searchParams);
                            p.set('res', created.code);
                            setSearchParams(p);
                        }
                    }}
                    onAction={canWrite ? handleOpenAction : undefined}
                    onSync={canWrite ? setSyncItem : undefined}
                />

                {/* Reason Modals for Delete / Archive / Restore */}
                {reasonModalElement}

                {/* Sync Review Modal */}
                {syncItem && (
                    <SyncReviewModal
                        isOpen={Boolean(syncItem)}
                        entityType="resource"
                        itemId={syncItem.id}
                        itemName={syncItem.name}
                        itemCode={syncItem.code}
                        projectId={projectId}
                        onClose={() => setSyncItem(null)}
                        onSuccess={() => {
                            catalogCache.invalidateResources(scope, projectId);
                            loadResources(true);
                            if (selectedResource && selectedResource.id === syncItem.id) {
                                catalogApi.listResources({ scope, projectId }).then(list => {
                                    const updated = (list || []).find(r => r.id === selectedResource.id);
                                    if (updated) setSelectedResource(updated);
                                }).catch(() => {});
                            }
                        }}
                    />
                )}
            </div>
        );
    }

    return (
        <div className="flex-1 min-h-0 flex flex-col">
            {/* Top Unified Header Bar */}
            <CatalogToolbar
                viewToggle={viewToggle}
                searchTerm={searchTerm}
                onSearchChange={setSearchTerm}
                searchPlaceholder="Search resources..."
                filters={(
                    <FilterPopover
                        {...buildCatalogFilterProps({
                            catalogType: 'resources',
                            scope,
                            records: resources,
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
                            onClick={() => {
                                setSelectedResource({
                                    isNew: true,
                                    kind: filters.kinds.length === 1 ? filters.kinds[0] : 'material',
                                    category: filters.categories.length === 1 ? filters.categories[0] : ''
                                });
                            }}
                            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold transition shadow-xs cursor-pointer flex items-center gap-1"
                        >
                            <Plus size={13} className="stroke-[3]" />
                            <span>New Resource</span>
                        </button>

                        {scope === 'master' && (
                            <button
                                type="button"
                                onClick={() => setIsImportFromProjectOpen(true)}
                                className="flex items-center gap-1.5 px-2.5 py-1.5 bg-gray-100 hover:bg-gray-200 dark:bg-white/5 dark:hover:bg-white/10 border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-300 rounded-lg text-xs font-bold transition cursor-pointer"
                            >
                                <Download size={13} className="text-indigo-500" />
                                <span>Import from Project</span>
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

            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-4 pb-16">
            {/* Resources Table */}
            <div className="bg-white dark:bg-[#161b22] border border-gray-200 dark:border-gh-border rounded-xl shadow-xs overflow-hidden">
                {loading ? (
                    <div className="flex flex-col items-center justify-center py-12 text-gray-400">
                        <Loader2 size={28} className="animate-spin mb-2 text-blue-500" />
                        <span className="text-xs font-medium">Loading catalog resources...</span>
                    </div>
                ) : filteredResources.length === 0 ? (
                    <div className="text-center py-12 text-gray-400">
                        <Package size={32} className="mx-auto mb-2 opacity-30" />
                        <p className="text-xs font-medium text-gray-600 dark:text-gray-300">
                            {resources.length === 0 ? 'No resources defined in this scope' : 'No resources match current filter'}
                        </p>
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-xs text-left">
                            <thead className="bg-gray-50/80 dark:bg-gh-subtle border-b border-gray-200 dark:border-gh-border text-gray-600 dark:text-gray-400 font-semibold uppercase tracking-wider">
                                <tr>
                                    <th className="py-2.5 px-3.5">
                                        <SortableColumnHeader
                                            label="Code"
                                            sortKey="code"
                                            sortConfig={sortConfig}
                                            onSortChange={setSortConfig}
                                            defaultSort={DEFAULT_CATALOG_SORT}
                                        />
                                    </th>
                                    <th className="py-2.5 px-3.5">
                                        <SortableColumnHeader
                                            label="Name"
                                            sortKey="name"
                                            sortConfig={sortConfig}
                                            onSortChange={setSortConfig}
                                            defaultSort={DEFAULT_CATALOG_SORT}
                                            options={NAME_SORT_OPTIONS}
                                            menuWidth={176}
                                        />
                                    </th>
                                    <th className="py-2.5 px-3.5">Kind</th>
                                    <th className="py-2.5 px-3.5">Category</th>
                                    <th className="py-2.5 px-3.5">
                                        <SortableColumnHeader
                                            label="Base Unit"
                                            sortKey="base_unit_code"
                                            sortConfig={sortConfig}
                                            onSortChange={setSortConfig}
                                            defaultSort={DEFAULT_CATALOG_SORT}
                                        />
                                    </th>
                                    <th className="py-2.5 px-3.5">
                                        <SortableColumnHeader
                                            label="Current Rate (Today)"
                                            sortKey="current_rate"
                                            sortConfig={sortConfig}
                                            onSortChange={setSortConfig}
                                            defaultSort={DEFAULT_CATALOG_SORT}
                                        />
                                    </th>
                                    <th className="py-2.5 px-3.5">Status</th>
                                    {scope === 'project' && <th className="py-2.5 px-3.5">Sync Status</th>}
                                    {canWrite && <th className="py-2.5 px-3.5 text-right">Actions</th>}
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-200 dark:divide-gh-border">
                                {filteredResources.map((r) => {
                                    const currentRate = ratesMap[r.id];
                                    const isBehind = scope === 'project' && r.parent_id && Number(r.master_version) > Number(r.synced_version || 0);

                                    return (
                                        <tr
                                            key={r.id}
                                            className="hover:bg-gray-50/70 dark:hover:bg-gh-hover/30 transition-colors group"
                                        >
                                            <td className="py-2.5 px-3.5 font-mono font-bold text-gray-900 dark:text-gray-100">
                                                <button
                                                    type="button"
                                                    onClick={() => handleSelectResource(r)}
                                                    className="hover:text-blue-600 hover:underline text-left cursor-pointer"
                                                    title="Open Resource Details & Management"
                                                >
                                                    {r.code}
                                                </button>
                                            </td>
                                            <td className="py-2.5 px-3.5 text-gray-800 dark:text-gray-200">
                                                <div className="flex items-center gap-2.5">
                                                    {r.image_url ? (
                                                        <div className="relative w-7 h-7 rounded-lg shrink-0 overflow-hidden border border-gray-200 dark:border-gh-border bg-gray-50 dark:bg-gh-subtle group/img">
                                                            <img
                                                                src={r.image_url}
                                                                alt={r.name}
                                                                className="w-full h-full object-cover"
                                                            />
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    setPreviewImage({ url: r.image_url, name: r.name, code: r.code });
                                                                }}
                                                                className="absolute inset-0 bg-black/55 opacity-0 group-hover/img:opacity-100 flex items-center justify-center transition-opacity cursor-pointer text-white"
                                                                title="View full image"
                                                            >
                                                                <Eye size={13} />
                                                            </button>
                                                        </div>
                                                    ) : (
                                                        <div className="w-7 h-7 rounded-lg shrink-0 flex items-center justify-center bg-gray-100 dark:bg-gh-subtle border border-gray-200 dark:border-gh-border text-gray-400">
                                                            {r.kind === 'material' ? <Package size={14} /> : r.kind === 'labour' ? <HardHat size={14} /> : <Truck size={14} />}
                                                        </div>
                                                    )}
                                                    <div className="min-w-0">
                                                        <div
                                                            className="font-medium cursor-pointer hover:text-blue-600 transition-colors truncate"
                                                            onClick={() => handleSelectResource(r)}
                                                            title="Open Resource Details & Management"
                                                        >
                                                            {r.name}
                                                        </div>
                                                        {r.description && (
                                                            <div className="text-[11px] text-gray-400 truncate max-w-sm">
                                                                {r.description}
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="py-2.5 px-3.5">
                                                {renderKindBadge(r.kind)}
                                            </td>
                                            <td className="py-2.5 px-3.5">
                                                <CategoryBadge category={r.category} categories={categories} />
                                            </td>
                                            <td className="py-2.5 px-3.5 font-mono text-gray-700 dark:text-gray-300">
                                                {r.base_unit_code || '—'}
                                            </td>
                                            <td className="py-2.5 px-3.5 font-mono">
                                                {currentRate ? (
                                                    <div className="font-semibold text-emerald-600 dark:text-emerald-400">
                                                        ₹ {formatMoney(currentRate.rate)}{' '}
                                                        <span className="text-[11px] font-normal text-gray-500">
                                                            / {currentRate.unit_code}
                                                        </span>
                                                    </div>
                                                ) : (
                                                    <span className="text-gray-400 italic">No rate</span>
                                                )}
                                            </td>
                                            <td className="py-2.5 px-3.5">
                                                {r.status === 'active' ? (
                                                    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 uppercase">
                                                        Active
                                                    </span>
                                                ) : (
                                                    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-400 uppercase">
                                                        Archived
                                                    </span>
                                                )}
                                            </td>
                                            {scope === 'project' && (
                                                <td className="py-2.5 px-3.5">
                                                    {r.parent_id ? (
                                                        isBehind ? (
                                                            canWrite ? (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setSyncItem(r)}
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
                                                                In Sync (v{r.synced_version})
                                                            </span>
                                                        )
                                                    ) : (
                                                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium bg-gray-100 dark:bg-white/5 text-gray-600 dark:text-gray-400 border border-gray-200 dark:border-white/10">
                                                            Project Local
                                                        </span>
                                                    )}
                                                </td>
                                            )}
                                            {canWrite && (
                                                <td className="py-2.5 px-3.5 text-right space-x-1">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleSelectResource(r, { startEditing: true })}
                                                        className="p-1 rounded text-gray-500 hover:text-blue-600 hover:bg-gray-100 dark:hover:bg-gh-hover transition-colors cursor-pointer"
                                                        title="Open Details & Edit"
                                                    >
                                                        <Edit2 size={14} />
                                                    </button>
                                                    {r.status === 'active' ? (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleOpenAction(r, 'archive')}
                                                            className="p-1 rounded text-gray-500 hover:text-amber-600 hover:bg-gray-100 dark:hover:bg-gh-hover transition-colors cursor-pointer"
                                                            title="Archive Resource"
                                                        >
                                                            <Archive size={14} />
                                                        </button>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleOpenAction(r, 'restore')}
                                                            className="p-1 rounded text-gray-500 hover:text-teal-600 hover:bg-gray-100 dark:hover:bg-gh-hover transition-colors cursor-pointer"
                                                            title="Restore Resource"
                                                        >
                                                            <RotateCcw size={14} />
                                                        </button>
                                                    )}
                                                    <button
                                                        type="button"
                                                        onClick={() => handleOpenAction(r, 'delete')}
                                                        className="p-1 rounded text-gray-500 hover:text-red-600 hover:bg-gray-100 dark:hover:bg-gh-hover transition-colors cursor-pointer"
                                                        title="Delete Resource (Blocked if in use)"
                                                    >
                                                        <Trash2 size={14} />
                                                    </button>
                                                </td>
                                            )}
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            {/* Import from Master Dialog */}
            {canWrite && (
                <ImportMasterDialog
                    isOpen={isImportModalOpen}
                    entityType="resource"
                    projectId={projectId}
                    projectName={projectName}
                    existingProjectItems={resources}
                    onClose={() => setIsImportModalOpen(false)}
                    onSuccess={() => {
                        catalogCache.invalidateResources(scope, projectId);
                        loadResources(true);
                    }}
                />
            )}

            {/* Sync Review Modal */}
            {canWrite && syncItem && (
                <SyncReviewModal
                    isOpen={Boolean(syncItem)}
                    entityType="resource"
                    itemId={syncItem.id}
                    itemName={syncItem.name}
                    itemCode={syncItem.code}
                    onClose={() => setSyncItem(null)}
                    onSuccess={() => {
                        catalogCache.invalidateResources(scope, projectId);
                        loadResources(true);
                    }}
                />
            )}

            {/* Import from Project Modal (Master Scope) */}
            {canWrite && (
                <ImportFromProjectDialog
                    isOpen={isImportFromProjectOpen}
                    existingMasterItems={resources}
                    onClose={() => setIsImportFromProjectOpen(false)}
                    onSuccess={() => {
                        catalogCache.invalidateResources('master');
                        loadResources(true);
                    }}
                />
            )}

            {/* Reason Modals for Delete / Archive / Restore */}
            {reasonModalElement}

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
                            alt={previewImage.name || 'Resource photo'}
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
        </div>
    );
}
