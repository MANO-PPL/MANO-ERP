import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import {
    ChevronDown, ChevronRight, Search, Plus, X, Check,
    LayoutList, LayoutGrid, UserPlus, Copy, Download, RotateCcw,
    Pencil, Trash2, Loader2
} from 'lucide-react';
import CustomTable from '../../components/CustomTable';
import FilterPopover from '../../components/FilterPopover';
import TaskBoard, { isTaskOverdue, getPriorityColor } from '../../components/TaskBoard';
import { tasksApi } from '../../services/tasksApi';
import { projectApi } from '../../services/projectApi';
import { toast } from 'react-toastify';

const toDateInputValue = (val) => {
    if (!val) return '';
    if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val)) {
        return val.slice(0, 10);
    }
    const d = new Date(val);
    if (isNaN(d.getTime())) return '';
    return d.toISOString().slice(0, 10);
};

const AutoSizeTextarea = ({ value, onChange, placeholder = '', disabled = false, className = '', onKeyDown }) => {
    const ref = useRef(null);

    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        el.style.height = 'auto';
        el.style.height = `${el.scrollHeight}px`;
    }, [value]);

    return (
        <textarea
            ref={ref}
            rows={1}
            value={value ?? ''}
            disabled={disabled}
            placeholder={placeholder}
            onChange={onChange}
            onKeyDown={onKeyDown}
            onClick={(e) => e.stopPropagation()}
            className={`w-full min-w-[160px] resize-none overflow-hidden bg-white dark:bg-[#0d1117] border border-gray-300 dark:border-gh-border focus:border-blue-500 rounded px-2 py-1 text-xs leading-snug outline-none transition-colors disabled:opacity-60 ${className}`}
        />
    );
};

const Tasks = ({ setExtraBreadcrumbs, projectPermissions, isAdmin }) => {
    const { id: projectId } = useParams();
    const canWrite = isAdmin || (projectPermissions && projectPermissions['Tasks'] >= 2);

    const [searchParams, setSearchParams] = useSearchParams();
    const statusFilter = searchParams.get('status') || 'All';
    const priorityFilter = searchParams.get('priority') || 'All';
    const assigneeFilter = searchParams.get('assignee') || 'All';
    const groupBy = searchParams.get('groupBy') || 'status'; // 'status' or 'assignee'
    const viewMode = searchParams.get('view') || 'list'; // 'list' or 'board'

    useEffect(() => {
        setExtraBreadcrumbs([]);
    }, [setExtraBreadcrumbs]);

    const setStatusFilter = (status) => {
        const newParams = new URLSearchParams(searchParams);
        if (status === 'All') newParams.delete('status');
        else newParams.set('status', status);
        setSearchParams(newParams);
    };

    const setPriorityFilter = (priority) => {
        const newParams = new URLSearchParams(searchParams);
        if (priority === 'All') newParams.delete('priority');
        else newParams.set('priority', priority);
        setSearchParams(newParams);
    };

    const setAssigneeFilter = (assignee) => {
        const newParams = new URLSearchParams(searchParams);
        if (!assignee || assignee === 'All') newParams.delete('assignee');
        else newParams.set('assignee', String(assignee));
        setSearchParams(newParams);
    };

    const setGroupBy = (mode) => {
        const newParams = new URLSearchParams(searchParams);
        if (!mode || mode === 'status') newParams.delete('groupBy');
        else newParams.set('groupBy', mode);
        setSearchParams(newParams);
    };

    const resetAllFilters = () => {
        const newParams = new URLSearchParams(searchParams);
        newParams.delete('status');
        newParams.delete('priority');
        newParams.delete('assignee');
        newParams.delete('groupBy');
        setSearchParams(newParams);
        setSearchTerm('');
    };

    const setViewMode = (view) => {
        const newParams = new URLSearchParams(searchParams);
        if (view === 'list') newParams.delete('view');
        else newParams.set('view', view);
        setSearchParams(newParams);
    };

    const [searchTerm, setSearchTerm] = useState('');

    const [taskData, setTaskData] = useState([]);
    const [projectMembers, setProjectMembers] = useState([]);
    const [loading, setLoading] = useState(true);
    const [expandedLists, setExpandedLists] = useState({});

    const [activeDropdown, setActiveDropdown] = useState(null); // { taskId, field }
    const [assigneePopoverTaskId, setAssigneePopoverTaskId] = useState(null);
    const [editingTaskId, setEditingTaskId] = useState(null);
    const [editDraft, setEditDraft] = useState(null);
    const [savingEdit, setSavingEdit] = useState(false);
    const [expandedDetailTaskId, setExpandedDetailTaskId] = useState(null);
    const [highlightedTaskId, setHighlightedTaskId] = useState(null);
    const [renamingCategory, setRenamingCategory] = useState(null); // { id, name }
    const [addingTaskCategoryId, setAddingTaskCategoryId] = useState(null);
    const [newTaskName, setNewTaskName] = useState('');
    const [creatingTask, setCreatingTask] = useState(false);
    const [showAddListRow, setShowAddListRow] = useState(false);
    const [newListName, setNewListName] = useState('');
    const [creatingList, setCreatingList] = useState(false);

    const searchInputRef = useRef(null);
    const rowRefs = useRef({});
    const addListInputRef = useRef(null);

    const statusOptions = [
        { label: 'open', color: 'text-gray-600 dark:text-gray-400' },
        { label: 'in progress', color: 'text-blue-600 dark:text-blue-400' },
        { label: 'on hold', color: 'text-orange-600 dark:text-orange-400' },
        { label: 'completed', color: 'text-green-600 dark:text-green-400' },
        { label: 'cancelled', color: 'text-red-600 dark:text-red-400' }
    ];

    const priorityOptions = [
        { label: 'High', color: 'text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/40' },
        { label: 'Medium', color: 'text-orange-600 dark:text-orange-400 bg-orange-50 dark:bg-orange-950/40 border border-orange-200 dark:border-orange-800/40' },
        { label: 'Low', color: 'text-green-600 dark:text-green-400 bg-green-50 dark:bg-green-950/40 border border-green-200 dark:border-green-800/40' },
        { label: 'None', color: 'text-gray-400 dark:text-gray-500 bg-gray-50 dark:bg-gray-800/40 border border-gray-200 dark:border-gray-700' }
    ];

    // Global listener to close dropdowns on outer click
    useEffect(() => {
        const handleGlobalClick = () => {
            setActiveDropdown(null);
            setAssigneePopoverTaskId(null);
        };
        document.addEventListener('click', handleGlobalClick);
        return () => document.removeEventListener('click', handleGlobalClick);
    }, []);

    // Toolbar copy/fill/undo helpers (lightweight compatibility for shared toolbar buttons)
    const handleExcelCopy = useCallback(() => {
        const headers = ['Section', 'Task Code', 'Task Name', 'Status', 'Priority', 'Start Date', 'Due Date', 'Duration'];
        const lines = [headers.join('\t')];
        taskData.forEach(group => {
            (group.tasks || []).forEach(task => {
                lines.push([
                    group.listName,
                    task.task_code || task.id,
                    task.name || '',
                    task.status || '',
                    task.priority || '',
                    task.startDate || '',
                    task.dueDate || '',
                    task.duration || ''
                ].join('\t'));
            });
        });
        navigator.clipboard?.writeText(lines.join('\n')).catch(() => { });
        toast.info(`Copied ${lines.length - 1} tasks to clipboard`);
    }, [taskData]);

    const handleExcelUndo = useCallback(() => {
        toast.info('Nothing to undo');
    }, []);

    // CSV Export
    const handleCSVExport = useCallback(() => {
        const headers = ['Section', 'Task Code', 'Task Name', 'Status', 'Priority', 'Start Date', 'Due Date', 'Duration'];
        const rows = [];
        taskData.forEach(group => {
            (group.tasks || []).forEach(task => {
                rows.push([
                    group.listName,
                    task.task_code || task.id,
                    task.name,
                    task.status,
                    task.priority,
                    task.startDate || '',
                    task.dueDate || '',
                    task.duration || ''
                ]);
            });
        });
        const csv = [
            headers.join(','),
            ...rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(','))
        ].join('\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `tasks_export_${Date.now()}.csv`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        toast.success(`Exported ${rows.length} tasks to CSV`);
    }, [taskData]);

    const getStatusColor = (status) => {
        const found = statusOptions.find(opt => opt.label.toLowerCase() === status?.toLowerCase());
        return found ? found.color : 'text-gray-600 dark:text-gray-400';
    };

    const getDurationText = (startStr, endStr) => {
        if (!startStr || !endStr) return 'Auto';
        const start = new Date(startStr);
        const end = new Date(endStr);
        if (isNaN(start.getTime()) || isNaN(end.getTime())) return 'Auto';
        if (end < start) return 'Invalid range';
        const days = Math.ceil((end - start) / (1000 * 60 * 60 * 24)) + 1;
        return `${days} day${days > 1 ? 's' : ''}`;
    };

    const fetchTasks = async () => {
        try {
            const res = await tasksApi.getTasks(projectId);
            if (res.success) {
                setTaskData(res.categories);
                const expanded = {};
                res.categories.forEach(c => {
                    expanded[c.listName] = true;
                });
                setExpandedLists(prev => ({ ...expanded, ...prev }));
            }
        } catch (err) {
            console.error("Failed to load tasks:", err);
            const msg = err.response?.status === 403
                ? "Access restricted: You do not have permission to view project tasks."
                : (err.response?.data?.message || "Failed to load tasks");
            toast.error(msg);
        }
    };

    const fetchProjectMembers = async () => {
        try {
            const res = await projectApi.getProjectMembers(projectId);
            if (res.success) {
                setProjectMembers(res.members || []);
            }
        } catch (err) {
            console.error("Failed to load project members:", err);
            if (err.response?.status !== 403) {
                toast.error(err.response?.data?.message || "Failed to load project team members");
            }
        }
    };

    const initializeData = async () => {
        setLoading(true);
        await Promise.all([fetchTasks(), fetchProjectMembers()]);
        setLoading(false);
    };

    useEffect(() => {
        initializeData();
    }, [projectId]);

    const toggleList = (listName) => {
        setExpandedLists(prev => ({
            ...prev,
            [listName]: prev[listName] === false
        }));
    };

    const handleOptionSelect = (taskId, type, value) => {
        if (!canWrite) return;
        handleSaveTaskField(taskId, type, value);
        setActiveDropdown(null);
    };

    // OPTIMISTIC TASK UPDATE (Board / Direct)
    const handleSaveTaskField = async (taskId, field, value) => {
        if (!canWrite) return;
        let foundTask = null;
        let categoryIdx = -1;
        let taskIdx = -1;

        taskData.forEach((cat, cIdx) => {
            const tIdx = cat.tasks.findIndex(t => t.id === taskId);
            if (tIdx > -1) {
                foundTask = cat.tasks[tIdx];
                categoryIdx = cIdx;
                taskIdx = tIdx;
            }
        });

        if (!foundTask) return;
        const normalizedExisting = (field === 'startDate' || field === 'dueDate')
            ? toDateInputValue(foundTask[field])
            : (foundTask[field] ?? '');
        const normalizedNext = value ?? '';
        if (normalizedExisting === normalizedNext) return;

        const previousTaskData = JSON.parse(JSON.stringify(taskData));

        const updatedData = [...taskData];
        const taskToUpdate = { ...updatedData[categoryIdx].tasks[taskIdx] };
        taskToUpdate[field] = value;

        if (field === 'startDate' || field === 'dueDate') {
            taskToUpdate.duration = getDurationText(taskToUpdate.startDate, taskToUpdate.dueDate);
        }

        updatedData[categoryIdx].tasks[taskIdx] = taskToUpdate;
        setTaskData(updatedData);

        try {
            let payloadField = field;
            if (field === 'startDate') payloadField = 'start_date';
            if (field === 'dueDate') payloadField = 'due_date';

            let durationVal = undefined;
            if (field === 'startDate' || field === 'dueDate') {
                if (taskToUpdate.startDate && taskToUpdate.dueDate) {
                    const s = new Date(taskToUpdate.startDate);
                    const d = new Date(taskToUpdate.dueDate);
                    if (!isNaN(s.getTime()) && !isNaN(d.getTime()) && d >= s) {
                        durationVal = Math.ceil((d - s) / (1000 * 60 * 60 * 24)) + 1;
                    }
                }
            }

            const apiPayload = {
                [payloadField]: value === '' ? null : value
            };
            if (durationVal !== undefined) {
                apiPayload.duration = durationVal;
            }

            await tasksApi.updateTask(projectId, taskId, apiPayload);
        } catch (err) {
            console.error("Failed to save field:", err);
            toast.error("Failed to save update. Reverting.");
            setTaskData(previousTaskData);
        }
    };

    const startEditingTask = (task) => {
        if (!canWrite || savingEdit) return;
        setExpandedDetailTaskId(null);
        setEditingTaskId(task.id);
        setEditDraft({
            name: task.name || '',
            description: task.description || '',
            status: task.status || 'open',
            priority: task.priority || 'None',
            startDate: toDateInputValue(task.startDate),
            dueDate: toDateInputValue(task.dueDate),
            assigneeIds: [...(task.assigneeIds || [])]
        });
        setActiveDropdown(null);
        setAssigneePopoverTaskId(null);
    };

    const handleDiscardEdit = () => {
        if (savingEdit) return;
        setEditingTaskId(null);
        setEditDraft(null);
        setActiveDropdown(null);
        setAssigneePopoverTaskId(null);
    };

    const toggleDraftAssignee = (memberUserId) => {
        if (!editDraft) return;
        if ((editDraft.status || '').toLowerCase() === 'completed') {
            return toast.warning('Cannot add or change assignees on a completed task');
        }
        setEditDraft(prev => {
            const cur = prev.assigneeIds || [];
            const exists = cur.includes(memberUserId);
            return {
                ...prev,
                assigneeIds: exists ? cur.filter(id => id !== memberUserId) : [...cur, memberUserId]
            };
        });
    };

    const handleCommitEdit = async (task) => {
        if (!canWrite || !editDraft || savingEdit) return;
        const trimmedName = (editDraft.name || '').trim();
        if (!trimmedName) {
            toast.warning('Task name is required');
            return;
        }

        const origStart = toDateInputValue(task.startDate);
        const origDue = toDateInputValue(task.dueDate);
        const taskPayload = {};

        if (trimmedName !== (task.name || '')) taskPayload.name = trimmedName;
        if ((editDraft.description || '') !== (task.description || '')) taskPayload.description = editDraft.description;
        if (editDraft.status !== (task.status || 'open')) taskPayload.status = editDraft.status;
        if (editDraft.priority !== (task.priority || 'None')) taskPayload.priority = editDraft.priority;
        if (editDraft.startDate !== origStart) taskPayload.start_date = editDraft.startDate || null;
        if (editDraft.dueDate !== origDue) taskPayload.due_date = editDraft.dueDate || null;

        if (editDraft.startDate !== origStart || editDraft.dueDate !== origDue) {
            if (editDraft.startDate && editDraft.dueDate) {
                const s = new Date(editDraft.startDate);
                const d = new Date(editDraft.dueDate);
                if (!isNaN(s.getTime()) && !isNaN(d.getTime()) && d >= s) {
                    taskPayload.duration = Math.ceil((d - s) / (1000 * 60 * 60 * 24)) + 1;
                }
            }
        }

        const origAssignees = [...(task.assigneeIds || [])].map(Number).sort((a, b) => a - b);
        const nextAssignees = [...(editDraft.assigneeIds || [])].map(Number).sort((a, b) => a - b);
        const assigneesChanged = JSON.stringify(origAssignees) !== JSON.stringify(nextAssignees);

        if (Object.keys(taskPayload).length === 0 && !assigneesChanged) {
            handleDiscardEdit();
            return;
        }

        const previousTaskData = JSON.parse(JSON.stringify(taskData));
        const nextDurationText = getDurationText(editDraft.startDate, editDraft.dueDate);

        setTaskData(curr => curr.map(group => ({
            ...group,
            tasks: group.tasks.map(t => t.id === task.id ? {
                ...t,
                name: trimmedName,
                description: editDraft.description,
                status: editDraft.status,
                priority: editDraft.priority,
                startDate: editDraft.startDate,
                dueDate: editDraft.dueDate,
                duration: nextDurationText,
                assigneeIds: editDraft.assigneeIds
            } : t)
        })));

        setSavingEdit(true);
        try {
            const requests = [];
            if (Object.keys(taskPayload).length > 0) {
                requests.push(tasksApi.updateTask(projectId, task.id, taskPayload));
            }
            if (assigneesChanged) {
                requests.push(tasksApi.updateTaskAssignees(projectId, task.id, { assigneeIds: editDraft.assigneeIds }));
            }
            await Promise.all(requests);
            toast.success('Task updated');
            setEditingTaskId(null);
            setEditDraft(null);
            setActiveDropdown(null);
            setAssigneePopoverTaskId(null);
        } catch (err) {
            console.error('Failed to update task:', err);
            toast.error('Failed to save changes. Reverting.');
            setTaskData(previousTaskData);
        } finally {
            setSavingEdit(false);
        }
    };

    // OPTIMISTIC ASSIGNEE TOGGLE
    const handleToggleAssignee = async (taskId, memberUserId) => {
        if (!canWrite) return;
        let foundTask = null;
        let categoryIdx = -1;
        let taskIdx = -1;

        taskData.forEach((cat, cIdx) => {
            const tIdx = cat.tasks.findIndex(t => t.id === taskId);
            if (tIdx > -1) {
                foundTask = cat.tasks[tIdx];
                categoryIdx = cIdx;
                taskIdx = tIdx;
            }
        });

        if (!foundTask) return;

        if (foundTask.status?.toLowerCase() === 'completed') {
            return toast.warning('Cannot add or change assignees on a completed task');
        }

        const currentAssignees = foundTask.assigneeIds || [];
        const isAssigned = currentAssignees.includes(memberUserId);
        const updatedAssigneeIds = isAssigned
            ? currentAssignees.filter(id => id !== memberUserId)
            : [...currentAssignees, memberUserId];

        const previousTaskData = JSON.parse(JSON.stringify(taskData));

        const updatedData = [...taskData];
        updatedData[categoryIdx].tasks[taskIdx] = {
            ...foundTask,
            assigneeIds: updatedAssigneeIds
        };
        setTaskData(updatedData);

        try {
            await tasksApi.updateTaskAssignees(projectId, taskId, { assigneeIds: updatedAssigneeIds });
        } catch (err) {
            console.error("Failed to update assignees:", err);
            toast.error("Failed to update assignees. Reverting.");
            setTaskData(previousTaskData);
        }
    };

    // TASK DELETE
    const handleDeleteTask = async (taskId) => {
        if (!canWrite) return;
        if (!window.confirm('Are you sure you want to delete this task? This cannot be undone.')) return;

        const previousTaskData = JSON.parse(JSON.stringify(taskData));

        setTaskData(currentData => currentData.map(group => ({
            ...group,
            tasks: group.tasks.filter(t => t.id !== taskId)
        })));
        if (editingTaskId === taskId) {
            setEditingTaskId(null);
        }

        try {
            await tasksApi.deleteTask(projectId, taskId);
            toast.success('Task deleted successfully');
            await fetchTasks();
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to delete task. Reverting.');
            setTaskData(previousTaskData);
        }
    };

    const handleCreateTaskInline = async (categoryId) => {
        if (!canWrite || creatingTask) return;
        const trimmed = newTaskName.trim();
        if (!trimmed) return;
        setCreatingTask(true);
        try {
            const res = await tasksApi.createTask(projectId, {
                category_id: categoryId,
                name: trimmed
            });
            if (res.success) {
                setNewTaskName('');
                setAddingTaskCategoryId(null);
                await fetchTasks();
                toast.success('Task created');
            }
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to create task');
        } finally {
            setCreatingTask(false);
        }
    };

    const handleCreateCategoryInline = async (e) => {
        if (e) e.preventDefault();
        if (!canWrite || creatingList) return;
        const trimmed = newListName.trim();
        if (!trimmed) return;
        setCreatingList(true);
        try {
            const res = await tasksApi.createCategory(projectId, { name: trimmed });
            if (res.success) {
                setNewListName('');
                setShowAddListRow(false);
                await fetchTasks();
                toast.success('List created');
            }
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to create list');
        } finally {
            setCreatingList(false);
        }
    };

    const handleRenameCategoryInline = async () => {
        if (!canWrite || !renamingCategory) return;
        const trimmed = renamingCategory.name.trim();
        const original = taskData.find(c => c.id === renamingCategory.id)?.listName || '';
        const targetId = renamingCategory.id;
        setRenamingCategory(null);
        if (!trimmed || trimmed === original) return;

        const previousTaskData = JSON.parse(JSON.stringify(taskData));
        setTaskData(curr => curr.map(c => c.id === targetId ? { ...c, listName: trimmed } : c));
        try {
            await tasksApi.updateCategory(projectId, targetId, { name: trimmed });
            await fetchTasks();
            toast.success('List renamed');
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to rename list. Reverting.');
            setTaskData(previousTaskData);
        }
    };

    const handleDeleteCategoryInline = async (group) => {
        if (!canWrite) return;
        const taskCount = group.tasks?.length || 0;
        const msg = taskCount > 0
            ? `Delete "${group.listName}"? Deleting this list will permanently delete all ${taskCount} task${taskCount === 1 ? '' : 's'} inside it.`
            : `Delete list "${group.listName}"?`;
        if (!window.confirm(msg)) return;

        const previousTaskData = JSON.parse(JSON.stringify(taskData));
        setTaskData(curr => curr.filter(c => c.id !== group.id));
        try {
            await tasksApi.deleteCategory(projectId, group.id);
            await fetchTasks();
            toast.success('List deleted');
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to delete list. Reverting.');
            setTaskData(previousTaskData);
        }
    };

    const handleAddHeading = () => {
        if (viewMode !== 'list' || groupBy !== 'status') {
            const newParams = new URLSearchParams(searchParams);
            newParams.delete('view');
            newParams.delete('groupBy');
            setSearchParams(newParams);
        }
        setShowAddListRow(true);
        setTimeout(() => {
            addListInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            addListInputRef.current?.focus();
        }, 60);
    };

    const formatDateDisplay = (dateStr) => {
        if (!dateStr) return '—';
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return dateStr;
        return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    };

    const handleReassignTaskDrop = async (task, targetColId) => {
        if (!canWrite || !task) return;
        if (task.status?.toLowerCase() === 'completed') {
            return toast.warning('Cannot add or change assignees on a completed task');
        }

        const nextAssigneeIds = targetColId === 'unassigned' ? [] : [Number(targetColId)];
        const previousTaskData = JSON.parse(JSON.stringify(taskData));

        setTaskData(currentData => currentData.map(group => ({
            ...group,
            tasks: group.tasks.map(t => t.id === task.id ? { ...t, assigneeIds: nextAssigneeIds } : t)
        })));

        try {
            await tasksApi.updateTaskAssignees(projectId, task.id, { assigneeIds: nextAssigneeIds });
        } catch (err) {
            console.error('Failed to reassign task:', err);
            toast.error('Failed to reassign task. Reverting.');
            setTaskData(previousTaskData);
        }
    };

    const assigneeColumns = useMemo(() => ([
        ...projectMembers.map((member) => ({
            id: String(member.id),
            label: member.user_name || `Member #${member.id}`,
            accent: 'bg-blue-500'
        })),
        { id: 'unassigned', label: 'Unassigned', accent: 'bg-gray-400' }
    ]), [projectMembers]);

    const taskColumns = useMemo(() => ([
        { key: 'sno', label: 'S.NO', resizable: false, width: 56, minWidth: 56, headerClassName: 'w-14 text-center' },
        { key: 'task_code', label: 'ID', width: 95, minWidth: 70 },
        { key: 'name', label: 'Task Name', width: 220, minWidth: 200 },
        { key: 'description', label: 'Description', width: 240, minWidth: 200 },
        { key: 'assigneeIds', label: 'Assignee', width: 150, minWidth: 120 },
        { key: 'status', label: 'Status', width: 135, minWidth: 110 },
        { key: 'priority', label: 'Priority', width: 105, minWidth: 90 },
        { key: 'startDate', label: 'Start Date', width: 125, minWidth: 100 },
        { key: 'dueDate', label: 'Due Date', width: 135, minWidth: 115 },
        { key: 'duration', label: 'Duration', width: 95, minWidth: 80 },
        ...(canWrite ? [{
            key: 'actions',
            label: 'Actions',
            width: 116,
            minWidth: 116,
            resizable: false,
            headerClassName:
                'w-28 text-center sticky right-0 z-20 bg-gray-50 dark:bg-[#161b22] shadow-[-1px_0_0_0_rgba(229,231,235,1),-4px_0_8px_-4px_rgba(0,0,0,0.06)] dark:shadow-[-1px_0_0_0_rgba(255,255,255,0.1),-4px_0_8px_-4px_rgba(0,0,0,0.35)]'
        }] : [])
    ]), [canWrite]);

    const renderTaskAssignees = (taskId, assigneeIds, interactive = true, customToggleFn = null, compact = false) => {
        const assignedUsers = projectMembers.filter(m => (assigneeIds || []).includes(m.id));
        const allowEdit = interactive && canWrite;
        const isOpen = allowEdit && assigneePopoverTaskId === taskId;
        const avatarSize = compact ? 'w-5 h-5' : 'w-6 h-6';

        if (compact && assignedUsers.length === 0 && !allowEdit) {
            return null;
        }

        return (
            <div className="relative inline-block shrink-0" onClick={(e) => e.stopPropagation()}>
                <div
                    className={`flex items-center space-x-1 rounded transition-colors ${compact ? 'p-0.5' : 'px-1 py-0.5'} ${allowEdit ? 'cursor-pointer group/assignee hover:bg-gray-100 dark:hover:bg-white/5' : ''}`}
                    onClick={() => allowEdit && setAssigneePopoverTaskId(isOpen ? null : taskId)}
                    title={allowEdit ? 'Click to assign members' : 'Assigned members'}
                >
                    {assignedUsers.length > 0 ? (
                        <div className="flex -space-x-1.5 overflow-hidden">
                            {assignedUsers.slice(0, 3).map((user) => {
                                const initials = user.user_name
                                    ? user.user_name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2)
                                    : 'U';
                                return user.profile_image_url ? (
                                    <img
                                        key={user.id}
                                        src={user.profile_image_url}
                                        alt={user.user_name}
                                        title={user.user_name}
                                        className={`${avatarSize} rounded-full object-cover border border-white dark:border-[#161b22] shadow-xs`}
                                    />
                                ) : (
                                    <div
                                        key={user.id}
                                        className={`${avatarSize} rounded-full bg-blue-600 border border-white dark:border-[#161b22] flex items-center justify-center text-[8px] font-bold text-white shadow-xs`}
                                        title={user.user_name}
                                    >
                                        {initials}
                                    </div>
                                );
                            })}
                            {assignedUsers.length > 3 && (
                                <div className={`${avatarSize} rounded-full bg-gray-200 dark:bg-gray-800 border border-white dark:border-[#161b22] flex items-center justify-center text-[8px] font-bold text-gray-600 dark:text-gray-400 shadow-xs`}>
                                    +{assignedUsers.length - 3}
                                </div>
                            )}
                        </div>
                    ) : compact ? (
                        <div className={`text-gray-400 hover:text-blue-500 transition-opacity ${isOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}>
                            <UserPlus size={12} />
                        </div>
                    ) : (
                        <div className={`flex items-center space-x-1 text-gray-400 text-[11px] italic ${allowEdit ? 'hover:text-blue-500' : ''}`}>
                            <UserPlus size={13} />
                            <span>Unassigned</span>
                        </div>
                    )}
                </div>

                {/* Assignee Popover Dropdown */}
                {isOpen && (
                    <div
                        className={`absolute top-full ${compact ? 'right-0' : 'left-0'} mt-1.5 w-60 bg-white dark:bg-[#161b22] border border-gray-200 dark:border-gray-700 rounded-lg shadow-2xl py-2 z-[130] anim-fade-in text-left divide-y divide-gray-100 dark:divide-gray-800`}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="px-3 py-1.5 text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider flex justify-between items-center">
                            <span>Assign Team Members</span>
                            <button onClick={() => setAssigneePopoverTaskId(null)} className="hover:text-gray-700 dark:hover:text-white">
                                <X size={12} />
                            </button>
                        </div>
                        <div className="max-h-48 overflow-y-auto py-1 divide-y divide-gray-50 dark:divide-gray-800/40">
                            {projectMembers.length === 0 ? (
                                <div className="px-3 py-2 text-xs text-gray-400 italic">No members in project</div>
                            ) : (
                                projectMembers.map(member => {
                                    const isAssigned = (assigneeIds || []).includes(member.id);
                                    const initials = member.user_name
                                        ? member.user_name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2)
                                        : 'U';
                                    return (
                                        <div
                                            key={member.id}
                                            className={`px-3 py-1.5 text-xs flex items-center justify-between cursor-pointer transition-colors ${isAssigned ? 'bg-blue-50/70 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 font-semibold' : 'text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5'}`}
                                            onClick={() => customToggleFn ? customToggleFn(member.id) : handleToggleAssignee(taskId, member.id)}
                                        >
                                            <div className="flex items-center space-x-2 truncate">
                                                {member.profile_image_url ? (
                                                    <img
                                                        src={member.profile_image_url}
                                                        alt={member.user_name}
                                                        className="w-5 h-5 rounded-full object-cover shrink-0 border border-blue-200/50"
                                                    />
                                                ) : (
                                                    <div className="w-5 h-5 rounded-full bg-blue-500 flex items-center justify-center text-[8px] font-bold text-white shrink-0">
                                                        {initials}
                                                    </div>
                                                )}
                                                <span className="truncate">{member.user_name}</span>
                                            </div>
                                            {isAssigned && <Check size={14} className="text-blue-500 shrink-0" />}
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    </div>
                )}
            </div>
        );
    };

    useEffect(() => {
        if (viewMode !== 'list' || !highlightedTaskId) return;
        const timer = setTimeout(() => {
            const el = rowRefs.current[highlightedTaskId];
            if (el) {
                el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
        }, 60);
        return () => clearTimeout(timer);
    }, [viewMode, highlightedTaskId, taskData.length]);

    // TOTAL TASK COUNT
    const allTasks = taskData.flatMap(group => group.tasks || []);
    const totalTasksCount = allTasks.length;

    // FILTERING LOGIC
    const filteredTaskData = taskData.map(group => {
        const matchingTasks = (group.tasks || []).filter(task => {
            const matchesStatus = statusFilter === 'All' || task.status?.toLowerCase() === statusFilter.toLowerCase();
            const matchesPriority = priorityFilter === 'All' || task.priority === priorityFilter;
            const matchesAssignee = assigneeFilter === 'All'
                || (assigneeFilter === 'unassigned'
                    ? (!task.assigneeIds || task.assigneeIds.length === 0)
                    : (task.assigneeIds || []).map(String).includes(String(assigneeFilter)));

            let matchesSearch = true;
            if (searchTerm.trim()) {
                const query = searchTerm.toLowerCase();
                const taskName = task.name?.toLowerCase() || '';
                const taskCode = (task.task_code || task.id || '').toString().toLowerCase();
                const catName = group.listName?.toLowerCase() || '';
                const assignedMembers = projectMembers.filter(m => (task.assigneeIds || []).includes(m.id));
                const assigneeNames = assignedMembers.map(m => m.user_name?.toLowerCase() || '').join(' ');
                matchesSearch = taskName.includes(query) || taskCode.includes(query) || catName.includes(query) || assigneeNames.includes(query);
            }

            return matchesStatus && matchesPriority && matchesAssignee && matchesSearch;
        });

        return {
            ...group,
            tasks: matchingTasks
        };
    });

    const flattenedFilteredTasks = filteredTaskData.flatMap(g => g.tasks.map(t => ({ ...t, categoryName: g.listName, categoryId: g.id })));

    const displayedGroups = groupBy === 'assignee'
        ? assigneeColumns
            .filter(col => assigneeFilter === 'All' || String(col.id) === String(assigneeFilter))
            .map(col => ({
                id: col.id,
                expandKey: `assignee:${col.id}`,
                listName: col.label,
                isAssigneeGroup: true,
                tasks: col.id === 'unassigned'
                    ? flattenedFilteredTasks.filter(t => !t.assigneeIds || t.assigneeIds.length === 0)
                    : flattenedFilteredTasks.filter(t => (t.assigneeIds || []).map(String).includes(String(col.id)))
            }))
        : filteredTaskData.map(group => ({
            ...group,
            expandKey: group.listName,
            isAssigneeGroup: false
        }));

    return (
        <div className="flex-1 flex flex-col overflow-hidden bg-white dark:bg-[#0d1117] transition-colors h-full text-left font-sans">

            {/* CONTROL TOOLBAR */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between px-5 py-2.5 border-b border-gray-200 dark:border-gh-border bg-white dark:bg-[#0d1117] gap-3">

                {/* Left: View Switcher & Search */}
                <div className="flex flex-wrap items-center gap-3">

                    {/* View Switcher Toggle */}
                    <div className="flex items-center bg-gray-100 dark:bg-[#161b22] p-0.5 rounded-lg border border-gray-200 dark:border-gh-border">
                        <button
                            onClick={() => setViewMode('list')}
                            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${viewMode === 'list' ? 'bg-white dark:bg-[#21262d] text-blue-600 dark:text-blue-400 shadow-xs' : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'}`}
                        >
                            <LayoutList size={14} />
                            <span>List View</span>
                        </button>
                        <button
                            onClick={() => setViewMode('board')}
                            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${viewMode === 'board' ? 'bg-white dark:bg-[#21262d] text-blue-600 dark:text-blue-400 shadow-xs' : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'}`}
                        >
                            <LayoutGrid size={14} />
                            <span>Board View</span>
                        </button>
                    </div>

                    {/* Search Bar */}
                    <div className="relative min-w-[220px]">
                        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                        <input
                            ref={searchInputRef}
                            type="text"
                            placeholder="Search tasks, codes, assignees... (Ctrl+F)"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            className="w-full pl-9 pr-8 py-1.5 text-xs bg-gray-50 dark:bg-[#161b22] border border-gray-200 dark:border-gh-border rounded-lg outline-none focus:border-blue-500 dark:focus:border-blue-500 focus:ring-1 focus:ring-blue-500/20 text-gray-900 dark:text-white transition-all placeholder:text-gray-400"
                        />
                        {searchTerm && (
                            <button onClick={() => setSearchTerm('')} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-white">
                                <X size={13} />
                            </button>
                        )}
                    </div>
                </div>

                {/* Right: Single Filter Section & Action Buttons */}
                <div className="flex flex-wrap items-center gap-3">
                    <FilterPopover
                        label={groupBy === 'assignee' ? 'Filter · By Assignee' : 'Filter'}
                        title="Filter and group tasks"
                        align="right"
                        activeCount={(statusFilter !== 'All' ? 1 : 0) + (priorityFilter !== 'All' ? 1 : 0) + (assigneeFilter !== 'All' ? 1 : 0) + (groupBy !== 'status' ? 1 : 0)}
                        onReset={resetAllFilters}
                        fields={[
                            {
                                key: 'groupBy',
                                label: 'Group by',
                                multiple: false,
                                searchable: false,
                                defaultValue: 'status',
                                options: [
                                    { value: 'status', label: 'Status' },
                                    { value: 'assignee', label: 'Assignee' }
                                ],
                                selected: groupBy,
                                onSelect: setGroupBy,
                                onClear: () => setGroupBy('status'),
                                placeholder: 'Status'
                            },
                            {
                                key: 'assignee',
                                label: 'Assignee',
                                multiple: false,
                                searchable: true,
                                defaultValue: 'All',
                                options: [
                                    { value: 'All', label: 'All Assignees' },
                                    { value: 'unassigned', label: 'Unassigned' },
                                    ...projectMembers.map(member => ({
                                        value: String(member.id),
                                        label: member.user_name || `Member #${member.id}`
                                    }))
                                ],
                                selected: assigneeFilter,
                                onSelect: setAssigneeFilter,
                                onClear: () => setAssigneeFilter('All'),
                                placeholder: 'All Assignees',
                                searchPlaceholder: 'Search assignee...'
                            },
                            {
                                key: 'status',
                                label: 'Status',
                                multiple: false,
                                searchable: false,
                                defaultValue: 'All',
                                options: [
                                    { value: 'All', label: 'All Statuses' },
                                    ...statusOptions.map(opt => ({
                                        value: opt.label,
                                        label: opt.label.replace(/\b\w/g, c => c.toUpperCase())
                                    }))
                                ],
                                selected: statusFilter,
                                onSelect: setStatusFilter,
                                onClear: () => setStatusFilter('All'),
                                placeholder: 'All Statuses'
                            },
                            {
                                key: 'priority',
                                label: 'Priority',
                                multiple: false,
                                searchable: false,
                                defaultValue: 'All',
                                options: [
                                    { value: 'All', label: 'All Priorities' },
                                    ...priorityOptions.map(opt => ({
                                        value: opt.label,
                                        label: opt.label
                                    }))
                                ],
                                selected: priorityFilter,
                                onSelect: setPriorityFilter,
                                onClear: () => setPriorityFilter('All'),
                                placeholder: 'All Priorities'
                            }
                        ]}
                    />

                    {/* Excel Actions */}
                    <div className="flex items-center gap-1.5">
                        {viewMode === 'list' && (
                            <>
                                <button
                                    onClick={handleExcelCopy}
                                    title="Copy selection (Ctrl+C)"
                                    aria-label="Copy"
                                    className="flex items-center justify-center p-1.5 text-gray-600 dark:text-gray-400 bg-white dark:bg-[#161b22] border border-gray-200 dark:border-gh-border rounded-lg hover:border-gray-300 dark:hover:border-gray-600 hover:text-gray-900 dark:hover:text-white transition-all cursor-pointer"
                                >
                                    <Copy size={14} />
                                </button>
                                <button
                                    onClick={handleExcelUndo}
                                    title="Undo (Ctrl+Z)"
                                    aria-label="Undo"
                                    className="flex items-center justify-center p-1.5 text-gray-600 dark:text-gray-400 bg-white dark:bg-[#161b22] border border-gray-200 dark:border-gh-border rounded-lg hover:border-gray-300 dark:hover:border-gray-600 hover:text-gray-900 dark:hover:text-white transition-all cursor-pointer"
                                >
                                    <RotateCcw size={14} />
                                </button>
                                <button
                                    onClick={handleCSVExport}
                                    title="Export tasks to CSV"
                                    className="flex items-center space-x-1 px-2 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/40 rounded-lg hover:bg-emerald-100 dark:hover:bg-emerald-950/50 transition-all"
                                >
                                    <Download size={12} />
                                    <span className="hidden sm:inline">Export CSV</span>
                                </button>
                            </>
                        )}
                    </div>

                    {/* Add List & Add Task Buttons */}
                    {canWrite && (
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={handleAddHeading}
                                className="px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gh-border bg-white dark:bg-[#161b22] text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-white/5 text-xs font-medium transition-colors cursor-pointer"
                            >
                                Add list
                            </button>
                            {taskData.length > 0 && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        if (viewMode !== 'list' || groupBy !== 'status') {
                                            const newParams = new URLSearchParams(searchParams);
                                            newParams.delete('view');
                                            newParams.delete('groupBy');
                                            setSearchParams(newParams);
                                        }
                                        const firstGroup = taskData[0];
                                        setExpandedLists(prev => ({ ...prev, [firstGroup.listName]: true }));
                                        setAddingTaskCategoryId(firstGroup.id);
                                        setNewTaskName('');
                                    }}
                                    className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1 shadow-xs active:scale-95 cursor-pointer"
                                >
                                    <Plus size={14} />
                                    <span>Add task</span>
                                </button>
                            )}
                        </div>
                    )}
                </div>
            </div>

            {/* MAIN CONTENT AREA */}
            <div className={`flex-1 min-h-0 ${viewMode === 'list' ? 'flex flex-col overflow-hidden' : 'overflow-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden'}`}>
                {viewMode === 'list' ? (
                    <div className="flex-1 min-h-0 flex flex-col">
                        <CustomTable
                            columns={taskColumns}
                            storageKey="mano_project_tasks_widths_v1"
                            stickyHeader={true}
                            density="compact"
                            bordered={false}
                            minWidth={1472}
                            isLoading={loading}
                            loadingText="Loading tasks..."
                            skeletonRows={8}
                            emptyColSpan={taskColumns.length}
                            isEmpty={displayedGroups.length === 0 && !showAddListRow}
                            emptyText={groupBy === 'assignee' ? 'No team members found.' : 'No task lists found.'}
                            containerClassName="flex-1 min-h-0 overflow-auto border-0 rounded-none shadow-none"
                        >
                            {/* Add List Inline Row at the Top (shown only when clicked) */}
                            {canWrite && groupBy === 'status' && showAddListRow && (
                                <tr className="bg-[#f9fafb]/80 dark:bg-[#161b22]/50 border-b border-gray-200 dark:border-gh-border">
                                    <td colSpan={taskColumns.length} className="px-4 py-2">
                                        <form onSubmit={handleCreateCategoryInline} className="sticky left-4 flex items-center gap-2 max-w-md">
                                            <input
                                                ref={addListInputRef}
                                                type="text"
                                                autoFocus
                                                value={newListName}
                                                disabled={creatingList}
                                                onChange={(e) => setNewListName(e.target.value)}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Escape') {
                                                        e.preventDefault();
                                                        setShowAddListRow(false);
                                                        setNewListName('');
                                                    }
                                                }}
                                                placeholder="Add new list..."
                                                className="flex-1 bg-white dark:bg-[#0d1117] border border-gray-200 dark:border-gh-border focus:border-blue-500 rounded px-2.5 py-1 text-xs text-gray-900 dark:text-white outline-none"
                                            />
                                            <button
                                                type="submit"
                                                disabled={creatingList || !newListName.trim()}
                                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                                            >
                                                {creatingList ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
                                                <span>Add list</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setShowAddListRow(false);
                                                    setNewListName('');
                                                }}
                                                className="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-white rounded cursor-pointer"
                                                title="Cancel"
                                                aria-label="Cancel add list"
                                            >
                                                <X size={13} />
                                            </button>
                                        </form>
                                    </td>
                                </tr>
                            )}

                            {(() => {
                                let serialCounter = 0;
                                return displayedGroups.map((group) => {
                                    const totalGroupTasks = group.tasks.length;
                                    const completedGroupTasks = group.tasks.filter(t => t.status?.toLowerCase() === 'completed').length;
                                    const isExpanded = expandedLists[group.expandKey] !== false;
                                    const isRenaming = canWrite && !group.isAssigneeGroup && renamingCategory?.id === group.id;

                                    return (
                                        <React.Fragment key={group.expandKey}>
                                            {/* Group Header Row (Sticky below thead) */}
                                            <tr
                                                onClick={() => !isRenaming && toggleList(group.expandKey)}
                                                className="cursor-pointer group/list"
                                            >
                                                <td
                                                    colSpan={taskColumns.length}
                                                    className={`sticky top-[36px] z-[9] py-2 px-4 transition-colors shadow-[inset_0_-1px_0_0_rgba(229,231,235,1)] dark:shadow-[inset_0_-1px_0_0_rgba(48,54,61,1)] ${isExpanded
                                                            ? 'bg-[#f4f7fc] dark:bg-[#161b22] group-hover/list:bg-[#ebf1fb] dark:group-hover/list:bg-[#1b222c]'
                                                            : 'bg-[#f9fafb] dark:bg-[#131820] group-hover/list:bg-[#f3f4f6] dark:group-hover/list:bg-[#19202a]'
                                                        }`}
                                                >
                                                    <div className="flex items-center justify-between">
                                                        <div className="sticky left-4 flex items-center space-x-2.5">
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    toggleList(group.expandKey);
                                                                }}
                                                                className="p-0.5 text-gray-500 hover:text-gray-900 dark:hover:text-white rounded cursor-pointer"
                                                                title={isExpanded ? 'Collapse section' : 'Expand section'}
                                                            >
                                                                {isExpanded ? (
                                                                    <ChevronDown size={15} className="text-blue-600 dark:text-blue-400" />
                                                                ) : (
                                                                    <ChevronRight size={15} className="text-gray-400" />
                                                                )}
                                                            </button>

                                                            {isRenaming ? (
                                                                <input
                                                                    type="text"
                                                                    autoFocus
                                                                    value={renamingCategory.name}
                                                                    onClick={(e) => e.stopPropagation()}
                                                                    onChange={(e) => setRenamingCategory({ ...renamingCategory, name: e.target.value })}
                                                                    onBlur={handleRenameCategoryInline}
                                                                    onKeyDown={(e) => {
                                                                        if (e.key === 'Enter') {
                                                                            e.preventDefault();
                                                                            handleRenameCategoryInline();
                                                                        } else if (e.key === 'Escape') {
                                                                            e.preventDefault();
                                                                            setRenamingCategory(null);
                                                                        }
                                                                    }}
                                                                    className="bg-white dark:bg-[#0d1117] border border-blue-500 rounded px-2 py-0.5 text-xs font-semibold text-gray-900 dark:text-white outline-none"
                                                                />
                                                            ) : (
                                                                <span className={`font-semibold text-xs ${isExpanded ? 'text-blue-600 dark:text-blue-400' : 'text-gray-900 dark:text-gray-100'}`}>
                                                                    {group.listName}
                                                                </span>
                                                            )}

                                                            <span className="text-[10px] font-medium text-gray-500 dark:text-gray-400 bg-gray-100 dark:bg-gray-800 px-2 py-0.5 rounded-full border border-gray-200 dark:border-gray-700">
                                                                {completedGroupTasks}/{totalGroupTasks} Completed
                                                            </span>

                                                            {totalGroupTasks > 0 && (
                                                                <div className="w-20 bg-gray-200 dark:bg-gray-800 rounded-full h-1 overflow-hidden">
                                                                    <div
                                                                        className="bg-green-500 h-1 rounded-full transition-all duration-500"
                                                                        style={{ width: `${Math.round((completedGroupTasks / totalGroupTasks) * 100)}%` }}
                                                                    />
                                                                </div>
                                                            )}
                                                        </div>

                                                        {canWrite && !group.isAssigneeGroup && (
                                                            <div className="sticky right-4 flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        setExpandedLists(prev => ({ ...prev, [group.expandKey]: true }));
                                                                        setAddingTaskCategoryId(group.id);
                                                                        setNewTaskName('');
                                                                    }}
                                                                    title="Add task"
                                                                    aria-label="Add task"
                                                                    className="text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 p-1 rounded hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-colors cursor-pointer"
                                                                >
                                                                    <Plus size={13} />
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setRenamingCategory({ id: group.id, name: group.listName })}
                                                                    title="Rename list"
                                                                    aria-label="Rename list"
                                                                    className="text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 p-1 rounded hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-colors cursor-pointer"
                                                                >
                                                                    <Pencil size={13} />
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleDeleteCategoryInline(group)}
                                                                    title="Delete list"
                                                                    aria-label="Delete list"
                                                                    className="text-gray-400 hover:text-red-500 p-1 rounded hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors cursor-pointer"
                                                                >
                                                                    <Trash2 size={13} />
                                                                </button>
                                                            </div>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>

                                            {/* Per-Category Inline Add Task Row (shown only when clicked) */}
                                            {isExpanded && canWrite && !group.isAssigneeGroup && addingTaskCategoryId === group.id && (
                                                <tr className="bg-white dark:bg-[#0d1117] border-b border-gray-100 dark:border-gh-border/50">
                                                    <td colSpan={taskColumns.length} className="px-4 py-1.5">
                                                        <form
                                                            onSubmit={(e) => {
                                                                e.preventDefault();
                                                                handleCreateTaskInline(group.id);
                                                            }}
                                                            className="sticky left-4 flex items-center gap-2 max-w-xl"
                                                        >
                                                            <input
                                                                type="text"
                                                                autoFocus
                                                                value={newTaskName}
                                                                disabled={creatingTask}
                                                                onChange={(e) => setNewTaskName(e.target.value)}
                                                                onKeyDown={(e) => {
                                                                    if (e.key === 'Escape') {
                                                                        e.preventDefault();
                                                                        setAddingTaskCategoryId(null);
                                                                        setNewTaskName('');
                                                                    }
                                                                }}
                                                                placeholder={`New task in ${group.listName}...`}
                                                                className="flex-1 bg-gray-50 dark:bg-[#161b22] border border-blue-400 dark:border-blue-700 rounded px-2.5 py-1 text-xs text-gray-900 dark:text-white outline-none"
                                                            />
                                                            <button
                                                                type="submit"
                                                                disabled={creatingTask || !newTaskName.trim()}
                                                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                                                            >
                                                                {creatingTask ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                                                                <span>Add</span>
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    setAddingTaskCategoryId(null);
                                                                    setNewTaskName('');
                                                                }}
                                                                className="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-white rounded cursor-pointer"
                                                                title="Cancel"
                                                                aria-label="Cancel add task"
                                                            >
                                                                <X size={13} />
                                                            </button>
                                                        </form>
                                                    </td>
                                                </tr>
                                            )}

                                            {/* Task Rows */}
                                            {isExpanded && group.tasks.map((task) => {
                                                const serialNumber = ++serialCounter;
                                                const overdue = isTaskOverdue(task);
                                                const isEditing = canWrite && editingTaskId === task.id && Boolean(editDraft);
                                                const isDetailExpanded = !isEditing && expandedDetailTaskId === task.id;
                                                const isHighlighted = highlightedTaskId === task.id;
                                                const isStatusMenuOpen = isEditing && activeDropdown?.taskId === task.id && activeDropdown?.field === 'status';
                                                const activeStatus = isEditing ? editDraft.status : task.status;
                                                const activeAssignees = isEditing ? editDraft.assigneeIds : task.assigneeIds;
                                                const activeDuration = isEditing
                                                    ? getDurationText(editDraft.startDate, editDraft.dueDate)
                                                    : task.duration;

                                                const stickyActionsBg = isEditing
                                                    ? 'bg-[#eff6ff] dark:bg-[#131c2e]'
                                                    : isHighlighted
                                                        ? 'bg-[#eff6ff] dark:bg-[#142038]'
                                                        : 'bg-white dark:bg-[#0d1117] group-hover/row:bg-[#f4f8ff] dark:group-hover/row:bg-[#161b22]';

                                                return (
                                                    <React.Fragment key={task.id}>
                                                        <tr
                                                            ref={(el) => {
                                                                if (el) rowRefs.current[task.id] = el;
                                                            }}
                                                            onClick={() => {
                                                                if (isHighlighted) setHighlightedTaskId(null);
                                                                if (isEditing) return;
                                                                if (window.getSelection?.()?.toString().trim()) return;
                                                                setExpandedDetailTaskId(prev => prev === task.id ? null : task.id);
                                                            }}
                                                            className={`group/row border-b border-gray-100 dark:border-gh-border/40 transition-colors align-top ${isEditing
                                                                    ? 'bg-blue-50/30 dark:bg-blue-950/15'
                                                                    : isHighlighted
                                                                        ? 'bg-blue-50/60 dark:bg-blue-900/25 cursor-pointer'
                                                                        : 'hover:bg-blue-50/20 dark:hover:bg-gh-hover/40 cursor-pointer'
                                                                }`}
                                                        >
                                                            {/* S.NO */}
                                                            <td className="px-2 py-2 text-center font-mono text-[11px] text-gray-400 dark:text-gray-500">
                                                                {serialNumber}
                                                            </td>

                                                            {/* Task ID (read-only) */}
                                                            <td className="px-4 py-2 font-mono text-[11px] text-gray-500 dark:text-gray-400">
                                                                {task.task_code || task.id}
                                                            </td>

                                                            {/* Task Name (2-line limit in view mode, auto-sizing textbox when editing) */}
                                                            <td className="px-3 py-1.5">
                                                                {isEditing ? (
                                                                    <AutoSizeTextarea
                                                                        value={editDraft.name}
                                                                        disabled={savingEdit}
                                                                        placeholder="Task name..."
                                                                        onChange={(e) => setEditDraft(prev => ({ ...prev, name: e.target.value }))}
                                                                        onKeyDown={(e) => {
                                                                            if (e.key === 'Escape') {
                                                                                e.preventDefault();
                                                                                handleDiscardEdit();
                                                                            } else if (e.key === 'Enter' && !e.shiftKey) {
                                                                                e.preventDefault();
                                                                                handleCommitEdit(task);
                                                                            }
                                                                        }}
                                                                        className="font-medium text-gray-900 dark:text-gray-100"
                                                                    />
                                                                ) : (
                                                                    <span className={`font-medium text-xs text-gray-900 dark:text-gray-200 line-clamp-2 break-words ${task.status?.toLowerCase() === 'completed' ? 'line-through opacity-60' : ''}`}>
                                                                        {task.name}
                                                                    </span>
                                                                )}
                                                            </td>

                                                            {/* Description (2-line limit in view mode, auto-sizing textbox when editing) */}
                                                            <td className="px-3 py-1.5">
                                                                {isEditing ? (
                                                                    <AutoSizeTextarea
                                                                        value={editDraft.description}
                                                                        disabled={savingEdit}
                                                                        placeholder="Add description..."
                                                                        onChange={(e) => setEditDraft(prev => ({ ...prev, description: e.target.value }))}
                                                                        onKeyDown={(e) => {
                                                                            if (e.key === 'Escape') {
                                                                                e.preventDefault();
                                                                                handleDiscardEdit();
                                                                            }
                                                                        }}
                                                                        className="text-gray-700 dark:text-gray-300"
                                                                    />
                                                                ) : (
                                                                    <span className="text-xs text-gray-600 dark:text-gray-400 line-clamp-2 break-words whitespace-pre-wrap">
                                                                        {task.description || '—'}
                                                                    </span>
                                                                )}
                                                            </td>

                                                            {/* Assignees (editable only in edit mode) */}
                                                            <td className="px-4 py-2">
                                                                {renderTaskAssignees(task.id, activeAssignees, isEditing, isEditing ? toggleDraftAssignee : null)}
                                                            </td>

                                                            {/* Status (font color only, editable in edit mode) */}
                                                            <td className="px-4 py-2 relative" onClick={(e) => e.stopPropagation()}>
                                                                <div
                                                                    className={`inline-flex items-center gap-1 ${isEditing ? 'cursor-pointer px-1.5 py-0.5 rounded border border-gray-300 dark:border-gh-border bg-white dark:bg-[#0d1117]' : ''}`}
                                                                    onClick={() => {
                                                                        if (!isEditing) return;
                                                                        setActiveDropdown(isStatusMenuOpen ? null : { taskId: task.id, field: 'status' });
                                                                    }}
                                                                >
                                                                    <span className={`text-xs font-semibold capitalize ${getStatusColor(activeStatus)}`}>
                                                                        {activeStatus}
                                                                    </span>
                                                                    {isEditing && <ChevronDown size={11} className="text-gray-400" />}
                                                                </div>

                                                                {isStatusMenuOpen && (
                                                                    <div className="absolute top-full left-0 mt-1 w-36 bg-white dark:bg-[#161b22] border border-gray-200 dark:border-gray-700 rounded-lg shadow-2xl py-1 z-[100] anim-fade-in flex flex-col overflow-hidden divide-y divide-gray-100 dark:divide-gray-800">
                                                                        {statusOptions.map(opt => (
                                                                            <div
                                                                                key={opt.label}
                                                                                className={`px-3 py-1.5 text-xs font-semibold capitalize hover:bg-gray-50 dark:hover:bg-white/5 cursor-pointer flex items-center justify-between transition-colors ${opt.color}`}
                                                                                onClick={() => {
                                                                                    setEditDraft(prev => ({ ...prev, status: opt.label }));
                                                                                    setActiveDropdown(null);
                                                                                }}
                                                                            >
                                                                                <span>{opt.label}</span>
                                                                                {activeStatus?.toLowerCase() === opt.label && <Check size={13} className="text-blue-500" />}
                                                                            </div>
                                                                        ))}
                                                                    </div>
                                                                )}
                                                            </td>

                                                            {/* Priority */}
                                                            <td className="px-3 py-1.5" onClick={(e) => isEditing && e.stopPropagation()}>
                                                                {isEditing ? (
                                                                    <select
                                                                        value={editDraft.priority}
                                                                        disabled={savingEdit}
                                                                        onChange={(e) => setEditDraft(prev => ({ ...prev, priority: e.target.value }))}
                                                                        className={`px-2 py-1 rounded text-[11px] font-semibold outline-none cursor-pointer disabled:opacity-60 ${getPriorityColor(editDraft.priority)}`}
                                                                    >
                                                                        {priorityOptions.map(opt => (
                                                                            <option key={opt.label} value={opt.label} className="bg-white dark:bg-[#161b22] text-gray-900 dark:text-white">
                                                                                {opt.label}
                                                                            </option>
                                                                        ))}
                                                                    </select>
                                                                ) : (
                                                                    <span className={`px-2 py-0.5 rounded text-[10px] font-semibold inline-block ${getPriorityColor(task.priority)}`}>
                                                                        {task.priority || 'None'}
                                                                    </span>
                                                                )}
                                                            </td>

                                                            {/* Start Date */}
                                                            <td className="px-3 py-1.5 text-xs text-gray-600 dark:text-gray-400" onClick={(e) => isEditing && e.stopPropagation()}>
                                                                {isEditing ? (
                                                                    <input
                                                                        type="date"
                                                                        value={editDraft.startDate}
                                                                        disabled={savingEdit}
                                                                        onChange={(e) => setEditDraft(prev => ({ ...prev, startDate: e.target.value }))}
                                                                        className="bg-white dark:bg-[#0d1117] border border-gray-300 dark:border-gh-border focus:border-blue-500 rounded px-1.5 py-0.5 text-[11px] text-gray-700 dark:text-gray-300 outline-none disabled:opacity-60"
                                                                    />
                                                                ) : (
                                                                    formatDateDisplay(task.startDate)
                                                                )}
                                                            </td>

                                                            {/* Due Date (turns orange when overdue, no "Overdue" text) */}
                                                            <td className="px-3 py-1.5 text-xs" onClick={(e) => isEditing && e.stopPropagation()}>
                                                                {isEditing ? (
                                                                    <input
                                                                        type="date"
                                                                        value={editDraft.dueDate}
                                                                        disabled={savingEdit}
                                                                        onChange={(e) => setEditDraft(prev => ({ ...prev, dueDate: e.target.value }))}
                                                                        className={`bg-white dark:bg-[#0d1117] border focus:border-blue-500 rounded px-1.5 py-0.5 text-[11px] outline-none disabled:opacity-60 ${overdue
                                                                                ? 'border-orange-400 dark:border-orange-500/70 text-orange-600 dark:text-orange-400 font-semibold'
                                                                                : 'border-gray-300 dark:border-gh-border text-gray-700 dark:text-gray-300'
                                                                            }`}
                                                                    />
                                                                ) : (
                                                                    <span className={overdue ? 'text-orange-600 dark:text-orange-400 font-semibold' : 'text-gray-600 dark:text-gray-400'}>
                                                                        {formatDateDisplay(task.dueDate)}
                                                                    </span>
                                                                )}
                                                            </td>

                                                            {/* Duration (derived read-only) */}
                                                            <td className="px-4 py-2 text-gray-500 font-medium text-[11px]">
                                                                {activeDuration}
                                                            </td>

                                                            {/* Actions (sticky right) */}
                                                            {canWrite && (
                                                                <td
                                                                    onClick={(e) => e.stopPropagation()}
                                                                    className={`sticky right-0 z-[1] px-3 py-2 text-center align-top transition-colors shadow-[-1px_0_0_0_rgba(229,231,235,0.9),-4px_0_8px_-4px_rgba(0,0,0,0.06)] dark:shadow-[-1px_0_0_0_rgba(255,255,255,0.08),-4px_0_8px_-4px_rgba(0,0,0,0.35)] ${stickyActionsBg}`}
                                                                >
                                                                    <div className="flex items-center justify-center space-x-1">
                                                                        {isEditing ? (
                                                                            <>
                                                                                <button
                                                                                    type="button"
                                                                                    disabled={savingEdit}
                                                                                    onClick={() => handleCommitEdit(task)}
                                                                                    className="p-1 text-green-600 dark:text-green-400 hover:bg-green-50 dark:hover:bg-green-900/20 rounded transition-all cursor-pointer disabled:opacity-50"
                                                                                    title="Save changes"
                                                                                    aria-label="Save changes"
                                                                                >
                                                                                    {savingEdit ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                                                                                </button>
                                                                                <button
                                                                                    type="button"
                                                                                    disabled={savingEdit}
                                                                                    onClick={handleDiscardEdit}
                                                                                    className="p-1 text-gray-400 hover:text-gray-700 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-800 rounded transition-all cursor-pointer disabled:opacity-50"
                                                                                    title="Discard changes"
                                                                                    aria-label="Discard changes"
                                                                                >
                                                                                    <X size={14} />
                                                                                </button>
                                                                            </>
                                                                        ) : (
                                                                            <>
                                                                                <button
                                                                                    type="button"
                                                                                    onClick={() => setExpandedDetailTaskId(prev => prev === task.id ? null : task.id)}
                                                                                    className="p-1 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/10 rounded transition-all cursor-pointer"
                                                                                    title={isDetailExpanded ? 'Collapse details' : 'Expand details'}
                                                                                    aria-label={isDetailExpanded ? 'Collapse details' : 'Expand details'}
                                                                                >
                                                                                    {isDetailExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                                                                                </button>
                                                                                <button
                                                                                    type="button"
                                                                                    onClick={() => startEditingTask(task)}
                                                                                    className="p-1 text-gray-400 hover:text-blue-500 hover:bg-blue-50 dark:hover:bg-blue-900/20 rounded transition-all cursor-pointer"
                                                                                    title="Edit Task"
                                                                                    aria-label="Edit Task"
                                                                                >
                                                                                    <Pencil size={13} />
                                                                                </button>
                                                                            </>
                                                                        )}
                                                                        <button
                                                                            type="button"
                                                                            disabled={savingEdit}
                                                                            onClick={() => handleDeleteTask(task.id)}
                                                                            className="p-1 text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 rounded transition-all cursor-pointer disabled:opacity-50"
                                                                            title="Delete Task"
                                                                            aria-label="Delete Task"
                                                                        >
                                                                            <Trash2 size={13} />
                                                                        </button>
                                                                    </div>
                                                                </td>
                                                            )}
                                                        </tr>

                                                        {/* Slide-down Full Detail Row */}
                                                        {isDetailExpanded && (
                                                            <tr className="bg-gray-50/80 dark:bg-[#161b22]/60 border-b border-gray-200 dark:border-gh-border/70 anim-fade-in">
                                                                <td colSpan={taskColumns.length} className="px-6 py-3">
                                                                    <div className="sticky left-0 max-w-4xl space-y-2 text-xs">
                                                                        <div className="flex items-start justify-between gap-4">
                                                                            <div className="space-y-1 min-w-0">
                                                                                <div className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                                                                                    Task Name · <span className="font-mono">{task.task_code || task.id}</span>
                                                                                </div>
                                                                                <p className="text-xs font-semibold text-gray-900 dark:text-gray-100 whitespace-pre-wrap break-words leading-relaxed">
                                                                                    {task.name}
                                                                                </p>
                                                                            </div>
                                                                            <button
                                                                                type="button"
                                                                                onClick={() => setExpandedDetailTaskId(null)}
                                                                                className="p-1 text-gray-400 hover:text-gray-700 dark:hover:text-white rounded hover:bg-gray-200/60 dark:hover:bg-white/10 shrink-0 cursor-pointer"
                                                                                title="Close details"
                                                                                aria-label="Close details"
                                                                            >
                                                                                <X size={13} />
                                                                            </button>
                                                                        </div>
                                                                        <div className="space-y-1">
                                                                            <div className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                                                                                Description
                                                                            </div>
                                                                            <p className={`text-xs whitespace-pre-wrap break-words leading-relaxed ${task.description
                                                                                    ? 'text-gray-700 dark:text-gray-300'
                                                                                    : 'text-gray-400 dark:text-gray-500 italic'
                                                                                }`}>
                                                                                {task.description || 'No description provided.'}
                                                                            </p>
                                                                        </div>
                                                                    </div>
                                                                </td>
                                                            </tr>
                                                        )}
                                                    </React.Fragment>
                                                );
                                            })}

                                            {/* Empty Section Row */}
                                            {isExpanded && group.tasks.length === 0 && (
                                                <tr className="bg-white dark:bg-[#0d1117]">
                                                    <td colSpan={taskColumns.length} className="py-4 text-center text-gray-400 dark:text-gray-500 text-xs italic">
                                                        No tasks in this {group.isAssigneeGroup ? 'group' : 'list'}.
                                                    </td>
                                                </tr>
                                            )}
                                        </React.Fragment>
                                    );
                                });
                            })()}
                        </CustomTable>
                    </div>
                ) : loading ? (
                    <div className="flex gap-3 h-full overflow-x-auto p-4">
                        {Array.from({ length: 5 }).map((_, colIdx) => (
                            <div
                                key={`board-sk-col-${colIdx}`}
                                className="flex-1 min-w-[250px] rounded-lg bg-gray-50/70 dark:bg-[#010409] border border-gray-200 dark:border-[#21262d] p-3 space-y-2.5"
                            >
                                <div className="flex items-center gap-2">
                                    <div className="w-3.5 h-3.5 rounded-full animate-pulse bg-gray-200 dark:bg-white/[0.08]" />
                                    <div className="h-3.5 w-24 animate-pulse rounded bg-gray-200 dark:bg-white/[0.06]" />
                                    <div className="h-4 w-6 animate-pulse rounded-full bg-gray-200 dark:bg-white/[0.06]" />
                                </div>
                                <div className="h-2.5 w-36 animate-pulse rounded bg-gray-200 dark:bg-white/[0.04]" />
                                {Array.from({ length: 3 }).map((__, cardIdx) => (
                                    <div
                                        key={`board-sk-card-${colIdx}-${cardIdx}`}
                                        className="rounded-md bg-white dark:bg-[#161b22] border border-gray-200 dark:border-[#30363d] p-3 space-y-2.5"
                                    >
                                        <div className="h-2.5 w-24 animate-pulse rounded bg-gray-200 dark:bg-white/[0.06]" />
                                        <div className="h-3.5 w-4/5 animate-pulse rounded bg-gray-200 dark:bg-white/[0.06]" />
                                        <div className="h-4 w-14 animate-pulse rounded-full bg-gray-200 dark:bg-white/[0.06]" />
                                    </div>
                                ))}
                            </div>
                        ))}
                    </div>
                ) : groupBy === 'assignee' ? (
                    /* KANBAN BOARD VIEW — GROUPED BY ASSIGNEE */
                    <TaskBoard
                        tasks={flattenedFilteredTasks}
                        columns={assigneeColumns.filter(col => assigneeFilter === 'All' || String(col.id) === String(assigneeFilter))}
                        canDrag={canWrite}
                        onCardClick={(task) => {
                            setViewMode('list');
                            setHighlightedTaskId(task.id);
                            setExpandedDetailTaskId(task.id);
                            if (task.categoryName) {
                                setExpandedLists(prev => ({ ...prev, [task.categoryName]: true }));
                            }
                        }}
                        onDropStatus={handleReassignTaskDrop}
                        filterColumnTasks={(task, col) => (
                            col.id === 'unassigned'
                                ? (!task.assigneeIds || task.assigneeIds.length === 0)
                                : (task.assigneeIds || []).map(String).includes(String(col.id))
                        )}
                        renderCardFooter={(task) => (
                            <span className={`text-[11px] font-medium capitalize ${getStatusColor(task.status)}`}>
                                {task.status}
                            </span>
                        )}
                        emptyText={(col) => `No tasks for ${col.label}`}
                        className="p-4"
                    />
                ) : (
                    /* KANBAN BOARD VIEW — GROUPED BY STATUS */
                    <TaskBoard
                        tasks={flattenedFilteredTasks}
                        canDrag={canWrite}
                        onCardClick={(task) => {
                            setViewMode('list');
                            setHighlightedTaskId(task.id);
                            setExpandedDetailTaskId(task.id);
                            if (task.categoryName) {
                                setExpandedLists(prev => ({ ...prev, [task.categoryName]: true }));
                            }
                        }}
                        onDropStatus={(task, status) => handleSaveTaskField(task.id, 'status', status)}
                        renderCardTopRight={(task) => renderTaskAssignees(task.id, task.assigneeIds, canWrite, null, true)}
                        emptyText={() => 'Drop tasks here'}
                        className="p-4"
                    />
                )}
            </div>

        </div>
    );
};

export default Tasks;
