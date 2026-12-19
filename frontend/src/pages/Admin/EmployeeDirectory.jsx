import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Edit3, Plus, Search, Trash2, X } from 'lucide-react';
import CustomTable from '../../components/CustomTable';
import FilterPopover, { uniqueSorted } from '../../components/FilterPopover';
import SortableColumnHeader, { DEFAULT_CATALOG_SORT, NAME_SORT_OPTIONS, sortCatalogItems } from '../../components/SortableColumnHeader';
import { adminApi } from '../../services/adminApi';
import { ExcelExportButton } from '../../components/common/ExcelExportButton';

const STICKY_ACTION_CLS = 'sticky right-0 z-[1] px-3 py-2 text-center whitespace-nowrap transition-colors bg-white dark:bg-[#0d1117] group-hover:bg-gray-50 dark:group-hover:bg-[#131820] shadow-[-1px_0_0_0_rgba(229,231,235,0.9),-4px_0_8px_-4px_rgba(0,0,0,0.06)] dark:shadow-[-1px_0_0_0_rgba(255,255,255,0.08),-4px_0_8px_-4px_rgba(0,0,0,0.35)]';
const EXPORT_COLS = [
    { key: 'name', label: 'Employee Name' },
    { key: 'email', label: 'Email Address' },
    { key: 'department', label: 'Department' },
    { key: 'desg_name', label: 'Designation / Role' },
    { key: 'phone_no', label: 'Phone Number' },
    { key: 'user_type', label: 'Account Type' }
];
const FILTER_DEFS = [
    { key: 'departments', refKey: 'departments', refField: 'dept_name', userField: 'department', label: 'Departments', singular: 'department' },
    { key: 'designations', refKey: 'designations', refField: 'desg_name', userField: 'desg_name', label: 'Designations', singular: 'designation' }
];
const COL_DEFS = [
    { key: 'name', label: 'Employee', width: 220, minWidth: 160, sortOptions: NAME_SORT_OPTIONS },
    { key: 'email', label: 'Email Address', width: 230, minWidth: 170, sortable: false },
    { key: 'department', label: 'Department', width: 170, minWidth: 130 },
    { key: 'desg_name', label: 'Designation', width: 170, minWidth: 130 },
    { key: 'phone_no', label: 'Phone', width: 145, minWidth: 120, sortable: false },
    { key: 'user_type', label: 'Account Type', width: 125, minWidth: 105 }
];

const cleanVal = (v) => (v && v !== '-' ? String(v).trim() : '');
const getInitials = (name) =>
    String(name || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((p) => p[0].toUpperCase())
        .join('') || '?';

export default function EmployeeDirectory({ users = [], loading = false, canWrite = false, onOpen, onDelete, onCreate, onManage }) {
    const [query, setQuery] = useState('');
    const [filters, setFilters] = useState({ departments: [], designations: [] });
    const [sortConfig, setSortConfig] = useState(() => ({ ...DEFAULT_CATALOG_SORT }));
    const [refs, setRefs] = useState({ departments: [], designations: [] });

    const loadRefs = useCallback(() => {
        let active = true;
        Promise.allSettled([adminApi.listReference('departments'), adminApi.listReference('designations')]).then(([d, g]) => {
            if (active) {
                setRefs({
                    departments: d.status === 'fulfilled' && Array.isArray(d.value) ? d.value : [],
                    designations: g.status === 'fulfilled' && Array.isArray(g.value) ? g.value : []
                });
            }
        });
        return () => { active = false; };
    }, []);

    useEffect(() => loadRefs(), [loadRefs, users]);

    const filterFields = useMemo(() => FILTER_DEFS.map(({ key, refField, userField, label, singular }) => {
        const opts = uniqueSorted([...refs[key].map((r) => r?.[refField]), ...users.map((u) => u?.[userField])], cleanVal);
        return {
            key, label, searchable: true, menuMaxHeightClass: 'max-h-60',
            options: opts.map((v) => ({ value: v, label: v })),
            placeholder: `All ${label}`, searchPlaceholder: `Search ${singular}...`,
            emptyLabel: `No ${key} found`, noMatchLabel: `No matching ${key}`,
            selected: filters[key],
            onToggle: (val) => setFilters((p) => ({ ...p, [key]: p[key].includes(val) ? p[key].filter((x) => x !== val) : [...p[key], val] })),
            onClear: () => setFilters((p) => ({ ...p, [key]: [] }))
        };
    }), [refs, users, filters]);

    const sortedRows = useMemo(() => {
        const term = query.trim().toLowerCase();
        const filtered = users.filter((u) => {
            const dept = cleanVal(u.department);
            const desg = cleanVal(u.desg_name);
            return (
                (!filters.departments.length || filters.departments.includes(dept)) &&
                (!filters.designations.length || filters.designations.includes(desg)) &&
                (!term || [u.name, u.email, u.phone_no, u.user_code, dept, desg].some((v) => String(v ?? '').toLowerCase().includes(term)))
            );
        });
        if (!sortConfig?.key || !sortConfig?.direction) return filtered;
        const normalized = filtered.map((u) => ({ ...u, department: cleanVal(u.department), desg_name: cleanVal(u.desg_name), _raw: u }));
        return sortCatalogItems(normalized, sortConfig).map((x) => x._raw);
    }, [users, filters, query, sortConfig]);

    const exportRows = useMemo(
        () => sortedRows.map((u) => ({
            ...u,
            department: cleanVal(u.department) || '—',
            desg_name: cleanVal(u.desg_name) || '—'
        })),
        [sortedRows]
    );

    const columns = useMemo(() => [
        { key: 'sno', label: '#', width: 54, minWidth: 48, resizable: false, headerClassName: 'text-center' },
        ...COL_DEFS.map(({ key, label, width, minWidth, sortable = true, sortOptions }) => ({
            key, width, minWidth,
            label: sortable
                ? <SortableColumnHeader label={label} sortKey={key} sortConfig={sortConfig} onSortChange={setSortConfig} options={sortOptions} defaultSort={DEFAULT_CATALOG_SORT} />
                : label
        })),
        ...(canWrite ? [{
            key: 'actions', label: 'Actions', resizable: false, width: 96, minWidth: 96,
            headerClassName: 'w-24 text-center sticky right-0 z-20 bg-gray-50 dark:bg-[#161b22] shadow-[-1px_0_0_0_rgba(229,231,235,1),-4px_0_8px_-4px_rgba(0,0,0,0.06)] dark:shadow-[-1px_0_0_0_rgba(255,255,255,0.1),-4px_0_8px_-4px_rgba(0,0,0,0.35)]'
        }] : [])
    ], [sortConfig, canWrite]);

    return (
        <section className="flex-1 min-h-0 flex flex-col bg-white dark:bg-[#0d1117]">
            <div className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2.5 border-b border-gray-200 dark:border-white/5 bg-white dark:bg-[#0d1117] shrink-0">
                <div className="flex items-center gap-2 flex-1 min-w-[220px]">
                    <div className="relative w-full max-w-xs">
                        <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
                        <input
                            aria-label="Search employees"
                            placeholder="Search employees..."
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            className="w-full pl-8 pr-7 py-1.5 bg-gray-50 dark:bg-gh-subtle border border-gray-200 dark:border-gh-border rounded-lg text-xs text-gray-900 dark:text-gray-100 placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-blue-500"
                        />
                        {query && (
                            <button
                                type="button"
                                onClick={() => setQuery('')}
                                aria-label="Clear search"
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 cursor-pointer"
                            >
                                <X size={12} />
                            </button>
                        )}
                    </div>
                    <FilterPopover
                        label="Filter"
                        title="Filter Employees"
                        align="left"
                        fields={filterFields}
                        activeCount={filters.departments.length + filters.designations.length}
                        onReset={() => setFilters({ departments: [], designations: [] })}
                    />
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <ExcelExportButton data={exportRows} columns={EXPORT_COLS} entityName="Employees" theme="navy" />
                    {canWrite && onManage && (
                        <button
                            type="button"
                            onClick={onManage}
                            className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#161b22] hover:bg-gray-50 dark:hover:bg-white/5 text-xs font-semibold text-gray-700 dark:text-gray-200 transition cursor-pointer shadow-2xs"
                        >
                            Departments &amp; Designations
                        </button>
                    )}
                    {canWrite && (
                        <button
                            type="button"
                            onClick={onCreate}
                            className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 transition shadow-xs cursor-pointer"
                        >
                            <Plus size={14} /> Add Employee
                        </button>
                    )}
                </div>
            </div>

            <CustomTable
                columns={columns}
                isLoading={loading}
                loadingText="Loading employees..."
                skeletonRows={8}
                isEmpty={sortedRows.length === 0}
                emptyText={users.length === 0 ? 'No employees found.' : 'No employees match these filters.'}
                emptyColSpan={columns.length}
                stickyHeader={true}
                density="compact"
                bordered={true}
                containerClassName="flex-1 min-h-0 overflow-auto"
                minWidth={980}
                storageKey="mano_employees_table_widths_v1"
            >
                {sortedRows.map((user, idx) => (
                    <tr
                        key={user.id}
                        onClick={() => !window.getSelection?.()?.toString().trim() && onOpen?.(user)}
                        className="hover:bg-gray-50/80 dark:hover:bg-white/[0.02] transition-colors group cursor-pointer"
                    >
                        <td className="px-3 py-2 text-center tabular-nums text-gray-400 dark:text-gray-500 font-medium">{idx + 1}</td>
                        <td className="px-3 py-2">
                            <div className="flex items-center gap-2.5 text-left min-w-0">
                                {user.profile_image_url && (
                                    <img
                                        src={user.profile_image_url}
                                        alt={user.name}
                                        onError={(e) => {
                                            e.currentTarget.style.display = 'none';
                                            if (e.currentTarget.nextSibling) e.currentTarget.nextSibling.style.display = 'grid';
                                        }}
                                        className="h-8 w-8 rounded-full object-cover border border-slate-200 dark:border-gh-border shadow-2xs shrink-0"
                                    />
                                )}
                                <span
                                    style={{ display: user.profile_image_url ? 'none' : 'grid' }}
                                    className="h-8 w-8 shrink-0 place-items-center rounded-full bg-indigo-50 dark:bg-indigo-950/40 font-semibold text-indigo-700 dark:text-indigo-300 text-[11px]"
                                >
                                    {getInitials(user.name)}
                                </span>
                                <span className="font-semibold text-gray-900 dark:text-gray-100 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors truncate">
                                    {user.name}
                                </span>
                            </div>
                        </td>
                        <td className="px-3 py-2 font-mono text-xs text-gray-600 dark:text-gray-300 truncate">{user.email || '—'}</td>
                        <td className="px-3 py-2 text-gray-700 dark:text-gray-300">{cleanVal(user.department) || <span className="text-gray-400">—</span>}</td>
                        <td className="px-3 py-2 text-gray-700 dark:text-gray-300">{cleanVal(user.desg_name) || <span className="text-gray-400">—</span>}</td>
                        <td className="px-3 py-2 font-mono text-xs text-gray-600 dark:text-gray-300 whitespace-nowrap">{user.phone_no || '—'}</td>
                        <td className="px-3 py-2">
                            <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                                    user.user_type?.toLowerCase() === 'admin'
                                        ? 'bg-purple-50 text-purple-700 dark:bg-purple-950/30 dark:text-purple-300'
                                        : 'bg-slate-100 text-slate-700 dark:bg-white/5 dark:text-slate-300'
                                }`}
                            >
                                {user.user_type || 'Employee'}
                            </span>
                        </td>
                        {canWrite && (
                            <td onClick={(e) => e.stopPropagation()} className={STICKY_ACTION_CLS}>
                                <div className="flex items-center justify-center gap-1.5">
                                    <button
                                        type="button"
                                        className="p-1.5 rounded text-slate-400 hover:text-blue-600 hover:bg-gray-100 dark:hover:bg-white/5 transition-colors cursor-pointer"
                                        aria-label={`Edit ${user.name}`}
                                        title="Edit employee"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            onOpen?.(user, true);
                                        }}
                                    >
                                        <Edit3 size={14} />
                                    </button>
                                    <button
                                        type="button"
                                        className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer"
                                        aria-label={`Delete ${user.name}`}
                                        title="Delete employee"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            onDelete?.(user);
                                        }}
                                    >
                                        <Trash2 size={14} />
                                    </button>
                                </div>
                            </td>
                        )}
                    </tr>
                ))}
            </CustomTable>
        </section>
    );
}
