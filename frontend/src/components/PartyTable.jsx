import React from 'react';
import { Loader2 } from 'lucide-react';

/**
 * Flat, card-free data table matching VendorClientListPage styling for party detail tabs.
 */
export default function PartyTable({
    columns = [],
    isLoading = false,
    loadingText = 'Loading...',
    isEmpty = false,
    emptyText = 'No records found.',
    children
}) {
    if (isLoading) {
        return (
            <div className="flex items-center justify-center py-10 gap-2 text-xs text-gray-400">
                <Loader2 size={14} className="animate-spin text-blue-500" />
                <span>{loadingText}</span>
            </div>
        );
    }

    if (isEmpty) {
        return <div className="py-10 text-center text-xs text-gray-400">{emptyText}</div>;
    }

    return (
        <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-gray-50 dark:bg-[#161b22] border-y border-gray-200 dark:border-white/10 text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                    <tr>
                        {columns.map((col) => (
                            <th key={col.key || col.label} className={`px-3 py-2.5 ${col.headerClassName || ''}`}>
                                {col.label}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-white/5">{children}</tbody>
            </table>
        </div>
    );
}
