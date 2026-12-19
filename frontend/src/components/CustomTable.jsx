import React, { useEffect, useMemo, useRef, useState } from 'react';

const DEFAULT_MIN_COL_WIDTH = 72;
const DEFAULT_MAX_COL_WIDTH = 720;
const SKELETON_WIDTHS = ['w-10', 'w-16', 'w-40', 'w-32', 'w-24', 'w-20', 'w-20', 'w-24', 'w-24', 'w-14', 'w-14'];

const getColKey = (col, idx) => String(col?.key ?? (typeof col?.label === 'string' ? col.label : idx));

const clampColWidth = (col, value) => {
    const min = col?.minWidth ?? (col?.resizable === false ? 36 : DEFAULT_MIN_COL_WIDTH);
    const max = col?.maxWidth ?? DEFAULT_MAX_COL_WIDTH;
    return Math.min(max, Math.max(min, Math.round(value)));
};

const readStoredWidths = (storageKey) => {
    if (!storageKey) return {};
    try {
        const raw = window.localStorage.getItem(storageKey);
        const parsed = raw ? JSON.parse(raw) : null;
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
        return {};
    }
};

const writeStoredWidths = (storageKey, widths) => {
    if (!storageKey) return;
    try {
        if (!widths || Object.keys(widths).length === 0) {
            window.localStorage.removeItem(storageKey);
        } else {
            window.localStorage.setItem(storageKey, JSON.stringify(widths));
        }
    } catch {
        // Ignore storage quota / private mode errors
    }
};

/**
 * Reusable presentational table shell matching VendorClientListPage styling.
 * Always preserves the overflow-x-auto > table structure; rows and cell content
 * remain controlled by callers via <tr> children.
 */
export default function CustomTable({
    columns = [],
    isLoading = false,
    loadingText = 'Loading...',
    skeletonRows = 8,
    isEmpty = false,
    emptyText = 'No records found.',
    stickyHeader = true,
    density = 'compact',
    containerClassName = '',
    tableClassName = '',
    minWidth,
    bordered = false,
    striped = false,
    emptyColSpan,
    footer = null,
    resizable = true,
    wrapText = true,
    storageKey = '',
    onReorderColumns = null,
    children
}) {
    const containerRef = useRef(null);
    const thRefs = useRef({});
    const cleanupResizeRef = useRef(null);

    const [customWidths, setCustomWidths] = useState(() => readStoredWidths(storageKey));
    const [resizingKey, setResizingKey] = useState(null);
    const [draggedColKey, setDraggedColKey] = useState(null);
    const [dragOverColKey, setDragOverColKey] = useState(null);
    const [containerWidth, setContainerWidth] = useState(0);

    useEffect(() => {
        setCustomWidths(readStoredWidths(storageKey));
    }, [storageKey]);

    useEffect(() => {
        return () => {
            cleanupResizeRef.current?.();
        };
    }, []);

    const columnKeys = useMemo(() => columns.map((col, idx) => getColKey(col, idx)), [columns]);
    const hasCustomWidths = useMemo(
        () => resizable && columnKeys.some((k) => Number.isFinite(customWidths[k])),
        [resizable, columnKeys, customWidths]
    );

    useEffect(() => {
        if (!hasCustomWidths) return undefined;
        const el = containerRef.current;
        if (!el) return undefined;
        const measure = () => setContainerWidth(el.clientWidth || 0);
        measure();
        if (typeof ResizeObserver === 'undefined') {
            window.addEventListener('resize', measure);
            return () => window.removeEventListener('resize', measure);
        }
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        return () => ro.disconnect();
    }, [hasCustomWidths]);

    const handleStartResize = (e, targetIdx) => {
        if (!resizable || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        cleanupResizeRef.current?.();

        const targetCol = columns[targetIdx];
        const targetKey = columnKeys[targetIdx];
        const snapshot = { ...customWidths };
        columns.forEach((col, idx) => {
            const k = columnKeys[idx];
            const measured = thRefs.current[k]?.getBoundingClientRect().width;
            if (Number.isFinite(measured) && measured > 0) {
                snapshot[k] = clampColWidth(col, measured);
            }
        });
        const startWidth = snapshot[targetKey] || thRefs.current[targetKey]?.getBoundingClientRect().width || 140;
        const nextIdx = targetIdx + 1 < columns.length ? targetIdx + 1 : -1;
        const rawNextCol = nextIdx !== -1 ? columns[nextIdx] : null;
        const canPairNext = Boolean(rawNextCol && rawNextCol.resizable !== false);
        const nextCol = canPairNext ? rawNextCol : null;
        const nextKey = canPairNext ? columnKeys[nextIdx] : null;
        const nextStartWidth =
            nextKey !== null
                ? snapshot[nextKey] || thRefs.current[nextKey]?.getBoundingClientRect().width || 140
                : 0;
        const startX = e.clientX;
        let latestWidths = snapshot;

        setCustomWidths(snapshot);
        setResizingKey(targetKey);

        const prevCursor = document.body.style.cursor;
        const prevSelect = document.body.style.userSelect;
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';

        const onMouseMove = (moveEvent) => {
            const rawDelta = moveEvent.clientX - startX;
            if (nextCol && nextKey) {
                const targetMin = targetCol?.minWidth ?? (targetCol?.resizable === false ? 36 : DEFAULT_MIN_COL_WIDTH);
                const targetMax = targetCol?.maxWidth ?? DEFAULT_MAX_COL_WIDTH;
                const nextMin = nextCol?.minWidth ?? (nextCol?.resizable === false ? 36 : DEFAULT_MIN_COL_WIDTH);
                const nextMax = nextCol?.maxWidth ?? DEFAULT_MAX_COL_WIDTH;
                const minDelta = Math.max(targetMin - startWidth, nextStartWidth - nextMax);
                const maxDelta = Math.min(targetMax - startWidth, nextStartWidth - nextMin);
                const clampedDelta = Math.min(maxDelta, Math.max(minDelta, rawDelta));
                latestWidths = {
                    ...snapshot,
                    [targetKey]: Math.round(startWidth + clampedDelta),
                    [nextKey]: Math.round(nextStartWidth - clampedDelta)
                };
            } else {
                const nextWidth = clampColWidth(targetCol, startWidth + rawDelta);
                latestWidths = { ...snapshot, [targetKey]: nextWidth };
            }
            setCustomWidths(latestWidths);
        };

        const cleanup = () => {
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mouseup', onMouseUp);
            document.body.style.cursor = prevCursor;
            document.body.style.userSelect = prevSelect;
            cleanupResizeRef.current = null;
        };

        const onMouseUp = () => {
            cleanup();
            writeStoredWidths(storageKey, latestWidths);
            setResizingKey(null);
        };

        cleanupResizeRef.current = cleanup;
        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
    };

    const handleResetWidths = (e) => {
        e.preventDefault();
        e.stopPropagation();
        setCustomWidths({});
        writeStoredWidths(storageKey, {});
    };

    const isComfortable = density === 'comfortable';
    const headerPaddingClass = isComfortable ? 'px-4 py-3.5' : 'px-3 py-2.5';
    const statusPaddingClass = isComfortable ? 'px-4 py-12' : 'px-3 py-10';
    const resolvedEmptyColSpan = Math.max(1, Number(emptyColSpan ?? columns.length) || 1);
    const resolvedMinWidth =
        minWidth !== undefined && minWidth !== null && minWidth !== ''
            ? typeof minWidth === 'number'
                ? `${minWidth}px`
                : minWidth
            : undefined;

    const totalCustomWidth = useMemo(() => {
        if (!hasCustomWidths) return 0;
        return columns.reduce((sum, col, idx) => {
            const isColResizable = col?.resizable !== false;
            const w = isColResizable ? customWidths[columnKeys[idx]] : undefined;
            const fallback = col?.width || col?.minWidth || 140;
            return sum + (Number.isFinite(w) ? w : fallback);
        }, 0);
    }, [hasCustomWidths, columns, columnKeys, customWidths]);

    const containerClasses = [
        'overflow-x-auto table-x-bar-3',
        bordered ? 'border border-gray-200 dark:border-white/10 rounded-lg' : '',
        containerClassName
    ]
        .filter(Boolean)
        .join(' ');

    const tableClasses = [
        'w-full text-left text-xs',
        hasCustomWidths ? 'table-fixed border-separate border-spacing-0' : 'border-collapse',
        bordered
            ? '[&_th:not(:last-child)]:border-r [&_th:not(:last-child)]:border-gray-200 dark:[&_th:not(:last-child)]:border-white/10 [&_td:not(:last-child)]:border-r [&_td:not(:last-child)]:border-gray-100 dark:[&_td:not(:last-child)]:border-white/5'
            : '',
        tableClassName
    ]
        .filter(Boolean)
        .join(' ');

    const theadClasses = [
        stickyHeader ? 'sticky top-0 z-10' : '',
        'bg-gray-50 dark:bg-[#161b22]',
        hasCustomWidths ? '' : bordered ? 'border-b' : 'border-y',
        'border-gray-200 dark:border-white/10 text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400'
    ]
        .filter(Boolean)
        .join(' ');

    const headerWrapClass = wrapText
        ? 'whitespace-normal [overflow-wrap:anywhere] leading-snug'
        : 'whitespace-nowrap';

    const tbodyClasses = [
        hasCustomWidths
            ? '[&>tr>td]:border-b [&>tr>td]:border-gray-100 dark:[&>tr>td]:border-white/5'
            : 'divide-y divide-gray-100 dark:divide-white/5',
        isComfortable ? '[&>tr>td]:px-4 [&>tr>td]:py-3.5' : '',
        wrapText ? '[&>tr>td]:whitespace-normal [&>tr>td]:[overflow-wrap:anywhere]' : '[&>tr>td]:whitespace-nowrap',
        !isLoading && !isEmpty && striped
            ? '[&>tr:nth-child(even)]:bg-gray-50/60 dark:[&>tr:nth-child(even)]:bg-white/[0.02]'
            : ''
    ]
        .filter(Boolean)
        .join(' ');

    const tableStyle = hasCustomWidths
        ? { width: `${Math.max(containerWidth, totalCustomWidth)}px`, minWidth: resolvedMinWidth || '100%' }
        : resolvedMinWidth
            ? { minWidth: resolvedMinWidth }
            : undefined;

    return (
        <div ref={containerRef} className={containerClasses}>
            <table className={tableClasses} style={tableStyle}>
                {hasCustomWidths && (
                    <colgroup>
                        {columns.map((col, idx) => {
                            const k = columnKeys[idx];
                            const isColResizable = resizable && col?.resizable !== false;
                            const w = isColResizable ? customWidths[k] : undefined;
                            const resolvedWidth = Number.isFinite(w) ? w : col?.width;
                            return (
                                <col
                                    key={k}
                                    style={Number.isFinite(resolvedWidth) ? { width: `${resolvedWidth}px` } : undefined}
                                />
                            );
                        })}
                    </colgroup>
                )}
                <thead className={theadClasses}>
                    <tr>
                        {columns.map((col, idx) => {
                            const k = columnKeys[idx];
                            const isColResizable = resizable && col?.resizable !== false;
                            const isColDraggable =
                                Boolean(onReorderColumns) &&
                                col?.draggable !== false &&
                                !['select', 'sr_no', 'sno', 'actions'].includes(k);
                            const hasPositionClass = /\b(sticky|fixed|absolute)\b/.test(col?.headerClassName || '');
                            const headerBorders = hasCustomWidths
                                ? 'border-y border-gray-200 dark:border-white/10'
                                : '';
                            const dragCls = [
                                isColDraggable && !resizingKey ? 'cursor-grab' : '',
                                draggedColKey === k ? 'opacity-50' : '',
                                dragOverColKey === k ? 'bg-blue-50/70 dark:bg-blue-500/15 ring-1 ring-inset ring-blue-400/60' : ''
                            ].filter(Boolean).join(' ');
                            return (
                                <th
                                    key={k}
                                    ref={(el) => {
                                        thRefs.current[k] = el;
                                    }}
                                    draggable={isColDraggable && !resizingKey}
                                    onDragStart={(e) => {
                                        if (!isColDraggable || resizingKey) return;
                                        setDraggedColKey(k);
                                        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
                                    }}
                                    onDragOver={(e) => {
                                        if (isColDraggable && draggedColKey && draggedColKey !== k) {
                                            e.preventDefault();
                                            if (dragOverColKey !== k) setDragOverColKey(k);
                                        }
                                    }}
                                    onDragLeave={() => {
                                        if (dragOverColKey === k) setDragOverColKey(null);
                                    }}
                                    onDrop={(e) => {
                                        e.preventDefault();
                                        if (isColDraggable && draggedColKey && draggedColKey !== k) {
                                            onReorderColumns(draggedColKey, k);
                                        }
                                        setDraggedColKey(null);
                                        setDragOverColKey(null);
                                    }}
                                    onDragEnd={() => {
                                        setDraggedColKey(null);
                                        setDragOverColKey(null);
                                    }}
                                    style={!hasCustomWidths ? col?.headerStyle : undefined}
                                    className={`${hasPositionClass ? '' : 'relative '}select-none group/th ${headerPaddingClass} ${headerBorders} ${headerWrapClass} ${dragCls} ${col.headerClassName || ''}`.trim()}
                                >
                                    {isColResizable ? (
                                        <>
                                            <div className={`min-w-0 w-full overflow-hidden pr-1.5 ${headerWrapClass}`}>
                                                {col.label}
                                            </div>
                                            <div
                                                role="separator"
                                                aria-orientation="vertical"
                                                aria-label={
                                                    typeof col.label === 'string'
                                                        ? `Resize ${col.label} column`
                                                        : `Resize ${k} column`
                                                }
                                                title="Drag to resize column (double-click to reset)"
                                                onMouseDown={(e) => handleStartResize(e, idx)}
                                                onDoubleClick={handleResetWidths}
                                                onClick={(e) => e.stopPropagation()}
                                                className="absolute top-0 right-0 h-full w-2 cursor-col-resize z-10 flex items-center justify-center group/resizer"
                                            >
                                                <span
                                                    className={`w-[2px] rounded-full transition-colors ${
                                                        resizingKey === k
                                                            ? 'h-full bg-blue-500'
                                                            : 'h-4 bg-gray-200 dark:bg-white/10 group-hover/resizer:h-full group-hover/resizer:bg-blue-500 group-hover/th:bg-gray-300 dark:group-hover/th:bg-white/25'
                                                    }`}
                                                />
                                            </div>
                                        </>
                                    ) : (
                                        col.label
                                    )}
                                </th>
                            );
                        })}
                    </tr>
                </thead>
                <tbody className={tbodyClasses} aria-busy={isLoading || undefined} aria-label={isLoading ? loadingText : undefined}>
                    {isLoading ? (
                        Array.from({ length: Math.max(1, skeletonRows) }).map((_, rowIdx) => (
                            <tr key={`skeleton-row-${rowIdx}`} aria-hidden="true">
                                {columns.length > 0 ? (
                                    columns.map((col, colIdx) => {
                                        const k = columnKeys[colIdx];
                                        const isCentered = /\btext-center\b/.test(col?.headerClassName || '');
                                        const isStickyRight = /\bsticky\b/.test(col?.headerClassName || '') && /\bright-0\b/.test(col?.headerClassName || '');
                                        const barWidth = col?.skeletonWidth || SKELETON_WIDTHS[colIdx % SKELETON_WIDTHS.length];
                                        return (
                                            <td
                                                key={`${k}-sk-${rowIdx}`}
                                                className={`${isComfortable ? 'px-4 py-3.5' : 'px-3 py-2.5'} ${isStickyRight ? 'sticky right-0 z-[1] bg-white dark:bg-[#0d1117] shadow-[-1px_0_0_0_rgba(229,231,235,0.9),-4px_0_8px_-4px_rgba(0,0,0,0.06)] dark:shadow-[-1px_0_0_0_rgba(255,255,255,0.08),-4px_0_8px_-4px_rgba(0,0,0,0.35)]' : ''}`}
                                            >
                                                <div
                                                    className={`h-3 animate-pulse rounded bg-gray-200 dark:bg-white/[0.06] ${barWidth} ${isCentered ? 'mx-auto' : ''}`}
                                                />
                                            </td>
                                        );
                                    })
                                ) : (
                                    <td
                                        colSpan={resolvedEmptyColSpan}
                                        className={`${isComfortable ? 'px-4 py-3.5' : 'px-3 py-2.5'}`}
                                    >
                                        <div className="h-3 w-full animate-pulse rounded bg-gray-200 dark:bg-white/[0.06]" />
                                    </td>
                                )}
                            </tr>
                        ))
                    ) : isEmpty ? (
                        <tr>
                            <td
                                colSpan={resolvedEmptyColSpan}
                                className={`${statusPaddingClass} text-center text-xs text-gray-400`}
                            >
                                {emptyText}
                            </td>
                        </tr>
                    ) : (
                        children
                    )}
                </tbody>
            </table>
            {footer ? <div className="sticky left-0 w-full">{footer}</div> : null}
        </div>
    );
}
