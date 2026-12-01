import React, { useState, useEffect, useMemo, useRef } from 'react';
import { ChevronDown, Check, Plus } from 'lucide-react';
import { toast } from 'react-toastify';
import api from '../services/api';

/**
 * Reusable searchable metadata dropdown (Nature of Job / Sector) with quick-create and Manage modal trigger.
 */
export default function MetadataSearchSelect({
    label,
    name,
    value,
    options = [],
    placeholder,
    createEndpoint,
    createField,
    createLabel,
    onChange,
    onManage,
    onRefreshMetadata,
    inputClasses,
    labelClasses = 'block text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider'
}) {
    const [open, setOpen] = useState(false);
    const [isCreating, setIsCreating] = useState(false);
    const containerRef = useRef(null);

    useEffect(() => {
        if (!open) return;
        const onOutside = (e) => {
            if (containerRef.current && !containerRef.current.contains(e.target)) setOpen(false);
        };
        document.addEventListener('mousedown', onOutside);
        return () => document.removeEventListener('mousedown', onOutside);
    }, [open]);

    const query = String(value || '').trim();
    const filtered = useMemo(() => {
        if (!query) return options;
        const lower = query.toLowerCase();
        return options.filter((opt) => opt.toLowerCase().includes(lower));
    }, [options, query]);

    const isNew = Boolean(query && !options.some((opt) => opt.toLowerCase() === query.toLowerCase()));

    const handleQuickCreate = async () => {
        if (!query) return;
        setIsCreating(true);
        try {
            await api.post(createEndpoint, { [createField]: query });
            toast.success(`"${query}" added to ${createLabel}`);
            onRefreshMetadata?.();
        } catch (err) {
            console.error(`Failed to create ${createLabel}:`, err);
        } finally {
            setIsCreating(false);
            onChange(query);
            setOpen(false);
        }
    };

    return (
        <div className="relative" ref={containerRef}>
            <div className="flex items-center justify-between mb-1.5">
                <label className={labelClasses}>{label}</label>
                <button
                    type="button"
                    onClick={onManage}
                    className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 cursor-pointer"
                    title={`Open Manage ${createLabel}`}
                >
                    <Plus size={11} className="stroke-[2.5]" />
                    <span>Add / Manage</span>
                </button>
            </div>

            <div className="relative">
                <input
                    type="text"
                    name={name}
                    value={value}
                    onChange={(e) => {
                        onChange(e.target.value);
                        setOpen(true);
                    }}
                    onFocus={() => setOpen(true)}
                    placeholder={placeholder}
                    className={`${inputClasses} pr-9`}
                    autoComplete="off"
                />
                <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => setOpen((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 cursor-pointer p-0.5"
                >
                    <ChevronDown
                        size={14}
                        className={`transition-transform duration-200 ${open ? 'rotate-180 text-blue-500' : ''}`}
                    />
                </button>
            </div>

            {open && (
                <div className="absolute z-[6000] w-full mt-1 bg-white dark:bg-[#161b22] border border-gray-200 dark:border-white/10 rounded-lg shadow-2xl max-h-56 overflow-hidden flex flex-col text-xs animate-in fade-in zoom-in-95">
                    {isNew && (
                        <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={handleQuickCreate}
                            disabled={isCreating}
                            className="w-full text-left px-3.5 py-2.5 bg-blue-50/70 hover:bg-blue-100/80 dark:bg-blue-950/40 dark:hover:bg-blue-900/50 text-blue-700 dark:text-blue-300 font-bold border-b border-blue-100 dark:border-blue-900/40 flex items-center justify-between transition-colors cursor-pointer"
                        >
                            <span className="truncate">+ Add "{query}"</span>
                            <span className="text-[10px] uppercase tracking-wider font-extrabold px-1.5 py-0.5 rounded bg-blue-600 text-white shrink-0 ml-2">
                                {isCreating ? 'Adding...' : 'Create'}
                            </span>
                        </button>
                    )}

                    <div className="overflow-y-auto custom-scrollbar flex-1 max-h-40 divide-y divide-gray-100 dark:divide-white/5">
                        {filtered.length > 0 ? (
                            filtered.map((opt) => (
                                <div
                                    key={opt}
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={() => {
                                        onChange(opt);
                                        setOpen(false);
                                    }}
                                    className={`px-3.5 py-2 hover:bg-blue-50/70 dark:hover:bg-white/5 cursor-pointer flex items-center justify-between transition-colors text-gray-800 dark:text-gray-200 ${
                                        value === opt
                                            ? 'bg-blue-50/50 dark:bg-blue-950/30 text-blue-600 dark:text-blue-400 font-semibold'
                                            : ''
                                    }`}
                                >
                                    <span className="truncate">{opt}</span>
                                    {value === opt && <Check size={12} className="stroke-[3] text-blue-600" />}
                                </div>
                            ))
                        ) : (
                            !isNew && (
                                <div className="px-3.5 py-3 text-center text-gray-400 dark:text-gray-500 italic">
                                    No values found
                                </div>
                            )
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
