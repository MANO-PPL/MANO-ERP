import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
    Search,
    Plus,
    Trash2,
    X,
    Clock,
    History,
    ChevronLeft,
    ChevronRight,
    RefreshCw,
    RotateCcw,
    Archive,
    MessageSquare,
    CalendarClock
} from 'lucide-react';
import { toast } from 'react-toastify';
import api from '../../services/api';
import { createPartyApi } from '../../services/partyApi';
import { useAuth } from '../../context/AuthContext';
import AccessRestricted from '../Auth/AccessRestricted';
import CustomDatePicker from '../../components/CustomDatePicker';
import CustomSelect from '../../components/CustomSelect';
import ConfirmModal from '../../components/ConfirmModal';
import FilterPopover from '../../components/FilterPopover';
import PartyViewToggle from '../../components/PartyViewToggle';
import SortableColumnHeader from '../../components/SortableColumnHeader';

const clientApi = createPartyApi('client');
const vendorApi = createPartyApi('vendor');

const INTERACTION_TYPES = ['Call', 'WhatsApp', 'Email', 'Site Visit', 'Meeting'];
const TYPE_OPTIONS = INTERACTION_TYPES.map((t) => ({ label: t, value: t }));
const PAGE_SIZE_OPTIONS = [25, 50, 100, 200];
const MAX_INTERACTIONS_PAGE_CACHE = 20;

const STATUS_FILTER_OPTIONS = [
    { value: 'active', label: 'Active' },
    { value: 'archived', label: 'Archived' },
    { value: 'all', label: 'All' }
];

const INTERACTION_ACTION_META = {
    archive: {
        label: 'Archive',
        loadingLabel: 'Archiving...',
        past: 'Archived',
        Icon: Archive,
        variant: 'warning',
        hoverCls: 'hover:text-amber-600 hover:bg-amber-50 dark:hover:text-amber-400 dark:hover:bg-amber-500/10',
        activeCls: 'bg-amber-600 hover:bg-amber-700 text-white shadow-amber-500/25',
        idleCls:
            'border border-amber-200 dark:border-amber-800/50 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/30 dark:hover:bg-amber-900/40 text-amber-700 dark:text-amber-400',
        dotCls: 'bg-amber-200',
        runItem: (item) => api.post(`/parties/${item.contact_id}/interactions/${item.id}/archive`),
        singleMsg: 'Archiving hides this interaction from the Active list. You can restore it anytime from Archived.',
        bulkMsg: (n) => `Moves ${n} selected interaction(s) to the Archived list. You can restore them later.`
    },
    restore: {
        label: 'Restore',
        loadingLabel: 'Restoring...',
        past: 'Restored',
        Icon: RotateCcw,
        variant: 'info',
        hoverCls: 'hover:text-emerald-600 hover:bg-emerald-50 dark:hover:text-emerald-400 dark:hover:bg-emerald-500/10',
        activeCls: 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-500/25',
        idleCls:
            'border border-emerald-200 dark:border-emerald-800/50 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/30 dark:hover:bg-emerald-900/40 text-emerald-700 dark:text-emerald-400',
        dotCls: 'bg-emerald-200',
        runItem: (item) => api.post(`/parties/${item.contact_id}/interactions/${item.id}/restore`),
        singleMsg: 'This will reactivate the interaction and move it back to the Active list.',
        bulkMsg: (n) => `Reactivates ${n} selected interaction(s) back into the Active list.`
    },
    delete: {
        label: 'Delete',
        loadingLabel: 'Deleting...',
        past: 'Deleted',
        Icon: Trash2,
        variant: 'danger',
        hoverCls: 'hover:text-rose-600 hover:bg-rose-50 dark:hover:text-rose-400 dark:hover:bg-rose-500/10',
        activeCls: 'bg-rose-600 hover:bg-rose-700 text-white shadow-rose-500/25',
        idleCls:
            'border border-rose-200 dark:border-rose-800/50 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/30 dark:hover:bg-rose-900/40 text-rose-700 dark:text-rose-400',
        dotCls: 'bg-rose-200',
        runItem: (item) => api.delete(`/parties/${item.contact_id}/interactions/${item.id}`),
        singleMsg: 'This permanently deletes the interaction log. This action cannot be undone.',
        bulkMsg: (n) => `Permanently deletes ${n} selected interaction log(s). This action cannot be undone.`
    }
};

const createDefaultInteractionView = (defaultScope = 'all') => ({
    searchTerm: '',
    statusFilter: 'active',
    partyScope: defaultScope,
    selectedTypes: [],
    selectedContactId: '',
    dateFilter: 'all',
    followUpFilter: 'all',
    selectedActors: [],
    sortConfig: { key: 'interaction_date', direction: 'desc' },
    currentPage: 1,
    pageSize: 50
});

// Session-scoped store surviving navigation across Client / Vendor / Interactions routes
const sessionInteractionsStore = {
    orgScope: null,
    pageCache: new Map(),
    allRows: null,
    clientParties: [],
    vendorParties: [],
    partiesLoaded: false,
    viewState: null
};

const clearInteractionsSessionCache = () => {
    sessionInteractionsStore.pageCache.clear();
    sessionInteractionsStore.allRows = null;
};

const ensureInteractionsStoreScope = (orgScope) => {
    if (sessionInteractionsStore.orgScope === orgScope) return;
    sessionInteractionsStore.orgScope = orgScope;
    sessionInteractionsStore.pageCache.clear();
    sessionInteractionsStore.allRows = null;
    sessionInteractionsStore.clientParties = [];
    sessionInteractionsStore.vendorParties = [];
    sessionInteractionsStore.partiesLoaded = false;
    sessionInteractionsStore.viewState = null;
};

const getCachedInteractionPage = (key) => {
    const cache = sessionInteractionsStore.pageCache;
    if (!cache.has(key)) return null;
    const entry = cache.get(key);
    cache.delete(key);
    cache.set(key, entry);
    return entry;
};

const setCachedInteractionPage = (key, value) => {
    const cache = sessionInteractionsStore.pageCache;
    if (cache.has(key)) cache.delete(key);
    cache.set(key, value);
    while (cache.size > MAX_INTERACTIONS_PAGE_CACHE) {
        const oldestKey = cache.keys().next().value;
        cache.delete(oldestKey);
    }
};

const computeInteractionCacheKey = ({
    orgScope,
    currentPage,
    pageSize,
    statusFilter = 'active',
    debouncedSearch,
    partyScope,
    effectiveContactId,
    selectedTypes,
    dateFilter,
    followUpFilter,
    selectedActors,
    sortConfig
}) => {
    const customSort = Boolean(
        sortConfig?.key && !(sortConfig.key === 'interaction_date' && sortConfig.direction === 'desc')
    );
    const usesClientFallback = Boolean(
        customSort ||
        String(debouncedSearch || '').trim() ||
        partyScope !== 'all' ||
        selectedTypes.length > 1 ||
        dateFilter !== 'all' ||
        followUpFilter !== 'all' ||
        selectedActors.length > 0
    );

    if (usesClientFallback) {
        return JSON.stringify({
            orgScope,
            mode: 'filtered',
            page: currentPage,
            limit: pageSize,
            status: statusFilter,
            debouncedSearch: String(debouncedSearch || '').trim(),
            partyScope,
            effectiveContactId,
            selectedTypes,
            dateFilter,
            followUpFilter,
            selectedActors,
            sortKey: sortConfig?.key || null,
            sortDir: sortConfig?.direction || null
        });
    }

    const params = {
        page: currentPage,
        limit: pageSize,
        status: statusFilter
    };
    if (effectiveContactId) params.contact_id = effectiveContactId;
    if (selectedTypes.length === 1) params.type = selectedTypes[0];
    return JSON.stringify({ orgScope, mode: 'server', ...params });
};

const DATE_FILTER_OPTIONS = [
    { value: 'all', label: 'All Dates' },
    { value: 'today', label: 'Today' },
    { value: 'last7', label: 'Last 7 Days' },
    { value: 'last30', label: 'Last 30 Days' },
    { value: 'thisMonth', label: 'This Month' }
];

const FOLLOWUP_FILTER_OPTIONS = [
    { value: 'all', label: 'All' },
    { value: 'scheduled', label: 'Has Follow-up' },
    { value: 'passed', label: 'Overdue' },
    { value: 'urgent', label: 'Due Soon (≤ 3d)' },
    { value: 'upcoming', label: 'Upcoming' },
    { value: 'none', label: 'No Follow-up' }
];

const isClientCategory = (cat) => String(cat || '').trim().toLowerCase() === 'client';
const isVendorCategory = (cat) => {
    const norm = String(cat || '').trim().toLowerCase();
    return norm !== 'client' && norm !== 'pmc';
};

const getFollowUpDayMs = (dateStr) => {
    if (!dateStr) return null;
    const target = new Date(dateStr);
    if (isNaN(target.getTime())) return null;
    target.setHours(0, 0, 0, 0);
    return target.getTime();
};

const getFollowUpStatus = (dateStr) => {
    const targetMs = getFollowUpDayMs(dateStr);
    if (targetMs === null) return null;

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const diffDays = Math.round((targetMs - today.getTime()) / (1000 * 60 * 60 * 24));

    if (diffDays < 0) {
        return {
            type: 'passed',
            color: 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-400 border-rose-200/60 dark:border-rose-500/20',
            label: 'Passed'
        };
    }
    if (diffDays <= 3) {
        return {
            type: 'urgent',
            color: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400 border-amber-200/60 dark:border-amber-500/20',
            label: diffDays === 0 ? 'Today' : `${diffDays}d left`
        };
    }
    return {
        type: 'upcoming',
        color: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400 border-emerald-200/60 dark:border-emerald-500/20',
        label: 'Upcoming'
    };
};

/**
 * Standalone Interactions page displaying organization-wide client/vendor interactions
 * in the standard table format with recent-first sorting, follow-up sorting/filtering,
 * multi-select type filter dropdown, pagination (50 logs default), delete selection mode,
 * and audit history side panel.
 */
const InteractionsPage = () => {
    const location = useLocation();
    const navigate = useNavigate();
    const { user, hasPermission } = useAuth();
    const orgScope = user?.org_id || user?.id || 'org';
    ensureInteractionsStoreScope(orgScope);

    const canReadClients = hasPermission('clients', 1);
    const canWriteClients = hasPermission('clients', 2);
    const canReadVendors = hasPermission('vendors', 1);
    const canWriteVendors = hasPermission('vendors', 2);
    const canWriteAny = canWriteClients || canWriteVendors;

    const hasLocationContactOverride = Boolean(location.state?.contactId);
    const defaultPartyScope =
        location.state?.contactId && location.state?.mode === 'vendor' && canReadVendors
            ? 'vendor'
            : location.state?.contactId && location.state?.mode === 'client' && canReadClients
                ? 'client'
                : canReadClients && !canReadVendors
                    ? 'client'
                    : !canReadClients && canReadVendors
                        ? 'vendor'
                        : 'all';

    const savedView = !hasLocationContactOverride && sessionInteractionsStore.viewState
        ? sessionInteractionsStore.viewState
        : createDefaultInteractionView(defaultPartyScope);
    const initialPartyScope =
        savedView.partyScope === 'vendor' && !canReadVendors
            ? defaultPartyScope
            : savedView.partyScope === 'client' && !canReadClients
                ? defaultPartyScope
                : savedView.partyScope || defaultPartyScope;
    const initialPartyFilter = hasLocationContactOverride
        ? { id: String(location.state.contactId), name: location.state.contactName || 'Selected' }
        : null;
    const initialCacheKey = computeInteractionCacheKey({
        orgScope,
        currentPage: savedView.currentPage,
        pageSize: savedView.pageSize,
        statusFilter: savedView.statusFilter || 'active',
        debouncedSearch: savedView.searchTerm,
        partyScope: initialPartyScope,
        effectiveContactId: initialPartyFilter?.id || savedView.selectedContactId || '',
        selectedTypes: savedView.selectedTypes,
        dateFilter: savedView.dateFilter,
        followUpFilter: savedView.followUpFilter,
        selectedActors: savedView.selectedActors,
        sortConfig: savedView.sortConfig
    });
    const initialCachedPage = getCachedInteractionPage(initialCacheKey);

    const [interactions, setInteractions] = useState(() => initialCachedPage?.rows || []);
    const [totalRecords, setTotalRecords] = useState(() => initialCachedPage?.total || 0);
    const [clientParties, setClientParties] = useState(() => sessionInteractionsStore.clientParties || []);
    const [vendorParties, setVendorParties] = useState(() => sessionInteractionsStore.vendorParties || []);
    const [isLoading, setIsLoading] = useState(() => !initialCachedPage);
    const [searchTerm, setSearchTerm] = useState(() => savedView.searchTerm);
    const [debouncedSearch, setDebouncedSearch] = useState(() => savedView.searchTerm);
    const debouncedSearchRef = useRef(savedView.searchTerm);

    // Unified toolbar filter state (Status + Party Scope + Types)
    const [statusFilter, setStatusFilter] = useState(() => savedView.statusFilter || 'active'); // 'active' | 'archived' | 'all'
    const [partyScope, setPartyScope] = useState(initialPartyScope); // 'all' | 'client' | 'vendor'
    const [selectedTypes, setSelectedTypes] = useState(() => savedView.selectedTypes);

    const [partyFilter, setPartyFilter] = useState(initialPartyFilter);
    const [expandedId, setExpandedId] = useState(null);
    const [currentPage, setCurrentPage] = useState(() => savedView.currentPage);
    const [pageSize, setPageSize] = useState(() => savedView.pageSize);

    // Column filters & sorting (default: newest interaction_date desc matches server order)
    const [sortConfig, setSortConfig] = useState(() =>
        savedView.sortConfig?.key === 'remarks'
            ? { key: 'interaction_date', direction: 'desc' }
            : savedView.sortConfig
    );
    const [selectedContactId, setSelectedContactId] = useState(() => savedView.selectedContactId);
    const [dateFilter, setDateFilter] = useState(() => savedView.dateFilter);
    const [followUpFilter, setFollowUpFilter] = useState(() => savedView.followUpFilter);
    const [selectedActors, setSelectedActors] = useState(() => savedView.selectedActors);

    const fetchSeqRef = useRef(0);
    const partiesLoadedRef = useRef(sessionInteractionsStore.partiesLoaded);
    const partiesLoadingPromiseRef = useRef(null);

    // Unified bulk selection & single/bulk action modal state (archive | restore | delete)
    const [bulkActionMode, setBulkActionMode] = useState(null);
    const [selectedIds, setSelectedIds] = useState(new Set());
    const [pendingAction, setPendingAction] = useState(null); // { type: 'archive'|'restore'|'delete', row?: object }
    const [isProcessingAction, setIsProcessingAction] = useState(false);

    // Log Interaction / Follow-up popup modal state
    const requestedLogPartyType =
        location.state?.mode === 'vendor' && canWriteVendors
            ? 'vendor'
            : location.state?.mode === 'client' && canWriteClients
                ? 'client'
                : canWriteClients
                    ? 'client'
                    : 'vendor';
    const shouldAutoOpenLogModal = Boolean(
        location.state?.openLogModal &&
        location.state?.contactId &&
        (location.state?.mode === 'vendor' ? canWriteVendors : canWriteClients)
    );
    const [logModal, setLogModal] = useState({
        isOpen: shouldAutoOpenLogModal,
        mode: 'new', // 'new' | 'followup'
        sourceInteraction: null
    });
    const [logPartyType, setLogPartyType] = useState(requestedLogPartyType);
    const [logForm, setLogForm] = useState({
        contact_id: location.state?.contactId ? String(location.state.contactId) : '',
        cp_id: '',
        type: 'Call',
        interaction_date: new Date().toISOString().split('T')[0],
        follow_up_date: '',
        remarks: ''
    });
    const [logContactPersons, setLogContactPersons] = useState([]);
    const [loadingLogContacts, setLoadingLogContacts] = useState(false);
    const contactsFetchSeqRef = useRef(0);
    const [isSubmitting, setIsSubmitting] = useState(false);

    const effectiveContactId = partyFilter?.id || selectedContactId || '';
    const hasCustomSort = Boolean(
        sortConfig.key && !(sortConfig.key === 'interaction_date' && sortConfig.direction === 'desc')
    );
    // Filters/sorts supported natively by GET /interactions: page, limit, contact_id, type (single), order interaction_date desc.
    // Note: search, partyScope filtering, multi-type, date, followUp, actor filters, and custom sorts load cached full pages client-side
    // while default pagination stays single-page server-side.
    const needsClientFilterFallback = Boolean(
        hasCustomSort ||
        debouncedSearch.trim() ||
        partyScope !== 'all' ||
        selectedTypes.length > 1 ||
        dateFilter !== 'all' ||
        followUpFilter !== 'all' ||
        selectedActors.length > 0
    );

    const applyClientFilters = useCallback(
        (list) => {
            const q = debouncedSearch.trim().toLowerCase();
            const normalizedSelectedTypes = new Set(selectedTypes.map((t) => t.toLowerCase()));
            const todayStart = new Date();
            todayStart.setHours(0, 0, 0, 0);

            return list.filter((item) => {
                const rowStatus = item.status === 'archived' ? 'archived' : 'active';
                if (statusFilter !== 'all' && rowStatus !== statusFilter) return false;
                const rowIsVendor = isVendorCategory(item.contact_category);
                if (rowIsVendor && !canReadVendors) return false;
                if (!rowIsVendor && !canReadClients) return false;
                if (partyScope === 'client' && rowIsVendor) return false;
                if (partyScope === 'vendor' && !rowIsVendor) return false;
                if (effectiveContactId && String(item.contact_id) !== String(effectiveContactId)) return false;

                if (
                    normalizedSelectedTypes.size > 0 &&
                    !normalizedSelectedTypes.has(String(item.type || '').trim().toLowerCase())
                ) {
                    return false;
                }

                if (dateFilter !== 'all') {
                    const rawDate = item.interaction_date ? new Date(item.interaction_date) : null;
                    if (!rawDate || isNaN(rawDate.getTime())) return false;
                    const d = new Date(rawDate);
                    d.setHours(0, 0, 0, 0);
                    const diffDays = Math.round((todayStart.getTime() - d.getTime()) / (1000 * 60 * 60 * 24));
                    if (dateFilter === 'today' && diffDays !== 0) return false;
                    if (dateFilter === 'last7' && (diffDays < 0 || diffDays > 7)) return false;
                    if (dateFilter === 'last30' && (diffDays < 0 || diffDays > 30)) return false;
                    if (
                        dateFilter === 'thisMonth' &&
                        (d.getMonth() !== todayStart.getMonth() || d.getFullYear() !== todayStart.getFullYear())
                    ) {
                        return false;
                    }
                }

                if (followUpFilter !== 'all') {
                    const status = getFollowUpStatus(item.follow_up_date);
                    if (followUpFilter === 'scheduled' && !status) return false;
                    if (followUpFilter === 'none' && status) return false;
                    if (['passed', 'urgent', 'upcoming'].includes(followUpFilter) && status?.type !== followUpFilter) {
                        return false;
                    }
                }

                if (selectedActors.length > 0) {
                    const actorNorm = String(item.interacted_by_name || 'System').trim().toLowerCase();
                    if (!selectedActors.some((a) => String(a).trim().toLowerCase() === actorNorm)) return false;
                }

                if (!q) return true;
                return [item.contact_name, item.type, item.remarks, item.interacted_by_name, item.contact_category]
                    .filter(Boolean)
                    .join(' ')
                    .toLowerCase()
                    .includes(q);
            });
        },
        [
            statusFilter,
            debouncedSearch,
            partyScope,
            effectiveContactId,
            selectedTypes,
            dateFilter,
            followUpFilter,
            selectedActors,
            canReadClients,
            canReadVendors
        ]
    );

    const loadAllInteractionsForFilter = useCallback(async (forceRefresh = false) => {
        if (!forceRefresh && Array.isArray(sessionInteractionsStore.allRows)) {
            return sessionInteractionsStore.allRows;
        }
        const firstRes = await api.get('/interactions', { params: { page: 1, limit: 200, status: 'all' } });
        const firstList = Array.isArray(firstRes.data?.interactions) ? firstRes.data.interactions : [];
        const total = Number(firstRes.data?.total) || firstList.length;
        const combined = [...firstList];

        if (total > firstList.length && firstList.length > 0) {
            const totalFetchPages = Math.ceil(total / 200);
            const pagePromises = [];
            for (let p = 2; p <= totalFetchPages; p += 1) {
                pagePromises.push(api.get('/interactions', { params: { page: p, limit: 200, status: 'all' } }));
            }
            const restResponses = await Promise.all(pagePromises);
            restResponses.forEach((res) => {
                if (Array.isArray(res.data?.interactions)) {
                    combined.push(...res.data.interactions);
                }
            });
        }
        sessionInteractionsStore.allRows = combined;
        return combined;
    }, []);

    useEffect(() => {
        if (hasLocationContactOverride) return;
        sessionInteractionsStore.viewState = {
            searchTerm,
            statusFilter,
            partyScope,
            selectedTypes,
            selectedContactId,
            dateFilter,
            followUpFilter,
            selectedActors,
            sortConfig,
            currentPage,
            pageSize
        };
    }, [
        hasLocationContactOverride,
        searchTerm,
        statusFilter,
        partyScope,
        selectedTypes,
        selectedContactId,
        dateFilter,
        followUpFilter,
        selectedActors,
        sortConfig,
        currentPage,
        pageSize
    ]);

    const fetchInteractions = useCallback(
        async (forceRefresh = false) => {
            const cacheKey = computeInteractionCacheKey({
                orgScope,
                currentPage,
                pageSize,
                statusFilter,
                debouncedSearch,
                partyScope,
                effectiveContactId,
                selectedTypes,
                dateFilter,
                followUpFilter,
                selectedActors,
                sortConfig
            });

            if (needsClientFilterFallback) {
                if (!forceRefresh) {
                    const cached = getCachedInteractionPage(cacheKey);
                    if (cached) {
                        fetchSeqRef.current += 1;
                        setInteractions(cached.rows);
                        setTotalRecords(cached.total);
                        setIsLoading(false);
                        return;
                    }
                }

                const requestId = ++fetchSeqRef.current;
                const hasCachedAll = !forceRefresh && Array.isArray(sessionInteractionsStore.allRows);
                if (!hasCachedAll) setIsLoading(true);
                try {
                    const allRows = await loadAllInteractionsForFilter(forceRefresh);
                    if (requestId !== fetchSeqRef.current) return;
                    const filtered = applyClientFilters(allRows);
                    const dir = sortConfig.direction === 'asc' ? 1 : -1;
                    const todayStart = new Date();
                    todayStart.setHours(0, 0, 0, 0);
                    const todayStartMs = todayStart.getTime();
                    const sorted = [...filtered].sort((a, b) => {
                        if (sortConfig.key === 'contact_name') {
                            const cmp = String(a.contact_name || '').localeCompare(String(b.contact_name || ''));
                            if (cmp !== 0) return cmp * dir;
                        } else if (sortConfig.key === 'type') {
                            const cmp = String(a.type || '').localeCompare(String(b.type || ''));
                            if (cmp !== 0) return cmp * dir;
                        } else if (sortConfig.key === 'interacted_by_name') {
                            const cmp = String(a.interacted_by_name || 'System').localeCompare(
                                String(b.interacted_by_name || 'System')
                            );
                            if (cmp !== 0) return cmp * dir;
                        } else if (sortConfig.key === 'follow_up_date') {
                            const aDay = getFollowUpDayMs(a.follow_up_date);
                            const bDay = getFollowUpDayMs(b.follow_up_date);
                            if (aDay === null && bDay !== null) return 1;
                            if (aDay !== null && bDay === null) return -1;
                            if (aDay !== null && bDay !== null) {
                                if (sortConfig.direction === 'upcoming') {
                                    const aUpcoming = aDay >= todayStartMs;
                                    const bUpcoming = bDay >= todayStartMs;
                                    if (aUpcoming !== bUpcoming) return aUpcoming ? -1 : 1;
                                    if (aDay !== bDay) return aUpcoming ? aDay - bDay : bDay - aDay;
                                } else if (sortConfig.direction === 'passed') {
                                    const aPassed = aDay < todayStartMs;
                                    const bPassed = bDay < todayStartMs;
                                    if (aPassed !== bPassed) return aPassed ? -1 : 1;
                                    if (aDay !== bDay) return aPassed ? bDay - aDay : aDay - bDay;
                                } else if (aDay !== bDay) {
                                    return (aDay - bDay) * dir;
                                }
                            }
                        } else if (sortConfig.key === 'interaction_date') {
                            const dateDiff =
                                (new Date(a.interaction_date || 0).getTime() -
                                    new Date(b.interaction_date || 0).getTime()) *
                                dir;
                            if (dateDiff !== 0) return dateDiff;
                        }
                        const fallbackDiff =
                            new Date(b.interaction_date || 0).getTime() -
                            new Date(a.interaction_date || 0).getTime();
                        if (fallbackDiff !== 0) return fallbackDiff;
                        return (Number(b.id) || 0) - (Number(a.id) || 0);
                    });
                    const total = sorted.length;
                    const lastPage = Math.max(1, Math.ceil(total / pageSize));
                    if (total > 0 && currentPage > lastPage) {
                        setTotalRecords(total);
                        setCurrentPage(lastPage);
                        return;
                    }
                    const start = (currentPage - 1) * pageSize;
                    const slice = sorted.slice(start, start + pageSize);
                    setCachedInteractionPage(cacheKey, { rows: slice, total });
                    setInteractions(slice);
                    setTotalRecords(total);
                } catch (err) {
                    if (requestId !== fetchSeqRef.current) return;
                    console.error('Failed to load interactions:', err);
                    toast.error('Failed to load interactions');
                    setInteractions([]);
                    setTotalRecords(0);
                } finally {
                    if (requestId === fetchSeqRef.current) setIsLoading(false);
                }
                return;
            }

            const params = {
                page: currentPage,
                limit: pageSize,
                status: statusFilter
            };
            if (effectiveContactId) params.contact_id = effectiveContactId;
            if (selectedTypes.length === 1) params.type = selectedTypes[0];

            if (!forceRefresh) {
                const cached = getCachedInteractionPage(cacheKey);
                if (cached) {
                    fetchSeqRef.current += 1;
                    setInteractions(cached.rows);
                    setTotalRecords(cached.total);
                    setIsLoading(false);
                    return;
                }
            }

            const requestId = ++fetchSeqRef.current;
            setIsLoading(true);
            try {
                const res = await api.get('/interactions', { params });
                if (requestId !== fetchSeqRef.current) return;
                const rows = Array.isArray(res.data?.interactions) ? res.data.interactions : [];
                const serverTotal = Number(res.data?.total ?? rows.length);

                if (rows.length === 0 && serverTotal > 0 && currentPage > 1) {
                    const lastPage = Math.max(1, Math.ceil(serverTotal / pageSize));
                    setTotalRecords(serverTotal);
                    if (lastPage < currentPage) {
                        setCurrentPage(lastPage);
                        return;
                    }
                }

                setCachedInteractionPage(cacheKey, { rows, total: serverTotal });
                setInteractions(rows);
                setTotalRecords(serverTotal);
            } catch (err) {
                if (requestId !== fetchSeqRef.current) return;
                console.error('Failed to load interactions:', err);
                toast.error('Failed to load interactions');
                setInteractions([]);
                setTotalRecords(0);
            } finally {
                if (requestId === fetchSeqRef.current) {
                    setIsLoading(false);
                }
            }
        },
        [
            orgScope,
            needsClientFilterFallback,
            currentPage,
            pageSize,
            statusFilter,
            debouncedSearch,
            partyScope,
            effectiveContactId,
            selectedTypes,
            dateFilter,
            followUpFilter,
            selectedActors,
            sortConfig,
            loadAllInteractionsForFilter,
            applyClientFilters
        ]
    );

    const loadPartyOptions = useCallback(async () => {
        if (partiesLoadedRef.current) return;
        if (partiesLoadingPromiseRef.current) return partiesLoadingPromiseRef.current;
        const promise = Promise.all([
            canReadClients ? clientApi.list({ page: 1, limit: 1000, status: 'active' }) : Promise.resolve(null),
            canReadVendors ? vendorApi.list({ page: 1, limit: 1000, status: 'active' }) : Promise.resolve(null)
        ])
            .then(([clientsRes, vendorsRes]) => {
                const clients = clientsRes?.parties || clientsRes?.clients || [];
                const vendors = vendorsRes?.parties || vendorsRes?.vendors || [];
                const normalizedClients = Array.isArray(clients) ? clients : [];
                const normalizedVendors = Array.isArray(vendors) ? vendors : [];
                sessionInteractionsStore.clientParties = normalizedClients;
                sessionInteractionsStore.vendorParties = normalizedVendors;
                sessionInteractionsStore.partiesLoaded = true;
                setClientParties(normalizedClients);
                setVendorParties(normalizedVendors);
                partiesLoadedRef.current = true;
            })
            .catch(() => {
                setClientParties([]);
                setVendorParties([]);
            })
            .finally(() => {
                partiesLoadingPromiseRef.current = null;
            });
        partiesLoadingPromiseRef.current = promise;
        return promise;
    }, [canReadClients, canReadVendors]);

    useEffect(() => {
        const timer = setTimeout(() => {
            if (searchTerm !== debouncedSearchRef.current) {
                debouncedSearchRef.current = searchTerm;
                setDebouncedSearch(searchTerm);
                setCurrentPage(1);
                setSelectedIds(new Set());
                setExpandedId(null);
            }
        }, 300);
        return () => clearTimeout(timer);
    }, [searchTerm]);

    useEffect(() => {
        if (!canReadClients && !canReadVendors) return;
        fetchInteractions();
    }, [fetchInteractions, canReadClients, canReadVendors]);

    useEffect(() => {
        if (!logModal.isOpen || (!canReadClients && !canReadVendors)) return;
        loadPartyOptions();
    }, [logModal.isOpen, loadPartyOptions, canReadClients, canReadVendors]);

    useEffect(() => {
        if (!logModal.isOpen || !logForm.contact_id) {
            setLogContactPersons([]);
            setLoadingLogContacts(false);
            return;
        }
        const seq = ++contactsFetchSeqRef.current;
        const preferredCpId = logModal.mode === 'followup' && logModal.sourceInteraction?.cp_id
            ? String(logModal.sourceInteraction.cp_id)
            : '';
        setLoadingLogContacts(true);
        clientApi.listContacts(logForm.contact_id)
            .then((res) => {
                if (contactsFetchSeqRef.current !== seq) return;
                const list = Array.isArray(res?.contacts) ? res.contacts : [];
                setLogContactPersons(list);
                setLogForm((prev) => {
                    if (String(prev.contact_id) !== String(logForm.contact_id)) return prev;
                    const hasPreferred = preferredCpId && list.some((c) => String(c.id) === preferredCpId);
                    const hasExisting = prev.cp_id && list.some((c) => String(c.id) === String(prev.cp_id));
                    const primary = list.find((c) => c.is_primary) || list[0];
                    const nextCpId = hasPreferred
                        ? preferredCpId
                        : hasExisting
                            ? prev.cp_id
                            : (primary ? String(primary.id) : '');
                    return { ...prev, cp_id: nextCpId };
                });
            })
            .catch(() => {
                if (contactsFetchSeqRef.current !== seq) return;
                setLogContactPersons([]);
                setLogForm((prev) => ({ ...prev, cp_id: '' }));
            })
            .finally(() => {
                if (contactsFetchSeqRef.current === seq) setLoadingLogContacts(false);
            });
    }, [logModal.isOpen, logModal.mode, logModal.sourceInteraction, logForm.contact_id]);

    const toggleArrayValue = (setter, value) => {
        const norm = String(value).trim().toLowerCase();
        setter((prev) =>
            prev.some((v) => String(v).trim().toLowerCase() === norm)
                ? prev.filter((v) => String(v).trim().toLowerCase() !== norm)
                : [...prev, value]
        );
        setCurrentPage(1);
        setSelectedIds(new Set());
        setExpandedId(null);
    };

    const toggleTypeSelection = (type) => {
        setSelectedTypes((prev) => {
            const next = prev.includes(type) ? prev.filter((item) => item !== type) : [...prev, type];
            return next.length === INTERACTION_TYPES.length ? [] : next;
        });
        setCurrentPage(1);
        setSelectedIds(new Set());
        setExpandedId(null);
    };

    const handleStatusFilterChange = (nextStatus) => {
        setStatusFilter(nextStatus);
        setCurrentPage(1);
        setBulkActionMode(null);
        setSelectedIds(new Set());
        setExpandedId(null);
    };

    const handlePartyScopeChange = (nextScope) => {
        setPartyScope(nextScope);
        setCurrentPage(1);
        setSelectedIds(new Set());
        setExpandedId(null);
    };

    const handleContactFilterSelect = (nextId) => {
        setSelectedContactId((prev) => (prev === nextId ? '' : nextId));
        setCurrentPage(1);
        setSelectedIds(new Set());
        setExpandedId(null);
    };

    const handleDateFilterChange = (nextDate) => {
        setDateFilter(nextDate);
        setCurrentPage(1);
        setSelectedIds(new Set());
        setExpandedId(null);
    };

    const handleFollowUpFilterChange = (nextFollowUp) => {
        setFollowUpFilter(nextFollowUp);
        setCurrentPage(1);
        setSelectedIds(new Set());
        setExpandedId(null);
    };

    const handlePageSizeChange = (nextSize) => {
        setPageSize(nextSize);
        setCurrentPage(1);
        setSelectedIds(new Set());
        setExpandedId(null);
    };

    const handleClearSearch = () => {
        setSearchTerm('');
        debouncedSearchRef.current = '';
        setDebouncedSearch('');
        setCurrentPage(1);
        setSelectedIds(new Set());
        setExpandedId(null);
    };

    const handleSortChange = (nextSort) => {
        setSortConfig(nextSort);
        setCurrentPage(1);
        setSelectedIds(new Set());
        setExpandedId(null);
    };

    const contactFilterOptions = useMemo(() => {
        const map = new Map();
        if (partyFilter?.id && partyFilter?.name) {
            map.set(String(partyFilter.id), partyFilter.name);
        }
        const scopedParties =
            partyScope === 'client'
                ? clientParties
                : partyScope === 'vendor'
                    ? vendorParties
                    : [...clientParties, ...vendorParties];
        scopedParties.forEach((p) => {
            if (p?.id && p?.name && !map.has(String(p.id))) {
                map.set(String(p.id), p.name);
            }
        });
        interactions.forEach((item) => {
            if (item?.contact_id && item?.contact_name && !map.has(String(item.contact_id))) {
                map.set(String(item.contact_id), item.contact_name);
            }
        });
        return Array.from(map.entries())
            .map(([value, label]) => ({ value, label }))
            .sort((a, b) => a.label.localeCompare(b.label));
    }, [partyFilter, partyScope, clientParties, vendorParties, interactions]);

    const actorFilterOptions = useMemo(() => {
        const source = Array.isArray(sessionInteractionsStore.allRows) ? sessionInteractionsStore.allRows : interactions;
        const map = new Map();
        source.forEach((item) => {
            const val = String(item.interacted_by_name || 'System').trim();
            if (val && !map.has(val.toLowerCase())) map.set(val.toLowerCase(), val);
        });
        return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
    }, [interactions]);

    const hasActiveSearchOrFilters = Boolean(
        statusFilter !== 'active' ||
        debouncedSearch.trim() ||
        partyScope !== 'all' ||
        effectiveContactId ||
        selectedTypes.length > 0 ||
        dateFilter !== 'all' ||
        followUpFilter !== 'all' ||
        selectedActors.length > 0
    );

    const totalPages = Math.max(1, Math.ceil(totalRecords / pageSize));
    const safePage = Math.min(currentPage, totalPages);
    const startIndex = (safePage - 1) * pageSize;

    const handlePageChange = (nextPage) => {
        const clamped = Math.max(1, Math.min(totalPages, nextPage));
        if (clamped === safePage) return;
        setCurrentPage(clamped);
        setSelectedIds(new Set());
        setExpandedId(null);
    };

    const partyOptions = useMemo(() => {
        const list = logPartyType === 'vendor' ? vendorParties : clientParties;
        return list
            .map((p) => ({ value: String(p.id), label: p.name }))
            .sort((a, b) => a.label.localeCompare(b.label));
    }, [logPartyType, clientParties, vendorParties]);

    const contactPersonOptions = useMemo(() => {
        return logContactPersons.map((cp) => ({
            value: String(cp.id),
            label: [
                cp.name,
                cp.designation ? `(${cp.designation})` : null,
                cp.is_primary ? '— Primary' : null
            ].filter(Boolean).join(' ')
        }));
    }, [logContactPersons]);

    const isLockedToParty = Boolean(partyFilter?.id);
    const lockedPartyType = isLockedToParty
        ? (location.state?.mode === 'vendor' || partyScope === 'vendor' ? 'vendor' : 'client')
        : logPartyType;
    const showCategorySwitch = logModal.mode === 'new' && !isLockedToParty && partyScope === 'all' && canWriteClients && canWriteVendors;

    const openNewLogModal = () => {
        const defaultPartyType =
            partyFilter?.id && location.state?.mode === 'vendor' && canWriteVendors
                ? 'vendor'
                : partyFilter?.id && location.state?.mode === 'client' && canWriteClients
                    ? 'client'
                    : partyScope === 'vendor' && canWriteVendors
                        ? 'vendor'
                        : partyScope === 'client' && canWriteClients
                            ? 'client'
                            : canWriteClients
                                ? 'client'
                                : 'vendor';
        const targetList = defaultPartyType === 'vendor' ? vendorParties : clientParties;
        const sortedOptions = [...targetList].sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
        setLogPartyType(defaultPartyType);
        setLogForm({
            contact_id: partyFilter?.id || (sortedOptions[0] ? String(sortedOptions[0].id) : ''),
            cp_id: '',
            type: 'Call',
            interaction_date: new Date().toISOString().split('T')[0],
            follow_up_date: '',
            remarks: ''
        });
        setLogModal({ isOpen: true, mode: 'new', sourceInteraction: null });
        loadPartyOptions();
    };

    const openFollowUpModal = (e, item) => {
        e.stopPropagation();
        const rowIsVendor = isVendorCategory(item.contact_category);
        const canWriteRow = rowIsVendor ? canWriteVendors : canWriteClients;
        if (!canWriteRow) {
            toast.info('You have read-only access and cannot log follow-ups for this record.');
            return;
        }
        setLogForm({
            contact_id: String(item.contact_id || ''),
            cp_id: item.cp_id ? String(item.cp_id) : '',
            type: item.type || 'Call',
            interaction_date: new Date().toISOString().split('T')[0],
            follow_up_date: '',
            remarks: ''
        });
        setLogModal({ isOpen: true, mode: 'followup', sourceInteraction: item });
    };

    const handleSubmitLog = async (e) => {
        e.preventDefault();
        if (!logForm.contact_id) {
            toast.warning(`Please select a ${lockedPartyType}`);
            return;
        }
        if (!logForm.cp_id) {
            toast.warning('Please select a contact person (add one to the party first if none exist)');
            return;
        }
        setIsSubmitting(true);
        try {
            const res = await api.post(`/parties/${logForm.contact_id}/interactions`, {
                cp_id: Number(logForm.cp_id),
                type: logForm.type,
                interaction_date: logForm.interaction_date,
                follow_up_date: logForm.follow_up_date || null,
                remarks: logForm.remarks
            });
            if (res.data?.success) {
                toast.success(
                    logModal.mode === 'followup' ? 'Follow-up interaction logged!' : 'Interaction logged!'
                );
                setLogModal({ isOpen: false, mode: 'new', sourceInteraction: null });
                clearInteractionsSessionCache();
                await fetchInteractions(true);
            }
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to log interaction');
        } finally {
            setIsSubmitting(false);
        }
    };

    const allVisibleSelected =
        interactions.length > 0 && interactions.every((r) => selectedIds.has(r.id));

    const toggleSelectAll = () => {
        if (allVisibleSelected) {
            setSelectedIds(new Set());
        } else {
            setSelectedIds(new Set(interactions.map((r) => r.id)));
        }
    };

    const toggleSelectRow = (id) => {
        setSelectedIds((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const resetBulkSelection = () => {
        setBulkActionMode(null);
        setSelectedIds(new Set());
    };

    const handleConfirmAction = async () => {
        if (!pendingAction || isProcessingAction) return;
        const { type, row } = pendingAction;
        const meta = INTERACTION_ACTION_META[type];
        const targets = row ? [row] : interactions.filter((item) => selectedIds.has(item.id));
        if (targets.length === 0 || !meta) return;

        setIsProcessingAction(true);
        try {
            await Promise.all(targets.map((item) => meta.runItem(item)));
            toast.success(`${meta.past} ${targets.length} interaction${targets.length === 1 ? '' : 's'}`);
            setPendingAction(null);
            if (!row) {
                resetBulkSelection();
            } else {
                setSelectedIds((prev) => {
                    const next = new Set(prev);
                    next.delete(row.id);
                    return next;
                });
            }
            clearInteractionsSessionCache();
            if (targets.length >= interactions.length && currentPage > 1) {
                setCurrentPage((p) => Math.max(1, p - 1));
            } else {
                await fetchInteractions(true);
            }
        } catch (err) {
            toast.error(err.response?.data?.message || `Failed to ${type} interaction(s)`);
        } finally {
            setIsProcessingAction(false);
        }
    };

    const handleBulkActionButton = (actionMode) => {
        if (bulkActionMode !== actionMode) {
            setBulkActionMode(actionMode);
            setSelectedIds(new Set());
        } else if (selectedIds.size > 0) {
            setPendingAction({ type: actionMode });
        } else {
            resetBulkSelection();
        }
    };

    const activeToolbarFilterCount =
        (statusFilter !== 'active' ? 1 : 0) +
        (partyScope !== 'all' && canReadClients && canReadVendors ? 1 : 0) +
        (selectedContactId ? 1 : 0) +
        selectedTypes.length +
        (dateFilter !== 'all' ? 1 : 0) +
        (followUpFilter !== 'all' ? 1 : 0) +
        selectedActors.length;

    const resetAllFilters = () => {
        setStatusFilter('active');
        if (canReadClients && canReadVendors) setPartyScope('all');
        setSelectedContactId('');
        setSelectedTypes([]);
        setDateFilter('all');
        setFollowUpFilter('all');
        setSelectedActors([]);
        setCurrentPage(1);
        resetBulkSelection();
        setExpandedId(null);
    };

    const filterFieldConfigs = [
        {
            key: 'status',
            label: 'Status',
            multiple: false,
            searchable: false,
            defaultValue: 'active',
            options: STATUS_FILTER_OPTIONS,
            selected: statusFilter,
            onSelect: handleStatusFilterChange,
            onClear: () => handleStatusFilterChange('active'),
            placeholder: 'Active'
        },
        ...(canReadClients && canReadVendors
            ? [
                {
                    key: 'category',
                    label: 'Category',
                    multiple: false,
                    searchable: false,
                    defaultValue: 'all',
                    options: [
                        { value: 'all', label: 'All' },
                        { value: 'client', label: 'Clients' },
                        { value: 'vendor', label: 'Vendors' }
                    ],
                    selected: partyScope,
                    onSelect: handlePartyScopeChange,
                    onClear: () => handlePartyScopeChange('all'),
                    placeholder: 'All'
                }
            ]
            : []),
        {
            key: 'contact',
            label: canReadClients && canReadVendors ? 'Client / Vendor' : canReadClients ? 'Client' : 'Vendor',
            multiple: false,
            defaultValue: '',
            options: contactFilterOptions,
            selected: selectedContactId,
            onSelect: handleContactFilterSelect,
            onClear: () => handleContactFilterSelect(selectedContactId),
            placeholder: canReadClients && canReadVendors ? 'All Parties' : canReadClients ? 'All Clients' : 'All Vendors',
            searchPlaceholder: canReadClients && canReadVendors ? 'Search party...' : canReadClients ? 'Search client...' : 'Search vendor...',
            emptyLabel: 'No parties found',
            noMatchLabel: 'No matching parties'
        },
        {
            key: 'type',
            label: 'Interaction Type',
            options: INTERACTION_TYPES,
            selected: selectedTypes,
            onToggle: toggleTypeSelection,
            onClear: () => {
                setSelectedTypes([]);
                setCurrentPage(1);
                setSelectedIds(new Set());
                setExpandedId(null);
            },
            placeholder: 'All Types',
            searchPlaceholder: 'Search type...',
            emptyLabel: 'No types found',
            noMatchLabel: 'No matching types'
        },
        {
            key: 'date',
            label: 'Date',
            multiple: false,
            searchable: false,
            defaultValue: 'all',
            options: DATE_FILTER_OPTIONS,
            selected: dateFilter,
            onSelect: handleDateFilterChange,
            onClear: () => handleDateFilterChange('all'),
            placeholder: 'All Dates'
        },
        {
            key: 'followup',
            label: 'Follow-up',
            multiple: false,
            searchable: false,
            defaultValue: 'all',
            options: FOLLOWUP_FILTER_OPTIONS,
            selected: followUpFilter,
            onSelect: handleFollowUpFilterChange,
            onClear: () => handleFollowUpFilterChange('all'),
            placeholder: 'All'
        },
        {
            key: 'actor',
            label: 'By',
            options: actorFilterOptions,
            selected: selectedActors,
            onToggle: (val) => toggleArrayValue(setSelectedActors, val),
            onClear: () => {
                setSelectedActors([]);
                setCurrentPage(1);
                setSelectedIds(new Set());
                setExpandedId(null);
            },
            placeholder: 'All Staff',
            searchPlaceholder: 'Search staff...',
            emptyLabel: 'No staff found',
            noMatchLabel: 'No matching staff'
        }
    ];

    const toolbarFilterLabel = useMemo(() => {
        if (activeToolbarFilterCount === 0) return 'Filters';
        const parts = [];
        if (statusFilter === 'archived') parts.push('Archived');
        else if (statusFilter === 'all') parts.push('All Status');
        if (partyScope === 'client') parts.push('Clients');
        else if (partyScope === 'vendor') parts.push('Vendors');
        if (selectedTypes.length === 1) parts.push(selectedTypes[0]);
        else if (selectedTypes.length > 1) parts.push(`${selectedTypes.length} Types`);
        return parts.length > 0 ? parts.join(' · ') : 'Filters';
    }, [activeToolbarFilterCount, statusFilter, partyScope, selectedTypes]);

    const renderBulkButton = (actionMode) => {
        const { label, loadingLabel, Icon, activeCls, idleCls, dotCls } = INTERACTION_ACTION_META[actionMode];
        const isCurrent = bulkActionMode === actionMode;
        const hasSelection = isCurrent && selectedIds.size > 0;
        const isAwaitingSelection = isCurrent && selectedIds.size === 0;
        const isBusy = isProcessingAction && isCurrent;
        return (
            <button
                key={actionMode}
                type="button"
                onClick={() => handleBulkActionButton(actionMode)}
                disabled={isBusy || isAwaitingSelection}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all shadow-sm ${
                    isBusy
                        ? 'bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 cursor-wait'
                        : hasSelection
                            ? `${activeCls} active:scale-[0.98] cursor-pointer`
                            : isAwaitingSelection
                                ? 'bg-gray-100 dark:bg-white/5 text-gray-400 dark:text-gray-500 cursor-not-allowed border border-gray-200 dark:border-white/10'
                                : `${idleCls} cursor-pointer`
                }`}
                title={
                    !isCurrent
                        ? `Select interactions to ${actionMode}`
                        : hasSelection
                            ? `Click to ${actionMode} ${selectedIds.size} selected item(s)`
                            : `Check rows to enable ${actionMode}`
                }
            >
                {isBusy ? (
                    <>
                        <RefreshCw size={13} className="animate-spin" />
                        <span>{loadingLabel}</span>
                    </>
                ) : hasSelection ? (
                    <>
                        <Icon size={13} className="stroke-[2.5]" />
                        <span>
                            {label} ({selectedIds.size})
                        </span>
                        <span className={`w-2 h-2 rounded-full ${dotCls} animate-ping`} />
                    </>
                ) : (
                    <>
                        <Icon size={13} />
                        <span>{isAwaitingSelection ? `${label} (0)` : label}</span>
                    </>
                )}
            </button>
        );
    };

    const activeActionMeta = INTERACTION_ACTION_META[pendingAction?.type || 'archive'];

    if (!canReadClients && !canReadVendors) {
        return (
            <AccessRestricted
                type="permission_denied"
                title="Access Restricted"
                message="You do not have permission to view Interactions."
                redirectTo="/"
                redirectLabel="Go to Dashboard"
            />
        );
    }

    return (
        <div className="flex-1 min-h-0 flex flex-col h-full overflow-hidden bg-white dark:bg-[#0d1117]">
            {/* Top Toolbar: Left (Toggle Switch + Search + Party Chip), Right (Filter Section + Log + Delete) */}
            <div className="px-4 py-2.5 border-b border-gray-200 dark:border-white/10 flex flex-wrap items-center justify-between gap-2.5 shrink-0 bg-white dark:bg-[#0d1117]">
                <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
                    <PartyViewToggle
                        activeTab="interactions"
                        canReadClients={canReadClients}
                        canReadVendors={canReadVendors}
                    />

                    {/* Search Bar */}
                    <div className="relative w-72 sm:w-[340px]">
                        <Search
                            size={13}
                            className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none"
                        />
                        <input
                            type="text"
                            placeholder={
                                canReadClients && canReadVendors
                                    ? 'Search client & vendor interactions...'
                                    : canReadClients
                                        ? 'Search client interactions...'
                                        : 'Search vendor interactions...'
                            }
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            className="w-full pl-8 pr-7 py-1.5 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-lg text-xs text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-blue-500"
                        />
                        {searchTerm && (
                            <button
                                type="button"
                                onClick={handleClearSearch}
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 cursor-pointer"
                            >
                                <X size={12} />
                            </button>
                        )}
                    </div>

                    {/* Optional Party Filter Chip (when opened from a specific client/vendor panel) */}
                    {partyFilter && (
                        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/20 text-xs font-semibold text-blue-700 dark:text-blue-300">
                            <span className="truncate max-w-[180px]">{partyFilter.name}</span>
                            <button
                                type="button"
                                onClick={() => {
                                    setPartyFilter(null);
                                    setCurrentPage(1);
                                    setSelectedIds(new Set());
                                    setExpandedId(null);
                                }}
                                className="hover:text-blue-900 dark:hover:text-white cursor-pointer"
                                title="Show all interactions"
                            >
                                <X size={12} />
                            </button>
                        </div>
                    )}
                </div>

                {/* Right: Unified Filter Section, Log & Delete */}
                <div className="flex items-center gap-2 shrink-0">
                    <FilterPopover
                        align="right"
                        label={toolbarFilterLabel}
                        title="Filter interactions"
                        activeCount={activeToolbarFilterCount}
                        onReset={resetAllFilters}
                        onOpen={loadPartyOptions}
                        fields={filterFieldConfigs}
                    />

                    {canWriteAny && (
                        <>
                            <button
                                type="button"
                                onClick={openNewLogModal}
                                className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold transition shadow-xs cursor-pointer"
                            >
                                <Plus size={13} className="stroke-[3]" />
                                <span>Log</span>
                            </button>

                            <div className="flex items-center gap-1.5">
                                {statusFilter !== 'archived' && renderBulkButton('archive')}
                                {statusFilter !== 'active' && renderBulkButton('restore')}
                                {renderBulkButton('delete')}

                                {bulkActionMode && (
                                    <button
                                        type="button"
                                        disabled={isProcessingAction}
                                        onClick={resetBulkSelection}
                                        className="p-1.5 text-gray-500 hover:text-rose-600 dark:text-gray-400 dark:hover:text-rose-400 disabled:opacity-30 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/20 border border-gray-200 dark:border-white/10 transition-colors cursor-pointer"
                                        title="Cancel selection"
                                        aria-label="Cancel selection"
                                    >
                                        <RotateCcw size={13} />
                                    </button>
                                )}
                            </div>
                        </>
                    )}
                </div>
            </div>

            {/* Interactions Table */}
            <div className="flex-1 min-h-0 overflow-auto">
                {!isLoading && interactions.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-center p-8">
                        <MessageSquare size={28} className="text-gray-300 dark:text-gray-600 mb-2" />
                        <p className="text-sm font-semibold text-gray-600 dark:text-gray-300">
                            {hasActiveSearchOrFilters ? 'No matching interactions found' : 'No interactions found'}
                        </p>
                        <p className="text-xs text-gray-400 mt-1">
                            {hasActiveSearchOrFilters
                                ? 'Adjust or clear your search or column filters.'
                                : 'Click Log to record a new interaction.'}
                        </p>
                    </div>
                ) : (
                    <table className="w-full min-w-[1060px] table-fixed text-left border-collapse text-xs">
                        <thead className="sticky top-0 z-10 bg-gray-50 dark:bg-[#161b22] border-b border-gray-200 dark:border-white/10 text-[10px] font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider">
                            <tr>
                                {bulkActionMode && (
                                    <th className="w-10 px-3 py-2.5 text-center">
                                        <input
                                            type="checkbox"
                                            checked={allVisibleSelected}
                                            onChange={toggleSelectAll}
                                            className="rounded border-gray-300 dark:border-white/20 cursor-pointer"
                                            aria-label="Select all interactions"
                                        />
                                    </th>
                                )}
                                <th className="w-14 px-3 py-2.5 text-center">S.No.</th>
                                <th className="w-[215px] px-3 py-2.5">
                                    <SortableColumnHeader
                                        label="Client / Vendor"
                                        sortKey="contact_name"
                                        sortConfig={sortConfig}
                                        onSortChange={handleSortChange}
                                        defaultSort={{ key: 'interaction_date', direction: 'desc' }}
                                    />
                                </th>
                                <th className="w-[115px] px-3 py-2.5">
                                    <SortableColumnHeader
                                        label="Type"
                                        sortKey="type"
                                        sortConfig={sortConfig}
                                        onSortChange={handleSortChange}
                                        defaultSort={{ key: 'interaction_date', direction: 'desc' }}
                                    />
                                </th>
                                <th className="w-[125px] px-3 py-2.5">
                                    <SortableColumnHeader
                                        label="Date"
                                        sortKey="interaction_date"
                                        sortConfig={sortConfig}
                                        onSortChange={handleSortChange}
                                        defaultSort={{ key: 'interaction_date', direction: 'desc' }}
                                        options={[
                                            { direction: 'desc', label: 'Newest First' },
                                            { direction: 'asc', label: 'Oldest First' }
                                        ]}
                                    />
                                </th>
                                <th className="px-3 py-2.5">Description</th>
                                <th className="w-[165px] px-3 py-2.5">
                                    <SortableColumnHeader
                                        label="Follow-up"
                                        sortKey="follow_up_date"
                                        sortConfig={sortConfig}
                                        onSortChange={handleSortChange}
                                        defaultSort={{ key: 'interaction_date', direction: 'desc' }}
                                        menuWidth={232}
                                        options={[
                                            { direction: 'upcoming', label: 'Latest Upcoming Follow-up', icon: CalendarClock },
                                            { direction: 'passed', label: 'Recently Passed Follow-up', icon: History },
                                            { direction: 'asc', label: 'Soonest First' },
                                            { direction: 'desc', label: 'Latest First' }
                                        ]}
                                    />
                                </th>
                                <th className="w-[135px] px-3 py-2.5">
                                    <SortableColumnHeader
                                        label="By"
                                        sortKey="interacted_by_name"
                                        sortConfig={sortConfig}
                                        onSortChange={handleSortChange}
                                        defaultSort={{ key: 'interaction_date', direction: 'desc' }}
                                    />
                                </th>
                                {canWriteAny && <th className="w-[92px] px-3 py-2.5 text-center">Actions</th>}
                            </tr>
                        </thead>

                        <tbody className="divide-y divide-gray-100 dark:divide-white/5">
                            {isLoading ? (
                                Array.from({ length: Math.min(pageSize, 12) }).map((_, skIdx) => {
                                    const shimmerCls = 'animate-pulse rounded bg-gray-200 dark:bg-white/[0.06]';
                                    return (
                                        <tr key={`skeleton-${skIdx}`} aria-hidden="true">
                                            {bulkActionMode && (
                                                <td className="px-3 py-2.5 text-center">
                                                    <div className={`h-3.5 w-3.5 mx-auto ${shimmerCls}`} />
                                                </td>
                                            )}
                                            <td className="px-3 py-2.5 text-center">
                                                <div className={`h-3 w-6 mx-auto ${shimmerCls}`} />
                                            </td>
                                            <td className="px-3 py-2.5">
                                                <div className={`h-3.5 w-3/4 ${shimmerCls}`} />
                                                <div className={`h-2.5 w-1/3 mt-1.5 ${shimmerCls}`} />
                                            </td>
                                            <td className="px-3 py-2.5">
                                                <div className={`h-3.5 w-16 ${shimmerCls}`} />
                                            </td>
                                            <td className="px-3 py-2.5">
                                                <div className={`h-3 w-20 ${shimmerCls}`} />
                                            </td>
                                            <td className="px-3 py-2.5">
                                                <div className={`h-3 w-4/5 ${shimmerCls}`} />
                                            </td>
                                            <td className="px-3 py-2.5">
                                                <div className={`h-5 w-20 rounded ${shimmerCls}`} />
                                            </td>
                                            <td className="px-3 py-2.5">
                                                <div className={`h-3 w-20 ${shimmerCls}`} />
                                            </td>
                                            {canWriteAny && (
                                                <td className="px-3 py-2.5 text-center">
                                                    <div className="inline-flex items-center justify-center gap-1">
                                                        <div className={`h-6 w-6 rounded-lg ${shimmerCls}`} />
                                                        <div className={`h-6 w-6 rounded-lg ${shimmerCls}`} />
                                                    </div>
                                                </td>
                                            )}
                                        </tr>
                                    );
                                })
                            ) : (
                                interactions.map((item, idx) => {
                                    const isExpanded = expandedId === item.id;
                                    const isSelected = selectedIds.has(item.id);
                                    const followUp = getFollowUpStatus(item.follow_up_date);
                                    const colSpan = 7 + (bulkActionMode ? 1 : 0) + (canWriteAny ? 1 : 0);
                                    const serialNumber = startIndex + idx + 1;
                                    const rowIsVendor = isVendorCategory(item.contact_category);
                                    const canWriteRow = rowIsVendor ? canWriteVendors : canWriteClients;

                                    return (
                                        <React.Fragment key={item.id}>
                                            <tr
                                                onClick={() => {
                                                    if (bulkActionMode) {
                                                        toggleSelectRow(item.id);
                                                    } else if (item.remarks) {
                                                        setExpandedId(isExpanded ? null : item.id);
                                                    }
                                                }}
                                                className={`transition-colors ${isSelected && bulkActionMode
                                                    ? 'bg-blue-50/60 dark:bg-blue-900/15 cursor-pointer'
                                                    : item.remarks || bulkActionMode
                                                        ? 'hover:bg-gray-50/70 dark:hover:bg-white/[0.02] cursor-pointer'
                                                        : 'hover:bg-gray-50/70 dark:hover:bg-white/[0.02]'
                                                    }`}
                                                title={
                                                    bulkActionMode
                                                        ? 'Click to select'
                                                        : item.remarks
                                                            ? isExpanded
                                                                ? 'Click to collapse'
                                                                : 'Click to view full description'
                                                            : ''
                                                }
                                            >
                                                {bulkActionMode && (
                                                    <td
                                                        className="px-3 py-2.5 text-center"
                                                        onClick={(e) => e.stopPropagation()}
                                                    >
                                                        <input
                                                            type="checkbox"
                                                            checked={isSelected}
                                                            onChange={() => toggleSelectRow(item.id)}
                                                            className="rounded border-gray-300 dark:border-white/20 cursor-pointer"
                                                            aria-label={`Select interaction ${item.id}`}
                                                        />
                                                    </td>
                                                )}

                                                {/* S.No. */}
                                                <td className="px-3 py-2.5 text-center tabular-nums text-gray-400 dark:text-gray-500 font-medium">
                                                    {serialNumber}
                                                </td>

                                                {/* Client / Vendor Name */}
                                                <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                                                    <div className="min-w-0">
                                                        <div className="flex items-center gap-1.5 min-w-0">
                                                            {item.contact_id ? (
                                                                <button
                                                                    type="button"
                                                                    onClick={() =>
                                                                        navigate(
                                                                            `/vendor-client-list?tab=${rowIsVendor ? 'vendor' : 'client'}&detail=${item.contact_id}`
                                                                        )
                                                                    }
                                                                    className="font-semibold text-gray-900 dark:text-white hover:text-blue-600 dark:hover:text-blue-400 hover:underline leading-tight truncate text-left cursor-pointer transition-colors"
                                                                    title={`View details for ${item.contact_name || ''}`}
                                                                >
                                                                    {item.contact_name || '—'}
                                                                </button>
                                                            ) : (
                                                                <p
                                                                    className="font-semibold text-gray-900 dark:text-white leading-tight truncate"
                                                                    title={item.contact_name || ''}
                                                                >
                                                                    {item.contact_name || '—'}
                                                                </p>
                                                            )}
                                                            {item.status === 'archived' && (
                                                                <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-500/20 shrink-0">
                                                                    Archived
                                                                </span>
                                                            )}
                                                        </div>
                                                        <p className="text-[10px] text-gray-400 dark:text-gray-500 leading-tight mt-0.5 truncate">
                                                            {rowIsVendor ? item.contact_category || 'Vendor' : 'Client'}
                                                        </p>
                                                    </div>
                                                </td>

                                                {/* Type */}
                                                <td className="px-3 py-2.5 whitespace-nowrap">
                                                    <span className="font-semibold text-gray-900 dark:text-gray-100">
                                                        {item.type}
                                                    </span>
                                                </td>

                                                {/* Date */}
                                                <td className="px-3 py-2.5 whitespace-nowrap text-gray-500 dark:text-gray-400">
                                                    {item.interaction_date
                                                        ? new Date(item.interaction_date).toLocaleDateString('en-GB', {
                                                            day: '2-digit',
                                                            month: 'short',
                                                            year: 'numeric'
                                                        })
                                                        : '—'}
                                                </td>

                                                {/* Description */}
                                                <td className="px-3 py-2.5 text-gray-700 dark:text-gray-300 truncate" title={item.remarks || ''}>
                                                    {item.remarks || <span className="text-gray-400 italic">No description</span>}
                                                </td>

                                                {/* Follow-up (clickable to open Log Follow-up popup) */}
                                                <td className="px-3 py-2.5 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                                                    {followUp ? (
                                                        <button
                                                            type="button"
                                                            onClick={(e) => openFollowUpModal(e, item)}
                                                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold border cursor-pointer hover:opacity-85 transition ${followUp.color}`}
                                                            title={`${followUp.label} — Click to log follow-up`}
                                                        >
                                                            <Clock size={10} className="shrink-0" />
                                                            <span>
                                                                {new Date(item.follow_up_date).toLocaleDateString('en-GB', {
                                                                    day: '2-digit',
                                                                    month: 'short'
                                                                })}
                                                            </span>
                                                        </button>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            onClick={(e) => openFollowUpModal(e, item)}
                                                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/10 cursor-pointer transition"
                                                            title="Click to log follow-up"
                                                        >
                                                            <CalendarClock size={11} />
                                                            <span>Log follow-up</span>
                                                        </button>
                                                    )}
                                                </td>

                                                {/* By */}
                                                <td
                                                    className="px-3 py-2.5 whitespace-nowrap text-gray-500 dark:text-gray-400 truncate"
                                                    title={item.interacted_by_name || 'System'}
                                                >
                                                    {item.interacted_by_name || 'System'}
                                                </td>

                                                {/* Actions (Archive / Restore & Delete) */}
                                                {canWriteAny && (
                                                    <td className="px-3 py-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                                                        <div className="inline-flex items-center justify-center gap-1">
                                                            {canWriteRow ? (
                                                                [item.status === 'archived' ? 'restore' : 'archive', 'delete'].map((type) => {
                                                                    const { label, Icon, hoverCls } = INTERACTION_ACTION_META[type];
                                                                    return (
                                                                        <button
                                                                            key={type}
                                                                            type="button"
                                                                            onClick={() => setPendingAction({ type, row: item })}
                                                                            className={`p-1.5 rounded-lg text-gray-500 dark:text-gray-400 transition cursor-pointer ${hoverCls}`}
                                                                            title={label}
                                                                            aria-label={`${label} interaction ${item.id}`}
                                                                        >
                                                                            <Icon size={14} />
                                                                        </button>
                                                                    );
                                                                })
                                                            ) : (
                                                                <span className="text-gray-300 dark:text-gray-700">—</span>
                                                            )}
                                                        </div>
                                                    </td>
                                                )}
                                            </tr>

                                            {isExpanded && item.remarks && (
                                                <tr className="bg-blue-50/25 dark:bg-blue-500/[0.03]">
                                                    <td colSpan={colSpan} className="py-2.5 px-4 text-xs border-b border-gray-100 dark:border-white/5">
                                                        <div className="flex items-start justify-between gap-3">
                                                            <div className="space-y-1 min-w-0 flex-1">
                                                                <div className="flex items-center gap-2">
                                                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                                                                        Full Description / Remarks
                                                                    </span>
                                                                    {item.follow_up_date && (
                                                                        <span
                                                                            className={`text-[10px] font-semibold ${followUp?.type === 'passed'
                                                                                ? 'text-rose-600 dark:text-rose-400'
                                                                                : followUp?.type === 'urgent'
                                                                                    ? 'text-amber-600 dark:text-amber-400'
                                                                                    : 'text-emerald-600 dark:text-emerald-400'
                                                                                }`}
                                                                        >
                                                                            • Follow-up:{' '}
                                                                            {new Date(item.follow_up_date).toLocaleDateString()} (
                                                                            {followUp?.label})
                                                                        </span>
                                                                    )}
                                                                </div>
                                                                <p className="text-xs text-gray-800 dark:text-gray-200 whitespace-pre-wrap leading-relaxed">
                                                                    {item.remarks}
                                                                </p>
                                                            </div>
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    setExpandedId(null);
                                                                }}
                                                                className="text-xs text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 cursor-pointer p-0.5"
                                                            >
                                                                ✕
                                                            </button>
                                                        </div>
                                                    </td>
                                                </tr>
                                            )}
                                        </React.Fragment>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                )}
            </div>

            {/* Footer Pagination & Status Bar */}
            <div className="px-4 py-2 border-t border-gray-200 dark:border-white/10 bg-gray-50/60 dark:bg-white/[0.01] text-[11px] text-gray-500 dark:text-gray-400 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-3">
                    <span>
                        {totalRecords === 0 || interactions.length === 0 ? (
                            <>
                                Showing <strong className="text-gray-800 dark:text-gray-200">0</strong> of {totalRecords}{' '}
                                interactions
                            </>
                        ) : (
                            <>
                                Showing{' '}
                                <strong className="text-gray-800 dark:text-gray-200 tabular-nums">
                                    {startIndex + 1}–{startIndex + interactions.length}
                                </strong>{' '}
                                of <strong className="text-gray-800 dark:text-gray-200 tabular-nums">{totalRecords}</strong>{' '}
                                interactions
                            </>
                        )}
                    </span>

                    <div className="flex items-center gap-1.5">
                        <span className="text-gray-400">Rows:</span>
                        <select
                            value={pageSize}
                            onChange={(e) => handlePageSizeChange(Number(e.target.value))}
                            className="px-1.5 py-0.5 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-[#161b22] text-gray-700 dark:text-gray-200 text-[11px] font-semibold focus:outline-none focus:ring-1 focus:ring-blue-500 cursor-pointer"
                            aria-label="Logs per page"
                        >
                            {PAGE_SIZE_OPTIONS.map((size) => (
                                <option key={size} value={size}>
                                    {size}
                                </option>
                            ))}
                        </select>
                    </div>
                </div>

                <div className="flex items-center gap-2">
                    <span className="hidden md:inline text-gray-400 mr-2">
                        Click Follow-up to log a follow-up • Click row to expand remarks
                    </span>

                    <div className="inline-flex items-center gap-1">
                        <button
                            type="button"
                            onClick={() => handlePageChange(safePage - 1)}
                            disabled={safePage <= 1}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-gray-200 dark:border-white/10 bg-white dark:bg-[#161b22] text-gray-700 dark:text-gray-200 font-semibold hover:bg-gray-100 dark:hover:bg-white/5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition"
                        >
                            <ChevronLeft size={12} />
                            <span>Prev</span>
                        </button>

                        <span className="px-2 tabular-nums font-semibold text-gray-700 dark:text-gray-200">
                            Page {safePage} / {totalPages}
                        </span>

                        <button
                            type="button"
                            onClick={() => handlePageChange(safePage + 1)}
                            disabled={safePage >= totalPages}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-gray-200 dark:border-white/10 bg-white dark:bg-[#161b22] text-gray-700 dark:text-gray-200 font-semibold hover:bg-gray-100 dark:hover:bg-white/5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition"
                        >
                            <span>Next</span>
                            <ChevronRight size={12} />
                        </button>
                    </div>
                </div>
            </div>

            {/* Log Interaction / Log Follow-up Popup Modal */}
            {logModal.isOpen && (
                <div className="fixed inset-0 z-[5000] flex items-center justify-center p-4">
                    <div
                        className="fixed inset-0 bg-black/60 backdrop-blur-xs cursor-pointer"
                        onClick={() => !isSubmitting && setLogModal({ isOpen: false, mode: 'new', sourceInteraction: null })}
                    />

                    <div className="relative w-full max-w-md bg-white dark:bg-[#161b22] border border-gray-200 dark:border-white/10 rounded-2xl shadow-2xl p-5 z-10 space-y-4">
                        <div className="flex items-start justify-between gap-3">
                            <div>
                                <h3 className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-2">
                                    <CalendarClock size={16} className="text-blue-500" />
                                    <span>
                                        {logModal.mode === 'followup' ? 'Log Follow-up' : 'Log Interaction'}
                                    </span>
                                </h3>
                                {logModal.mode === 'followup' && logModal.sourceInteraction && (
                                    <p className="text-xs text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 border border-blue-200/70 dark:border-blue-500/20 rounded-lg px-3 py-2 mt-2">
                                        Do you want to log a follow-up for{' '}
                                        <strong>{logModal.sourceInteraction.contact_name}</strong>
                                        {logModal.sourceInteraction.follow_up_date
                                            ? ` (scheduled ${new Date(
                                                logModal.sourceInteraction.follow_up_date
                                            ).toLocaleDateString('en-GB', {
                                                day: '2-digit',
                                                month: 'short',
                                                year: 'numeric'
                                            })})`
                                            : ''}
                                        ?
                                    </p>
                                )}
                            </div>
                            <button
                                type="button"
                                onClick={() => setLogModal({ isOpen: false, mode: 'new', sourceInteraction: null })}
                                className="p-1 text-gray-400 hover:text-gray-700 dark:hover:text-white rounded-lg cursor-pointer"
                            >
                                <X size={16} />
                            </button>
                        </div>

                        <form onSubmit={handleSubmitLog} className="space-y-3">
                            {logModal.mode === 'new' && (
                                <div className="space-y-2.5">
                                    {showCategorySwitch && (
                                        <div>
                                            <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1">
                                                CATEGORY
                                            </label>
                                            <div className="inline-flex items-center bg-gray-100 dark:bg-white/5 p-0.5 rounded-lg border border-gray-200 dark:border-white/10 text-xs font-semibold">
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setLogPartyType('client');
                                                        const first = [...clientParties].sort((a, b) =>
                                                            String(a.name || '').localeCompare(String(b.name || ''))
                                                        )[0];
                                                        setLogForm((p) => ({
                                                            ...p,
                                                            contact_id: first ? String(first.id) : '',
                                                            cp_id: ''
                                                        }));
                                                    }}
                                                    className={`px-3 py-1 rounded-md transition cursor-pointer ${logPartyType === 'client'
                                                        ? 'bg-white dark:bg-[#161b22] text-blue-600 dark:text-blue-400 shadow-xs font-bold'
                                                        : 'text-gray-600 dark:text-gray-400'
                                                        }`}
                                                >
                                                    Client
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setLogPartyType('vendor');
                                                        const first = [...vendorParties].sort((a, b) =>
                                                            String(a.name || '').localeCompare(String(b.name || ''))
                                                        )[0];
                                                        setLogForm((p) => ({
                                                            ...p,
                                                            contact_id: first ? String(first.id) : '',
                                                            cp_id: ''
                                                        }));
                                                    }}
                                                    className={`px-3 py-1 rounded-md transition cursor-pointer ${logPartyType === 'vendor'
                                                        ? 'bg-white dark:bg-[#161b22] text-blue-600 dark:text-blue-400 shadow-xs font-bold'
                                                        : 'text-gray-600 dark:text-gray-400'
                                                        }`}
                                                >
                                                    Vendor
                                                </button>
                                            </div>
                                        </div>
                                    )}

                                    {isLockedToParty ? (
                                        <div>
                                            <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1">
                                                {lockedPartyType === 'vendor' ? 'VENDOR' : 'CLIENT'}
                                            </label>
                                            <div className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/5 text-xs font-semibold text-gray-800 dark:text-gray-200">
                                                {partyFilter?.name}
                                            </div>
                                        </div>
                                    ) : (
                                        <CustomSelect
                                            label={logPartyType === 'vendor' ? 'VENDOR' : 'CLIENT'}
                                            options={partyOptions}
                                            value={logForm.contact_id}
                                            placeholder={`Select ${logPartyType}...`}
                                            onChange={(e) => setLogForm((p) => ({ ...p, contact_id: e.target.value, cp_id: '' }))}
                                        />
                                    )}
                                </div>
                            )}

                            <div>
                                <CustomSelect
                                    label="CONTACT PERSON"
                                    options={contactPersonOptions}
                                    value={logForm.cp_id}
                                    disabled={loadingLogContacts || contactPersonOptions.length === 0}
                                    placeholder={
                                        loadingLogContacts
                                            ? 'Loading contact persons...'
                                            : contactPersonOptions.length === 0
                                                ? 'No contact persons available'
                                                : 'Select contact person...'
                                    }
                                    onChange={(e) => setLogForm((p) => ({ ...p, cp_id: e.target.value }))}
                                />
                                {logForm.contact_id && !loadingLogContacts && contactPersonOptions.length === 0 && (
                                    <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1">
                                        Add at least one contact person to this {lockedPartyType} before logging an interaction.
                                    </p>
                                )}
                            </div>

                            <div className="grid grid-cols-2 gap-2.5">
                                <CustomSelect
                                    label="TYPE"
                                    options={TYPE_OPTIONS}
                                    value={logForm.type}
                                    onChange={(e) => setLogForm((p) => ({ ...p, type: e.target.value }))}
                                />
                                <CustomDatePicker
                                    label="DATE"
                                    value={logForm.interaction_date}
                                    onChange={(e) => setLogForm((p) => ({ ...p, interaction_date: e.target.value }))}
                                />
                            </div>

                            <CustomDatePicker
                                label="FOLLOW UP DATE"
                                value={logForm.follow_up_date}
                                onChange={(e) => setLogForm((p) => ({ ...p, follow_up_date: e.target.value }))}
                            />

                            <div>
                                <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1">
                                    REMARKS
                                </label>
                                <textarea
                                    className="w-full bg-white dark:bg-[#0d1117] border border-gray-200 dark:border-white/10 rounded-lg p-2.5 text-xs text-gray-900 dark:text-gray-100 focus:ring-1 focus:ring-blue-500 outline-none resize-none h-20"
                                    placeholder={
                                        logModal.mode === 'followup'
                                            ? 'Enter follow-up notes...'
                                            : 'Enter interaction remarks...'
                                    }
                                    value={logForm.remarks}
                                    onChange={(e) => setLogForm((p) => ({ ...p, remarks: e.target.value }))}
                                />
                            </div>

                            <div className="flex justify-end gap-2 pt-1">
                                <button
                                    type="button"
                                    onClick={() => setLogModal({ isOpen: false, mode: 'new', sourceInteraction: null })}
                                    className="px-3 py-1.5 text-xs text-gray-500 hover:bg-gray-100 dark:hover:bg-white/5 rounded-lg cursor-pointer"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    disabled={isSubmitting || loadingLogContacts || !logForm.cp_id}
                                    className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold disabled:opacity-50 cursor-pointer"
                                >
                                    {isSubmitting
                                        ? 'Saving...'
                                        : logModal.mode === 'followup'
                                            ? 'Save Follow-up'
                                            : 'Save Log'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Single / Bulk Action Confirmation */}
            <ConfirmModal
                isOpen={Boolean(pendingAction)}
                onClose={() => {
                    if (!isProcessingAction) setPendingAction(null);
                }}
                onConfirm={handleConfirmAction}
                title={
                    pendingAction?.row
                        ? `${activeActionMeta.label} Interaction${pendingAction.row.contact_name ? ` for "${pendingAction.row.contact_name}"` : ''}?`
                        : `${activeActionMeta.label} ${selectedIds.size} Selected Interaction${selectedIds.size === 1 ? '' : 's'}?`
                }
                message={
                    pendingAction?.row
                        ? activeActionMeta.singleMsg
                        : activeActionMeta.bulkMsg(selectedIds.size)
                }
                confirmText={
                    pendingAction?.row
                        ? activeActionMeta.label
                        : `${activeActionMeta.label} (${selectedIds.size})`
                }
                variant={activeActionMeta.variant}
                isLoading={isProcessingAction}
            />
        </div>
    );
};

export default InteractionsPage;
