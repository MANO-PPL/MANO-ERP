import React from 'react';
import SortableColumnHeader from '../../../../../components/SortableColumnHeader';
import { CATEGORY_BADGE_STYLES } from '../constants';

/**
 * Read-only column definitions for the Project Directory table.
 * Modelled on VendorClientListPage: plain strings, sortable headers and a
 * sticky actions column. No editors and no spreadsheet behaviour.
 */
export const getDirectoryTableColumns = ({
    visibleColumns = [],
    sortConfig = { key: null, direction: null },
    onSortChange,
    bulkSelectionMode = null,
    fixedUtilityWidth = 0,
    headerCheckbox = null,
    defaultSort = { key: 'name', direction: 'asc' }
} = {}) => {
    const totalColumnWidth = visibleColumns.reduce(
        (sum, col) => sum + (Number(col?.width) || 160),
        0
    );

    return [
        ...(bulkSelectionMode
            ? [{
                key: 'select',
                label: headerCheckbox,
                resizable: false,
                width: 40,
                minWidth: 40,
                headerClassName: 'w-10 text-center',
                headerStyle: { width: '40px' }
            }]
            : []),
        {
            key: 'sno',
            label: 'S.NO',
            resizable: false,
            width: 56,
            minWidth: 56,
            headerClassName: 'w-14 text-center',
            headerStyle: { width: '56px' }
        },
        ...visibleColumns.map((col) => {
            const width = Number(col?.width) || 160;
            const ratio = totalColumnWidth > 0 ? width / totalColumnWidth : 1 / Math.max(1, visibleColumns.length);
            return {
                key: col.key,
                width,
                minWidth: col?.minWidth || 90,
                skeletonWidth: col?.skeletonWidth,
                headerStyle: {
                    width: `calc((100% - ${fixedUtilityWidth}px) * ${ratio.toFixed(6)})`
                },
                label: col.sortKey ? (
                    <SortableColumnHeader
                        label={col.label}
                        sortKey={col.sortKey}
                        sortConfig={sortConfig}
                        onSortChange={onSortChange}
                        defaultSort={defaultSort}
                        menuWidth={168}
                    />
                ) : (
                    col.label
                )
            };
        }),
        {
            key: 'actions',
            label: 'Actions',
            resizable: false,
            width: 64,
            minWidth: 64,
            headerStyle: { width: '64px' },
            headerClassName:
                'w-[64px] !px-1.5 sticky right-0 z-20 text-center bg-gray-50 dark:bg-[#161b22] shadow-[-1px_0_0_0_rgba(229,231,235,1),-4px_0_8px_-4px_rgba(0,0,0,0.06)] dark:shadow-[-1px_0_0_0_rgba(255,255,255,0.1),-4px_0_8px_-4px_rgba(0,0,0,0.35)]'
        }
    ];
};

export const getDirectoryCellValue = (key, row) => {
    switch (key) {
        case 'name':
            return row?.name || '';
        case 'category':
            return row?.category || '';
        case 'job_name':
            return row?.job_name || row?.job_nature || '';
        case 'contact_person':
            return row?.contact_person || '';
        case 'designation':
            return row?.designation || '';
        case 'telephone_no':
            return row?.telephone_no || '';
        case 'email':
            return row?.email || '';
        default:
            return '';
    }
};

export const getCategoryBadgeClass = (category) =>
    CATEGORY_BADGE_STYLES[category] ||
    'bg-gray-100 text-gray-700 dark:bg-white/5 dark:text-gray-300 border-gray-200 dark:border-white/10';

export default getDirectoryTableColumns;
