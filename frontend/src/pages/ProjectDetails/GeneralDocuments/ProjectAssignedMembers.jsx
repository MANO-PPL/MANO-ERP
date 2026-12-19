import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Search, X, RefreshCw, Star, Users, UserPlus, ArrowLeft } from 'lucide-react';
import { toast } from 'react-toastify';
import { generalDocsApi } from '../../../services/generalDocsApi';
import CustomTable from '../../../components/CustomTable';
import FilterPopover from '../../../components/FilterPopover';
import SortableColumnHeader from '../../../components/SortableColumnHeader';
import { CATEGORY_OPTIONS } from './projectDirectoryOrgChart/constants';
import { getCategoryBadgeClass } from './projectDirectoryOrgChart/components/DirectoryGridColumns';
import PartyTeamMembersDrawer from './projectDirectoryOrgChart/components/PartyTeamMembersDrawer';

const DEFAULT_SORT = { key: 'member_name', direction: 'asc' };

const ProjectAssignedMembers = ({
    onBack,
    setExtraBreadcrumbs,
    toolbarPrefix = null,
    embedded = false,
    canWrite = true
}) => {
    const { id: projectId } = useParams();
    const navigate = useNavigate();

    const [parties, setParties] = useState([]);
    const [rows, setRows] = useState([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isAssignDrawerOpen, setIsAssignDrawerOpen] = useState(false);
    const [searchTerm, setSearchTerm] = useState('');
    const [filters, setFilters] = useState({ company: [], category: [] });
    const [sortConfig, setSortConfig] = useState(DEFAULT_SORT);

    useEffect(() => {
        if (!embedded && setExtraBreadcrumbs) {
            setExtraBreadcrumbs([{ label: 'Assigned Team Members' }]);
        }
    }, [embedded, setExtraBreadcrumbs, projectId]);

    const fetchAssignedMembers = useCallback(async () => {
        if (!projectId) return;
        setIsLoading(true);
        try {
            const res = await generalDocsApi.getParties(projectId);
            const partyList = Array.isArray(res?.parties) ? res.parties : [];
            setParties(partyList);
            const assigned = partyList.flatMap((party) =>
                (party.persons || [])
                    .filter((person) => Boolean(person.assigned))
                    .map((person) => ({
                        id: person.id,
                        party_id: party.contact_id || party.party_id,
                        member_name: person.contact_person || '',
                        company_name: party.name || '',
                        category: party.category || '',
                        designation: person.designation || '',
                        responsibilities: person.responsibilities || '',
                        phone: person.mobile_no || '',
                        email: person.email || '',
                        is_primary: Boolean(person.is_primary)
                    }))
            );
            setRows(assigned);
        } catch (err) {
            console.error('Failed to load assigned project members:', err);
            toast.error(err?.response?.data?.message || 'Failed to load assigned members');
        } finally {
            setIsLoading(false);
        }
    }, [projectId]);

    useEffect(() => {
        fetchAssignedMembers();
    }, [fetchAssignedMembers]);

    const companyOptions = useMemo(() => {
        const names = new Set();
        rows.forEach((r) => {
            if (r.company_name) names.add(r.company_name);
        });
        return Array.from(names).sort((a, b) => a.localeCompare(b));
    }, [rows]);

    const categoryOptions = useMemo(() => {
        const cats = new Set(CATEGORY_OPTIONS);
        rows.forEach((r) => {
            if (r.category) cats.add(r.category);
        });
        return Array.from(cats).sort((a, b) => a.localeCompare(b));
    }, [rows]);

    const toggleFilterItem = useCallback((key, val) => {
        setFilters((prev) => {
            const current = Array.isArray(prev[key]) ? prev[key] : [];
            const exists = current.includes(val);
            return {
                ...prev,
                [key]: exists ? current.filter((item) => item !== val) : [...current, val]
            };
        });
    }, []);

    const filterPopoverProps = useMemo(() => {
        const activeCount = (filters.company?.length || 0) + (filters.category?.length || 0);
        return {
            label: 'Filter',
            title: 'Filter Assigned Members',
            activeCount,
            onReset: () => setFilters({ company: [], category: [] }),
            fields: [
                {
                    key: 'company',
                    label: 'Company Name',
                    multiple: true,
                    searchable: true,
                    options: companyOptions,
                    selected: filters.company || [],
                    onToggle: (val) => toggleFilterItem('company', val),
                    onClear: () => setFilters((prev) => ({ ...prev, company: [] })),
                    placeholder: 'All Companies',
                    searchPlaceholder: 'Search company...',
                    emptyLabel: 'No companies found',
                    noMatchLabel: 'No matching company'
                },
                {
                    key: 'category',
                    label: 'Category',
                    multiple: true,
                    searchable: true,
                    options: categoryOptions,
                    selected: filters.category || [],
                    onToggle: (val) => toggleFilterItem('category', val),
                    onClear: () => setFilters((prev) => ({ ...prev, category: [] })),
                    placeholder: 'All Categories',
                    searchPlaceholder: 'Search category...',
                    emptyLabel: 'No categories found',
                    noMatchLabel: 'No matching category'
                }
            ]
        };
    }, [filters, companyOptions, categoryOptions, toggleFilterItem]);

    const filteredRows = useMemo(() => {
        const q = searchTerm.trim().toLowerCase();
        const selectedCompanies = new Set((filters.company || []).map((c) => c.toLowerCase()));
        const selectedCategories = new Set((filters.category || []).map((c) => c.toLowerCase()));

        return rows.filter((row) => {
            if (selectedCompanies.size > 0 && !selectedCompanies.has(row.company_name.toLowerCase())) {
                return false;
            }
            if (selectedCategories.size > 0 && !selectedCategories.has(row.category.toLowerCase())) {
                return false;
            }
            if (!q) return true;
            return (
                row.member_name.toLowerCase().includes(q) ||
                row.company_name.toLowerCase().includes(q) ||
                row.category.toLowerCase().includes(q) ||
                row.designation.toLowerCase().includes(q) ||
                row.responsibilities.toLowerCase().includes(q) ||
                row.phone.toLowerCase().includes(q) ||
                row.email.toLowerCase().includes(q)
            );
        });
    }, [rows, filters, searchTerm]);

    const sortedRows = useMemo(() => {
        const list = [...filteredRows];
        if (!sortConfig?.key || !sortConfig?.direction) return list;

        const lower = (v) => String(v || '').trim().toLowerCase();
        return list.sort((a, b) => {
            const va = lower(a[sortConfig.key]);
            const vb = lower(b[sortConfig.key]);
            if (!va && !vb) return lower(a.member_name).localeCompare(lower(b.member_name));
            if (!va) return 1;
            if (!vb) return -1;
            const cmp = va.localeCompare(vb, undefined, { sensitivity: 'base', numeric: true });
            const res = sortConfig.direction === 'asc' ? cmp : -cmp;
            return res !== 0 ? res : lower(a.member_name).localeCompare(lower(b.member_name));
        });
    }, [filteredRows, sortConfig]);

    const columns = useMemo(
        () => [
            {
                key: 'sno',
                label: 'S.NO',
                resizable: false,
                width: 56,
                minWidth: 56,
                headerClassName: 'w-14 text-center',
                headerStyle: { width: '56px' }
            },
            {
                key: 'member_name',
                width: 210,
                minWidth: 160,
                label: (
                    <SortableColumnHeader
                        label="Member Name"
                        sortKey="member_name"
                        sortConfig={sortConfig}
                        onSortChange={setSortConfig}
                        defaultSort={DEFAULT_SORT}
                        menuWidth={168}
                    />
                )
            },
            {
                key: 'company_name',
                width: 210,
                minWidth: 160,
                label: (
                    <SortableColumnHeader
                        label="Company Name"
                        sortKey="company_name"
                        sortConfig={sortConfig}
                        onSortChange={setSortConfig}
                        defaultSort={DEFAULT_SORT}
                        menuWidth={168}
                    />
                )
            },
            {
                key: 'category',
                width: 130,
                minWidth: 110,
                label: (
                    <SortableColumnHeader
                        label="Category"
                        sortKey="category"
                        sortConfig={sortConfig}
                        onSortChange={setSortConfig}
                        defaultSort={DEFAULT_SORT}
                        menuWidth={168}
                    />
                )
            },
            {
                key: 'designation',
                width: 170,
                minWidth: 130,
                label: (
                    <SortableColumnHeader
                        label="Role / Designation"
                        sortKey="designation"
                        sortConfig={sortConfig}
                        onSortChange={setSortConfig}
                        defaultSort={DEFAULT_SORT}
                        menuWidth={168}
                    />
                )
            },
            {
                key: 'responsibilities',
                label: 'Responsibility',
                width: 220,
                minWidth: 160
            },
            {
                key: 'phone',
                label: 'Phone',
                width: 140,
                minWidth: 120
            },
            {
                key: 'email',
                label: 'Email',
                width: 210,
                minWidth: 160
            }
        ],
        [sortConfig]
    );

    const openCompanyProfile = (row) => {
        if (!row?.party_id) return;
        const tab = String(row.category || '').trim().toLowerCase() === 'client' ? 'client' : 'vendor';
        navigate(`/vendor-client-list?tab=${tab}&detail=${encodeURIComponent(row.party_id)}`);
    };

    const hasActiveFilters =
        Boolean(searchTerm.trim()) ||
        (filters.company?.length || 0) > 0 ||
        (filters.category?.length || 0) > 0;

    return (
        <div className="flex-1 min-h-0 flex flex-col h-full overflow-hidden bg-white dark:bg-black font-sans text-left">
            {/* Standalone Header (when not embedded in ProjectDirectoryOrgChart) */}
            {!embedded && (
                <div className="px-4 py-2.5 border-b border-gray-200 dark:border-white/10 flex items-center justify-between gap-3 shrink-0 bg-white dark:bg-[#0d1117]">
                    <div className="flex items-center gap-3 min-w-0">
                        {onBack && (
                            <button
                                type="button"
                                onClick={onBack}
                                className="p-1.5 bg-gray-100 dark:bg-white/10 hover:bg-gray-200 dark:hover:bg-white/20 text-gray-700 dark:text-gray-300 rounded-lg transition cursor-pointer shrink-0"
                                title="Back"
                            >
                                <ArrowLeft size={16} />
                            </button>
                        )}
                        <div className="min-w-0">
                            <h1 className="text-base font-bold text-gray-900 dark:text-white leading-tight truncate">
                                Assigned Team Members
                            </h1>
                            <p className="text-[11px] text-gray-500 dark:text-gray-400 truncate">
                                Team members assigned to this project across all linked companies.
                            </p>
                        </div>
                    </div>
                </div>
            )}

            {/* Toolbar */}
            <div className="px-4 py-2.5 border-b border-gray-200 dark:border-white/10 flex flex-wrap items-center justify-between gap-2.5 shrink-0 bg-white dark:bg-[#0d1117]">
                <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
                    {toolbarPrefix}

                    <div className="relative w-full sm:w-64">
                        <Search
                            size={14}
                            className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none"
                        />
                        <input
                            type="text"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            placeholder="Search member, company, role, phone..."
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

                    <FilterPopover {...filterPopoverProps} align="left" />

                    {hasActiveFilters && (
                        <span className="text-[11px] font-semibold text-gray-500 dark:text-gray-400">
                            Showing <strong className="text-blue-600 dark:text-blue-400">{filteredRows.length}</strong> of {rows.length}
                        </span>
                    )}
                </div>

                <div className="flex items-center gap-2">
                    {canWrite && (
                        <button
                            type="button"
                            onClick={() => setIsAssignDrawerOpen(true)}
                            disabled={parties.length === 0}
                            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white rounded-lg text-xs font-bold transition shadow-xs cursor-pointer flex items-center gap-1.5"
                            title={parties.length === 0 ? 'Link a company in Project Directory first' : 'Manage team members for project'}
                        >
                            <UserPlus size={13} className="stroke-[2.5]" />
                            <span>Manage Team Members</span>
                        </button>
                    )}

                    <button
                        type="button"
                        onClick={fetchAssignedMembers}
                        disabled={isLoading}
                        className="p-1.5 bg-gray-100 hover:bg-gray-200 dark:bg-white/5 dark:hover:bg-white/10 border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-300 rounded-lg transition cursor-pointer disabled:opacity-50"
                        title="Refresh assigned members"
                        aria-label="Refresh assigned members"
                    >
                        <RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} />
                    </button>
                </div>
            </div>

            {/* Table */}
            <CustomTable
                columns={columns}
                isLoading={isLoading}
                isEmpty={!isLoading && sortedRows.length === 0}
                emptyText={
                    <div className="max-w-md mx-auto py-8">
                        <Users size={28} className="mx-auto text-gray-300 dark:text-gray-600 mb-2" />
                        <p className="text-sm font-semibold text-gray-600 dark:text-gray-300">
                            {hasActiveFilters ? 'No matching assigned members' : 'No assigned members yet'}
                        </p>
                        <p className="text-xs text-gray-400 mt-1">
                            {hasActiveFilters
                                ? 'Adjust or clear your search or company filter.'
                                : 'Assign team members from each company in the Project Directory to see them here.'}
                        </p>
                    </div>
                }
                emptyColSpan={columns.length}
                stickyHeader
                density="compact"
                containerClassName="flex-1 min-h-0 overflow-y-auto"
                tableClassName="table-fixed"
                minWidth={1100}
                storageKey="mano_project_assigned_members_widths_v1"
            >
                {sortedRows.map((row, idx) => (
                    <tr
                        key={`${row.party_id || 'p'}-${row.id || idx}`}
                        className="hover:bg-gray-50/80 dark:hover:bg-white/[0.02] transition-colors"
                    >
                        <td className="px-3 py-2.5 text-center align-top tabular-nums text-gray-400 dark:text-gray-500 font-medium">
                            {idx + 1}
                        </td>

                        <td className="px-3 py-2.5 align-top font-semibold text-gray-900 dark:text-white">
                            <div className="flex items-center gap-1.5">
                                <span className="whitespace-normal break-words leading-snug">
                                    {row.member_name || '—'}
                                </span>
                                {row.is_primary && (
                                    <Star
                                        size={12}
                                        className="text-amber-500 fill-amber-500 shrink-0"
                                        title="Primary Contact"
                                        aria-label="Primary Contact"
                                    />
                                )}
                            </div>
                        </td>

                        <td className="px-3 py-2.5 align-top">
                            {row.party_id ? (
                                <button
                                    type="button"
                                    onClick={() => openCompanyProfile(row)}
                                    className="text-left font-semibold text-gray-900 dark:text-white hover:text-blue-600 dark:hover:text-blue-400 hover:underline whitespace-normal break-words leading-snug cursor-pointer transition-colors"
                                    title={`View profile for ${row.company_name}`}
                                >
                                    {row.company_name || '—'}
                                </button>
                            ) : (
                                <span className="font-semibold text-gray-900 dark:text-white whitespace-normal break-words leading-snug">
                                    {row.company_name || '—'}
                                </span>
                            )}
                        </td>

                        <td className="px-3 py-2.5 align-top">
                            {row.category ? (
                                <span
                                    className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${getCategoryBadgeClass(
                                        row.category
                                    )}`}
                                >
                                    {row.category}
                                </span>
                            ) : (
                                <span className="text-gray-400">—</span>
                            )}
                        </td>

                        <td className="px-3 py-2.5 align-top text-gray-700 dark:text-gray-300 whitespace-normal break-words leading-snug">
                            {row.designation || <span className="text-gray-400">—</span>}
                        </td>

                        <td className="px-3 py-2.5 align-top text-gray-700 dark:text-gray-300 whitespace-normal break-words leading-snug">
                            {row.responsibilities || <span className="text-gray-400">—</span>}
                        </td>

                        <td className="px-3 py-2.5 align-top whitespace-nowrap">
                            {row.phone ? (
                                <a
                                    href={`tel:${row.phone}`}
                                    className="text-blue-600 dark:text-blue-400 hover:underline tabular-nums"
                                >
                                    {row.phone}
                                </a>
                            ) : (
                                <span className="text-gray-400">—</span>
                            )}
                        </td>

                        <td className="px-3 py-2.5 align-top">
                            {row.email ? (
                                <a
                                    href={`mailto:${row.email}`}
                                    className="text-blue-600 dark:text-blue-400 hover:underline break-all"
                                >
                                    {row.email}
                                </a>
                            ) : (
                                <span className="text-gray-400">—</span>
                            )}
                        </td>
                    </tr>
                ))}
            </CustomTable>

            {/* Status Bar */}
            <div className="px-4 py-2 border-t border-gray-200 dark:border-white/10 bg-gray-50/60 dark:bg-white/[0.01] text-[11px] text-gray-500 dark:text-gray-400 flex items-center justify-between gap-3 shrink-0">
                <span>
                    Showing <strong className="text-gray-800 dark:text-gray-200">{sortedRows.length}</strong> of{' '}
                    <strong className="text-gray-800 dark:text-gray-200">{rows.length}</strong> assigned members
                </span>
            </div>

            <PartyTeamMembersDrawer
                isOpen={isAssignDrawerOpen}
                onClose={() => setIsAssignDrawerOpen(false)}
                projectId={projectId}
                parties={parties}
                initialPartyId={
                    filters.company?.length === 1
                        ? (parties.find((p) => p.name === filters.company[0])?.contact_id ||
                            parties.find((p) => p.name === filters.company[0])?.party_id ||
                            parties.find((p) => p.name === filters.company[0])?.id ||
                            null)
                        : null
                }
                onSaved={fetchAssignedMembers}
            />
        </div>
    );
};

export default ProjectAssignedMembers;
