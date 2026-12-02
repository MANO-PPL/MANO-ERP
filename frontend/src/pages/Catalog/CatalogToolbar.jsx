import React from 'react';
import { Search, X } from 'lucide-react';

const DEFAULT_CATALOG_TABS = [
    { id: 'resources', label: 'Resources' },
    { id: 'activities', label: 'Activities & Norms' },
    { id: 'units', label: 'Units & Conversions' }
];

/**
 * Shared segmented toggle switch matching Parties header tabs.
 */
export function CatalogViewToggle({ activeTab, onSelectTab, tabs = DEFAULT_CATALOG_TABS }) {
    return (
        <div className="inline-flex items-center bg-gray-100 dark:bg-white/5 p-0.5 rounded-lg border border-gray-200 dark:border-white/10 text-xs font-semibold shrink-0">
            {tabs.map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                    <button
                        key={tab.id}
                        type="button"
                        onClick={() => tab.id !== activeTab && onSelectTab?.(tab.id)}
                        className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                            isActive
                                ? 'bg-white dark:bg-[#161b22] text-blue-600 dark:text-blue-400 shadow-xs font-bold'
                                : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
                        }`}
                    >
                        {tab.label}
                    </button>
                );
            })}
        </div>
    );
}

/**
 * Shared Catalog Header Toolbar matching Parties header layout.
 * Left: view toggle + optional search bar.
 * Right: optional filter + action buttons.
 */
export default function CatalogToolbar({
    viewToggle = null,
    searchTerm = '',
    onSearchChange,
    searchPlaceholder = 'Search code, name, description...',
    filters = null,
    actions = null
}) {
    return (
        <div className="px-4 py-2.5 border-b border-gray-200 dark:border-white/10 flex flex-wrap items-center justify-between gap-2.5 shrink-0 bg-white dark:bg-[#0d1117]">
            {/* Left: Segmented View Toggle + Search Bar */}
            <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
                {viewToggle}

                {onSearchChange && (
                    <div className="relative w-72 sm:w-[340px]">
                        <Search
                            size={13}
                            className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none"
                        />
                        <input
                            type="text"
                            value={searchTerm}
                            onChange={(e) => onSearchChange(e.target.value)}
                            placeholder={searchPlaceholder}
                            className="w-full pl-8 pr-7 py-1.5 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-lg text-xs text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-blue-500"
                        />
                        {searchTerm && (
                            <button
                                type="button"
                                onClick={() => onSearchChange('')}
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 cursor-pointer"
                            >
                                <X size={12} />
                            </button>
                        )}
                    </div>
                )}
            </div>

            {/* Right: Filter and Action buttons */}
            {(filters || actions) && (
                <div className="flex flex-wrap items-center gap-2">
                    {filters}
                    {actions}
                </div>
            )}
        </div>
    );
}
