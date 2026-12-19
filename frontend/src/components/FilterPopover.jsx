import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Filter, ChevronDown, Search, X as SearchX } from 'lucide-react';
import FilterMultiSelectDropdown from './FilterMultiSelectDropdown';

const STATUS_OPTIONS = [
    { value: 'active', label: 'Active' },
    { value: 'archived', label: 'Archived' },
    { value: 'all', label: 'All' }
];

const CATALOG_KIND_OPTIONS = [
    { value: 'material', label: 'Materials' },
    { value: 'labour', label: 'Labour' },
    { value: 'equipment', label: 'Equipment' }
];

const CATALOG_RATE_STATUS_OPTIONS = [
    { value: 'with_rate', label: 'With Rate' },
    { value: 'no_rate', label: 'No Rate' }
];

const CATALOG_SYNC_STATUS_OPTIONS = [
    { value: 'behind', label: 'Master Changed' },
    { value: 'synced', label: 'In Sync' },
    { value: 'local', label: 'Project Local' }
];

const buildCatalogUnitOptions = (units = [], records = [], unitField = 'base_unit_code') => {
    const byCode = new Map();

    if (Array.isArray(units)) {
        units.forEach((u) => {
            const codeKey = String(u?.code || '').trim().toLowerCase();
            const label = String(u?.name || u?.code || '').trim();
            if (codeKey && label && !byCode.has(codeKey)) {
                byCode.set(codeKey, { value: codeKey, label });
            }
        });
    }

    if (Array.isArray(records)) {
        records.forEach((r) => {
            const rawCode = String(r?.[unitField] || '').trim();
            const codeKey = rawCode.toLowerCase();
            if (codeKey && !byCode.has(codeKey)) {
                byCode.set(codeKey, { value: codeKey, label: rawCode });
            }
        });
    }

    return Array.from(byCode.values()).sort((a, b) => a.label.localeCompare(b.label));
};

export const DEFAULT_CATALOG_FILTERS = {
    categories: [],
    kinds: [],
    units: [],
    rateStatuses: [],
    syncStatuses: []
};

const getCatalogSyncStatus = (item) => {
    if (!item?.parent_id) return 'local';
    return Number(item.master_version) > Number(item.synced_version || 0) ? 'behind' : 'synced';
};

export const matchesCatalogFilters = (
    item,
    {
        filters = {},
        statusFilter = 'active',
        searchTerm = '',
        ratesMap,
        unitField = 'base_unit_code',
        extraSearchFields = []
    } = {}
) => {
    if (statusFilter !== 'all' && item.status !== statusFilter) return false;
    if (filters.kinds?.length > 0 && !filters.kinds.includes(item.kind)) return false;
    if (filters.categories?.length > 0 && !filters.categories.includes(item.category)) return false;

    if (filters.units?.length > 0) {
        const unitCode = String(item?.[unitField] || '').trim().toLowerCase();
        if (!filters.units.includes(unitCode)) return false;
    }

    if (filters.rateStatuses?.length > 0) {
        const rateStatus = ratesMap?.[item.id] ? 'with_rate' : 'no_rate';
        if (!filters.rateStatuses.includes(rateStatus)) return false;
    }

    if (filters.syncStatuses?.length > 0 && !filters.syncStatuses.includes(getCatalogSyncStatus(item))) {
        return false;
    }

    const q = searchTerm.trim().toLowerCase();
    if (q) {
        const fields = ['code', 'name', ...extraSearchFields];
        const matched = fields.some((field) => String(item?.[field] || '').toLowerCase().includes(q));
        if (!matched) return false;
    }

    return true;
};

const toggleArrayItem = (arr, val) => {
    const cur = Array.isArray(arr) ? arr : [];
    return cur.includes(val) ? cur.filter((x) => x !== val) : [...cur, val];
};

const buildStatusField = (statusFilter, onStatusChange) => ({
    key: 'status',
    label: 'Status',
    multiple: false,
    searchable: false,
    defaultValue: 'active',
    options: STATUS_OPTIONS,
    selected: statusFilter,
    onSelect: onStatusChange,
    onClear: () => onStatusChange('active'),
    placeholder: 'Active'
});

export const uniqueSorted = (items, getter) => {
    const map = new Map();
    items.forEach((item) => {
        const val = String(getter(item) || '').trim();
        if (val && !map.has(val.toLowerCase())) map.set(val.toLowerCase(), val);
    });
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
};

/**
 * Builds props for FilterPopover for client or vendor directories.
 */
export const buildPartyFilterProps = ({
    partyType = 'client',
    records = [],
    filters = {},
    setFilters,
    categoryOptions = [],
    jobOptions = [],
    sectorOptions = [],
    statusFilter = 'active',
    onStatusChange,
    showIdentityFilters = false,
    singleSelectKeys = []
}) => {
    const isVendor = partyType === 'vendor';
    const classKey = isVendor ? 'categories' : 'sectors';
    const singleSet = new Set(singleSelectKeys);
    const countSelected = (val) => (Array.isArray(val) ? val.length : val ? 1 : 0);

    const toggleKey = (key, val) => {
        setFilters?.({ ...(filters || {}), [key]: toggleArrayItem(filters?.[key], val) });
    };

    const classOpts = isVendor
        ? categoryOptions
        : uniqueSorted(sectorOptions, (s) => (typeof s === 'string' ? s : s?.sector_name || s?.name));
    const jobOpts = uniqueSorted(
        [...(jobOptions || []), ...records.map((r) => r?.job_name || r?.job_nature)],
        (j) => (typeof j === 'string' ? j : j?.job_name || j?.name)
    );
    const locationOpts = uniqueSorted(records, (r) => r?.location);

    const activeCount =
        countSelected(filters?.[classKey]) +
        countSelected(filters?.jobs) +
        countSelected(filters?.locations) +
        (showIdentityFilters ? countSelected(filters?.names) + countSelected(filters?.contacts) : 0) +
        (onStatusChange && statusFilter !== 'active' ? 1 : 0);

    const multiConfigs = [
        ...(showIdentityFilters
            ? [
                  {
                      key: 'names',
                      label: 'Name',
                      options: uniqueSorted(records, (r) => r?.name),
                      placeholder: isVendor ? 'All Vendors' : 'All Clients',
                      searchPlaceholder: `Search ${partyType} name...`,
                      emptyLabel: `No ${partyType}s found`,
                      noMatchLabel: `No matching ${partyType}s`
                  },
                  {
                      key: 'contacts',
                      label: 'Primary Contact',
                      options: uniqueSorted(records, (r) => r?.contact_person),
                      placeholder: 'All Contacts',
                      searchPlaceholder: 'Search contact...',
                      emptyLabel: 'No contacts found',
                      noMatchLabel: 'No matching contacts'
                  }
              ]
            : []),
        {
            key: classKey,
            label: isVendor ? 'Category' : 'Sector',
            options: classOpts,
            placeholder: isVendor ? 'All Categories' : 'All Sectors',
            searchPlaceholder: isVendor ? 'Search category...' : 'Search sector...',
            emptyLabel: isVendor ? 'No categories found' : 'No sectors found',
            noMatchLabel: isVendor ? 'No matching categories' : 'No matching sectors'
        },
        {
            key: 'jobs',
            label: 'Nature of Job',
            options: jobOpts,
            placeholder: 'All Job Natures',
            searchPlaceholder: 'Search job nature...',
            emptyLabel: 'No jobs found',
            noMatchLabel: 'No matching jobs'
        },
        {
            key: 'locations',
            label: 'Location',
            options: locationOpts,
            placeholder: 'All Locations',
            searchPlaceholder: 'Search location...',
            emptyLabel: 'No locations found',
            noMatchLabel: 'No matching locations'
        }
    ];

    return {
        label: 'Filter',
        title: `Filter ${partyType}s`,
        activeCount,
        onReset: () => {
            const resetVal = (k) => (singleSet.has(k) && !Array.isArray(filters?.[k]) ? '' : []);
            setFilters?.({
                [classKey]: [],
                jobs: [],
                locations: resetVal('locations'),
                names: resetVal('names'),
                contacts: resetVal('contacts')
            });
            onStatusChange?.('active');
        },
        fields: [
            ...(onStatusChange ? [buildStatusField(statusFilter, onStatusChange)] : []),
            ...multiConfigs.map((cfg) => {
                if (singleSet.has(cfg.key)) {
                    const rawVal = filters?.[cfg.key];
                    const scalarSelected = Array.isArray(rawVal) ? rawVal[0] || '' : rawVal || '';
                    return {
                        ...cfg,
                        multiple: false,
                        defaultValue: '',
                        selected: scalarSelected,
                        onSelect: (val) => {
                            const nextVal = val === scalarSelected ? '' : val;
                            setFilters?.({
                                ...(filters || {}),
                                [cfg.key]: Array.isArray(rawVal) ? (nextVal ? [nextVal] : []) : nextVal
                            });
                        },
                        onClear: () => {
                            setFilters?.({
                                ...(filters || {}),
                                [cfg.key]: Array.isArray(rawVal) ? [] : ''
                            });
                        }
                    };
                }
                return {
                    ...cfg,
                    selected: filters?.[cfg.key] || [],
                    onToggle: (val) => toggleKey(cfg.key, val),
                    onClear: () => setFilters?.({ ...(filters || {}), [cfg.key]: [] })
                };
            })
        ]
    };
};

/**
 * Builds props for FilterPopover for Catalog tabs (Master Resources & Activities).
 */
export const buildCatalogFilterProps = ({
    catalogType = 'resources',
    scope = 'master',
    title,
    records = [],
    units = [],
    filters = {},
    setFilters,
    categoryOptions = [],
    statusFilter = 'active',
    onStatusChange
}) => {
    const isResources = catalogType === 'resources';
    const unitField = isResources ? 'base_unit_code' : 'output_unit_code';
    const resolvedTitle = title || (isResources ? 'Filter Resources' : 'Filter Activities & Norms');
    const unitOptions = buildCatalogUnitOptions(units, records, unitField);

    const selectedCategories = filters?.categories || [];
    const selectedKinds = filters?.kinds || [];
    const selectedUnits = filters?.units || [];
    const selectedRateStatuses = filters?.rateStatuses || [];
    const selectedSyncStatuses = filters?.syncStatuses || [];

    const activeCount =
        selectedCategories.length +
        selectedUnits.length +
        (isResources ? selectedKinds.length + selectedRateStatuses.length : 0) +
        (scope === 'project' ? selectedSyncStatuses.length : 0) +
        (onStatusChange && statusFilter !== 'active' ? 1 : 0);

    const toggleKey = (key, val) => {
        setFilters?.({ ...(filters || {}), [key]: toggleArrayItem(filters?.[key], val) });
    };

    const clearKey = (key) => {
        setFilters?.({ ...(filters || {}), [key]: [] });
    };

    const multiConfigs = [
        {
            key: 'categories',
            label: 'Category',
            options: categoryOptions.map((c) => ({ value: c.value, label: c.label })),
            searchable: true,
            menuMaxHeightClass: 'max-h-60',
            placeholder: 'All Categories',
            searchPlaceholder: 'Search category...',
            emptyLabel: 'No categories found',
            noMatchLabel: 'No matching categories'
        },
        ...(isResources
            ? [
                  {
                      key: 'kinds',
                      label: 'Kind',
                      options: CATALOG_KIND_OPTIONS,
                      searchable: false,
                      placeholder: 'All Kinds',
                      emptyLabel: 'No kinds found'
                  }
              ]
            : []),
        {
            key: 'units',
            label: isResources ? 'Base Unit' : 'Output Unit',
            options: unitOptions,
            searchable: true,
            menuMaxHeightClass: 'max-h-60',
            placeholder: 'All Units',
            searchPlaceholder: 'Search unit...',
            emptyLabel: 'No units found',
            noMatchLabel: 'No matching units'
        },
        ...(isResources
            ? [
                  {
                      key: 'rateStatuses',
                      label: 'Rate Status',
                      options: CATALOG_RATE_STATUS_OPTIONS,
                      searchable: false,
                      placeholder: 'All Rates',
                      emptyLabel: 'No rate options'
                  }
              ]
            : []),
        ...(scope === 'project'
            ? [
                  {
                      key: 'syncStatuses',
                      label: 'Sync Status',
                      options: CATALOG_SYNC_STATUS_OPTIONS,
                      searchable: false,
                      placeholder: 'All Sync States',
                      emptyLabel: 'No sync states'
                  }
              ]
            : [])
    ];

    return {
        label: 'Filter',
        title: resolvedTitle,
        align: 'right',
        activeCount,
        onReset: () => {
            setFilters?.({ ...DEFAULT_CATALOG_FILTERS });
            onStatusChange?.('active');
        },
        fields: [
            ...(onStatusChange ? [buildStatusField(statusFilter, onStatusChange)] : []),
            ...multiConfigs.map((cfg) => ({
                ...cfg,
                selected: filters?.[cfg.key] || [],
                onToggle: (val) => toggleKey(cfg.key, val),
                onClear: () => clearKey(cfg.key)
            }))
        ]
    };
};

/**
 * Builds FilterPopover props for the read-only Project Directory view.
 * Mirrors buildPartyFilterProps so the directory uses the same Filter component.
 */
export const buildDirectoryFilterProps = ({
    records = [],
    filters = {},
    setFilters,
    searchTerm = '',
    setSearchTerm,
    categoryOptions = [],
    jobOptions = []
}) => {
    const filterKeys = ['category', 'job', 'company', 'contact', 'designation'];
    const countSelected = (val) => (Array.isArray(val) ? val.length : val ? 1 : 0);
    const activeCount =
        filterKeys.reduce((sum, key) => sum + countSelected(filters?.[key]), 0) +
        (String(searchTerm || '').trim() ? 1 : 0);

    const toggleKey = (key, val) => {
        setFilters?.({ ...(filters || {}), [key]: toggleArrayItem(filters?.[key], val) });
    };

    const multiField = (key, label, options, placeholder, searchPlaceholder) => ({
        key,
        label,
        multiple: true,
        searchable: true,
        options: uniqueSorted(options, (v) => v),
        selected: Array.isArray(filters?.[key]) ? filters[key] : [],
        onToggle: (val) => toggleKey(key, val),
        onClear: () => setFilters?.({ ...(filters || {}), [key]: [] }),
        placeholder,
        searchPlaceholder,
        emptyLabel: `No ${label.toLowerCase()} found`,
        noMatchLabel: `No matching ${label.toLowerCase()}`
    });

    const roles = (records || []).flatMap((r) => [
        r?.contact_person,
        ...(Array.isArray(r?.personnel) ? r.personnel.map((p) => p?.contact_person) : [])
    ]);
    const designations = (records || []).flatMap((r) => [
        r?.designation,
        ...(Array.isArray(r?.personnel) ? r.personnel.map((p) => p?.designation) : [])
    ]);
    const jobs = [
        ...(jobOptions || []).map((j) => (typeof j === 'object' ? j?.job_name || j?.name || '' : j)),
        ...(records || []).map((r) => r?.job_name || r?.job_nature || '')
    ];

    return {
        label: 'Filter',
        title: 'Filter Directory',
        activeCount,
        onReset: () => {
            setFilters?.({
                category: [], job: [], company: [], contact: [], designation: []
            });
            setSearchTerm?.('');
        },
        fields: [
            multiField('category', 'Category', categoryOptions, 'All Categories', 'Search category...'),
            multiField('job', 'Nature of Job', jobs, 'All Job Natures', 'Search job nature...'),
            multiField('company', 'Company', (records || []).map((r) => r?.name), 'All Companies', 'Search company...'),
            multiField('contact', 'Contact Person', roles, 'All Contacts', 'Search contact...'),
            multiField('designation', 'Designation', designations, 'All Designations', 'Search designation...')
        ]
    };
};

/**
 * Client-side matcher for the project directory. Contact and designation filters
 * also inspect the company's personnel so filtering a company by a team member
 * keeps that company row visible.
 */
export const matchesDirectoryFilters = (row, { filters = {}, searchTerm = '' } = {}) => {
    const normalized = (value) => String(value ?? '').trim().toLowerCase();

    const valuesFor = (field) => {
        const out = [normalized(row?.[field])];
        if (Array.isArray(row?.personnel)) {
            row.personnel.forEach((person) => out.push(normalized(person?.[field])));
        }
        return out.filter(Boolean);
    };

    const fieldByFilterKey = {
        category: 'category',
        job: 'job_name',
        company: 'name',
        contact: 'contact_person',
        designation: 'designation'
    };

    for (const [key, field] of Object.entries(fieldByFilterKey)) {
        const selected = filters?.[key];
        if (Array.isArray(selected) && selected.length > 0) {
            const wanted = new Set(selected.map(normalized).filter(Boolean));
            const rowValues = valuesFor(field);
            if (!rowValues.some((value) => wanted.has(value))) return false;
        }
    }

    const query = normalized(searchTerm);
    if (query) {
        const searchableFields = [
            'name', 'category', 'job_name', 'contact_person', 'designation',
            'responsibilities', 'telephone_no', 'email', 'address'
        ];
        const haystack = searchableFields
            .flatMap(valuesFor)
            .join(' ');
        if (!haystack.includes(query)) return false;
    }

    return true;
};

/**
 * Shared 2-column grid FilterPopover wrapping FilterMultiSelectDropdown fields
 * with a top Reset All action.
 */
const FilterPopover = ({
    label = 'Filter',
    title = 'Filters',
    fields = [],
    activeCount = 0,
    showActiveCount = true,
    hasActiveFilters,
    onReset,
    onOpen,
    onOpenChange,
    align = 'left',
    checklistTitle = 'Columns',
    checklistOptions,
    selectedChecklistKeys,
    onToggleChecklist,
    onResetChecklist,
    checklistResetDisabled = false,
    columnOptions,
    visibleColumnKeys,
    onToggleColumn,
    onResetColumns
}) => {
    const [isOpen, setIsOpen] = useState(false);
    const ref = useRef(null);
    const effectiveChecklistOptions = checklistOptions ?? columnOptions;
    const effectiveChecklistKeys = selectedChecklistKeys ?? visibleColumnKeys;
    const handleToggleChecklist = onToggleChecklist ?? onToggleColumn;
    const handleResetChecklist = onResetChecklist ?? onResetColumns;
    const hasTopChecklist =
        Array.isArray(effectiveChecklistOptions) &&
        effectiveChecklistOptions.length > 0 &&
        Array.isArray(effectiveChecklistKeys);
    const selectedChecklistSet = useMemo(() => new Set(effectiveChecklistKeys || []), [effectiveChecklistKeys]);
    const positionClass =
        align === 'right'
            ? 'right-0'
            : align === 'center'
            ? 'left-1/2 -translate-x-1/2'
            : 'left-0';
    const originClass =
        align === 'right'
            ? 'origin-top-right'
            : align === 'center'
            ? 'origin-top'
            : 'origin-top-left';

    const setOpenState = (next) => {
        setIsOpen(next);
        onOpenChange?.(next);
        if (next) onOpen?.();
    };

    useEffect(() => {
        if (!isOpen) return;
        const onOutside = (e) => {
            if (ref.current && !ref.current.contains(e.target)) {
                setIsOpen(false);
                onOpenChange?.(false);
            }
        };
        const onKey = (e) => {
            if (e.key === 'Escape') {
                setIsOpen(false);
                onOpenChange?.(false);
            }
        };
        document.addEventListener('mousedown', onOutside);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('mousedown', onOutside);
            document.removeEventListener('keydown', onKey);
        };
    }, [isOpen, onOpenChange]);

    return (
        <div className={`relative ${isOpen ? 'z-50' : ''}`} ref={ref}>
            <button
                type="button"
                onClick={() => setOpenState(!isOpen)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition cursor-pointer shadow-2xs ${
                    (hasActiveFilters ?? activeCount > 0)
                        ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400 font-bold'
                        : 'border-gray-200 dark:border-white/10 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5'
                }`}
                title={title}
            >
                <Filter size={13} className="shrink-0" />
                <span>{label}</span>
                {showActiveCount && activeCount > 0 && (
                    <span className="ml-0.5 bg-blue-500 text-white text-[10px] px-1.5 py-0.5 min-w-[16px] h-4 rounded-full inline-flex items-center justify-center font-bold leading-none">
                        {activeCount}
                    </span>
                )}
                <ChevronDown size={12} className={`transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} />
            </button>

            {isOpen && (
                <div className={`absolute ${positionClass} top-full mt-1.5 z-[6000]`}>
                    <div
                        className={`${hasTopChecklist ? 'w-[500px]' : 'w-[460px]'} max-w-[92vw] bg-white dark:bg-[#161b22] border border-gray-200 dark:border-white/10 rounded-xl shadow-2xl p-3.5 font-medium text-xs text-gray-800 dark:text-gray-200 select-none animate-in fade-in zoom-in-95 ${originClass}`}
                    >
                        {hasTopChecklist && (
                            <div className="border-b border-gray-100 dark:border-white/10 pb-3 mb-3">
                                <div className="flex items-center justify-between pb-2 mb-2 border-b border-gray-100 dark:border-white/10">
                                    <span className="text-[11px] font-bold uppercase tracking-wider text-gray-400">{checklistTitle}</span>
                                    {handleResetChecklist && (
                                        <button
                                            type="button"
                                            onClick={handleResetChecklist}
                                            disabled={checklistResetDisabled}
                                            className="text-[11px] text-blue-500 hover:underline font-semibold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                                        >
                                            Reset
                                        </button>
                                    )}
                                </div>
                                <div className="grid grid-cols-3 gap-x-3 gap-y-1.5">
                                    {effectiveChecklistOptions.map((opt) => {
                                        const isChecked = Boolean(opt.required || selectedChecklistSet.has(opt.key));
                                        return (
                                            <label
                                                key={opt.key}
                                                className={`flex items-center gap-2 text-xs py-0.5 min-w-0 ${
                                                    opt.required
                                                        ? 'opacity-65 cursor-not-allowed text-gray-500 dark:text-gray-400'
                                                        : 'cursor-pointer text-gray-700 dark:text-gray-200 hover:text-gray-900 dark:hover:text-white'
                                                }`}
                                            >
                                                <input
                                                    type="checkbox"
                                                    checked={isChecked}
                                                    disabled={Boolean(opt.required)}
                                                    onChange={() => !opt.required && handleToggleChecklist?.(opt.key)}
                                                    className="rounded border-gray-300 dark:border-white/20 text-blue-600 focus:ring-blue-500 shrink-0 disabled:cursor-not-allowed"
                                                />
                                                <span className="truncate">{opt.label}</span>
                                            </label>
                                        );
                                    })}
                                </div>
                            </div>
                        )}

                        <div className="flex items-center justify-between border-b border-gray-100 dark:border-white/10 pb-2 mb-3">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-gray-400">Filters</span>
                            <button
                                type="button"
                                onClick={onReset}
                                disabled={!(hasActiveFilters ?? activeCount > 0)}
                                className="text-[11px] text-blue-500 hover:underline font-semibold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                            >
                                Reset All
                            </button>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                            {fields.map(({ key, type, ...cfg }) =>
                                type === 'search' ? (
                                    <div key={key} className="min-w-0">
                                        <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 truncate mb-1">
                                            {cfg.label || 'Search'}
                                        </p>
                                        <div className="relative">
                                            <Search
                                                size={12}
                                                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none"
                                            />
                                            <input
                                                type="text"
                                                value={cfg.value || ''}
                                                onChange={(e) => cfg.onChange?.(e.target.value)}
                                                placeholder={cfg.placeholder || 'Search...'}
                                                className="w-full pl-7 pr-7 py-1.5 rounded-lg border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-[#0d1117] text-xs text-gray-900 dark:text-white placeholder:text-gray-400 focus:outline-none focus:ring-1 focus:ring-blue-500"
                                            />
                                            {cfg.value && (
                                                <button
                                                    type="button"
                                                    onClick={() => cfg.onChange?.('')}
                                                    className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 cursor-pointer"
                                                    title="Clear search"
                                                >
                                                    <SearchX size={12} />
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                ) : (
                                    <FilterMultiSelectDropdown key={key} {...cfg} />
                                )
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default FilterPopover;
