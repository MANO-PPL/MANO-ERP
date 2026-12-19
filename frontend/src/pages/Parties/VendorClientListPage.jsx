import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import {
    Search,
    Plus,
    X,
    ArrowUpDown,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    UploadCloud,
    FileSpreadsheet,
    FileText,
    Download,
    Archive,
    RotateCcw,
    Trash2,
    Eye,
    RefreshCw,
    Clock,
    History,
    MessagesSquare
} from 'lucide-react';
import { toast } from 'react-toastify';
import api from '../../services/api';
import partyApi, { createPartyApi } from '../../services/partyApi';
import { useAuth } from '../../context/AuthContext';
import { useBreadcrumbs } from '../../context/BreadcrumbContext';
import { buildPartiesCrumb, buildPartyTypeCrumb } from '../../config/breadcrumbRoutes';
import AccessRestricted from '../Auth/AccessRestricted';
import FilterPopover, { buildPartyFilterProps } from '../../components/FilterPopover';
import ConfirmModal from '../../components/ConfirmModal';
import { ExcelImportModal } from '../../components/ExcelGrid/ExcelImportModal';
import {
    exportToExcelFile,
    exportToCSVFile,
    downloadExcelTemplate
} from '../../components/ExcelGrid/excelUtils';
import PartyViewToggle from '../../components/PartyViewToggle';
import CustomTable from '../../components/CustomTable';
import SortableColumnHeader from '../../components/SortableColumnHeader';
import PartyFullDetailPage from './PartyFullDetailPage';
import PartyFormPage from './PartyFormPage';

const clientApi = createPartyApi('client');
const vendorApi = createPartyApi('vendor');

const VENDOR_CATEGORIES = ['Consultant', 'Contractor', 'Supplier', 'Manufacturer', 'Other'];
const PAGE_SIZE_OPTIONS = [25, 50, 100, 200];
const MAX_PAGE_CACHE = 20;

// Session-scoped bounded page cache (Map<cacheKey, { rows, total }>)
const partyPageCache = new Map();

const getCachedPartyPage = (key) => {
    if (!partyPageCache.has(key)) return null;
    const entry = partyPageCache.get(key);
    partyPageCache.delete(key);
    partyPageCache.set(key, entry);
    return entry;
};

const setCachedPartyPage = (key, value) => {
    if (partyPageCache.has(key)) partyPageCache.delete(key);
    partyPageCache.set(key, value);
    while (partyPageCache.size > MAX_PAGE_CACHE) {
        const oldestKey = partyPageCache.keys().next().value;
        partyPageCache.delete(oldestKey);
    }
};

const clearPartyPageCache = () => {
    partyPageCache.clear();
};

const createDefaultPartyFilters = (targetMode) =>
    targetMode === 'vendor'
        ? { categories: [], jobs: [], locations: '', names: '', contacts: '' }
        : { jobs: [], sectors: [], locations: '', names: '', contacts: '' };

const DEFAULT_PARTY_SORT = { key: 'name', direction: 'asc' };

const COMPANY_NAME_SORT_OPTIONS = [
    { direction: 'asc', label: 'Sort A → Z' },
    { direction: 'desc', label: 'Sort Z → A' }
];

const CREATED_AT_SORT_OPTIONS = [
    { direction: 'desc', label: 'Newest first' },
    { direction: 'asc', label: 'Oldest first' }
];

const INTERACTION_SORT_OPTIONS = [
    { direction: 'desc', label: 'Most interactions' },
    { direction: 'asc', label: 'Least interactions' },
    { direction: 'latest_added', label: 'Most recent', icon: Clock },
    { direction: 'first_added', label: 'Least recent', icon: History }
];

const createDefaultPartyModeView = (targetMode, stored = null) => ({
    searchTerm: '',
    statusFilter: stored?.statusFilter || 'active',
    filters: stored?.filters || createDefaultPartyFilters(targetMode),
    sortConfig: { ...DEFAULT_PARTY_SORT },
    currentPage: 1,
    pageSize: 50
});

const VALID_STATUS_FILTERS = new Set(['active', 'archived', 'all']);

const readStoredJson = (key) => {
    try {
        const raw = window.localStorage.getItem(key);
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
};

const writeStoredJson = (key, value) => {
    try {
        window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
        // Ignore storage quota / private mode failures
    }
};

const normalizeStoredFilters = (targetMode, raw) => {
    const defaults = createDefaultPartyFilters(targetMode);
    const rawFilters = raw?.filters || {};
    const statusFilter = VALID_STATUS_FILTERS.has(raw?.statusFilter) ? raw.statusFilter : 'active';
    const classKey = targetMode === 'vendor' ? 'categories' : 'sectors';
    return {
        statusFilter,
        filters: {
            ...defaults,
            [classKey]: Array.isArray(rawFilters[classKey]) ? rawFilters[classKey] : [],
            jobs: Array.isArray(rawFilters.jobs) ? rawFilters.jobs : [],
            locations: typeof rawFilters.locations === 'string' ? rawFilters.locations : '',
            names: typeof rawFilters.names === 'string' ? rawFilters.names : '',
            contacts: typeof rawFilters.contacts === 'string' ? rawFilters.contacts : ''
        }
    };
};

const getFilterStorageKey = (scopeKey, targetMode) => `mano_party_filters_v1:${scopeKey}:${targetMode}`;
const getColumnStorageKey = (scopeKey, targetMode) => `mano_party_columns_v1:${scopeKey}:${targetMode}`;

const loadStoredPartyFilters = (scopeKey, targetMode) =>
    normalizeStoredFilters(targetMode, readStoredJson(getFilterStorageKey(scopeKey, targetMode)));

const saveStoredPartyFilters = (scopeKey, targetMode, statusFilter, filters) => {
    writeStoredJson(getFilterStorageKey(scopeKey, targetMode), { statusFilter, filters });
};

const buildPartyQuerySignature = ({
    orgScope,
    mode,
    statusFilter,
    search,
    filters,
    pageSize,
    sortConfig
}) =>
    JSON.stringify({
        orgScope,
        mode,
        statusFilter,
        debouncedSearch: String(search || '').trim(),
        filters,
        pageSize,
        sortKey: sortConfig?.key || null,
        sortDir: sortConfig?.direction || null
    });

// Session-scoped view & metadata store surviving route transitions (Client <-> Vendor <-> Interactions)
const sessionPartyStore = {
    orgScope: null,
    lastMode: null,
    jobNatures: null,
    sectors: null,
    filterOptions: {},
    allParties: {},
    byMode: {
        client: createDefaultPartyModeView('client'),
        vendor: createDefaultPartyModeView('vendor')
    }
};

const ensurePartyStoreScope = (orgScope) => {
    if (sessionPartyStore.orgScope === orgScope) return;
    sessionPartyStore.orgScope = orgScope;
    sessionPartyStore.lastMode = null;
    sessionPartyStore.jobNatures = null;
    sessionPartyStore.sectors = null;
    sessionPartyStore.filterOptions = {};
    sessionPartyStore.allParties = {};
    sessionPartyStore.byMode = {
        client: createDefaultPartyModeView('client', loadStoredPartyFilters(orgScope, 'client')),
        vendor: createDefaultPartyModeView('vendor', loadStoredPartyFilters(orgScope, 'vendor'))
    };
    sessionVisibleColumnKeys.client = loadStoredVisibleColumns(orgScope, 'client');
    sessionVisibleColumnKeys.vendor = loadStoredVisibleColumns(orgScope, 'vendor');
    clearPartyPageCache();
};

const getPartyCellValue = (key, row, isVendor) => {
    switch (key) {
        case 'telephone_no':
            return row.telephone_no || row.contact_no || row.mobile || '';
        case 'location':
            return row.location || '';
        case 'sector_name':
        case 'category':
            return (isVendor ? row.category : row.sector_name) || '';
        case 'job_name':
            return row.job_name || row.job_nature || '';
        case 'designation':
            return row.designation || '';
        case 'email':
            return row.email || '';
        case 'website':
            return row.website || '';
        case 'address':
            return row.address || '';
        case 'reference':
            return row.reference || '';
        case 'remarks':
            return row.remarks || '';
        case 'created_at':
            return row.created_at
                ? new Date(row.created_at).toLocaleDateString('en-GB', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric'
                })
                : '';
        case 'interaction_count': {
            const count = Number(row.interaction_count) || 0;
            const last = row.last_interaction_date
                ? new Date(row.last_interaction_date).toLocaleDateString('en-GB', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric'
                })
                : '';
            return last ? `${count} · ${last}` : String(count);
        }
        default:
            return '';
    }
};

const PARTY_ACTION_META = {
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
        runSingle: (client, id) => client.archive(id, null),
        runBulk: (client, ids) => Promise.all(ids.map((id) => client.archive(id, null))),
        singleMsg: (e) => `Archiving hides this ${e} from the Active list. You can restore it anytime from Archived.`,
        bulkMsg: (n, p) => `Moves ${n} selected ${p} to the Archived list. You can restore them later.`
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
        runSingle: (client, id) => client.restore(id, null),
        runBulk: (client, ids) => Promise.all(ids.map((id) => client.restore(id, null))),
        singleMsg: (e) => `This will reactivate the ${e} and move it back to the Active list.`,
        bulkMsg: (n, p) => `Reactivates ${n} selected ${p} back into the Active list.`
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
        runSingle: (client, id) => client.remove(id, null),
        runBulk: (client, ids) => client.removeMany(ids, null),
        singleMsg: (e) => `This permanently deletes the ${e} if unused. Linked records should be archived instead.`,
        bulkMsg: (n, p) => `Are you sure you want to permanently delete ${n} selected ${p}? Linked records should be archived instead.`
    }
};

const PartyTableRow = React.memo(function PartyTableRow({
    row,
    serialNumber,
    isVendor,
    canWrite,
    bulkSelectionMode,
    isSelected,
    visibleColumns,
    showDesignationColumn,
    onToggleSelect,
    onViewDetail,
    onRowAction
}) {
    const handleRowClick = () => {
        if (bulkSelectionMode) {
            onToggleSelect(row.id);
            return;
        }
        if (window.getSelection?.()?.toString().trim()) return;
        onViewDetail(row);
    };

    return (
        <tr
            onClick={handleRowClick}
            className={`group transition-colors cursor-pointer ${isSelected && bulkSelectionMode
                ? 'bg-blue-50/60 dark:bg-blue-900/15'
                : 'hover:bg-gray-50/80 dark:hover:bg-white/[0.02]'
                }`}
        >
            {bulkSelectionMode && (
                <td className="px-3 py-2.5 text-center align-top" onClick={(e) => e.stopPropagation()}>
                    <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => onToggleSelect(row.id)}
                        className="rounded border-gray-300 dark:border-white/20 cursor-pointer mt-0.5"
                        aria-label={`Select ${row.name}`}
                    />
                </td>
            )}

            <td className="px-3 py-2.5 text-center align-top tabular-nums text-gray-400 dark:text-gray-500 font-medium">
                {serialNumber}
            </td>

            {visibleColumns.map((col) => {
                if (col.key === 'name') {
                    return (
                        <td
                            key={col.key}
                            className="px-3 py-2.5 align-top font-semibold text-gray-900 dark:text-white"
                        >
                            <div className="flex items-start gap-1.5 min-w-0 w-full overflow-hidden">
                                <span
                                    className="min-w-0 flex-1 whitespace-normal break-words [overflow-wrap:anywhere] leading-snug"
                                    title={row.name}
                                >
                                    {row.name}
                                </span>
                                {row.status === 'archived' && (
                                    <span className="px-1.5 py-0.5 mt-0.5 rounded text-[9px] font-bold uppercase bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-500/20 shrink-0">
                                        Archived
                                    </span>
                                )}
                            </div>
                        </td>
                    );
                }

                if (col.key === 'contact_person') {
                    return (
                        <td key={col.key} className="px-3 py-2.5 align-top">
                            <div className="min-w-0 w-full overflow-hidden">
                                {row.contact_person ? (
                                    <div className="min-w-0">
                                        <p
                                            className="font-medium text-gray-800 dark:text-gray-200 leading-snug whitespace-normal break-words [overflow-wrap:anywhere]"
                                            title={row.contact_person}
                                        >
                                            {row.contact_person}
                                        </p>
                                        {!showDesignationColumn && row.designation && (
                                            <p
                                                className="text-[11px] text-gray-500 dark:text-gray-400 leading-snug mt-0.5 whitespace-normal break-words [overflow-wrap:anywhere]"
                                                title={row.designation}
                                            >
                                                {row.designation}
                                            </p>
                                        )}
                                    </div>
                                ) : (
                                    <span className="text-gray-400">—</span>
                                )}
                            </div>
                        </td>
                    );
                }

                if (col.key === 'interaction_count') {
                    const count = Number(row.interaction_count) || 0;
                    const formattedDate = row.last_interaction_date
                        ? new Date(row.last_interaction_date).toLocaleDateString('en-GB', {
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric'
                        })
                        : '';
                    return (
                        <td
                            key={col.key}
                            className="px-3 py-2.5 align-top text-gray-700 dark:text-gray-300"
                            title={formattedDate ? `${count} · ${formattedDate}` : String(count)}
                        >
                            <div className="flex items-center gap-1.5 whitespace-nowrap">
                                <span className="inline-flex items-center gap-1 rounded-md border border-gray-200 bg-gray-50 px-1.5 py-0.5 text-[11px] font-semibold text-gray-700 dark:border-white/10 dark:bg-white/5 dark:text-gray-200">
                                    <MessagesSquare size={11} />{count}
                                </span>
                                {formattedDate && (
                                    <span className="text-[11px] text-gray-400 dark:text-gray-500">{formattedDate}</span>
                                )}
                            </div>
                        </td>
                    );
                }

                const cellValue = getPartyCellValue(col.key, row, isVendor);
                return (
                    <td
                        key={col.key}
                        className="px-3 py-2.5 align-top text-gray-700 dark:text-gray-300"
                        title={cellValue}
                    >
                        <div className="min-w-0 w-full overflow-hidden whitespace-normal break-words [overflow-wrap:anywhere] leading-snug">
                            {cellValue || <span className="text-gray-400">—</span>}
                        </div>
                    </td>
                );
            })}

            <td
                className={`sticky right-0 z-[1] px-3 py-2.5 text-center align-top transition-colors shadow-[-1px_0_0_0_rgba(229,231,235,0.9),-4px_0_8px_-4px_rgba(0,0,0,0.06)] dark:shadow-[-1px_0_0_0_rgba(255,255,255,0.08),-4px_0_8px_-4px_rgba(0,0,0,0.35)] ${isSelected && bulkSelectionMode
                    ? 'bg-blue-50 dark:bg-[#121e33]'
                    : 'bg-white dark:bg-[#0d1117] group-hover:bg-gray-50 dark:group-hover:bg-[#131820]'
                    }`}
                onClick={(e) => e.stopPropagation()}
            >
                <div className="inline-flex items-center justify-center gap-1">
                    <button
                        type="button"
                        onClick={() => onViewDetail(row)}
                        className="p-1.5 rounded-lg text-gray-500 hover:text-blue-600 hover:bg-blue-50 dark:text-gray-400 dark:hover:text-blue-400 dark:hover:bg-blue-500/10 transition cursor-pointer"
                        title="View Full Details"
                        aria-label={`View full details for ${row.name}`}
                    >
                        <Eye size={14} />
                    </button>

                    {canWrite &&
                        [row.status === 'archived' ? 'restore' : 'archive', 'delete'].map((type) => {
                            const { label, Icon, hoverCls } = PARTY_ACTION_META[type];
                            return (
                                <button
                                    key={type}
                                    type="button"
                                    onClick={() => onRowAction(row, type)}
                                    className={`p-1.5 rounded-lg text-gray-500 dark:text-gray-400 transition cursor-pointer ${hoverCls}`}
                                    title={label}
                                    aria-label={`${label} ${row.name}`}
                                >
                                    <Icon size={14} />
                                </button>
                            );
                        })}
                </div>
            </td>
        </tr>
    );
});

const CLIENT_COLUMNS = [
    { key: 'name', label: 'Company Name', required: true },
    { key: 'sector_name', label: 'Sector' },
    { key: 'job_name', label: 'Nature of Job' },
    { key: 'contact_person', label: 'Primary Contact' },
    { key: 'designation', label: 'Designation' },
    { key: 'telephone_no', label: 'Phone' },
    { key: 'email', label: 'Email' },
    { key: 'website', label: 'Website' },
    { key: 'location', label: 'Location' },
    { key: 'address', label: 'Address' },
    { key: 'reference', label: 'Reference' },
    { key: 'remarks', label: 'Remarks' },
    { key: 'created_at', label: 'Created At', readOnly: true },
    { key: 'interaction_count', label: 'Interactions', readOnly: true }
];

const VENDOR_COLUMNS = [
    { key: 'name', label: 'Company Name', required: true },
    { key: 'category', label: 'Category' },
    { key: 'job_name', label: 'Nature of Job' },
    { key: 'contact_person', label: 'Primary Contact' },
    { key: 'designation', label: 'Designation' },
    { key: 'telephone_no', label: 'Phone' },
    { key: 'email', label: 'Email' },
    { key: 'website', label: 'Website' },
    { key: 'location', label: 'Location' },
    { key: 'address', label: 'Address' },
    { key: 'reference', label: 'Reference' },
    { key: 'remarks', label: 'Remarks' },
    { key: 'created_at', label: 'Created At', readOnly: true },
    { key: 'interaction_count', label: 'Interactions', readOnly: true }
];

const COLUMN_DISPLAY_META = {
    name: { sortKey: 'name', width: 320, minWidth: 260, maxWidth: 420, skeletonWidth: 'w-3/4' },
    contact_person: { width: 260, minWidth: 220, maxWidth: 340, skeletonWidth: 'w-2/3' },
    telephone_no: { width: 120, minWidth: 105, maxWidth: 170, skeletonWidth: 'w-20' },
    location: { sortKey: 'location', width: 125, minWidth: 105, maxWidth: 185, skeletonWidth: 'w-20' },
    sector_name: { sortKey: 'sector_category', width: 130, minWidth: 110, maxWidth: 195, skeletonWidth: 'w-24' },
    category: { sortKey: 'sector_category', width: 130, minWidth: 110, maxWidth: 195, skeletonWidth: 'w-24' },
    job_name: { sortKey: 'job_name', width: 145, minWidth: 120, maxWidth: 215, skeletonWidth: 'w-28' },
    interaction_count: { sortKey: 'interaction_count', width: 140, minWidth: 118, maxWidth: 190, skeletonWidth: 'w-16' },
    designation: { sortKey: 'designation', width: 135, minWidth: 115, maxWidth: 205, skeletonWidth: 'w-24' },
    email: { width: 165, minWidth: 140, maxWidth: 235, skeletonWidth: 'w-32' },
    website: { width: 155, minWidth: 130, maxWidth: 225, skeletonWidth: 'w-28' },
    address: { width: 185, minWidth: 150, maxWidth: 260, skeletonWidth: 'w-36' },
    reference: { sortKey: 'reference', width: 135, minWidth: 115, maxWidth: 205, skeletonWidth: 'w-24' },
    remarks: { width: 165, minWidth: 140, maxWidth: 245, skeletonWidth: 'w-32' },
    created_at: { sortKey: 'created_at', width: 120, minWidth: 108, maxWidth: 165, skeletonWidth: 'w-20' }
};

let textMeasureCtx = null;
const getTextMeasureCtx = () => {
    if (textMeasureCtx) return textMeasureCtx;
    if (typeof document !== 'undefined') {
        const canvas = document.createElement('canvas');
        textMeasureCtx = canvas.getContext('2d');
    }
    return textMeasureCtx;
};

const measureTextPx = (text, font) => {
    const str = String(text || '');
    if (!str) return 0;
    const ctx = getTextMeasureCtx();
    if (!ctx) return str.length * 7.2;
    ctx.font = font;
    return ctx.measureText(str).width;
};

const computePartyColumnWidths = (visibleColumns, rows, isVendor, showDesignationColumn) => {
    const widths = {};
    if (!visibleColumns.length) return widths;

    if (!rows || rows.length === 0) {
        visibleColumns.forEach((col) => {
            widths[col.key] = col.width || 160;
        });
        return widths;
    }

    const headerFont = '700 11px Inter, system-ui, sans-serif';
    const nameFont = '600 12px Inter, system-ui, sans-serif';
    const contactFont = '500 12px Inter, system-ui, sans-serif';
    const subFont = '400 11px Inter, system-ui, sans-serif';
    const bodyFont = '400 12px Inter, system-ui, sans-serif';

    visibleColumns.forEach((col) => {
        // Account for cell padding (24px), letter-spacing, and sort button icon
        let maxContentWidth =
            Math.ceil(measureTextPx(String(col.label || '').toUpperCase(), headerFont) * 1.08) +
            28 +
            (col.sortKey ? 22 : 4);

        for (const row of rows) {
            if (col.key === 'name') {
                const nameW =
                    measureTextPx(row.name, nameFont) +
                    26 +
                    (row.status === 'archived' ? 68 : 0);
                if (nameW > maxContentWidth) maxContentWidth = nameW;
            } else if (col.key === 'contact_person') {
                const contactW = measureTextPx(row.contact_person, contactFont) + 26;
                const desigW =
                    !showDesignationColumn && row.designation
                        ? measureTextPx(row.designation, subFont) + 26
                        : 0;
                const combinedW = Math.max(contactW, desigW);
                if (combinedW > maxContentWidth) maxContentWidth = combinedW;
            } else {
                const rawVal = getPartyCellValue(col.key, row, isVendor);
                if (rawVal) {
                    const lines = String(rawVal).split('\n');
                    for (const line of lines) {
                        const cellW = measureTextPx(line, bodyFont) + 26;
                        if (cellW > maxContentWidth) maxContentWidth = cellW;
                    }
                }
            }
        }

        const minW = col.minWidth || 110;
        const maxW = col.maxWidth || 240;
        widths[col.key] = Math.min(maxW, Math.max(minW, Math.ceil(maxContentWidth)));
    });

    // Guarantee Company Name and Primary Contact remain wider than secondary columns
    const otherWidths = visibleColumns
        .filter((col) => col.key !== 'name' && col.key !== 'contact_person')
        .map((col) => widths[col.key] || 0);
    const maxOtherWidth = otherWidths.length > 0 ? Math.max(...otherWidths) : 0;

    if (widths.contact_person !== undefined) {
        widths.contact_person = Math.min(
            380,
            Math.max(widths.contact_person, maxOtherWidth > 0 ? maxOtherWidth + 28 : 0)
        );
    }
    if (widths.name !== undefined) {
        const contactFloor = widths.contact_person !== undefined ? widths.contact_person + 36 : 0;
        const otherFloor = maxOtherWidth > 0 ? maxOtherWidth + 64 : 0;
        widths.name = Math.min(460, Math.max(widths.name, contactFloor, otherFloor));
    }

    return widths;
};

const DISPLAY_COLUMN_ORDER = [
    'name',
    'contact_person',
    'telephone_no',
    'location',
    'sector_or_category',
    'job_name',
    'interaction_count',
    'designation',
    'email',
    'website',
    'address',
    'reference',
    'remarks',
    'created_at'
];

const getDefaultVisibleColumnKeys = (mode) => [
    'name',
    'contact_person',
    'telephone_no',
    'location',
    mode === 'vendor' ? 'category' : 'sector_name',
    'job_name',
    'interaction_count'
];

const getPartyColumnRegistry = (mode) => {
    const schema = mode === 'vendor' ? VENDOR_COLUMNS : CLIENT_COLUMNS;
    const byKey = new Map(schema.map((col) => [col.key, col]));
    return DISPLAY_COLUMN_ORDER.map((rawKey) => {
        const key = rawKey === 'sector_or_category' ? (mode === 'vendor' ? 'category' : 'sector_name') : rawKey;
        const base = byKey.get(key);
        const meta = COLUMN_DISPLAY_META[key] || {};
        return {
            ...base,
            ...meta,
            required: Boolean(base?.required)
        };
    });
};

const orderColumnKeysByRegistry = (keys, registry) => {
    const validSet = new Set(registry.map((col) => col.key));
    const ordered = [];
    const seen = new Set();
    if (validSet.has('name')) {
        ordered.push('name');
        seen.add('name');
    }
    (keys || []).forEach((k) => {
        if (validSet.has(k) && !seen.has(k)) {
            ordered.push(k);
            seen.add(k);
        }
    });
    return ordered;
};

// Persisted visible column keys per mode (hydrated from localStorage on scope init)
const sessionVisibleColumnKeys = {
    client: getDefaultVisibleColumnKeys('client'),
    vendor: getDefaultVisibleColumnKeys('vendor')
};

function loadStoredVisibleColumns(scopeKey, targetMode) {
    const saved = readStoredJson(getColumnStorageKey(scopeKey, targetMode));
    const registry = getPartyColumnRegistry(targetMode);
    if (!Array.isArray(saved) || saved.length === 0) {
        return getDefaultVisibleColumnKeys(targetMode);
    }
    const validSet = new Set(registry.map((col) => col.key));
    const validSaved = saved.filter((key) => validSet.has(key));
    if (validSaved.length === 0) {
        return getDefaultVisibleColumnKeys(targetMode);
    }
    return orderColumnKeysByRegistry(validSaved, registry);
}

const saveStoredVisibleColumns = (scopeKey, targetMode, keys) => {
    writeStoredJson(getColumnStorageKey(scopeKey, targetMode), keys);
};

/**
 * Prototype "Vendor & Client List" page replacing the Excel grid with a structured
 * table, toolbar actions, client/vendor toggle, row Logs & Audit dropdown, and side panel.
 */
const VendorClientListPage = () => {
    const location = useLocation();
    const [searchParams, setSearchParams] = useSearchParams();
    const { user, hasPermission } = useAuth();
    const orgScope = `${user?.org_id || 'org'}:${user?.id || 'user'}`;
    ensurePartyStoreScope(orgScope);

    const canReadClients = hasPermission('clients', 1);
    const canWriteClients = hasPermission('clients', 2);
    const canReadVendors = hasPermission('vendors', 1);
    const canWriteVendors = hasPermission('vendors', 2);

    const requestedTab = searchParams.get('tab');
    const rememberedMode = sessionPartyStore.lastMode;
    const initialMode =
        requestedTab === 'vendor' && canReadVendors
            ? 'vendor'
            : requestedTab === 'client' && canReadClients
                ? 'client'
                : rememberedMode === 'vendor' && canReadVendors
                    ? 'vendor'
                    : rememberedMode === 'client' && canReadClients
                        ? 'client'
                        : canReadClients
                            ? 'client'
                            : 'vendor';
    const initialSavedView = sessionPartyStore.byMode[initialMode] || createDefaultPartyModeView(initialMode);
    const initialCacheKey = `${buildPartyQuerySignature({
        orgScope,
        mode: initialMode,
        statusFilter: initialSavedView.statusFilter,
        search: initialSavedView.searchTerm,
        filters: initialSavedView.filters,
        pageSize: initialSavedView.pageSize,
        sortConfig: initialSavedView.sortConfig
    })}::page=${initialSavedView.currentPage}`;
    const initialCachedPage = getCachedPartyPage(initialCacheKey);

    const [mode, setMode] = useState(initialMode); // 'client' | 'vendor'
    const isVendor = mode === 'vendor';
    const activeApi = isVendor ? vendorApi : clientApi;
    const canWrite = isVendor ? canWriteVendors : canWriteClients;
    const entityLabel = isVendor ? 'Vendor' : 'Client';
    const entityPlural = isVendor ? 'Vendors' : 'Clients';

    const [records, setRecords] = useState(() => initialCachedPage?.rows || []);
    const [totalRecords, setTotalRecords] = useState(() => initialCachedPage?.total || 0);
    const totalRecordsRef = useRef(initialCachedPage?.total || 0);
    const [isLoading, setIsLoading] = useState(() => !initialCachedPage);
    const [allJobNatures, setAllJobNatures] = useState(() => sessionPartyStore.jobNatures || []);
    const [allSectors, setAllSectors] = useState(() => sessionPartyStore.sectors || []);

    const [searchTerm, setSearchTerm] = useState(() => initialSavedView.searchTerm);
    const [debouncedSearch, setDebouncedSearch] = useState(() => initialSavedView.searchTerm);
    const debouncedSearchRef = useRef(initialSavedView.searchTerm);
    const [statusFilter, setStatusFilter] = useState(() => initialSavedView.statusFilter);
    const [clientFilters, setClientFilters] = useState(() => sessionPartyStore.byMode.client.filters);
    const [vendorFilters, setVendorFilters] = useState(() => sessionPartyStore.byMode.vendor.filters);
    const [filterOptionCache, setFilterOptionCache] = useState(() => sessionPartyStore.filterOptions);
    const [isFilterOpen, setIsFilterOpen] = useState(false);
    const filterOptionSeqRef = useRef(0);
    const allPartyCacheRef = useRef(sessionPartyStore.allParties);
    const mutationEpochRef = useRef(0);
    const metadataLoadedRef = useRef(Boolean(sessionPartyStore.jobNatures && sessionPartyStore.sectors));
    const metadataPromiseRef = useRef(null);
    const fetchSeqRef = useRef(0);
    const [sortConfig, setSortConfig] = useState(() => initialSavedView.sortConfig); // key: 'name' | 'contact_person' | 'location' | 'sector_category' | 'job_name'
    const [isExportingAll, setIsExportingAll] = useState(false);
    const [bulkSelectionMode, setBulkSelectionMode] = useState(null); // null | 'archive' | 'restore' | 'delete'
    const [selectedIds, setSelectedIds] = useState(new Set());
    const [currentPage, setCurrentPage] = useState(() => initialSavedView.currentPage);
    const [pageSize, setPageSize] = useState(() => initialSavedView.pageSize);

    const columnRegistry = useMemo(() => getPartyColumnRegistry(mode), [mode]);
    const [visibleColumnKeys, setVisibleColumnKeys] = useState(() =>
        orderColumnKeysByRegistry(sessionVisibleColumnKeys[initialMode], getPartyColumnRegistry(initialMode))
    );
    useEffect(() => {
        setVisibleColumnKeys(orderColumnKeysByRegistry(sessionVisibleColumnKeys[mode], columnRegistry));
    }, [mode, columnRegistry]);

    const visibleColumns = useMemo(() => {
        const byKey = new Map(columnRegistry.map((col) => [col.key, col]));
        return visibleColumnKeys.map((key) => byKey.get(key)).filter(Boolean);
    }, [columnRegistry, visibleColumnKeys]);
    const columnOptions = useMemo(() => {
        const byKey = new Map(columnRegistry.map((col) => [col.key, col]));
        const visibleSet = new Set(visibleColumnKeys);
        const ordered = [
            ...visibleColumnKeys.map((k) => byKey.get(k)).filter(Boolean),
            ...columnRegistry.filter((col) => !visibleSet.has(col.key))
        ];
        return ordered.map(({ key, label, required }) => ({ key, label, required }));
    }, [columnRegistry, visibleColumnKeys]);
    const showDesignationColumn = useMemo(
        () => visibleColumns.some((col) => col.key === 'designation'),
        [visibleColumns]
    );
    const fixedUtilityWidth = (bulkSelectionMode ? 40 : 0) + 56 + 112;
    const columnWidthsByKey = useMemo(
        () => computePartyColumnWidths(visibleColumns, records, isVendor, showDesignationColumn),
        [visibleColumns, records, isVendor, showDesignationColumn]
    );
    const totalColumnWeight = useMemo(
        () => visibleColumns.reduce((sum, col) => sum + (columnWidthsByKey[col.key] || col.width || 160), 0),
        [visibleColumns, columnWidthsByKey]
    );
    const tableMinWidth = fixedUtilityWidth + totalColumnWeight;
    const totalTableColumns = (bulkSelectionMode ? 1 : 0) + 1 + visibleColumns.length + 1;

    // Full details page, add/edit form page & modals
    const detailIdParam = searchParams.get('detail');
    const detailSubtabParam = searchParams.get('subtab');
    const actionParam = searchParams.get('action'); // 'add' | 'edit' | null
    const isFormOpen = actionParam === 'add' || actionParam === 'edit';
    const editIdParam = searchParams.get('id');

    useBreadcrumbs(
        () => (isFormOpen || detailIdParam ? null : [buildPartiesCrumb(hasPermission), buildPartyTypeCrumb(mode)]),
        [isFormOpen, detailIdParam, mode, hasPermission]
    );
    const [fullDetailParty, setFullDetailParty] = useState(null);
    const [fullDetailLoading, setFullDetailLoading] = useState(false);

    const [editingParty, setEditingParty] = useState(null);
    const [editLoading, setEditLoading] = useState(false);
    const [returnToDetailId, setReturnToDetailId] = useState(null);
    const [pendingAction, setPendingAction] = useState(null); // { type: 'archive' | 'restore' | 'delete', row?: object }
    const [isConfirmLoading, setIsConfirmLoading] = useState(false);
    const [isImportModalOpen, setIsImportModalOpen] = useState(false);
    const [isImportExportOpen, setIsImportExportOpen] = useState(false);
    const importExportRef = useRef(null);

    useEffect(() => {
        const handleOutside = (e) => {
            if (importExportRef.current && !importExportRef.current.contains(e.target)) {
                setIsImportExportOpen(false);
            }
        };
        document.addEventListener('mousedown', handleOutside);
        return () => document.removeEventListener('mousedown', handleOutside);
    }, []);

    const fetchMetadata = useCallback(async (forceRefresh = false) => {
        if (!forceRefresh && metadataLoadedRef.current) return;
        if (!forceRefresh && metadataPromiseRef.current) return metadataPromiseRef.current;

        const promise = Promise.all([api.get('/admin/job-natures'), api.get('/admin/sectors')])
            .then(([jobRes, sectorRes]) => {
                if (jobRes.data?.success) {
                    const nextJobs = jobRes.data.job_natures || [];
                    sessionPartyStore.jobNatures = nextJobs;
                    setAllJobNatures(nextJobs);
                }
                if (sectorRes.data?.success) {
                    const nextSectors = sectorRes.data.sectors || [];
                    sessionPartyStore.sectors = nextSectors;
                    setAllSectors(nextSectors);
                }
                metadataLoadedRef.current = true;
            })
            .catch((err) => {
                console.error('Failed to fetch metadata:', err);
            })
            .finally(() => {
                metadataPromiseRef.current = null;
            });

        metadataPromiseRef.current = promise;
        return promise;
    }, []);

    const buildListParams = useCallback(
        (pageOverride = currentPage, limitOverride = pageSize) => {
            const params = {
                page: pageOverride,
                limit: limitOverride,
                status: statusFilter
            };
            const trimmedSearch = debouncedSearch.trim();
            if (trimmedSearch) params.search = trimmedSearch;

            const activeFilters = isVendor ? vendorFilters : clientFilters;
            if (isVendor && activeFilters.categories.length > 0) {
                params.categories = activeFilters.categories.join(',');
            }
            if (!isVendor && activeFilters.sectors.length > 0) {
                params.sectors = activeFilters.sectors.join(',');
            }
            if (activeFilters.jobs.length > 0) {
                params.jobs = activeFilters.jobs.join(',');
            }
            if (activeFilters.names) params.company = activeFilters.names;
            if (activeFilters.contacts) params.person = activeFilters.contacts;
            if (activeFilters.locations) params.location = activeFilters.locations;

            return params;
        },
        [currentPage, pageSize, statusFilter, debouncedSearch, isVendor, vendorFilters, clientFilters]
    );

    const querySignature = useMemo(
        () =>
            buildPartyQuerySignature({
                orgScope,
                mode,
                statusFilter,
                search: debouncedSearch,
                filters: isVendor ? vendorFilters : clientFilters,
                pageSize,
                sortConfig
            }),
        [orgScope, mode, statusFilter, debouncedSearch, isVendor, vendorFilters, clientFilters, pageSize, sortConfig]
    );
    const lastQuerySignatureRef = useRef(querySignature);

    useEffect(() => {
        sessionPartyStore.lastMode = mode;
        sessionPartyStore.byMode[mode] = {
            searchTerm,
            statusFilter,
            filters: isVendor ? vendorFilters : clientFilters,
            sortConfig,
            currentPage,
            pageSize
        };
    }, [mode, isVendor, searchTerm, statusFilter, vendorFilters, clientFilters, sortConfig, currentPage, pageSize]);

    const invalidateAllCaches = useCallback(() => {
        mutationEpochRef.current += 1;
        clearPartyPageCache();
        allPartyCacheRef.current = {};
        sessionPartyStore.allParties = {};
        sessionPartyStore.filterOptions = {};
        setFilterOptionCache({});
    }, []);

    const prefetchAdjacentPages = useCallback(
        (sig, pageNum, totalCount) => {
            const epoch = mutationEpochRef.current;
            const totalPagesCount = Math.max(1, Math.ceil(totalCount / pageSize));
            const candidates = [pageNum + 1, pageNum - 1].filter(
                (p) => p >= 1 && p <= totalPagesCount
            );
            candidates.forEach((adjPage) => {
                const adjKey = `${sig}::page=${adjPage}`;
                if (getCachedPartyPage(adjKey)) return;
                activeApi
                    .list(buildListParams(adjPage, pageSize))
                    .then((res) => {
                        if (mutationEpochRef.current !== epoch || lastQuerySignatureRef.current !== sig) return;
                        const list = res?.parties || res?.clients || res?.vendors || [];
                        const rows = Array.isArray(list) ? list : [];
                        const serverTotal = Number(res?.total ?? rows.length);
                        setCachedPartyPage(adjKey, { rows, total: serverTotal });
                    })
                    .catch(() => { });
            });
        },
        [activeApi, buildListParams, pageSize]
    );

    const fetchRecords = useCallback(
        async (forceRefresh = false) => {
            lastQuerySignatureRef.current = querySignature;

            const params = buildListParams();
            const sortActive = Boolean(
                sortConfig.key &&
                sortConfig.direction &&
                !(sortConfig.key === 'name' && sortConfig.direction === 'asc')
            );
            const cacheKey = `${querySignature}::page=${currentPage}`;

            if (!forceRefresh) {
                const cached = getCachedPartyPage(cacheKey);
                if (cached) {
                    fetchSeqRef.current += 1;
                    totalRecordsRef.current = cached.total;
                    setRecords(cached.rows);
                    setTotalRecords(cached.total);
                    setIsLoading(false);
                    if (!sortActive) {
                        prefetchAdjacentPages(querySignature, currentPage, cached.total);
                    }
                    return;
                }
            }

            const requestId = ++fetchSeqRef.current;
            setIsLoading(true);
            try {
                if (sortActive) {
                    const allParams = buildListParams(1, Math.max(totalRecordsRef.current, 50000));
                    const allKey = JSON.stringify({ mode, ...allParams });
                    let sourceRows;
                    let serverTotal;
                    if (!forceRefresh && allPartyCacheRef.current[allKey]) {
                        sourceRows = allPartyCacheRef.current[allKey].rows;
                        serverTotal = allPartyCacheRef.current[allKey].total;
                    } else {
                        const res = await activeApi.list(allParams);
                        if (requestId !== fetchSeqRef.current) return;
                        const list = res?.parties || res?.clients || res?.vendors || [];
                        sourceRows = Array.isArray(list) ? list : [];
                        serverTotal = Number(res?.total ?? sourceRows.length);
                        allPartyCacheRef.current[allKey] = { rows: sourceRows, total: serverTotal };
                        sessionPartyStore.allParties[allKey] = allPartyCacheRef.current[allKey];
                    }

                    const getSortVal = (row) => {
                        if (sortConfig.key === 'name') return String(row.name || '').trim().toLowerCase();
                        if (sortConfig.key === 'designation') return String(row.designation || '').trim().toLowerCase();
                        if (sortConfig.key === 'location') return String(row.location || '').trim().toLowerCase();
                        if (sortConfig.key === 'reference') return String(row.reference || '').trim().toLowerCase();
                        if (sortConfig.key === 'sector_category') {
                            return String((isVendor ? row.category : row.sector_name) || '').trim().toLowerCase();
                        }
                        if (sortConfig.key === 'job_name') {
                            return String(row.job_name || row.job_nature || '').trim().toLowerCase();
                        }
                        return '';
                    };

                    const sorted = [...sourceRows].sort((a, b) => {
                        if (sortConfig.key === 'interaction_count') {
                            const dir = sortConfig.direction;
                            const byCount = dir === 'desc' || dir === 'asc';
                            if (byCount) {
                                const aC = Number(a.interaction_count) || 0;
                                const bC = Number(b.interaction_count) || 0;
                                if (aC !== bC) return dir === 'desc' ? bC - aC : aC - bC;
                            } else {
                                const aT = a.last_interaction_date ? new Date(a.last_interaction_date).getTime() : 0;
                                const bT = b.last_interaction_date ? new Date(b.last_interaction_date).getTime() : 0;
                                if (!aT && !bT) return 0;
                                if (!aT) return 1;
                                if (!bT) return -1;
                                if (aT !== bT) return dir === 'latest_added' ? bT - aT : aT - bT;
                            }
                            return String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' });
                        }
                        if (
                            (sortConfig.key === 'name' &&
                                (sortConfig.direction === 'latest_added' || sortConfig.direction === 'first_added')) ||
                            sortConfig.key === 'created_at'
                        ) {
                            const isNewestFirst =
                                sortConfig.direction === 'latest_added' ||
                                (sortConfig.key === 'created_at' && sortConfig.direction === 'desc');
                            const tA = a.created_at ? new Date(a.created_at).getTime() : 0;
                            const tB = b.created_at ? new Date(b.created_at).getTime() : 0;
                            if (!tA && !tB) return 0;
                            if (!tA) return 1;
                            if (!tB) return -1;
                            if (tA !== tB) {
                                return isNewestFirst ? tB - tA : tA - tB;
                            }
                            const idA = Number(a.id) || 0;
                            const idB = Number(b.id) || 0;
                            return isNewestFirst ? idB - idA : idA - idB;
                        }
                        const va = getSortVal(a);
                        const vb = getSortVal(b);
                        if (!va && !vb) return 0;
                        if (!va) return 1;
                        if (!vb) return -1;
                        const cmp = va.localeCompare(vb);
                        return sortConfig.direction === 'asc' ? cmp : -cmp;
                    });

                    const lastPage = Math.max(1, Math.ceil(sorted.length / pageSize));
                    if (sorted.length > 0 && currentPage > lastPage) {
                        totalRecordsRef.current = sorted.length;
                        setTotalRecords(sorted.length);
                        setCurrentPage(lastPage);
                        return;
                    }
                    const start = (currentPage - 1) * pageSize;
                    const pageRows = sorted.slice(start, start + pageSize);
                    const finalTotal = serverTotal || sorted.length;
                    setCachedPartyPage(cacheKey, { rows: pageRows, total: finalTotal });
                    totalRecordsRef.current = finalTotal;
                    setRecords(pageRows);
                    setTotalRecords(finalTotal);
                    return;
                }

                const res = await activeApi.list(params);
                if (requestId !== fetchSeqRef.current) return;
                const list = res?.parties || res?.clients || res?.vendors || [];
                const rows = Array.isArray(list) ? list : [];
                const serverTotal = Number(res?.total ?? rows.length);

                if (rows.length === 0 && serverTotal > 0 && currentPage > 1) {
                    const lastPage = Math.max(1, Math.ceil(serverTotal / pageSize));
                    totalRecordsRef.current = serverTotal;
                    setTotalRecords(serverTotal);
                    if (lastPage < currentPage) {
                        setCurrentPage(lastPage);
                        return;
                    }
                }

                setCachedPartyPage(cacheKey, { rows, total: serverTotal });
                totalRecordsRef.current = serverTotal;
                setRecords(rows);
                setTotalRecords(serverTotal);
                prefetchAdjacentPages(querySignature, currentPage, serverTotal);
            } catch (err) {
                if (requestId !== fetchSeqRef.current) return;
                console.error(`Failed to fetch ${entityPlural.toLowerCase()}:`, err);
                toast.error(`Failed to load ${entityPlural.toLowerCase()}`);
                totalRecordsRef.current = 0;
                setRecords([]);
                setTotalRecords(0);
            } finally {
                if (requestId === fetchSeqRef.current) {
                    setIsLoading(false);
                }
            }
        },
        [
            activeApi,
            buildListParams,
            querySignature,
            prefetchAdjacentPages,
            mode,
            isVendor,
            sortConfig,
            currentPage,
            pageSize,
            entityPlural
        ]
    );

    useEffect(() => {
        if (actionParam === 'add' || actionParam === 'edit') {
            fetchMetadata();
        }
    }, [actionParam, fetchMetadata]);

    useEffect(() => {
        const timer = setTimeout(() => {
            if (searchTerm !== debouncedSearchRef.current) {
                debouncedSearchRef.current = searchTerm;
                setDebouncedSearch(searchTerm);
                setCurrentPage(1);
                setSelectedIds(new Set());
            }
        }, 300);
        return () => clearTimeout(timer);
    }, [searchTerm]);

    useEffect(() => {
        if (!canReadClients && !canReadVendors) return;
        fetchRecords();
    }, [fetchRecords, canReadClients, canReadVendors]);

    useEffect(() => {
        setBulkSelectionMode(null);
        setSelectedIds(new Set());
    }, [statusFilter]);

    const handleToggleMode = (nextMode) => {
        if (nextMode === mode) return;
        if (nextMode === 'client' && !canReadClients) {
            toast.warning('You do not have permission to view Clients.');
            return;
        }
        if (nextMode === 'vendor' && !canReadVendors) {
            toast.warning('You do not have permission to view Vendors.');
            return;
        }

        // Persist current tab view before switching
        sessionPartyStore.byMode[mode] = {
            searchTerm,
            statusFilter,
            filters: isVendor ? vendorFilters : clientFilters,
            sortConfig,
            currentPage,
            pageSize
        };

        const nextView = sessionPartyStore.byMode[nextMode] || createDefaultPartyModeView(nextMode);
        const nextCacheKey = `${buildPartyQuerySignature({
            orgScope,
            mode: nextMode,
            statusFilter: nextView.statusFilter,
            search: nextView.searchTerm,
            filters: nextView.filters,
            pageSize: nextView.pageSize,
            sortConfig: nextView.sortConfig
        })}::page=${nextView.currentPage}`;
        const nextCached = getCachedPartyPage(nextCacheKey);

        setMode(nextMode);
        setSearchParams({ tab: nextMode }, { replace: true });
        setBulkSelectionMode(null);
        setSelectedIds(new Set());
        setSearchTerm(nextView.searchTerm);
        debouncedSearchRef.current = nextView.searchTerm;
        setDebouncedSearch(nextView.searchTerm);
        setStatusFilter(nextView.statusFilter);
        if (nextMode === 'vendor') setVendorFilters(nextView.filters);
        else setClientFilters(nextView.filters);
        setSortConfig(nextView.sortConfig);
        setCurrentPage(nextView.currentPage);
        setPageSize(nextView.pageSize);
        if (nextCached) {
            setRecords(nextCached.rows);
            totalRecordsRef.current = nextCached.total;
            setTotalRecords(nextCached.total);
            setIsLoading(false);
        } else {
            setRecords([]);
            totalRecordsRef.current = 0;
            setTotalRecords(0);
            setIsLoading(true);
        }
        setFullDetailParty(null);
    };

    const handleSortChange = (nextSort) => {
        setSortConfig(nextSort);
        setCurrentPage(1);
        setSelectedIds(new Set());
    };

    const applyVisibleColumns = useCallback(
        (nextRawKeys) => {
            const ordered = orderColumnKeysByRegistry(nextRawKeys, columnRegistry);
            sessionVisibleColumnKeys[mode] = ordered;
            saveStoredVisibleColumns(orgScope, mode, ordered);
            setVisibleColumnKeys(ordered);

            const activeSortKeys = new Set(
                columnRegistry.filter((c) => ordered.includes(c.key) && c.sortKey).map((c) => c.sortKey)
            );
            if (sortConfig.key && !activeSortKeys.has(sortConfig.key)) {
                setSortConfig({ ...DEFAULT_PARTY_SORT });
                setCurrentPage(1);
            }
        },
        [columnRegistry, mode, orgScope, sortConfig.key]
    );

    const handleToggleColumn = useCallback(
        (colKey) => {
            if (colKey === 'name') return;
            const current = sessionVisibleColumnKeys[mode] || visibleColumnKeys;
            const nextKeys = current.includes(colKey)
                ? current.filter((k) => k !== colKey)
                : [...current, colKey];
            applyVisibleColumns(nextKeys);
        },
        [mode, visibleColumnKeys, applyVisibleColumns]
    );

    const handleResetColumns = useCallback(() => {
        applyVisibleColumns(getDefaultVisibleColumnKeys(mode));
    }, [mode, applyVisibleColumns]);

    const handleReorderColumns = useCallback(
        (fromKey, toKey) => {
            if (!fromKey || !toKey || fromKey === toKey || fromKey === 'name' || toKey === 'name') return;
            const current = [...(sessionVisibleColumnKeys[mode] || visibleColumnKeys)];
            const fromIdx = current.indexOf(fromKey);
            const toIdx = current.indexOf(toKey);
            if (fromIdx === -1 || toIdx === -1) return;
            const [moved] = current.splice(fromIdx, 1);
            current.splice(toIdx, 0, moved);
            applyVisibleColumns(current);
        },
        [mode, visibleColumnKeys, applyVisibleColumns]
    );

    const handleFilterChange = useCallback(
        (nextFilters) => {
            if (isVendor) setVendorFilters(nextFilters);
            else setClientFilters(nextFilters);
            sessionPartyStore.byMode[mode] = {
                ...sessionPartyStore.byMode[mode],
                filters: nextFilters
            };
            saveStoredPartyFilters(orgScope, mode, sessionPartyStore.byMode[mode].statusFilter, nextFilters);
            setCurrentPage(1);
            setSelectedIds(new Set());
        },
        [isVendor, mode, orgScope]
    );

    const handleStatusChange = useCallback(
        (nextStatus) => {
            setStatusFilter(nextStatus);
            sessionPartyStore.byMode[mode] = {
                ...sessionPartyStore.byMode[mode],
                statusFilter: nextStatus
            };
            saveStoredPartyFilters(orgScope, mode, nextStatus, sessionPartyStore.byMode[mode].filters);
            setCurrentPage(1);
            setSelectedIds(new Set());
        },
        [mode, orgScope]
    );

    const handlePageSizeChange = (nextSize) => {
        setPageSize(nextSize);
        setCurrentPage(1);
        setSelectedIds(new Set());
    };

    const handleClearSearch = () => {
        setSearchTerm('');
        debouncedSearchRef.current = '';
        setDebouncedSearch('');
        setCurrentPage(1);
        setSelectedIds(new Set());
    };

    const filterCacheKey = `${mode}:${statusFilter}`;
    const filterDropdownRecords = filterOptionCache[filterCacheKey] || records;

    const handleFilterOpen = useCallback(async () => {
        fetchMetadata();
        const cacheKey = `${mode}:${statusFilter}`;
        if (filterOptionCache[cacheKey]) return;
        const reqId = ++filterOptionSeqRef.current;
        try {
            const res = await activeApi.list({ page: 1, limit: 1000, status: statusFilter });
            if (reqId !== filterOptionSeqRef.current) return;
            const list = res?.parties || res?.clients || res?.vendors || [];
            const normalizedList = Array.isArray(list) ? list : [];
            sessionPartyStore.filterOptions[cacheKey] = normalizedList;
            setFilterOptionCache((prev) => ({
                ...prev,
                [cacheKey]: normalizedList
            }));
        } catch (err) {
            console.error('Failed to load filter dropdown options:', err);
        }
    }, [mode, statusFilter, activeApi, filterOptionCache, fetchMetadata]);

    const resetBulkSelection = () => {
        setBulkSelectionMode(null);
        setSelectedIds(new Set());
    };

    const handleBulkActionButton = (actionMode) => {
        if (bulkSelectionMode !== actionMode) {
            setBulkSelectionMode(actionMode);
            setSelectedIds(new Set());
        } else if (selectedIds.size > 0) {
            setPendingAction({ type: actionMode });
        } else {
            resetBulkSelection();
        }
    };

    const jobOptions = useMemo(() => {
        if (!isFormOpen && !detailIdParam) return [];
        const set = new Set();
        allJobNatures.forEach((j) => {
            const n = typeof j === 'object' ? j?.job_name || j?.name : String(j || '');
            if (n && n.trim()) set.add(n.trim());
        });
        return Array.from(set).sort((a, b) => a.localeCompare(b));
    }, [isFormOpen, detailIdParam, allJobNatures]);

    const sectorOptions = useMemo(() => {
        if (!isFormOpen && !detailIdParam) return [];
        const set = new Set();
        allSectors.forEach((s) => {
            const n = typeof s === 'object' ? s?.sector_name || s?.name : String(s || '');
            if (n && n.trim()) set.add(n.trim());
        });
        return Array.from(set).sort((a, b) => a.localeCompare(b));
    }, [isFormOpen, detailIdParam, allSectors]);

    const activeFiltersObj = isVendor ? vendorFilters : clientFilters;
    const hasActiveSearchOrFilters = Boolean(
        debouncedSearch.trim() ||
        statusFilter !== 'active' ||
        activeFiltersObj.jobs?.length > 0 ||
        (isVendor ? activeFiltersObj.categories?.length > 0 : activeFiltersObj.sectors?.length > 0) ||
        activeFiltersObj.names ||
        activeFiltersObj.contacts ||
        activeFiltersObj.locations
    );

    const totalPages = Math.max(1, Math.ceil(totalRecords / pageSize));
    const safePage = Math.min(currentPage, totalPages);
    const startIndex = (safePage - 1) * pageSize;

    const handlePageChange = (nextPage) => {
        const clamped = Math.max(1, Math.min(totalPages, nextPage));
        if (clamped === safePage) return;
        setCurrentPage(clamped);
        setSelectedIds(new Set());
    };

    const loadFullParty = useCallback(
        async (id, fallbackRow = null) => {
            setFullDetailLoading(true);
            try {
                const cat = String(fallbackRow?.category || '').trim().toLowerCase();
                const scopeMismatch =
                    (mode === 'vendor' && (cat === 'pmc' || cat === 'client')) ||
                    (mode === 'client' && cat && cat !== 'client');

                let res = null;
                if (scopeMismatch) {
                    res = await partyApi.getById(id);
                } else {
                    try {
                        res = await activeApi.getById(id);
                    } catch {
                        // Fallback to unscoped party lookup if tab/category scope returns 404
                        res = await partyApi.getById(id);
                    }
                }
                const full = res?.party || res?.client || res?.vendor || fallbackRow;
                if (full && String(detailIdParam || '') === String(id)) {
                    setFullDetailParty(full);
                }
            } catch {
                if (fallbackRow && String(detailIdParam || '') === String(id)) {
                    setFullDetailParty(fallbackRow);
                }
            } finally {
                setFullDetailLoading(false);
            }
        },
        [activeApi, detailIdParam, mode]
    );

    useEffect(() => {
        if (!detailIdParam) {
            setFullDetailParty(null);
            return;
        }
        const preview =
            location.state?.partyPreview && String(location.state.partyPreview.id) === String(detailIdParam)
                ? location.state.partyPreview
                : null;
        const matched = records.find((r) => String(r.id) === String(detailIdParam)) || preview || null;
        if (matched) setFullDetailParty(matched);
        loadFullParty(detailIdParam, matched);
    }, [detailIdParam, activeApi]); // eslint-disable-line react-hooks/exhaustive-deps

    const handleOpenFullDetail = useCallback(
        (row) => {
            if (!row?.id) return;
            setFullDetailParty(row);
            setSearchParams({ tab: mode, detail: String(row.id) });
        },
        [mode, setSearchParams]
    );

    const handleRowAction = useCallback((row, type) => {
        setPendingAction({ type, row });
    }, []);

    const quickFilterActiveCount = useMemo(() => {
        const activeFilters = isVendor ? vendorFilters : clientFilters;
        const countSelected = (val) => (Array.isArray(val) ? val.length : val ? 1 : 0);
        const classKey = isVendor ? 'categories' : 'sectors';
        return (
            countSelected(activeFilters?.[classKey]) +
            countSelected(activeFilters?.jobs) +
            countSelected(activeFilters?.locations) +
            countSelected(activeFilters?.names) +
            countSelected(activeFilters?.contacts) +
            (statusFilter !== 'active' ? 1 : 0)
        );
    }, [isVendor, vendorFilters, clientFilters, statusFilter]);

    const filterPopoverProps = useMemo(() => {
        if (!isFilterOpen) {
            return {
                label: 'Filter',
                title: `Filter ${mode}s`,
                activeCount: quickFilterActiveCount,
                onReset: () => { },
                fields: []
            };
        }
        return buildPartyFilterProps({
            partyType: mode,
            records: filterDropdownRecords,
            filters: isVendor ? vendorFilters : clientFilters,
            setFilters: handleFilterChange,
            categoryOptions: VENDOR_CATEGORIES,
            jobOptions: allJobNatures,
            sectorOptions: allSectors,
            statusFilter,
            onStatusChange: handleStatusChange,
            showIdentityFilters: true,
            singleSelectKeys: ['names', 'contacts', 'locations']
        });
    }, [
        isFilterOpen,
        mode,
        isVendor,
        quickFilterActiveCount,
        filterDropdownRecords,
        vendorFilters,
        clientFilters,
        handleFilterChange,
        allJobNatures,
        allSectors,
        statusFilter,
        handleStatusChange
    ]);

    const handleCloseFullDetail = () => {
        setFullDetailParty(null);
        setSearchParams({ tab: mode });
    };

    useEffect(() => {
        if (actionParam !== 'edit' || !editIdParam) {
            if (!actionParam) setEditingParty(null);
            return;
        }
        if (editingParty && String(editingParty.id) === String(editIdParam)) return;
        let active = true;
        setEditLoading(true);
        activeApi
            .getById(editIdParam)
            .then((res) => {
                if (!active) return;
                const full = res?.party || res?.client || res?.vendor || null;
                setEditingParty(full);
            })
            .catch(() => {
                if (active) toast.error(`Failed to load ${entityLabel.toLowerCase()} for editing`);
            })
            .finally(() => {
                if (active) setEditLoading(false);
            });
        return () => {
            active = false;
        };
    }, [actionParam, editIdParam, activeApi]); // eslint-disable-line react-hooks/exhaustive-deps

    const handleOpenAddPage = () => {
        setEditingParty(null);
        setReturnToDetailId(null);
        setSearchParams({ tab: mode, action: 'add' });
    };

    const handleCloseFormPage = () => {
        const backDetail = returnToDetailId;
        setEditingParty(null);
        setReturnToDetailId(null);
        if (backDetail) {
            setSearchParams({ tab: mode, detail: backDetail });
        } else {
            setSearchParams({ tab: mode });
        }
    };

    const allVisibleSelected =
        records.length > 0 && records.every((r) => selectedIds.has(r.id));

    const toggleSelectAll = () => {
        if (allVisibleSelected) {
            setSelectedIds(new Set());
        } else {
            setSelectedIds(new Set(records.map((r) => r.id)));
        }
    };

    const toggleSelectRow = useCallback((id) => {
        setSelectedIds((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    }, []);

    const partyTableColumns = [
        ...(bulkSelectionMode
            ? [
                {
                    key: 'select',
                    resizable: false,
                    width: 40,
                    minWidth: 40,
                    headerClassName: 'w-10 text-center',
                    headerStyle: { width: '40px' },
                    label: (
                        <input
                            type="checkbox"
                            checked={allVisibleSelected}
                            onChange={toggleSelectAll}
                            className="rounded border-gray-300 dark:border-white/20 cursor-pointer"
                            aria-label={`Select all ${entityPlural.toLowerCase()}`}
                        />
                    )
                }
            ]
            : []),
        {
            key: 'sno',
            label: 'S.NO',
            resizable: false,
            width: 56,
            minWidth: 56,
            headerClassName: 'w-14 text-center',
            headerStyle: { width: '56px' }
        },
        ...visibleColumns.map((col) => {
            const colWidth = columnWidthsByKey[col.key] || col.width || 160;
            const widthRatio =
                totalColumnWeight > 0
                    ? colWidth / totalColumnWeight
                    : 1 / Math.max(1, visibleColumns.length);
            return {
                key: col.key,
                draggable: col.key !== 'name',
                width: colWidth,
                minWidth: 90,
                headerStyle: {
                    width: `calc((100% - ${fixedUtilityWidth}px) * ${widthRatio.toFixed(6)})`
                },
                label: col.sortKey ? (
                    <SortableColumnHeader
                        label={col.label}
                        sortKey={col.sortKey}
                        sortConfig={sortConfig}
                        onSortChange={handleSortChange}
                        defaultSort={DEFAULT_PARTY_SORT}
                        options={
                            col.key === 'name'
                                ? COMPANY_NAME_SORT_OPTIONS
                                : col.key === 'created_at'
                                    ? CREATED_AT_SORT_OPTIONS
                                    : col.key === 'interaction_count'
                                        ? INTERACTION_SORT_OPTIONS
                                        : null
                        }
                        menuWidth={col.key === 'name' || col.key === 'interaction_count' ? 176 : 168}
                    />
                ) : (
                    col.label
                )
            };
        }),
        {
            key: 'actions',
            label: 'Actions',
            resizable: false,
            width: 112,
            minWidth: 112,
            headerStyle: { width: '112px' },
            headerClassName:
                'w-28 sticky right-0 z-20 text-center bg-gray-50 dark:bg-[#161b22] shadow-[-1px_0_0_0_rgba(229,231,235,1),-4px_0_8px_-4px_rgba(0,0,0,0.06)] dark:shadow-[-1px_0_0_0_rgba(255,255,255,0.1),-4px_0_8px_-4px_rgba(0,0,0,0.35)]'
        }
    ];

    const handleSaveBatchFromPage = async (payloads) => {
        try {
            if (editingParty && actionParam === 'edit') {
                const payload = payloads[0]?.data || {};
                await activeApi.update(editingParty.id, payload);
                toast.success(`${entityLabel} updated successfully`);
                const editedId = editingParty.id;
                const backDetail = returnToDetailId;
                setEditingParty(null);
                setReturnToDetailId(null);
                invalidateAllCaches();
                if (backDetail) {
                    setSearchParams({ tab: mode, detail: String(editedId) });
                    await loadFullParty(editedId);
                } else {
                    setSearchParams({ tab: mode });
                }
                await fetchRecords(true);
                return;
            }

            let createdClients = 0;
            let createdVendors = 0;
            for (const item of payloads) {
                const targetApi = item.partyType === 'vendor' ? vendorApi : clientApi;
                await targetApi.create(item.data);
                if (item.partyType === 'vendor') createdVendors += 1;
                else createdClients += 1;
            }

            const total = createdClients + createdVendors;
            if (total === 1) {
                toast.success(`${createdVendors === 1 ? 'Vendor' : 'Client'} created successfully`);
            } else {
                toast.success(`Created ${total} ${createdClients > 0 && createdVendors > 0 ? 'clients & vendors' : createdVendors > 0 ? 'vendors' : 'clients'}`);
            }

            const nextTab =
                createdVendors > 0 && createdClients === 0
                    ? 'vendor'
                    : createdClients > 0 && createdVendors === 0
                        ? 'client'
                        : mode;
            invalidateAllCaches();
            if (nextTab !== mode) setMode(nextTab);
            setEditingParty(null);
            setReturnToDetailId(null);
            setSearchParams({ tab: nextTab });
            if (nextTab === mode) {
                await fetchRecords(true);
            }
        } catch (err) {
            toast.error(err.response?.data?.message || err.message || `Failed to save ${entityLabel.toLowerCase()}`);
            throw err;
        }
    };

    const handleConfirmAction = async () => {
        if (isConfirmLoading || !pendingAction) return;
        const { type, row } = pendingAction;
        const meta = PARTY_ACTION_META[type];
        const ids = row ? [row.id] : Array.from(selectedIds);
        if (!meta || ids.length === 0) return;

        setIsConfirmLoading(true);
        try {
            if (row) {
                await meta.runSingle(activeApi, row.id);
                toast.success(`${meta.past} "${row.name}"`);
                if (String(detailIdParam || '') === String(row.id)) {
                    if (type === 'delete') handleCloseFullDetail();
                    else await loadFullParty(row.id);
                }
            } else {
                await meta.runBulk(activeApi, ids);
                toast.success(`${meta.past} ${ids.length} ${entityPlural.toLowerCase()}`);
                resetBulkSelection();
            }

            setPendingAction(null);
            invalidateAllCaches();
            const removesFromView =
                type === 'delete' ||
                (statusFilter === 'active' && type === 'archive') ||
                (statusFilter === 'archived' && type === 'restore');
            if (removesFromView && ids.length >= records.length && currentPage > 1) {
                setCurrentPage((p) => Math.max(1, p - 1));
            } else {
                await fetchRecords(true);
            }
        } catch (err) {
            toast.error(err?.response?.data?.message || err?.message || 'Action failed');
        } finally {
            setIsConfirmLoading(false);
        }
    };

    const handleCommitImport = async (importedRows) => {
        if (!Array.isArray(importedRows) || importedRows.length === 0) return;
        const cleanRows = importedRows
            .map((row) => {
                const copy = {};
                Object.entries(row).forEach(([k, v]) => {
                    if (!k.startsWith('_') && k !== 'id') copy[k] = v;
                });
                return copy;
            })
            .filter((r) => r.name && String(r.name).trim());

        if (cleanRows.length === 0) {
            toast.warning(`No valid ${entityLabel.toLowerCase()} rows found to import.`);
            return;
        }
        try {
            await activeApi.bulkCreate(cleanRows);
            toast.success(`Imported ${cleanRows.length} ${entityPlural.toLowerCase()}`);
            setIsImportModalOpen(false);
            invalidateAllCaches();
            await fetchRecords(true);
        } catch (err) {
            toast.error(err.response?.data?.message || `Failed to import ${entityPlural.toLowerCase()}`);
        }
    };

    const handleExportAll = async (format) => {
        if (isExportingAll) return;
        setIsExportingAll(true);
        try {
            const limitAll = Math.max(totalRecords, 50000);
            const res = await activeApi.list(buildListParams(1, limitAll));
            const allRows = res?.parties || res?.clients || res?.vendors || [];
            if (format === 'csv') {
                exportToCSVFile(allRows, activeColumns, entityPlural);
            } else {
                exportToExcelFile(allRows, activeColumns, entityPlural);
            }
        } catch (err) {
            toast.error(err?.response?.data?.message || 'Failed to export all records');
        } finally {
            setIsExportingAll(false);
            setIsImportExportOpen(false);
        }
    };

    if (!canReadClients && !canReadVendors) {
        return (
            <AccessRestricted
                type="permission_denied"
                title="Access Restricted"
                message="You do not have permission to view Clients or Vendors."
                redirectTo="/"
                redirectLabel="Go to Dashboard"
            />
        );
    }

    const activeColumns = isVendor ? VENDOR_COLUMNS : CLIENT_COLUMNS;

    const renderBulkActionButton = (actionMode) => {
        const { label, loadingLabel, Icon, activeCls, idleCls, dotCls } = PARTY_ACTION_META[actionMode];
        const isCurrentMode = bulkSelectionMode === actionMode;
        const isBusy = isConfirmLoading && isCurrentMode;
        const hasSelection = isCurrentMode && selectedIds.size > 0;
        const isAwaitingSelection = isCurrentMode && selectedIds.size === 0;

        return (
            <button
                key={actionMode}
                type="button"
                onClick={() => handleBulkActionButton(actionMode)}
                disabled={isBusy || isAwaitingSelection}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all shadow-sm ${isBusy
                    ? 'bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 cursor-wait'
                    : hasSelection
                        ? `${activeCls} active:scale-[0.98] cursor-pointer`
                        : isAwaitingSelection
                            ? 'bg-gray-100 dark:bg-white/5 text-gray-400 dark:text-gray-500 cursor-not-allowed border border-gray-200 dark:border-white/10'
                            : `${idleCls} cursor-pointer`
                    }`}
                title={
                    !isCurrentMode
                        ? `Select rows to ${actionMode}`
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

    const activeActionMeta = PARTY_ACTION_META[pendingAction?.type || 'archive'];
    const isSingleConfirm = Boolean(pendingAction?.row);
    const confirmModalConfig = {
        title: isSingleConfirm
            ? `${activeActionMeta.label} ${entityLabel} "${pendingAction.row.name}"?`
            : `${activeActionMeta.label} ${selectedIds.size} Selected ${entityPlural}?`,
        message: isSingleConfirm
            ? activeActionMeta.singleMsg(entityLabel.toLowerCase())
            : activeActionMeta.bulkMsg(selectedIds.size, entityPlural.toLowerCase()),
        confirmText: isSingleConfirm ? activeActionMeta.label : `${activeActionMeta.label} (${selectedIds.size})`,
        variant: activeActionMeta.variant
    };

    return (
        <div className="flex-1 min-h-0 flex flex-col h-full overflow-hidden bg-white dark:bg-[#0d1117]">
            {actionParam === 'add' || actionParam === 'edit' ? (
                <PartyFormPage
                    initialMode={mode}
                    initialData={actionParam === 'edit' ? editingParty : null}
                    isLoading={actionParam === 'edit' && editLoading}
                    canWriteClients={canWriteClients}
                    canWriteVendors={canWriteVendors}
                    allJobNatures={allJobNatures}
                    allSectors={allSectors}
                    jobOptions={jobOptions}
                    sectorOptions={sectorOptions}
                    categoryOptions={VENDOR_CATEGORIES}
                    onRefreshMetadata={() => fetchMetadata(true)}
                    onSaveBatch={handleSaveBatchFromPage}
                    onBack={handleCloseFormPage}
                />
            ) : detailIdParam ? (
                <PartyFullDetailPage
                    party={fullDetailParty}
                    partyType={mode}
                    partyApi={activeApi}
                    initialTab={detailSubtabParam || 'contacts'}
                    isLoading={fullDetailLoading}
                    canWrite={canWrite}
                    allJobNatures={allJobNatures}
                    allSectors={allSectors}
                    categoryOptions={VENDOR_CATEGORIES}
                    onRefreshMetadata={() => fetchMetadata(true)}
                    onBack={handleCloseFullDetail}
                    onReloadParty={(id) => {
                        invalidateAllCaches();
                        loadFullParty(id);
                        fetchRecords(true);
                    }}
                    onArchive={(partyRow) => handleRowAction(partyRow, 'archive')}
                    onRestore={(partyRow) => handleRowAction(partyRow, 'restore')}
                    onDelete={(partyRow) => handleRowAction(partyRow, 'delete')}
                />
            ) : (
                <>
                    {/* Main Page Toolbar */}
                    <div className="px-4 py-2.5 border-b border-gray-200 dark:border-white/10 flex flex-wrap items-center justify-between gap-2.5 shrink-0 bg-white dark:bg-[#0d1117]">
                        {/* Left: Clients/Vendors/Interactions Toggle Switch + Search Bar */}
                        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
                            <PartyViewToggle
                                activeTab={mode}
                                onSelectMode={handleToggleMode}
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
                                    placeholder={`Search ${entityPlural.toLowerCase()}...`}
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
                        </div>

                        {/* Right: Filters, Add Client/Vendor, Import & Export, Archive/Delete */}
                        <div className="flex flex-wrap items-center gap-2">
                            <FilterPopover
                                {...filterPopoverProps}
                                align="center"
                                onOpen={handleFilterOpen}
                                onOpenChange={setIsFilterOpen}
                                columnOptions={columnOptions}
                                visibleColumnKeys={visibleColumnKeys}
                                onToggleColumn={handleToggleColumn}
                                onResetColumns={handleResetColumns}
                            />

                            {canWrite && (
                                <button
                                    type="button"
                                    onClick={handleOpenAddPage}
                                    className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold transition shadow-xs cursor-pointer flex items-center gap-1"
                                >
                                    <Plus size={13} className="stroke-[3]" />
                                    <span>Add {entityLabel}</span>
                                </button>
                            )}

                            {/* Import & Export Dropdown */}
                            <div className="relative" ref={importExportRef}>
                                <button
                                    type="button"
                                    onClick={() => setIsImportExportOpen((prev) => !prev)}
                                    className="flex items-center gap-1.5 px-2.5 py-1.5 bg-gray-100 hover:bg-gray-200 dark:bg-white/5 dark:hover:bg-white/10 border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-300 rounded-lg text-xs font-bold transition cursor-pointer"
                                >
                                    <ArrowUpDown size={13} className="text-blue-500" />
                                    <span>Import &amp; Export</span>
                                    <ChevronDown
                                        size={11}
                                        className={`transition-transform duration-200 ${isImportExportOpen ? 'rotate-180' : ''}`}
                                    />
                                </button>

                                {isImportExportOpen && (
                                    <div className="absolute right-0 top-full mt-1 w-56 bg-white dark:bg-[#161b22] border border-gray-200 dark:border-white/10 rounded-lg shadow-xl z-50 py-1 text-xs text-gray-700 dark:text-gray-200 animate-in fade-in zoom-in-95">
                                        {canWrite && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setIsImportExportOpen(false);
                                                    setIsImportModalOpen(true);
                                                }}
                                                className="w-full text-left px-3 py-1.5 hover:bg-blue-50 dark:hover:bg-white/5 flex items-center gap-2 font-semibold cursor-pointer"
                                            >
                                                <UploadCloud size={13} className="text-blue-500" />
                                                <span>Import Spreadsheet (.xlsx, .csv)</span>
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            onClick={() => {
                                                exportToExcelFile(records, activeColumns, entityPlural);
                                                setIsImportExportOpen(false);
                                            }}
                                            className="w-full text-left px-3 py-1.5 hover:bg-blue-50 dark:hover:bg-white/5 flex items-center gap-2 font-semibold text-emerald-600 dark:text-emerald-400 cursor-pointer"
                                        >
                                            <FileSpreadsheet size={13} />
                                            <span>Export Excel (.xlsx)</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                exportToCSVFile(records, activeColumns, entityPlural);
                                                setIsImportExportOpen(false);
                                            }}
                                            className="w-full text-left px-3 py-1.5 hover:bg-blue-50 dark:hover:bg-white/5 flex items-center gap-2 cursor-pointer"
                                        >
                                            <FileText size={13} className="text-blue-500" />
                                            <span>Export CSV (.csv)</span>
                                        </button>
                                        {totalRecords > records.length && (
                                            <>
                                                <button
                                                    type="button"
                                                    disabled={isExportingAll}
                                                    onClick={() => handleExportAll('xlsx')}
                                                    className="w-full text-left px-3 py-1.5 hover:bg-blue-50 dark:hover:bg-white/5 flex items-center gap-2 text-emerald-600 dark:text-emerald-400 border-t border-gray-100 dark:border-white/5 mt-1 pt-1.5 cursor-pointer disabled:opacity-50"
                                                >
                                                    <FileSpreadsheet size={13} />
                                                    <span>{isExportingAll ? 'Exporting All...' : `Export All (${totalRecords}) (.xlsx)`}</span>
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={isExportingAll}
                                                    onClick={() => handleExportAll('csv')}
                                                    className="w-full text-left px-3 py-1.5 hover:bg-blue-50 dark:hover:bg-white/5 flex items-center gap-2 text-blue-600 dark:text-blue-400 cursor-pointer disabled:opacity-50"
                                                >
                                                    <FileText size={13} />
                                                    <span>{isExportingAll ? 'Exporting All...' : `Export All (${totalRecords}) (.csv)`}</span>
                                                </button>
                                            </>
                                        )}
                                        {canWrite && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    downloadExcelTemplate(activeColumns, entityPlural);
                                                    setIsImportExportOpen(false);
                                                }}
                                                className="w-full text-left px-3 py-1.5 hover:bg-blue-50 dark:hover:bg-white/5 flex items-center gap-2 text-gray-500 dark:text-gray-400 border-t border-gray-100 dark:border-white/5 mt-1 pt-1.5 cursor-pointer"
                                            >
                                                <Download size={13} className="text-emerald-500" />
                                                <span>Download Template (.xlsx)</span>
                                            </button>
                                        )}
                                    </div>
                                )}
                            </div>

                            {/* Archive / Restore & Delete Buttons (Save Changes style, right of Import & Export) */}
                            {canWrite && (
                                <div className="flex items-center gap-1.5">
                                    {[statusFilter === 'archived' ? 'restore' : 'archive', 'delete'].map(renderBulkActionButton)}

                                    {bulkSelectionMode && (
                                        <button
                                            type="button"
                                            onClick={resetBulkSelection}
                                            disabled={isConfirmLoading}
                                            className="p-1.5 text-gray-500 hover:text-rose-600 dark:text-gray-400 dark:hover:text-rose-400 disabled:opacity-30 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/20 border border-gray-200 dark:border-white/10 transition-colors cursor-pointer"
                                            title="Cancel selection"
                                            aria-label="Cancel selection"
                                        >
                                            <RotateCcw size={13} />
                                        </button>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Main Table */}
                    <CustomTable
                        columns={partyTableColumns}
                        onReorderColumns={handleReorderColumns}
                        isLoading={false}
                        isEmpty={!isLoading && records.length === 0}
                        emptyText={
                            <div className="max-w-md mx-auto py-6">
                                <p className="text-sm font-semibold text-gray-600 dark:text-gray-300">
                                    {hasActiveSearchOrFilters
                                        ? `No matching ${entityPlural.toLowerCase()} found`
                                        : `No ${entityPlural.toLowerCase()} found`}
                                </p>
                                <p className="text-xs text-gray-400 mt-1">
                                    {hasActiveSearchOrFilters
                                        ? 'Adjust or clear your search or column filters.'
                                        : `Try adjusting your search or filter criteria, or add a new ${entityLabel.toLowerCase()}.`}
                                </p>
                            </div>
                        }
                        emptyColSpan={totalTableColumns}
                        stickyHeader={true}
                        density="compact"
                        containerClassName="flex-1 min-h-0 overflow-y-auto"
                        tableClassName="table-fixed"
                        minWidth={tableMinWidth}
                        storageKey={`mano_party_table_widths_v1:${orgScope}:${mode}`}
                    >
                        {isLoading
                            ? Array.from({ length: Math.min(pageSize, 12) }).map((_, skIdx) => {
                                const shimmerCls = 'animate-pulse rounded bg-gray-200 dark:bg-white/[0.06]';
                                return (
                                    <tr key={`skeleton-${skIdx}`} aria-hidden="true">
                                        {bulkSelectionMode && (
                                            <td className="px-3 py-2.5 text-center">
                                                <div className={`h-3.5 w-3.5 mx-auto ${shimmerCls}`} />
                                            </td>
                                        )}
                                        <td className="px-3 py-2.5 text-center">
                                            <div className={`h-3 w-6 mx-auto ${shimmerCls}`} />
                                        </td>
                                        {visibleColumns.map((col) => (
                                            <td key={col.key} className="px-3 py-2.5">
                                                {col.key === 'contact_person' ? (
                                                    <>
                                                        <div className={`h-3 w-2/3 ${shimmerCls}`} />
                                                        {!showDesignationColumn && (
                                                            <div className={`h-2.5 w-1/2 mt-1.5 ${shimmerCls}`} />
                                                        )}
                                                    </>
                                                ) : (
                                                    <div className={`h-3 ${col.skeletonWidth || 'w-24'} ${shimmerCls}`} />
                                                )}
                                            </td>
                                        ))}
                                        <td className="sticky right-0 z-[1] px-3 py-2.5 text-center bg-white dark:bg-[#0d1117] shadow-[-1px_0_0_0_rgba(229,231,235,0.9)] dark:shadow-[-1px_0_0_0_rgba(255,255,255,0.08)]">
                                            <div className="inline-flex items-center justify-center gap-1">
                                                <div className={`h-5 w-5 rounded-md ${shimmerCls}`} />
                                                {canWrite && (
                                                    <>
                                                        <div className={`h-5 w-5 rounded-md ${shimmerCls}`} />
                                                        <div className={`h-5 w-5 rounded-md ${shimmerCls}`} />
                                                    </>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })
                            : records.map((row, idx) => (
                                <PartyTableRow
                                    key={row.id}
                                    row={row}
                                    serialNumber={startIndex + idx + 1}
                                    isVendor={isVendor}
                                    canWrite={canWrite}
                                    bulkSelectionMode={bulkSelectionMode}
                                    isSelected={selectedIds.has(row.id)}
                                    visibleColumns={visibleColumns}
                                    showDesignationColumn={showDesignationColumn}
                                    onToggleSelect={toggleSelectRow}
                                    onViewDetail={handleOpenFullDetail}
                                    onRowAction={handleRowAction}
                                />
                            ))}
                    </CustomTable>

                    {/* Footer Pagination & Status Bar */}
                    <div className="px-4 py-2 border-t border-gray-200 dark:border-white/10 bg-gray-50/60 dark:bg-white/[0.01] text-[11px] text-gray-500 dark:text-gray-400 flex flex-wrap items-center justify-between gap-3 shrink-0">
                        <div className="flex items-center gap-3">
                            <span>
                                {totalRecords === 0 || records.length === 0 ? (
                                    <>
                                        Showing <strong className="text-gray-800 dark:text-gray-200">0</strong> of {totalRecords}{' '}
                                        {entityPlural.toLowerCase()}
                                    </>
                                ) : (
                                    <>
                                        Showing{' '}
                                        <strong className="text-gray-800 dark:text-gray-200 tabular-nums">
                                            {startIndex + 1}–{startIndex + records.length}
                                        </strong>{' '}
                                        of <strong className="text-gray-800 dark:text-gray-200 tabular-nums">{totalRecords}</strong>{' '}
                                        {entityPlural.toLowerCase()}
                                    </>
                                )}
                            </span>

                            <div className="flex items-center gap-1.5">
                                <span className="text-gray-400">Rows:</span>
                                <select
                                    value={pageSize}
                                    onChange={(e) => handlePageSizeChange(Number(e.target.value))}
                                    className="px-1.5 py-0.5 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-[#161b22] text-gray-700 dark:text-gray-200 text-[11px] font-semibold focus:outline-none focus:ring-1 focus:ring-blue-500 cursor-pointer"
                                    aria-label="Rows per page"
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
                                Click any row to view full details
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
                </>
            )}

            {/* Single / Bulk Archive, Restore & Delete Confirmation */}
            <ConfirmModal
                isOpen={Boolean(pendingAction)}
                onClose={() => !isConfirmLoading && setPendingAction(null)}
                onConfirm={handleConfirmAction}
                isLoading={isConfirmLoading}
                {...confirmModalConfig}
            />

            {/* Import Modal */}
            <ExcelImportModal
                isOpen={isImportModalOpen}
                onClose={() => setIsImportModalOpen(false)}
                columns={activeColumns}
                primaryKey="id"
                entityName={entityPlural}
                onCommitImport={handleCommitImport}
                initialTab="upload"
            />
        </div>
    );
};

export default VendorClientListPage;
