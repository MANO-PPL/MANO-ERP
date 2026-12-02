import React, { useState } from 'react';
import { CircleDot, CircleCheck, XCircle, Check } from 'lucide-react';

export const STATUS_COLUMNS = [
    {
        id: 'open',
        label: 'Open',
        accent: 'bg-emerald-500',
        ringClass: 'border-emerald-500',
        description: "Tasks waiting to be started"
    },
    {
        id: 'in progress',
        label: 'In Progress',
        accent: 'bg-amber-500',
        ringClass: 'border-amber-500',
        description: "Actively being worked on"
    },
    {
        id: 'on hold',
        label: 'On Hold',
        accent: 'bg-purple-500',
        ringClass: 'border-purple-500',
        description: "Paused or pending input"
    },
    {
        id: 'completed',
        label: 'Completed',
        accent: 'bg-emerald-500',
        ringClass: 'border-emerald-500',
        isDone: true,
        description: "This has been completed"
    },
    {
        id: 'cancelled',
        label: 'Cancelled',
        accent: 'bg-red-500',
        ringClass: 'border-red-500',
        isCancelled: true,
        description: "Cancelled or dropped"
    }
];

const PRIORITY_COLORS = {
    high: 'text-red-600 dark:text-[#f85149] bg-red-50/80 dark:bg-[#f85149]/10 border border-red-200 dark:border-[#f85149]/40',
    medium: 'text-amber-600 dark:text-[#d29922] bg-amber-50/80 dark:bg-[#d29922]/10 border border-amber-200 dark:border-[#d29922]/40',
    low: 'text-emerald-600 dark:text-[#3fb950] bg-emerald-50/80 dark:bg-[#3fb950]/10 border border-emerald-200 dark:border-[#3fb950]/40',
    none: 'text-gray-400 dark:text-gray-500 bg-gray-50 dark:bg-gray-800/40 border border-gray-200 dark:border-gray-700'
};

const formatShortDate = (dateStr) => {
    if (!dateStr) return null;
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return null;
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};

export const isTaskOverdue = (task) => {
    if (!task?.dueDate || task.status?.toLowerCase() === 'completed' || task.status?.toLowerCase() === 'cancelled') return false;
    const due = new Date(task.dueDate);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return due < today;
};

export const getPriorityColor = (priority) => {
    const key = priority?.toLowerCase();
    return (key && PRIORITY_COLORS[key]) || 'text-gray-400 dark:text-gray-500';
};

const getColumnRingClass = (col) => {
    if (col.ringClass) return col.ringClass;
    if (col.accent?.includes('blue')) return 'border-blue-500';
    if (col.accent?.includes('green') || col.accent?.includes('emerald')) return 'border-emerald-500';
    if (col.accent?.includes('amber') || col.accent?.includes('orange')) return 'border-amber-500';
    if (col.accent?.includes('purple')) return 'border-purple-500';
    if (col.accent?.includes('red')) return 'border-red-500';
    return 'border-gray-400 dark:border-[#8b949e]';
};

export default function TaskBoard({
    tasks = [],
    columns = STATUS_COLUMNS,
    canDrag = false,
    onCardClick,
    onDropStatus,
    filterColumnTasks,
    renderCardTopRight,
    renderCardFooter,
    renderCardOverlay,
    emptyText,
    className = ''
}) {
    const [draggedId, setDraggedId] = useState(null);
    const [dragOverColId, setDragOverColId] = useState(null);

    const handleDragStart = (e, task) => {
        if (!canDrag) return;
        setDraggedId(task.id);
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(task.id));
    };

    const handleDrop = (e, col) => {
        e.preventDefault();
        setDragOverColId(null);
        if (!draggedId) return;
        const task = tasks.find((t) => String(t.id) === String(draggedId));
        setDraggedId(null);
        if (!task) return;
        if (filterColumnTasks) {
            if (filterColumnTasks(task, col)) return;
        } else if ((task.status || '').toLowerCase() === col.id.toLowerCase()) {
            return;
        }
        onDropStatus?.(task, col.id);
    };

    const handleDragEnd = () => {
        setDraggedId(null);
        setDragOverColId(null);
    };

    return (
        <div className={`flex gap-3 h-full overflow-x-auto items-stretch ${className}`}>
            {columns.map((col) => {
                const columnTasks = filterColumnTasks
                    ? tasks.filter((t) => filterColumnTasks(t, col))
                    : tasks.filter((t) => t.status?.toLowerCase() === col.id);
                const emptyLabel = typeof emptyText === 'function'
                    ? emptyText(col)
                    : (emptyText || `No tasks in ${col.label}`);
                const isDragOver = dragOverColId === col.id;
                const ringClass = getColumnRingClass(col);

                return (
                    <div
                        key={col.id}
                        onDragOver={(e) => {
                            e.preventDefault();
                            if (draggedId && dragOverColId !== col.id) setDragOverColId(col.id);
                        }}
                        onDragLeave={(e) => {
                            if (!e.currentTarget.contains(e.relatedTarget)) {
                                setDragOverColId(null);
                            }
                        }}
                        onDrop={(e) => handleDrop(e, col)}
                        className={`flex-1 min-w-[250px] bg-gray-50/70 dark:bg-[#010409] border rounded-lg flex flex-col max-h-full overflow-hidden transition-colors ${
                            isDragOver
                                ? 'border-blue-500/80 dark:border-blue-500/70 bg-blue-50/30 dark:bg-[#0d1117]'
                                : 'border-gray-200 dark:border-[#21262d]'
                        }`}
                    >
                        {/* Column Header */}
                        <div className="px-3.5 pt-3 pb-2.5 shrink-0">
                            <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                    {col.isDone ? (
                                        <span className="w-3.5 h-3.5 rounded-full border-2 border-emerald-500 bg-emerald-500/15 flex items-center justify-center shrink-0">
                                            <Check size={9} strokeWidth={3} className="text-emerald-500" />
                                        </span>
                                    ) : (
                                        <span className={`w-3.5 h-3.5 rounded-full border-2 shrink-0 ${ringClass}`} />
                                    )}
                                    <span className="font-semibold text-[13px] text-gray-900 dark:text-[#e6edf3] truncate">
                                        {col.label}
                                    </span>
                                    <span className="text-[11px] font-semibold text-gray-600 dark:text-[#8b949e] bg-gray-200/80 dark:bg-[#21262d] px-1.5 py-0.5 rounded-full leading-none shrink-0">
                                        {columnTasks.length}
                                    </span>
                                </div>
                            </div>
                            {col.description && (
                                <p className="mt-1 text-[11px] text-gray-500 dark:text-[#7d8590] truncate">
                                    {col.description}
                                </p>
                            )}
                        </div>

                        {/* Cards Container */}
                        <div className="px-2.5 pb-2.5 pt-0.5 flex-1 overflow-y-auto space-y-2 min-h-[260px] [scrollbar-width:thin] [scrollbar-color:rgba(139,148,158,0.35)_transparent]">
                            {columnTasks.length === 0 ? (
                                <div className={`py-8 px-3 flex items-center justify-center rounded-md text-xs transition-colors ${
                                    isDragOver
                                        ? 'border border-dashed border-blue-400 dark:border-blue-500/60 text-blue-500 dark:text-blue-400'
                                        : 'text-gray-400 dark:text-[#7d8590]'
                                }`}>
                                    {emptyLabel}
                                </div>
                            ) : (
                                columnTasks.map((task) => {
                                    const overdue = isTaskOverdue(task);
                                    const statusLower = task.status?.toLowerCase();
                                    const isCompleted = statusLower === 'completed';
                                    const isCancelled = statusLower === 'cancelled';
                                    const priorityKey = task.priority?.toLowerCase();
                                    const dueLabel = formatShortDate(task.dueDate);
                                    const codeText = task.task_code || task.id;
                                    const hasBottomTags = (task.priority && priorityKey !== 'none') || dueLabel || renderCardFooter;

                                    return (
                                        <div
                                            key={task.id}
                                            draggable={canDrag}
                                            onDragStart={(e) => handleDragStart(e, task)}
                                            onDragEnd={handleDragEnd}
                                            onClick={() => onCardClick?.(task)}
                                            className={`p-3 bg-white dark:bg-[#161b22] border border-gray-200 dark:border-[#30363d] hover:border-gray-300 dark:hover:border-[#484f58] rounded-md transition-colors group relative text-left ${
                                                String(draggedId) === String(task.id) ? 'opacity-40' : ''
                                            } ${canDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}`}
                                        >
                                            {/* Row 1: Category + Task Code on left, optional TopRight (avatar) on right */}
                                            <div className="flex items-center justify-between gap-2 mb-1.5 min-h-[20px]">
                                                <div className="flex items-center gap-1.5 min-w-0 text-[11px] text-gray-500 dark:text-[#8b949e]">
                                                    {isCompleted ? (
                                                        <CircleCheck size={13} className="text-purple-600 dark:text-[#a371f7] shrink-0" />
                                                    ) : isCancelled ? (
                                                        <XCircle size={13} className="text-red-500 dark:text-[#f85149] shrink-0" />
                                                    ) : (
                                                        <CircleDot size={13} className="text-emerald-600 dark:text-[#3fb950] shrink-0" />
                                                    )}
                                                    <span className="truncate font-medium">
                                                        {task.categoryName ? `${task.categoryName} ` : ''}
                                                        <span className="font-mono">#{codeText}</span>
                                                    </span>
                                                </div>
                                                {renderCardTopRight?.(task)}
                                            </div>

                                            {/* Row 2: Task Title */}
                                            <h4 className={`font-medium text-[13px] leading-snug line-clamp-2 transition-colors ${
                                                hasBottomTags ? 'mb-2.5' : ''
                                            } ${
                                                isCompleted
                                                    ? 'line-through text-gray-400 dark:text-[#7d8590]'
                                                    : 'text-gray-900 dark:text-[#e6edf3] group-hover:text-blue-600 dark:group-hover:text-[#58a6ff]'
                                            }`}>
                                                {task.name}
                                            </h4>

                                            {/* Row 3: Outlined Pills & Footer */}
                                            {hasBottomTags && (
                                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                                    <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                                                        {task.priority && priorityKey !== 'none' && (
                                                            <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium leading-none ${getPriorityColor(task.priority)}`}>
                                                                {task.priority}
                                                            </span>
                                                        )}
                                                        {dueLabel && (
                                                            <span className={`text-[11px] ${
                                                                overdue
                                                                    ? 'text-orange-600 dark:text-orange-400 font-semibold'
                                                                    : 'text-gray-400 dark:text-[#7d8590]'
                                                            }`}>
                                                                {dueLabel}
                                                            </span>
                                                        )}
                                                    </div>
                                                    {renderCardFooter?.(task)}
                                                </div>
                                            )}

                                            {renderCardOverlay?.(task)}
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    </div>
                );
            })}
        </div>
    );
}
