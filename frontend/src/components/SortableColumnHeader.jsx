import React, { useState, useRef, useEffect, useCallback } from 'react';
import ReactDOM from 'react-dom';
import { ArrowUpDown, ArrowUp, ArrowDown, Check, RotateCcw, Clock, History } from 'lucide-react';

export const DEFAULT_CATALOG_SORT = { key: null, direction: null };

export const NAME_SORT_OPTIONS = [
    { direction: 'asc', label: 'Sort A → Z' },
    { direction: 'desc', label: 'Sort Z → A' },
    { direction: 'latest_added', label: 'Newest first', icon: Clock },
    { direction: 'first_added', label: 'Oldest first', icon: History }
];

/**
 * Shared in-memory table sorter for Catalog lists (resources & activities).
 */
export const sortCatalogItems = (items = [], sortConfig = DEFAULT_CATALOG_SORT, { ratesMap } = {}) => {
    const key = sortConfig?.key;
    const direction = sortConfig?.direction;
    if (!key || !direction || !Array.isArray(items) || items.length <= 1) return items;

    return [...items].sort((a, b) => {
        if (direction === 'latest_added' || direction === 'first_added') {
            const isNewestFirst = direction === 'latest_added';
            const tA = a?.created_at ? new Date(a.created_at).getTime() : 0;
            const tB = b?.created_at ? new Date(b.created_at).getTime() : 0;
            if (!tA && !tB) {
                const idA = Number(a?.id) || 0;
                const idB = Number(b?.id) || 0;
                return isNewestFirst ? idB - idA : idA - idB;
            }
            if (!tA) return 1;
            if (!tB) return -1;
            if (tA !== tB) return isNewestFirst ? tB - tA : tA - tB;
            const idA = Number(a?.id) || 0;
            const idB = Number(b?.id) || 0;
            return isNewestFirst ? idB - idA : idA - idB;
        }

        if (key === 'current_rate') {
            const rawA = ratesMap?.[a.id]?.rate;
            const rawB = ratesMap?.[b.id]?.rate;
            const nA = rawA !== undefined && rawA !== null && rawA !== '' ? Number(rawA) : null;
            const nB = rawB !== undefined && rawB !== null && rawB !== '' ? Number(rawB) : null;
            if (nA === null && nB === null) return 0;
            if (nA === null) return 1;
            if (nB === null) return -1;
            const diff = nA - nB;
            return direction === 'asc' ? diff : -diff;
        }

        const va = String(a?.[key] || '').trim().toLowerCase();
        const vb = String(b?.[key] || '').trim().toLowerCase();
        if (!va && !vb) return 0;
        if (!va) return 1;
        if (!vb) return -1;
        const cmp = va.localeCompare(vb, undefined, { numeric: true, sensitivity: 'base' });
        return direction === 'asc' ? cmp : -cmp;
    });
};

/**
 * Reusable table column header. Renders a portal dropdown when custom sort `options`
 * are provided, or toggles alphabetical sort (asc -> desc -> default) directly on click.
 */
export default function SortableColumnHeader({
    label,
    sortKey,
    sortConfig = { key: null, direction: null },
    onSortChange,
    options = null,
    defaultSort = { key: null, direction: null },
    menuWidth = 168
}) {
    const [isOpen, setIsOpen] = useState(false);
    const [coords, setCoords] = useState({ top: 0, left: 0 });
    const triggerRef = useRef(null);
    const menuRef = useRef(null);

    const hasDropdownMenu = Array.isArray(options) && options.length > 0;
    const isActive = sortConfig?.key === sortKey && Boolean(sortConfig?.direction);
    const activeDirection = isActive ? sortConfig.direction : null;
    const activeOption = isActive && hasDropdownMenu ? options.find((opt) => opt.direction === activeDirection) : null;
    const isDefaultSort =
        defaultSort?.key === sortKey && defaultSort?.direction === activeDirection;

    const updatePosition = useCallback(() => {
        if (!triggerRef.current) return;
        const rect = triggerRef.current.getBoundingClientRect();
        const left = Math.min(Math.max(8, rect.right - menuWidth), window.innerWidth - menuWidth - 8);
        setCoords({
            top: rect.bottom + 4,
            left
        });
    }, [menuWidth]);

    useEffect(() => {
        if (!hasDropdownMenu || !isOpen) return;
        updatePosition();

        const onOutside = (e) => {
            if (
                triggerRef.current?.contains(e.target) ||
                menuRef.current?.contains(e.target)
            ) {
                return;
            }
            setIsOpen(false);
        };
        const onKey = (e) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                setIsOpen(false);
            }
        };
        const onScrollOrResize = () => setIsOpen(false);

        document.addEventListener('mousedown', onOutside);
        document.addEventListener('keydown', onKey);
        window.addEventListener('resize', onScrollOrResize);
        window.addEventListener('scroll', onScrollOrResize, true);
        return () => {
            document.removeEventListener('mousedown', onOutside);
            document.removeEventListener('keydown', onKey);
            window.removeEventListener('resize', onScrollOrResize);
            window.removeEventListener('scroll', onScrollOrResize, true);
        };
    }, [hasDropdownMenu, isOpen, updatePosition]);

    const handleTriggerClick = () => {
        if (hasDropdownMenu) {
            setIsOpen((prev) => !prev);
            return;
        }
        if (!isActive) {
            onSortChange?.({ key: sortKey, direction: 'asc' });
        } else if (activeDirection === 'asc') {
            onSortChange?.({ key: sortKey, direction: 'desc' });
        } else if (!isDefaultSort) {
            onSortChange?.({ ...defaultSort });
        } else {
            onSortChange?.({ key: sortKey, direction: 'asc' });
        }
    };

    const handleSelectOption = (direction) => {
        if (isActive && activeDirection === direction && !isDefaultSort) {
            onSortChange?.({ ...defaultSort });
        } else {
            onSortChange?.({ key: sortKey, direction });
        }
        setIsOpen(false);
    };

    const handleClear = () => {
        onSortChange?.({ ...defaultSort });
        setIsOpen(false);
    };

    const triggerTitle = hasDropdownMenu
        ? `Sort options for ${label}`
        : !isActive
            ? `Sort ${label} (A → Z)`
            : activeDirection === 'asc'
                ? `Sorted A → Z — click for Z → A`
                : `Sorted Z → A — click to clear sort`;

    return (
        <div className="flex items-center w-full min-w-0">
            <button
                ref={triggerRef}
                type="button"
                onClick={handleTriggerClick}
                className={`flex items-center justify-between gap-1.5 w-full min-w-0 text-left rounded px-1 -mx-1 py-0.5 hover:bg-gray-200/70 dark:hover:bg-white/10 transition cursor-pointer ${
                    isActive
                        ? 'text-blue-600 dark:text-blue-400'
                        : 'text-inherit'
                }`}
                title={triggerTitle}
                aria-haspopup={hasDropdownMenu ? 'menu' : undefined}
                aria-expanded={hasDropdownMenu ? isOpen : undefined}
            >
                <span className="whitespace-normal break-words leading-tight">{label}</span>
                {activeOption?.icon ? (
                    React.createElement(activeOption.icon, { size: 12, className: 'shrink-0' })
                ) : activeDirection === 'asc' ? (
                    <ArrowUp size={12} className="shrink-0" />
                ) : activeDirection === 'desc' ? (
                    <ArrowDown size={12} className="shrink-0" />
                ) : (
                    <ArrowUpDown size={12} className="shrink-0 text-gray-400" />
                )}
            </button>

            {hasDropdownMenu && isOpen &&
                ReactDOM.createPortal(
                    <div
                        ref={menuRef}
                        role="menu"
                        style={{ top: coords.top, left: coords.left, width: menuWidth }}
                        className="fixed z-[7000] bg-white dark:bg-[#161b22] border border-gray-200 dark:border-white/10 rounded-lg shadow-xl py-1 text-xs text-gray-700 dark:text-gray-200 select-none animate-in fade-in zoom-in-95"
                    >
                        {options.map((opt) => {
                            const selected = isActive && activeDirection === opt.direction;
                            const Icon = opt.icon || (opt.direction === 'asc' ? ArrowUp : ArrowDown);
                            return (
                                <button
                                    key={opt.direction}
                                    type="button"
                                    role="menuitemradio"
                                    aria-checked={selected}
                                    onClick={() => handleSelectOption(opt.direction)}
                                    className={`w-full text-left px-3 py-1.5 flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                                        selected
                                            ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 font-semibold'
                                            : 'hover:bg-gray-100 dark:hover:bg-white/5'
                                    }`}
                                >
                                    <span className="inline-flex items-center gap-2 truncate">
                                        <Icon size={12} className="shrink-0" />
                                        <span className="truncate">{opt.label}</span>
                                    </span>
                                    {selected && <Check size={12} className="stroke-[2.5] shrink-0" />}
                                </button>
                            );
                        })}

                        {isActive && !isDefaultSort && (
                            <button
                                type="button"
                                role="menuitem"
                                onClick={handleClear}
                                className="w-full text-left px-3 py-1.5 mt-1 pt-1.5 border-t border-gray-100 dark:border-white/5 flex items-center gap-2 text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-white/5 hover:text-gray-800 dark:hover:text-gray-200 transition-colors cursor-pointer"
                            >
                                <RotateCcw size={11} className="shrink-0" />
                                <span>Clear Sort</span>
                            </button>
                        )}
                    </div>,
                    document.body
                )}
        </div>
    );
}
