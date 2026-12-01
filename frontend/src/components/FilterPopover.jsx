import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Filter, ChevronDown } from 'lucide-react';
import FilterMultiSelectDropdown from './FilterMultiSelectDropdown';

const STATUS_OPTIONS = [
    { value: 'active', label: 'Active' },
    { value: 'archived', label: 'Archived' },
    { value: 'all', label: 'All' }
];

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
        const cur = Array.isArray(filters?.[key]) ? filters[key] : [];
        const next = cur.includes(val) ? cur.filter((x) => x !== val) : [...cur, val];
        setFilters?.({ ...(filters || {}), [key]: next });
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
            ...(onStatusChange
                ? [
                      {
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
                      }
                  ]
                : []),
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
 * Shared 2-column grid FilterPopover wrapping FilterMultiSelectDropdown fields
 * with a top Reset All action.
 */
const FilterPopover = ({
    label = 'Filter',
    title = 'Filters',
    fields = [],
    activeCount = 0,
    onReset,
    onOpen,
    onOpenChange,
    align = 'left',
    columnOptions,
    visibleColumnKeys,
    onToggleColumn,
    onResetColumns
}) => {
    const [isOpen, setIsOpen] = useState(false);
    const ref = useRef(null);
    const hasColumnChecklist = Array.isArray(columnOptions) && columnOptions.length > 0 && Array.isArray(visibleColumnKeys);
    const visibleColumnSet = useMemo(() => new Set(visibleColumnKeys || []), [visibleColumnKeys]);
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
                    activeCount > 0
                        ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400 font-bold'
                        : 'border-gray-200 dark:border-white/10 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5'
                }`}
                title={title}
            >
                <Filter size={13} className="shrink-0" />
                <span>{label}</span>
                {activeCount > 0 && (
                    <span className="ml-0.5 bg-blue-500 text-white text-[10px] px-1.5 py-0.5 min-w-[16px] h-4 rounded-full inline-flex items-center justify-center font-bold leading-none">
                        {activeCount}
                    </span>
                )}
                <ChevronDown size={12} className={`transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} />
            </button>

            {isOpen && (
                <div className={`absolute ${positionClass} top-full mt-1.5 z-[6000]`}>
                    <div
                        className={`${hasColumnChecklist ? 'w-[500px]' : 'w-[460px]'} max-w-[92vw] bg-white dark:bg-[#161b22] border border-gray-200 dark:border-white/10 rounded-xl shadow-2xl p-3.5 font-medium text-xs text-gray-800 dark:text-gray-200 select-none animate-in fade-in zoom-in-95 ${originClass}`}
                    >
                        {hasColumnChecklist && (
                            <div className="border-b border-gray-100 dark:border-white/10 pb-3 mb-3">
                                <div className="flex items-center justify-between pb-2 mb-2 border-b border-gray-100 dark:border-white/10">
                                    <span className="text-[11px] font-bold uppercase tracking-wider text-gray-400">Columns</span>
                                    {onResetColumns && (
                                        <button
                                            type="button"
                                            onClick={onResetColumns}
                                            className="text-[11px] text-blue-500 hover:underline font-semibold cursor-pointer"
                                        >
                                            Reset
                                        </button>
                                    )}
                                </div>
                                <div className="grid grid-cols-3 gap-x-3 gap-y-1.5">
                                    {columnOptions.map((col) => {
                                        const isChecked = Boolean(col.required || visibleColumnSet.has(col.key));
                                        return (
                                            <label
                                                key={col.key}
                                                className={`flex items-center gap-2 text-xs py-0.5 min-w-0 ${
                                                    col.required
                                                        ? 'opacity-65 cursor-not-allowed text-gray-500 dark:text-gray-400'
                                                        : 'cursor-pointer text-gray-700 dark:text-gray-200 hover:text-gray-900 dark:hover:text-white'
                                                }`}
                                            >
                                                <input
                                                    type="checkbox"
                                                    checked={isChecked}
                                                    disabled={Boolean(col.required)}
                                                    onChange={() => !col.required && onToggleColumn?.(col.key)}
                                                    className="rounded border-gray-300 dark:border-white/20 text-blue-600 focus:ring-blue-500 shrink-0 disabled:cursor-not-allowed"
                                                />
                                                <span className="truncate">{col.label}</span>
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
                                disabled={activeCount === 0}
                                className="text-[11px] text-blue-500 hover:underline font-semibold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                            >
                                Reset All
                            </button>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                            {fields.map(({ key, ...cfg }) => (
                                <FilterMultiSelectDropdown key={key} {...cfg} />
                            ))}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default FilterPopover;
