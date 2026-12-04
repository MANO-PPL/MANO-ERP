import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
    Settings,
    Briefcase,
    Layers,
    Building2,
    BadgeCheck,
    Search,
    Plus,
    Edit3,
    Check,
    Trash2,
    RefreshCw,
    X,
    Loader2,
    Info
} from 'lucide-react';
import { toast } from 'react-toastify';
import api from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import LogoLoader from '../../components/LogoLoader';
import ConfirmModal from '../../components/ConfirmModal';

const SETTINGS_SECTIONS = [
    {
        id: 'job_natures',
        label: 'Nature of Jobs',
        subtitle: 'Classifications for work scope & trade',
        description: 'Define job nature and scope of work options used across Clients and Vendors.',
        icon: Briefcase,
        endpoint: '/admin/job-natures',
        listKey: 'job_natures',
        nameKey: 'job_name',
        singularLabel: 'Nature of Job',
        supportsRename: false,
        addPlaceholder: 'Add new nature of job...',
        searchPlaceholder: 'Search nature of jobs...',
        emptyLabel: 'No job natures configured yet',
        noMatchLabel: 'No matching job natures'
    },
    {
        id: 'sectors',
        label: 'Sectors',
        subtitle: 'Industry & business domains',
        description: 'Manage industry and business sectors assigned to Client accounts.',
        icon: Layers,
        endpoint: '/admin/sectors',
        listKey: 'sectors',
        nameKey: 'sector_name',
        singularLabel: 'Sector',
        supportsRename: false,
        addPlaceholder: 'Add new sector...',
        searchPlaceholder: 'Search sectors...',
        emptyLabel: 'No sectors configured yet',
        noMatchLabel: 'No matching sectors'
    },
    {
        id: 'departments',
        label: 'Departments',
        subtitle: 'Company teams & organizational units',
        description: 'Manage departments assigned to employee accounts across the organization.',
        icon: Building2,
        endpoint: '/admin/departments',
        listKey: 'departments',
        nameKey: 'dept_name',
        singularLabel: 'Department',
        supportsRename: true,
        addPlaceholder: 'Add new department...',
        searchPlaceholder: 'Search departments...',
        emptyLabel: 'No departments configured yet',
        noMatchLabel: 'No matching departments'
    },
    {
        id: 'designations',
        label: 'Designations',
        subtitle: 'Employee job titles & roles',
        description: 'Manage employee designations and role titles assigned across teams.',
        icon: BadgeCheck,
        endpoint: '/admin/designations',
        listKey: 'designations',
        nameKey: 'desg_name',
        singularLabel: 'Designation',
        supportsRename: true,
        addPlaceholder: 'Add new designation...',
        searchPlaceholder: 'Search designations...',
        emptyLabel: 'No designations configured yet',
        noMatchLabel: 'No matching designations'
    }
];

/**
 * Reusable metadata management panel for an individual reference list
 * (e.g., Nature of Jobs or Sectors) inside SettingsPage.
 */
const MetadataSettingsSection = ({ section, canManage }) => {
    const [items, setItems] = useState([]);
    const [newItemName, setNewItemName] = useState('');
    const [searchTerm, setSearchTerm] = useState('');
    const [isLoading, setIsLoading] = useState(true);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [editingId, setEditingId] = useState(null);
    const [editingName, setEditingName] = useState('');
    const [isRenaming, setIsRenaming] = useState(false);
    const [deleteTarget, setDeleteTarget] = useState(null);
    const [isDeleting, setIsDeleting] = useState(false);

    const {
        label,
        description,
        icon: SectionIcon,
        endpoint,
        listKey,
        nameKey,
        singularLabel,
        supportsRename,
        addPlaceholder,
        searchPlaceholder,
        emptyLabel,
        noMatchLabel
    } = section;

    const fetchItems = useCallback(async () => {
        setIsLoading(true);
        try {
            const res = await api.get(endpoint);
            if (res.data?.success) {
                const list = res.data[listKey] || res.data.data || [];
                setItems(Array.isArray(list) ? list : []);
            }
        } catch (err) {
            console.error(`Error fetching ${listKey}:`, err);
            toast.error(`Failed to load ${label.toLowerCase()}`);
        } finally {
            setIsLoading(false);
        }
    }, [endpoint, listKey, label]);

    useEffect(() => {
        setNewItemName('');
        setSearchTerm('');
        setEditingId(null);
        setEditingName('');
        setDeleteTarget(null);
        fetchItems();
    }, [fetchItems]);

    const filteredItems = useMemo(() => {
        const sorted = [...items].sort((a, b) =>
            String(a?.[nameKey] || '').localeCompare(String(b?.[nameKey] || ''))
        );
        if (!searchTerm.trim()) return sorted;
        const q = searchTerm.trim().toLowerCase();
        return sorted.filter((item) =>
            String(item?.[nameKey] || '').toLowerCase().includes(q)
        );
    }, [items, nameKey, searchTerm]);

    const handleAdd = async (e) => {
        e.preventDefault();
        const trimmed = newItemName.trim();
        if (!trimmed || isSubmitting || !canManage) return;

        const exists = items.some(
            (item) => String(item?.[nameKey] || '').trim().toLowerCase() === trimmed.toLowerCase()
        );
        if (exists) {
            toast.warning(`"${trimmed}" already exists in ${label}`);
            return;
        }

        setIsSubmitting(true);
        try {
            const res = await api.post(endpoint, { [nameKey]: trimmed });
            if (res.data?.success) {
                toast.success(`Added "${trimmed}"`);
                setNewItemName('');
                await fetchItems();
            }
        } catch (err) {
            toast.error(err.response?.data?.message || `Failed to add ${label.toLowerCase()} item`);
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleRename = async (item) => {
        const trimmed = editingName.trim();
        if (!trimmed || isRenaming || !canManage) return;

        if (trimmed === String(item?.[nameKey] || '').trim()) {
            setEditingId(null);
            setEditingName('');
            return;
        }

        const exists = items.some(
            (other) =>
                other.id !== item.id &&
                String(other?.[nameKey] || '').trim().toLowerCase() === trimmed.toLowerCase()
        );
        if (exists) {
            toast.warning(`"${trimmed}" already exists in ${label}`);
            return;
        }

        setIsRenaming(true);
        try {
            const res = await api.put(`${endpoint}/${item.id}`, { [nameKey]: trimmed });
            if (res.data?.success !== false) {
                toast.success(`Renamed to "${trimmed}"`);
                setEditingId(null);
                setEditingName('');
                await fetchItems();
            }
        } catch (err) {
            toast.error(err.response?.data?.message || `Failed to rename ${singularLabel.toLowerCase()}`);
        } finally {
            setIsRenaming(false);
        }
    };

    const handleConfirmDelete = async () => {
        if (!deleteTarget || isDeleting || !canManage) return;

        setIsDeleting(true);
        try {
            const res = await api.delete(`${endpoint}/${deleteTarget.id}`);
            if (res.data?.success) {
                toast.success(`Deleted "${deleteTarget[nameKey]}"`);
                setDeleteTarget(null);
                await fetchItems();
            }
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to delete item');
        } finally {
            setIsDeleting(false);
        }
    };

    return (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            {/* Section Header */}
            <div className="px-6 py-4 border-b border-gray-200 dark:border-white/10 flex items-start justify-between gap-4 shrink-0 bg-gray-50/40 dark:bg-white/[0.01]">
                <div className="flex items-start gap-3">
                    <div className="p-2 rounded-xl bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 border border-blue-100 dark:border-blue-800/40 shrink-0">
                        <SectionIcon size={18} />
                    </div>
                    <div>
                        <div className="flex items-center gap-2">
                            <h2 className="text-base font-bold text-gray-900 dark:text-white">{label}</h2>
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300">
                                {items.length}
                            </span>
                        </div>
                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{description}</p>
                    </div>
                </div>

                <button
                    type="button"
                    onClick={fetchItems}
                    disabled={isLoading}
                    className="p-2 text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-white rounded-lg border border-gray-200 dark:border-white/10 hover:bg-gray-100 dark:hover:bg-white/5 transition cursor-pointer disabled:opacity-50"
                    title="Refresh list"
                >
                    <RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} />
                </button>
            </div>

            <div className="flex-1 min-h-0 flex flex-col p-6 gap-4 overflow-hidden max-w-3xl w-full">
                {!canManage && (
                    <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/40 text-xs text-amber-800 dark:text-amber-300 font-medium shrink-0">
                        <Info size={14} className="shrink-0" />
                        <span>View only. Administrator access is required to add or remove items.</span>
                    </div>
                )}

                {/* Add & Search Controls */}
                <div className="flex flex-col sm:flex-row gap-3 shrink-0">
                    {canManage && (
                        <form onSubmit={handleAdd} className="flex-1 flex gap-2">
                            <input
                                type="text"
                                placeholder={addPlaceholder}
                                value={newItemName}
                                onChange={(e) => setNewItemName(e.target.value)}
                                className="flex-1 bg-white dark:bg-[#161b22] border border-gray-200 dark:border-white/10 rounded-lg px-3.5 py-2 text-xs font-medium text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                                required
                            />
                            <button
                                type="submit"
                                disabled={isSubmitting || !newItemName.trim()}
                                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition shadow-xs cursor-pointer disabled:cursor-not-allowed shrink-0"
                            >
                                {isSubmitting ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} className="stroke-[2.5]" />}
                                <span>Add</span>
                            </button>
                        </form>
                    )}

                    <div className="relative sm:w-64">
                        <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
                        <input
                            type="text"
                            placeholder={searchPlaceholder}
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            className="w-full pl-8 pr-7 py-2 bg-gray-50 dark:bg-[#161b22] border border-gray-200 dark:border-white/10 rounded-lg text-xs font-medium text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                        {searchTerm && (
                            <button
                                type="button"
                                onClick={() => setSearchTerm('')}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 cursor-pointer"
                            >
                                <X size={12} />
                            </button>
                        )}
                    </div>
                </div>

                {/* Items List */}
                <div className="flex-1 min-h-0 flex flex-col border border-gray-200 dark:border-white/10 rounded-xl bg-white dark:bg-[#161b22] overflow-hidden">
                    <div className="px-4 py-2 border-b border-gray-100 dark:border-white/5 bg-gray-50/70 dark:bg-white/[0.02] flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-gray-400 shrink-0">
                        <span>Name</span>
                        <span>
                            {searchTerm ? `Showing ${filteredItems.length} of ${items.length}` : `${items.length} Total`}
                        </span>
                    </div>

                    <div className="flex-1 overflow-y-auto divide-y divide-gray-100 dark:divide-white/5">
                        {isLoading ? (
                            <div className="flex items-center justify-center py-12">
                                <LogoLoader text={`Loading ${label}...`} size="sm" fullPage={false} />
                            </div>
                        ) : filteredItems.length > 0 ? (
                            filteredItems.map((item) => {
                                const isEditingRow = supportsRename && editingId === item.id;
                                return (
                                    <div
                                        key={item.id}
                                        className="px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-gray-50 dark:hover:bg-white/[0.02] transition-colors group"
                                    >
                                        {isEditingRow ? (
                                            <form
                                                onSubmit={(e) => {
                                                    e.preventDefault();
                                                    handleRename(item);
                                                }}
                                                className="flex-1 flex items-center gap-2"
                                            >
                                                <input
                                                    type="text"
                                                    autoFocus
                                                    value={editingName}
                                                    disabled={isRenaming}
                                                    onChange={(e) => setEditingName(e.target.value)}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Escape') {
                                                            setEditingId(null);
                                                            setEditingName('');
                                                        }
                                                    }}
                                                    className="flex-1 bg-white dark:bg-[#0d1117] border border-blue-500 rounded-md px-2.5 py-1 text-xs font-medium text-gray-900 dark:text-white focus:outline-none"
                                                />
                                                <button
                                                    type="submit"
                                                    disabled={isRenaming || !editingName.trim()}
                                                    className="p-1.5 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-900/20 rounded-md transition cursor-pointer disabled:opacity-50"
                                                    title="Save"
                                                >
                                                    {isRenaming ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={isRenaming}
                                                    onClick={() => {
                                                        setEditingId(null);
                                                        setEditingName('');
                                                    }}
                                                    className="p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5 rounded-md transition cursor-pointer"
                                                    title="Cancel"
                                                >
                                                    <X size={14} />
                                                </button>
                                            </form>
                                        ) : (
                                            <>
                                                <span className="text-xs font-medium text-gray-800 dark:text-gray-200">
                                                    {item[nameKey]}
                                                </span>
                                                {canManage && (
                                                    <div className="flex items-center gap-1">
                                                        {supportsRename && (
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    setEditingId(item.id);
                                                                    setEditingName(item[nameKey] || '');
                                                                }}
                                                                className="p-1.5 text-gray-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/20 rounded-md opacity-70 group-hover:opacity-100 transition-all cursor-pointer"
                                                                title={`Rename ${item[nameKey]}`}
                                                            >
                                                                <Edit3 size={14} />
                                                            </button>
                                                        )}
                                                        <button
                                                            type="button"
                                                            onClick={() => setDeleteTarget(item)}
                                                            className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-md opacity-70 group-hover:opacity-100 transition-all cursor-pointer"
                                                            title={`Delete ${item[nameKey]}`}
                                                        >
                                                            <Trash2 size={14} />
                                                        </button>
                                                    </div>
                                                )}
                                            </>
                                        )}
                                    </div>
                                );
                            })
                        ) : (
                            <div className="text-center py-12 text-xs text-gray-500 dark:text-gray-400">
                                {searchTerm ? noMatchLabel : emptyLabel}
                            </div>
                        )}
                    </div>
                </div>
            </div>

            <ConfirmModal
                isOpen={Boolean(deleteTarget)}
                onClose={() => {
                    if (!isDeleting) setDeleteTarget(null);
                }}
                onConfirm={handleConfirmDelete}
                title={`Delete ${singularLabel}?`}
                message={`Are you sure you want to delete "${deleteTarget?.[nameKey] || ''}"? Existing records referencing it may lose this classification.`}
                confirmText="Delete"
                variant="danger"
                isLoading={isDeleting}
            />
        </div>
    );
};

/**
 * ERP-wide Settings page hosting configurable reference lists and system settings.
 */
const SettingsPage = () => {
    const { isAdmin } = useAuth();
    const [activeSectionId, setActiveSectionId] = useState(SETTINGS_SECTIONS[0].id);

    const activeSection =
        SETTINGS_SECTIONS.find((s) => s.id === activeSectionId) || SETTINGS_SECTIONS[0];

    return (
        <div className="flex-1 flex flex-col overflow-hidden bg-white dark:bg-[#0d1117] h-full">
            {/* Page Header */}
            <div className="px-6 py-4 border-b border-gray-200 dark:border-white/10 shrink-0">
                <h1 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
                    <Settings size={19} className="text-blue-500" />
                    <span>Settings</span>
                </h1>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    Manage ERP-wide reference lists and configuration
                </p>

                {/* Mobile / Compact Tabs */}
                <div className="flex md:hidden gap-1.5 mt-3 overflow-x-auto">
                    {SETTINGS_SECTIONS.map((sec) => {
                        const Icon = sec.icon;
                        const isActive = sec.id === activeSectionId;
                        return (
                            <button
                                key={sec.id}
                                type="button"
                                onClick={() => setActiveSectionId(sec.id)}
                                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer whitespace-nowrap ${
                                    isActive
                                        ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-800'
                                        : 'bg-white dark:bg-white/5 text-gray-600 dark:text-gray-400 border-gray-200 dark:border-white/10'
                                }`}
                            >
                                <Icon size={13} />
                                <span>{sec.label}</span>
                            </button>
                        );
                    })}
                </div>
            </div>

            {/* Body: Left Settings Navigation + Active Panel */}
            <div className="flex-1 min-h-0 flex overflow-hidden">
                <aside className="hidden md:flex w-64 shrink-0 border-r border-gray-200 dark:border-white/10 bg-gray-50/50 dark:bg-white/[0.01] flex-col p-3 gap-1 overflow-y-auto">
                    <p className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-gray-400">
                        Reference Lists
                    </p>
                    {SETTINGS_SECTIONS.map((sec) => {
                        const Icon = sec.icon;
                        const isActive = sec.id === activeSectionId;
                        return (
                            <button
                                key={sec.id}
                                type="button"
                                onClick={() => setActiveSectionId(sec.id)}
                                className={`w-full text-left px-3 py-2.5 rounded-xl flex items-start gap-2.5 transition cursor-pointer ${
                                    isActive
                                        ? 'bg-blue-50 dark:bg-blue-900/25 text-blue-600 dark:text-blue-400 shadow-2xs'
                                        : 'text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5'
                                }`}
                            >
                                <Icon size={15} className="mt-0.5 shrink-0" />
                                <div className="min-w-0">
                                    <p className="text-xs font-bold leading-tight">{sec.label}</p>
                                    <p className="text-[10px] text-gray-500 dark:text-gray-400 mt-0.5 truncate">
                                        {sec.subtitle}
                                    </p>
                                </div>
                            </button>
                        );
                    })}
                </aside>

                <MetadataSettingsSection section={activeSection} canManage={isAdmin} />
            </div>
        </div>
    );
};

export default SettingsPage;
