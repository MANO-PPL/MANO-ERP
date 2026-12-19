import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
    Archive,
    ArrowUpDown,
    ChevronDown,
    FileSpreadsheet,
    FileText,
    Network,
    RotateCcw,
    Search,
    Trash2,
    UserCheck,
    UserPlus,
    X
} from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import api from '../../../services/api';
import { generalDocsApi } from '../../../services/generalDocsApi';
import partyApi from '../../../services/partyApi';
import { toast } from 'react-toastify';

import CustomTable from '../../../components/CustomTable';
import FilterPopover, {
    buildDirectoryFilterProps,
    matchesDirectoryFilters
} from '../../../components/FilterPopover';
import ConfirmModal from '../../../components/ConfirmModal';
import {
    exportToExcelFile,
    exportToCSVFile
} from '../../../components/ExcelGrid/excelUtils';

import {
    CATEGORY_OPTIONS,
    DIRECTORY_COLUMNS,
    DIRECTORY_COLUMN_META,
    DIRECTORY_DISPLAY_ORDER,
    DEFAULT_DIRECTORY_COLUMNS
} from './projectDirectoryOrgChart/constants';
import { buildOrgChartTree } from './projectDirectoryOrgChart/orgChartTreeBuilder';
import {
    getDirectoryTableColumns,
    getDirectoryCellValue,
    getCategoryBadgeClass
} from './projectDirectoryOrgChart/components/DirectoryGridColumns';
import CrmLinkModal from './projectDirectoryOrgChart/components/CrmLinkModal';
import OrgChartCanvas from './projectDirectoryOrgChart/components/OrgChartCanvas';
import ProjectAssignedMembers from './ProjectAssignedMembers';

const DEFAULT_DIRECTORY_SORT = { key: 'name', direction: 'asc' };
const EMPTY_DIRECTORY_FILTERS = {
    category: [], job: [], company: [], contact: [], designation: []
};
const COLUMN_STORAGE_KEY = 'mano_project_directory_columns_v1';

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

const getColumnRegistry = () =>
    DIRECTORY_DISPLAY_ORDER.map((key) => ({
        ...(DIRECTORY_COLUMNS.find((col) => col.key === key) || {}),
        ...(DIRECTORY_COLUMN_META[key] || {}),
        required: key === 'name'
    }));

const normalizeStoredColumns = (saved) => {
    const registry = getColumnRegistry();
    const valid = new Set(registry.map((col) => col.key));
    const keys = Array.isArray(saved)
        ? saved.filter((key) => key !== 'name' && valid.has(key))
        : DEFAULT_DIRECTORY_COLUMNS.filter((key) => key !== 'name');
    return ['name', ...new Set(keys)];
};

const isLinkedParty = (row) =>
    Boolean(row?.party_id) && !String(row.party_id).startsWith('temp_');

/**
 * Read-only directory row, styled after VendorClientListPage's PartyTableRow.
 */
const DirectoryTableRow = React.memo(function DirectoryTableRow({
    row,
    serialNumber,
    bulkSelectionMode,
    isSelected,
    visibleColumns,
    canWrite,
    onToggleSelect,
    onRowAction
}) {
    const navigate = useNavigate();
    const linkable = isLinkedParty(row);

    const openProfile = () => {
        const partyId = row?.party_id;
        if (!partyId || String(partyId).startsWith('temp_')) return;
        const tab = String(row.category || '').trim().toLowerCase() === 'client'
            ? 'client'
            : 'vendor';
        navigate(`/vendor-client-list?tab=${tab}&detail=${encodeURIComponent(partyId)}`, {
            state: {
                partyPreview: { ...row, id: partyId }
            }
        });
    };

    const handleRowClick = () => {
        if (window.getSelection?.()?.toString().trim()) return;
        if (bulkSelectionMode && linkable) onToggleSelect(row.id);
    };

    return (
        <tr
            onClick={handleRowClick}
            className={`group transition-colors ${bulkSelectionMode ? 'cursor-pointer' : ''} ${isSelected && bulkSelectionMode
                ? 'bg-blue-50/60 dark:bg-blue-900/15'
                : 'hover:bg-gray-50/80 dark:hover:bg-white/[0.02]'
                }`}
        >
            {bulkSelectionMode && (
                <td className="px-3 py-2.5 text-center align-top" onClick={(e) => e.stopPropagation()}>
                    <input
                        type="checkbox"
                        checked={isSelected}
                        disabled={!linkable || !canWrite}
                        onChange={() => onToggleSelect(row.id)}
                        className="rounded border-gray-300 dark:border-white/20 cursor-pointer disabled:cursor-not-allowed mt-0.5"
                        aria-label={`Select ${row.name || 'company'}`}
                        title={linkable ? 'Select for bulk action' : 'Not linked to CRM'}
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
                            {linkable ? (
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        openProfile();
                                    }}
                                    className="min-w-0 w-full text-left font-semibold text-gray-900 dark:text-white hover:text-blue-600 dark:hover:text-blue-400 hover:underline leading-snug whitespace-normal break-words [overflow-wrap:anywhere] cursor-pointer transition-colors"
                                    title={`View profile for ${row.name || ''}`}
                                >
                                    {row.name || '—'}
                                </button>
                            ) : (
                                <span
                                    className="min-w-0 w-full whitespace-normal break-words [overflow-wrap:anywhere] leading-snug text-left"
                                    title="Not linked to a CRM party"
                                >
                                    {row.name || <span className="text-gray-400 italic font-normal">—</span>}
                                </span>
                            )}
                        </td>
                    );
                }

                if (col.key === 'category') {
                    const category = row.category || '';
                    return (
                        <td key={col.key} className="px-3 py-2.5 align-top">
                            {category ? (
                                <span className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${getCategoryBadgeClass(category)}`}>
                                    {category}
                                </span>
                            ) : (
                                <span className="text-gray-400">—</span>
                            )}
                        </td>
                    );
                }

                const value = getDirectoryCellValue(col.key, row);
                return (
                    <td
                        key={col.key}
                        className="px-3 py-2.5 align-top text-gray-700 dark:text-gray-300"
                        title={value}
                    >
                        <div className="min-w-0 w-full overflow-hidden whitespace-normal break-words [overflow-wrap:anywhere] leading-snug">
                            {value || <span className="text-gray-400">—</span>}
                        </div>
                    </td>
                );
            })}

            <td
                className={`sticky right-0 z-[1] px-1.5 py-2.5 text-center align-top transition-colors shadow-[-1px_0_0_0_rgba(229,231,235,0.9),-4px_0_8px_-4px_rgba(0,0,0,0.06)] dark:shadow-[-1px_0_0_0_rgba(255,255,255,0.08),-4px_0_8px_-4px_rgba(0,0,0,0.35)] ${isSelected && bulkSelectionMode
                    ? 'bg-blue-50 dark:bg-[#121e33]'
                    : 'bg-white dark:bg-black group-hover:bg-gray-50 dark:group-hover:bg-[#0b0b0b]'
                    }`}
                onClick={(e) => e.stopPropagation()}
            >
                <div className="inline-flex items-center justify-center gap-0.5">
                    {canWrite && (
                        <>
                            <button
                                type="button"
                                onClick={() => onRowAction(row, 'archive')}
                                disabled={!linkable}
                                className="p-1 rounded-md text-gray-400 hover:text-amber-600 hover:bg-gray-100 dark:hover:bg-gh-hover transition cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                                title="Archive party"
                                aria-label={`Archive ${row.name || 'party'}`}
                            >
                                <Archive size={14} />
                            </button>
                            <button
                                type="button"
                                onClick={() => onRowAction(row, 'delete')}
                                disabled={!linkable}
                                className="p-1 rounded-md text-gray-400 hover:text-rose-600 hover:bg-gray-100 dark:hover:bg-gh-hover transition cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                                title="Delete party"
                                aria-label={`Delete ${row.name || 'party'}`}
                            >
                                <Trash2 size={14} />
                            </button>
                        </>
                    )}
                    {!linkable && <span className="text-[9px] text-gray-400 italic">Local</span>}
                </div>
            </td>
        </tr>
    );
});

export const ProjectDirectoryOrgChart = ({
    initialTab = 'directory',
    setExtraBreadcrumbs,
    canWrite = true
}) => {
    const { id: projectId } = useParams();

    const [activeTab, setActiveTab] = useState(
        initialTab === 'chart' ? 'chart' : initialTab === 'assigned' ? 'assigned' : 'directory'
    );

    const [gridRows, setGridRows] = useState([]);
    const [allJobNatures, setAllJobNatures] = useState([]);
    const [projectDetails, setProjectDetails] = useState({ name: '', location: '', client_name: '' });
    const [isLoading, setIsLoading] = useState(true);

    const [directoryFilters, setDirectoryFilters] = useState({ ...EMPTY_DIRECTORY_FILTERS });
    const [searchTerm, setSearchTerm] = useState('');
    const [sortConfig, setSortConfig] = useState({ ...DEFAULT_DIRECTORY_SORT });
    const [bulkSelectionMode, setBulkSelectionMode] = useState(null);
    const [selectedIds, setSelectedIds] = useState(new Set());

    const [visibleColumnKeys, setVisibleColumnKeys] = useState(() =>
        normalizeStoredColumns(readStoredJson(COLUMN_STORAGE_KEY))
    );
    const [pendingAction, setPendingAction] = useState(null);
    const [isConfirmLoading, setIsConfirmLoading] = useState(false);
    const [isImportExportOpen, setIsImportExportOpen] = useState(false);

    const [isLinkCrmModalOpen, setIsLinkCrmModalOpen] = useState(false);
    const [availableContacts, setAvailableContacts] = useState([]);
    const [isLinking, setIsLinking] = useState(false);

    const [orgChartViewMode, setOrgChartViewMode] = useState('full');
    const [focusedCompany, setFocusedCompany] = useState('');

    const importExportRef = useRef(null);

    useEffect(() => {
        if (setExtraBreadcrumbs) {
            setExtraBreadcrumbs([{ label: 'Project Directory & Org Chart' }]);
        }
    }, [setExtraBreadcrumbs, projectId]);

    useEffect(() => {
        if (!isImportExportOpen) return undefined;
        const onOutside = (e) => {
            if (importExportRef.current && !importExportRef.current.contains(e.target)) {
                setIsImportExportOpen(false);
            }
        };
        document.addEventListener('mousedown', onOutside);
        return () => document.removeEventListener('mousedown', onOutside);
    }, [isImportExportOpen]);

    const fetchMetadata = async () => {
        try {
            const res = await api.get('/admin/job-natures');
            if (res.data?.success) {
                setAllJobNatures(res.data.job_natures || []);
            }
        } catch (err) {
            console.error('Failed to fetch job natures:', err);
        }
    };

    const fetchAvailableCrmContacts = useCallback(async () => {
        if (!projectId) return;
        try {
            const res = await generalDocsApi.getAvailableParties(projectId, { limit: 1000 });
            setAvailableContacts(res.parties || []);
        } catch (err) {
            console.error('Failed to fetch CRM contacts:', err);
        }
    }, [projectId]);

    const fetchData = useCallback(async () => {
        if (!projectId) return;
        setIsLoading(true);
        try {
            const orgRes = await generalDocsApi.getOrgChart(projectId);
            const orgData = orgRes?.data || orgRes || {};
            const dirList = orgData.directory || [];
            const partyList = orgData.parties || [];

            setProjectDetails({
                name: orgData.project_name || 'Project',
                location: orgData.project_location || '',
                client_name: orgData.client_name || ''
            });

            const partyMap = new Map();

            dirList.forEach((d) => {
                const masterPartyId = d.contact_id || d.party_id || null;
                const partyKey = masterPartyId
                    ? `party_${masterPartyId}`
                    : (d.company_name || 'unassigned').trim().toLowerCase();

                if (!partyMap.has(partyKey)) {
                    partyMap.set(partyKey, {
                        id: masterPartyId ? `party_row_${masterPartyId}` : `dir_row_${d.id}`,
                        pd_id: d.id,
                        party_id: masterPartyId,
                        name: d.company_name || '',
                        category: d.category || 'Contractor',
                        job_name: d.job_nature || '',
                        address: d.address_line || '',
                        personnel: []
                    });
                }

                const party = partyMap.get(partyKey);
                if (d.contact_person || d.designation || d.id) {
                    party.personnel.push({
                        id: d.id,
                        pd_id: d.id,
                        party_id: masterPartyId,
                        contact_person: d.contact_person || '',
                        designation: d.designation || '',
                        responsibilities: d.responsibilities || '',
                        telephone_no: d.mobile_no || '',
                        email: d.email || '',
                        address: d.address_line || '',
                        is_primary: Boolean(d.is_primary),
                        assigned: Boolean(d.assigned)
                    });
                }
            });

            partyList.forEach((p) => {
                const masterPartyId = p.contact_id || p.party_id || p.id;
                const partyKey = `party_${masterPartyId}`;
                if (!partyMap.has(partyKey)) {
                    partyMap.set(partyKey, {
                        id: `party_row_${masterPartyId}`,
                        party_id: masterPartyId,
                        name: p.name || p.company_name || '',
                        category: p.category || 'Contractor',
                        job_name: p.job_name || p.job_nature || '',
                        address: p.address || '',
                        personnel: []
                    });
                }
            });

            const mappedRows = Array.from(partyMap.values()).map((p) => {
                const primary = p.personnel[0] || {};
                return {
                    ...p,
                    contact_person: primary.contact_person || '',
                    designation: primary.designation || '',
                    responsibilities: primary.responsibilities || '',
                    telephone_no: primary.telephone_no || '',
                    email: primary.email || ''
                };
            });

            setGridRows(mappedRows);
        } catch (err) {
            console.error('Failed to load project directory & parties:', err);
            toast.error('Failed to load project directory data');
        } finally {
            setIsLoading(false);
        }
    }, [projectId]);

    useEffect(() => {
        fetchMetadata();
        fetchData();
        fetchAvailableCrmContacts();
    }, [fetchData, fetchAvailableCrmContacts]);

    const columnRegistry = useMemo(() => getColumnRegistry(), []);
    const columnOptions = useMemo(
        () => columnRegistry.map(({ key, label, required }) => ({ key, label, required })),
        [columnRegistry]
    );
    const activeColumns = useMemo(
        () => visibleColumnKeys
            .map((key) => columnRegistry.find((col) => col.key === key))
            .filter(Boolean),
        [columnRegistry, visibleColumnKeys]
    );

    const filteredRows = useMemo(
        () => gridRows.filter((row) =>
            matchesDirectoryFilters(row, { filters: directoryFilters, searchTerm })
        ),
        [gridRows, directoryFilters, searchTerm]
    );

    const sortedRows = useMemo(() => {
        const rows = [...filteredRows];
        if (!sortConfig?.key || !sortConfig?.direction) return rows;

        const valueFor = (row) => {
            switch (sortConfig.key) {
                case 'name': return row?.name;
                case 'category': return row?.category;
                case 'job_name': return row?.job_name || row?.job_nature;
                case 'contact_person': return row?.contact_person;
                case 'designation': return row?.designation;
                default: return '';
            }
        };
        const lower = (value) => String(value || '').trim().toLowerCase();
        const nameCompare = (a, b) =>
            lower(a?.name).localeCompare(lower(b?.name), undefined, { sensitivity: 'base' });

        return rows.sort((a, b) => {
            const va = lower(valueFor(a));
            const vb = lower(valueFor(b));
            if (!va && !vb) return nameCompare(a, b);
            if (!va) return 1;
            if (!vb) return -1;
            const cmp = va.localeCompare(vb, undefined, { sensitivity: 'base', numeric: true });
            const result = sortConfig.direction === 'asc' ? cmp : -cmp;
            return result !== 0 ? result : nameCompare(a, b);
        });
    }, [filteredRows, sortConfig]);

    const visibleActionableRows = useMemo(
        () => sortedRows.filter(isLinkedParty),
        [sortedRows]
    );
    const allVisibleSelected =
        visibleActionableRows.length > 0 &&
        visibleActionableRows.every((row) => selectedIds.has(row.id));

    const fixedUtilityWidth = (bulkSelectionMode ? 40 : 0) + 56 + 64;
    const tableMinWidth = fixedUtilityWidth + activeColumns.reduce(
        (sum, col) => sum + (Number(col.width) || 160),
        0
    );
    const totalTableColumns = (bulkSelectionMode ? 1 : 0) + 1 + activeColumns.length + 1;

    const filterPopoverProps = useMemo(
        () => buildDirectoryFilterProps({
            records: gridRows,
            filters: directoryFilters,
            setFilters: setDirectoryFilters,
            searchTerm,
            setSearchTerm,
            categoryOptions: CATEGORY_OPTIONS,
            jobOptions: allJobNatures
        }),
        [gridRows, directoryFilters, searchTerm, allJobNatures]
    );

    const hasActiveFilters =
        Boolean(searchTerm.trim()) ||
        Object.values(directoryFilters).some((values) => Array.isArray(values) && values.length > 0);

    const handleSortChange = useCallback((nextSort) => {
        setSortConfig(nextSort);
    }, []);

    const persistColumns = useCallback((keys) => {
        const ordered = normalizeStoredColumns(keys);
        setVisibleColumnKeys(ordered);
        writeStoredJson(COLUMN_STORAGE_KEY, ordered);
        if (sortConfig.key && !ordered.includes(sortConfig.key)) {
            setSortConfig({ ...DEFAULT_DIRECTORY_SORT });
        }
    }, [sortConfig.key]);

    const handleToggleColumn = useCallback((key) => {
        if (key === 'name') return;
        const next = visibleColumnKeys.includes(key)
            ? visibleColumnKeys.filter((item) => item !== key)
            : [...visibleColumnKeys, key];
        persistColumns(next);
    }, [visibleColumnKeys, persistColumns]);

    const handleResetColumns = useCallback(() => {
        persistColumns(DEFAULT_DIRECTORY_COLUMNS);
    }, [persistColumns]);

    const handleReorderColumns = useCallback((fromKey, toKey) => {
        if (!fromKey || !toKey || fromKey === toKey || fromKey === 'name' || toKey === 'name') return;
        const current = [...visibleColumnKeys];
        const fromIdx = current.indexOf(fromKey);
        const toIdx = current.indexOf(toKey);
        if (fromIdx === -1 || toIdx === -1) return;
        const [moved] = current.splice(fromIdx, 1);
        current.splice(toIdx, 0, moved);
        persistColumns(current);
    }, [visibleColumnKeys, persistColumns]);

    const toggleSelectAll = useCallback(() => {
        setSelectedIds((prev) => {
            const next = new Set(prev);
            if (allVisibleSelected) {
                visibleActionableRows.forEach((row) => next.delete(row.id));
            } else {
                visibleActionableRows.forEach((row) => next.add(row.id));
            }
            return next;
        });
    }, [allVisibleSelected, visibleActionableRows]);

    const tableColumns = useMemo(
        () => getDirectoryTableColumns({
            visibleColumns: activeColumns,
            sortConfig,
            onSortChange: handleSortChange,
            bulkSelectionMode,
            fixedUtilityWidth,
            headerCheckbox: (
                <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    disabled={visibleActionableRows.length === 0 || !canWrite}
                    onChange={toggleSelectAll}
                    className="rounded border-gray-300 dark:border-white/20 cursor-pointer disabled:cursor-not-allowed"
                    aria-label="Select all CRM-linked companies"
                />
            )
        }),
        [
            activeColumns, sortConfig, handleSortChange, bulkSelectionMode,
            fixedUtilityWidth, allVisibleSelected, visibleActionableRows.length,
            canWrite, toggleSelectAll
        ]
    );

    const toggleSelectRow = useCallback((rowId) => {
        setSelectedIds((prev) => {
            const next = new Set(prev);
            if (next.has(rowId)) next.delete(rowId);
            else next.add(rowId);
            return next;
        });
    }, []);

    const resetBulkSelection = useCallback(() => {
        setBulkSelectionMode(null);
        setSelectedIds(new Set());
    }, []);

    const openRowAction = useCallback((row, type) => {
        if (!isLinkedParty(row)) {
            toast.info('This directory entry is not linked to a CRM party.');
            return;
        }
        setPendingAction({ type, ids: [row.party_id], names: [row.name || 'Unnamed party'] });
    }, []);

    const openBulkAction = useCallback((type) => {
        const selectedRows = sortedRows.filter((row) => selectedIds.has(row.id));
        const linked = selectedRows.filter(isLinkedParty);
        if (linked.length === 0) {
            toast.info('Select at least one CRM-linked company first.');
            return;
        }
        const skipped = selectedRows.length - linked.length;
        if (skipped > 0) {
            toast.info(`${skipped} local ${skipped === 1 ? 'entry' : 'entries'} skipped (not linked to CRM).`);
        }
        setPendingAction({
            type,
            ids: linked.map((row) => row.party_id),
            names: linked.map((row) => row.name || 'Unnamed party')
        });
    }, [sortedRows, selectedIds]);

    // First click enters selection mode; clicking the active button again applies
    // the action to the selected rows (same behaviour as VendorClientListPage).
    const handleBulkActionButton = useCallback((mode) => {
        if (bulkSelectionMode !== mode) {
            setBulkSelectionMode(mode);
            setSelectedIds(new Set());
        } else if (selectedIds.size > 0) {
            openBulkAction(mode);
        } else {
            resetBulkSelection();
        }
    }, [bulkSelectionMode, selectedIds.size, openBulkAction, resetBulkSelection]);

    const confirmModalConfig = useMemo(() => {
        if (!pendingAction) return {};
        const count = pendingAction.ids.length;
        const noun = count === 1 ? 'party' : 'parties';
        const names = pendingAction.names.slice(0, 3).join(', ') +
            (count > 3 ? ` and ${count - 3} more` : '');
        if (pendingAction.type === 'delete') {
            return {
                title: `Delete ${count} ${noun} permanently?`,
                message: `This permanently removes ${names}. Linked records should be archived instead. This cannot be undone.`,
                confirmText: 'Delete Permanently',
                variant: 'danger'
            };
        }
        return {
            title: `Archive ${count} ${noun}?`,
            message: `Archiving hides ${names} from active lists. You can restore them anytime from Archived.`,
            confirmText: `Archive ${noun === 'party' ? 'Party' : 'Parties'}`,
            variant: 'warning'
        };
    }, [pendingAction]);

    const handleConfirmAction = useCallback(async () => {
        if (!pendingAction || isConfirmLoading) return;
        setIsConfirmLoading(true);
        try {
            if (pendingAction.type === 'archive') {
                await Promise.all(pendingAction.ids.map((id) => partyApi.archive(id, null)));
                toast.success(`Archived ${pendingAction.ids.length} ${pendingAction.ids.length === 1 ? 'party' : 'parties'}`);
            } else {
                await partyApi.removeMany(pendingAction.ids, null);
                toast.success(`Deleted ${pendingAction.ids.length} ${pendingAction.ids.length === 1 ? 'party' : 'parties'}`);
            }
            setPendingAction(null);
            resetBulkSelection();
            setSelectedIds(new Set());
            await fetchData();
            await fetchAvailableCrmContacts();
        } catch (err) {
            console.error('Directory bulk action failed:', err);
            toast.error(err?.response?.data?.message || 'Action failed. Please try again.');
        } finally {
            setIsConfirmLoading(false);
        }
    }, [pendingAction, isConfirmLoading, fetchData, fetchAvailableCrmContacts, resetBulkSelection]);

    const handleExport = useCallback(async (format) => {
        setIsImportExportOpen(false);
        const exportColumns = activeColumns.map((col) => ({
            key: col.key,
            label: typeof col.label === 'string' ? col.label : col.key
        }));
        if (exportColumns.length === 0 || sortedRows.length === 0) {
            toast.info('No rows to export.');
            return;
        }
        const exportRows = sortedRows.map((row) => {
            const out = {};
            exportColumns.forEach((col) => {
                out[col.key] = col.key === 'personnel_count'
                    ? (Array.isArray(row.personnel) ? row.personnel.length : 0)
                    : (getDirectoryCellValue(col.key, row) || '');
            });
            return out;
        });
        try {
            if (format === 'xlsx') {
                await exportToExcelFile(exportRows, exportColumns, 'Project Directory');
            } else {
                exportToCSVFile(exportRows, exportColumns, 'Project Directory');
            }
        } catch (err) {
            console.error('Directory export failed:', err);
            toast.error('Export failed. Please try again.');
        }
    }, [activeColumns, sortedRows]);

    const handleCommitLinkContacts = useCallback(async (selectedIdsFromModal) => {
        if (!selectedIdsFromModal || selectedIdsFromModal.length === 0) return;
        setIsLinking(true);
        try {
            await generalDocsApi.addParties(projectId, selectedIdsFromModal);
            toast.success(`Linked ${selectedIdsFromModal.length} parties from CRM into project`);
            setIsLinkCrmModalOpen(false);
            await fetchData();
            await fetchAvailableCrmContacts();
        } catch (err) {
            console.error('Failed to link CRM contacts:', err);
            toast.error(err.response?.data?.message || 'Failed to link CRM contacts');
        } finally {
            setIsLinking(false);
        }
    }, [projectId, fetchData, fetchAvailableCrmContacts]);

    // Org chart keeps its original data source and behaviour.
    const getParentCompanyName = useCallback((rowIndex) => {
        for (let i = rowIndex - 1; i >= 0; i--) {
            const name = (gridRows[i]?.name || gridRows[i]?.company_name || '').trim();
            if (name) return name;
        }
        return null;
    }, [gridRows]);

    const uniqueParties = useMemo(() => {
        const map = new Map();
        gridRows.forEach((r, idx) => {
            const name = (r.name || r.company_name || getParentCompanyName(idx) || '').trim();
            if (name && !map.has(name.toLowerCase())) {
                map.set(name.toLowerCase(), {
                    id: r.party_id || r.id,
                    name,
                    category: r.category || 'Contractor',
                    job_name: r.job_name || '',
                    address: r.address || ''
                });
            }
        });
        return Array.from(map.values());
    }, [gridRows, getParentCompanyName]);

    const orgChartTree = useMemo(
        () => buildOrgChartTree(gridRows, projectDetails, orgChartViewMode, focusedCompany, getParentCompanyName),
        [gridRows, projectDetails, orgChartViewMode, focusedCompany, getParentCompanyName]
    );

    const handleJumpToCompanyPersonnel = useCallback(() => {
        setActiveTab('directory');
    }, []);

    const renderBulkActionButton = (mode) => {
        const isCurrent = bulkSelectionMode === mode;
        const Icon = mode === 'archive' ? Archive : Trash2;
        const hoverCls = mode === 'archive'
            ? 'hover:text-amber-600 hover:bg-amber-50 dark:hover:text-amber-400 dark:hover:bg-amber-500/10'
            : 'hover:text-rose-600 hover:bg-rose-50 dark:hover:text-rose-400 dark:hover:bg-rose-500/10';
        return (
            <button
                key={mode}
                type="button"
                onClick={() => handleBulkActionButton(mode)}
                title={
                    mode === 'archive'
                        ? (isCurrent ? 'Archive selected parties' : 'Select parties to archive')
                        : (isCurrent ? 'Delete selected parties' : 'Select parties to delete')
                }
                className={`p-1.5 rounded-lg border transition cursor-pointer ${isCurrent
                    ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                    : `border-gray-200 dark:border-white/10 text-gray-500 dark:text-gray-400 ${hoverCls}`
                    }`}
            >
                <Icon size={13} />
            </button>
        );
    };

    const renderViewSwitcher = () => (
        <div className="bg-gray-100 dark:bg-white/5 p-0.5 rounded-lg flex items-center border border-gray-200/60 dark:border-white/10 shrink-0">
            {[
                { key: 'directory', label: 'Directory', icon: FileSpreadsheet },
                { key: 'assigned', label: 'Assigned Members', icon: UserCheck },
                { key: 'chart', label: 'Organisation Chart', icon: Network }
            ].map(({ key, label, icon: Icon }) => {
                const isActive = activeTab === key;
                return (
                    <button
                        key={key}
                        type="button"
                        onClick={() => setActiveTab(key)}
                        className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs transition-all cursor-pointer ${isActive
                            ? 'font-semibold bg-white dark:bg-[#161616] text-blue-600 dark:text-blue-400 shadow-xs'
                            : 'font-medium text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                            }`}
                    >
                        <Icon size={13} />
                        <span>{label}</span>
                    </button>
                );
            })}
        </div>
    );

    return (
        <div className="flex-1 min-h-0 flex flex-col h-full overflow-hidden bg-white dark:bg-black font-sans text-left">
            {activeTab === 'chart' && (
                <div className="px-4 py-2 border-b border-gray-200 dark:border-white/10 shrink-0 bg-white dark:bg-[#0d1117] flex items-center justify-between">
                    {renderViewSwitcher()}
                </div>
            )}

            {activeTab === 'assigned' ? (
                <ProjectAssignedMembers
                    embedded
                    canWrite={canWrite}
                    toolbarPrefix={renderViewSwitcher()}
                />
            ) : activeTab === 'directory' ? (
                <>
                    {/* Toolbar — VendorClientListPage layout */}
                    <div className="px-4 py-2.5 border-b border-gray-200 dark:border-white/10 flex flex-wrap items-center justify-between gap-2.5 shrink-0 bg-white dark:bg-[#0d1117]">
                        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
                            {renderViewSwitcher()}

                            <div className="relative w-full sm:w-64">
                                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
                                <input
                                    type="text"
                                    value={searchTerm}
                                    onChange={(e) => setSearchTerm(e.target.value)}
                                    placeholder="Search companies, contacts, phone..."
                                    className="w-full pl-8 pr-7 py-1.5 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-lg text-xs text-gray-900 dark:text-gray-100 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 transition"
                                />
                                {searchTerm && (
                                    <button
                                        type="button"
                                        onClick={() => setSearchTerm('')}
                                        aria-label="Clear search"
                                        className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 cursor-pointer"
                                    >
                                        <X size={13} />
                                    </button>
                                )}
                            </div>

                            <FilterPopover
                                {...filterPopoverProps}
                                align="left"
                                columnOptions={columnOptions}
                                visibleColumnKeys={visibleColumnKeys}
                                onToggleColumn={handleToggleColumn}
                                onResetColumns={handleResetColumns}
                            />
                            {hasActiveFilters && (
                                <span className="text-[11px] font-semibold text-gray-500 dark:text-gray-400">
                                    Showing <strong className="text-blue-600 dark:text-blue-400">{filteredRows.length}</strong> of {gridRows.length}
                                </span>
                            )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                            {canWrite && (
                                <button
                                    type="button"
                                    onClick={() => setIsLinkCrmModalOpen(true)}
                                    className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold transition shadow-xs cursor-pointer flex items-center gap-1.5"
                                >
                                    <UserPlus size={13} className="stroke-[2.5]" />
                                    <span>Import from CRM</span>
                                </button>
                            )}

                            <div className="relative" ref={importExportRef}>
                                <button
                                    type="button"
                                    onClick={() => setIsImportExportOpen((prev) => !prev)}
                                    className="flex items-center gap-1.5 px-2.5 py-1.5 bg-gray-100 hover:bg-gray-200 dark:bg-white/5 dark:hover:bg-white/10 border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-300 rounded-lg text-xs font-bold transition cursor-pointer"
                                >
                                    <ArrowUpDown size={13} className="text-blue-500" />
                                    <span>Export</span>
                                    <ChevronDown
                                        size={11}
                                        className={`transition-transform duration-200 ${isImportExportOpen ? 'rotate-180' : ''}`}
                                    />
                                </button>
                                {isImportExportOpen && (
                                    <div className="absolute right-0 top-full mt-1 w-56 bg-white dark:bg-[#161b22] border border-gray-200 dark:border-white/10 rounded-lg shadow-xl z-50 py-1 text-xs text-gray-700 dark:text-gray-200 animate-in fade-in zoom-in-95">
                                        <button
                                            type="button"
                                            onClick={() => handleExport('xlsx')}
                                            className="w-full text-left px-3 py-1.5 hover:bg-blue-50 dark:hover:bg-white/5 flex items-center gap-2 font-semibold text-emerald-600 dark:text-emerald-400 cursor-pointer"
                                        >
                                            <FileSpreadsheet size={13} />
                                            <span>Export Excel (.xlsx)</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => handleExport('csv')}
                                            className="w-full text-left px-3 py-1.5 hover:bg-blue-50 dark:hover:bg-white/5 flex items-center gap-2 cursor-pointer"
                                        >
                                            <FileText size={13} className="text-blue-500" />
                                            <span>Export CSV (.csv)</span>
                                        </button>
                                    </div>
                                )}
                            </div>

                            {canWrite && (
                                <div className="flex items-center gap-1.5">
                                    {renderBulkActionButton('archive')}
                                    {renderBulkActionButton('delete')}
                                    {bulkSelectionMode && (
                                        <button
                                            type="button"
                                            onClick={resetBulkSelection}
                                            className="p-1.5 rounded-lg text-gray-500 hover:text-rose-600 dark:text-gray-400 dark:hover:text-rose-400 border border-gray-200 dark:border-white/10 transition-colors cursor-pointer"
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

                    {/* Read-only table */}
                    <CustomTable
                        columns={tableColumns}
                        onReorderColumns={handleReorderColumns}
                        isLoading={isLoading}
                        isEmpty={!isLoading && sortedRows.length === 0}
                        emptyText={
                            <div className="max-w-md mx-auto py-6">
                                <p className="text-sm font-semibold text-gray-600 dark:text-gray-300">
                                    {hasActiveFilters ? 'No matching companies found' : 'No companies found'}
                                </p>
                                <p className="text-xs text-gray-400 mt-1">
                                    {hasActiveFilters
                                        ? 'Adjust or clear your search or filter criteria.'
                                        : 'Import parties from CRM to build the project directory.'}
                                </p>
                            </div>
                        }
                        emptyColSpan={totalTableColumns}
                        stickyHeader
                        density="compact"
                        containerClassName="flex-1 min-h-0 overflow-y-auto"
                        tableClassName="table-fixed"
                        minWidth={tableMinWidth}
                        storageKey="mano_project_directory_widths_v1"
                    >
                        {sortedRows.map((row, idx) => (
                            <DirectoryTableRow
                                key={row.id}
                                row={row}
                                serialNumber={idx + 1}
                                bulkSelectionMode={bulkSelectionMode}
                                isSelected={selectedIds.has(row.id)}
                                visibleColumns={activeColumns}
                                canWrite={canWrite}
                                onToggleSelect={toggleSelectRow}
                                onRowAction={openRowAction}
                            />
                        ))}
                    </CustomTable>

                    {/* Status bar */}
                    <div className="px-4 py-2 border-t border-gray-200 dark:border-white/10 bg-gray-50/60 dark:bg-white/[0.01] text-[11px] text-gray-500 dark:text-gray-400 flex flex-wrap items-center justify-between gap-3 shrink-0">
                        <span>
                            Showing <strong className="text-gray-800 dark:text-gray-200">{sortedRows.length}</strong> of{' '}
                            <strong className="text-gray-800 dark:text-gray-200">{gridRows.length}</strong> companies
                        </span>
                        {bulkSelectionMode && (
                            <span className="font-semibold text-blue-600 dark:text-blue-400">
                                {selectedIds.size} selected
                            </span>
                        )}
                    </div>
                </>
            ) : (
                /* Organisation Chart — unchanged */
                <OrgChartCanvas
                    orgChartTree={orgChartTree}
                    orgChartViewMode={orgChartViewMode}
                    setOrgChartViewMode={setOrgChartViewMode}
                    focusedCompany={focusedCompany}
                    setFocusedCompany={setFocusedCompany}
                    uniqueParties={uniqueParties}
                    canWrite={canWrite}
                    onJumpToCompany={handleJumpToCompanyPersonnel}
                    onAddCompany={() => setIsLinkCrmModalOpen(true)}
                    onSwitchToDirectory={() => setActiveTab('directory')}
                />
            )}

            <CrmLinkModal
                isOpen={isLinkCrmModalOpen}
                onClose={() => setIsLinkCrmModalOpen(false)}
                availableContacts={availableContacts}
                onLinkContacts={handleCommitLinkContacts}
                isLinking={isLinking}
            />

            <ConfirmModal
                isOpen={Boolean(pendingAction)}
                onClose={() => !isConfirmLoading && setPendingAction(null)}
                onConfirm={handleConfirmAction}
                isLoading={isConfirmLoading}
                {...confirmModalConfig}
            />
        </div>
    );
};

export default ProjectDirectoryOrgChart;
