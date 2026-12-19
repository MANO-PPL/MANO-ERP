import React, { useState, useRef, useEffect, useMemo } from 'react';
import { ChevronDown, Search, X, Check } from 'lucide-react';
import { rankAndFilter, HighlightMatch } from './SearchableDropdownPortal';

const getOptValue = (opt) => (opt && typeof opt === 'object' ? opt.value : opt);
const getOptLabel = (opt) => (opt && typeof opt === 'object' ? opt.label : String(opt ?? ''));

/**
 * Reusable filter dropdown supporting searchable multi-select and single-select modes.
 */
const FilterMultiSelectDropdown = ({
    label,
    options = [],
    selected = [],
    onToggle,
    onSelect,
    onClear,
    multiple = true,
    searchable = true,
    defaultValue = 'all',
    placeholder = 'Select...',
    searchPlaceholder = 'Search...',
    emptyLabel = 'No options found',
    noMatchLabel = 'No matching options',
    menuMaxHeightClass = 'max-h-44'
}) => {
    const [isOpen, setIsOpen] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const containerRef = useRef(null);
    const searchInputRef = useRef(null);

    useEffect(() => {
        if (!isOpen) return;
        const handleClickOutside = (e) => {
            if (containerRef.current && !containerRef.current.contains(e.target)) setIsOpen(false);
        };
        const handleKeyDown = (e) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                setIsOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [isOpen]);

    useEffect(() => {
        if (isOpen && searchable && searchInputRef.current) searchInputRef.current.focus();
        if (!isOpen) setSearchQuery('');
    }, [isOpen, searchable]);

    const filteredOptions = useMemo(() => {
        return searchable ? rankAndFilter(options, searchQuery, getOptLabel) : options;
    }, [options, searchQuery, searchable]);

    const selectedArr = multiple ? (Array.isArray(selected) ? selected : []) : [];
    const isActive = multiple ? selectedArr.length > 0 : selected !== defaultValue;

    const selectedSummary = useMemo(() => {
        if (!multiple) {
            const match = options.find((o) => getOptValue(o) === selected);
            return match ? getOptLabel(match) : placeholder;
        }
        if (selectedArr.length === 0) return placeholder;
        if (selectedArr.length === 1) {
            const match = options.find((o) => getOptValue(o) === selectedArr[0]);
            return match ? getOptLabel(match) : selectedArr[0];
        }
        return `${selectedArr.length} selected`;
    }, [multiple, options, selected, selectedArr, placeholder]);

    return (
        <div className={`relative ${isOpen ? 'z-30' : ''}`} ref={containerRef}>
            <div className="flex items-center justify-between mb-1">
                <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 truncate">{label}</p>
                {isActive && onClear && (
                    <button
                        type="button"
                        onClick={onClear}
                        className="text-[10px] text-blue-500 hover:underline font-semibold cursor-pointer shrink-0 ml-1"
                    >
                        Clear
                    </button>
                )}
            </div>

            <button
                type="button"
                onClick={() => setIsOpen((prev) => !prev)}
                className={`w-full px-2.5 py-1.5 rounded-lg border text-xs flex items-center justify-between gap-1.5 transition cursor-pointer ${
                    isActive
                        ? 'border-blue-500/60 bg-blue-500/5 text-blue-600 dark:text-blue-400 font-semibold'
                        : 'border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-[#0d1117] text-gray-700 dark:text-gray-300 hover:border-gray-300 dark:hover:border-white/20'
                }`}
            >
                <span className="truncate text-left">{selectedSummary}</span>
                <div className="flex items-center gap-1 shrink-0">
                    {multiple && selectedArr.length > 0 && (
                        <span className="bg-blue-500 text-white text-[10px] px-1.5 py-0.5 rounded-full font-bold leading-none">
                            {selectedArr.length}
                        </span>
                    )}
                    <ChevronDown
                        size={12}
                        className={`text-gray-400 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
                    />
                </div>
            </button>

            {isOpen && (
                <div className="absolute left-0 right-0 top-full mt-1 bg-white dark:bg-[#161b22] border border-gray-200 dark:border-white/10 rounded-lg shadow-xl z-50 p-1.5 animate-in fade-in zoom-in-95">
                    {searchable && (
                        <div className="relative mb-1.5">
                            <input
                                ref={searchInputRef}
                                type="text"
                                placeholder={searchPlaceholder}
                                className="w-full pl-7 pr-7 py-1 bg-gray-50 dark:bg-[#0d1117] border border-gray-200 dark:border-white/10 rounded-md text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 font-semibold text-gray-900 dark:text-white"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                onKeyDown={(e) => e.stopPropagation()}
                            />
                            <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                            {searchQuery && (
                                <button
                                    type="button"
                                    onClick={() => setSearchQuery('')}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 cursor-pointer"
                                >
                                    <X size={11} />
                                </button>
                            )}
                        </div>
                    )}

                    <div className={`${menuMaxHeightClass} overflow-y-auto space-y-0.5 scrollbar-thin`}>
                        {filteredOptions.length > 0 ? (
                            filteredOptions.map((option) => {
                                const val = getOptValue(option);
                                const optionLabel = getOptLabel(option);
                                const isSelected = multiple
                                    ? selectedArr.includes(val)
                                    : selected === val;
                                return (
                                    <div
                                        key={String(val)}
                                        onClick={() => {
                                            if (multiple) {
                                                onToggle?.(val);
                                            } else {
                                                onSelect?.(val);
                                                setIsOpen(false);
                                            }
                                        }}
                                        className={`px-2 py-1.5 rounded cursor-pointer transition text-xs font-medium flex items-center justify-between ${
                                            isSelected
                                                ? 'bg-blue-50 dark:bg-blue-900/30 font-bold text-blue-600 dark:text-blue-400'
                                                : 'hover:bg-gray-100 dark:hover:bg-white/5 text-gray-700 dark:text-gray-300'
                                        }`}
                                    >
                                        <div className="flex items-center gap-2 min-w-0 flex-1">
                                            {multiple && (
                                                <input
                                                    type="checkbox"
                                                    readOnly
                                                    tabIndex={-1}
                                                    checked={isSelected}
                                                    className="rounded border-gray-300 dark:border-white/20 text-blue-600 focus:ring-0 pointer-events-none shrink-0"
                                                />
                                            )}
                                            {searchable ? (
                                                <HighlightMatch text={optionLabel} query={searchQuery} className="truncate" />
                                            ) : (
                                                <span className="truncate">{optionLabel}</span>
                                            )}
                                        </div>
                                        {!multiple && isSelected && (
                                            <Check size={12} className="stroke-[3] text-blue-600 dark:text-blue-400 shrink-0 ml-1.5" />
                                        )}
                                    </div>
                                );
                            })
                        ) : (
                            <p className="text-[11px] text-gray-400 text-center py-2.5">
                                {searchQuery ? noMatchLabel : emptyLabel}
                            </p>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};

export default FilterMultiSelectDropdown;
