import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
    UserPlus,
    Search,
    X,
    Check
} from 'lucide-react';
import { CATEGORY_OPTIONS, CATEGORY_BADGE_STYLES } from '../constants';

const CrmLinkModal = ({
    isOpen,
    onClose,
    availableContacts = [],
    onLinkContacts,
    isLinking = false
}) => {
    const [selectedContactIdsToLink, setSelectedContactIdsToLink] = useState(new Set());
    const [crmSearchQuery, setCrmSearchQuery] = useState('');
    const [crmCategoryFilter, setCrmCategoryFilter] = useState('All');

    useEffect(() => {
        if (!isOpen) {
            setSelectedContactIdsToLink(new Set());
            setCrmSearchQuery('');
            setCrmCategoryFilter('All');
        }
    }, [isOpen]);

    // Filter available CRM contacts
    const filteredCrmContacts = useMemo(() => {
        return availableContacts.filter((c) => {
            const matchesCategory =
                crmCategoryFilter === 'All' ||
                (c.category || '').toLowerCase() === crmCategoryFilter.toLowerCase();
            const q = crmSearchQuery.trim().toLowerCase();
            const matchesSearch =
                !q ||
                (c.name || '').toLowerCase().includes(q) ||
                (c.contact_person || '').toLowerCase().includes(q) ||
                (c.email || '').toLowerCase().includes(q) ||
                (c.telephone_no || '').toLowerCase().includes(q);
            return matchesCategory && matchesSearch;
        });
    }, [availableContacts, crmCategoryFilter, crmSearchQuery]);

    // Toggle Select All
    const handleToggleSelectAll = () => {
        if (selectedContactIdsToLink.size === filteredCrmContacts.length) {
            setSelectedContactIdsToLink(new Set());
        } else {
            setSelectedContactIdsToLink(new Set(filteredCrmContacts.map((c) => c.id)));
        }
    };

    const handleCommit = () => {
        if (selectedContactIdsToLink.size === 0) return;
        onLinkContacts(Array.from(selectedContactIdsToLink));
    };

    if (!isOpen) return null;

    return createPortal(
        <div className="fixed inset-0 z-[120] bg-black/40 backdrop-blur-xs flex justify-end animate-in fade-in duration-200">
            <div className="w-full max-w-md bg-white dark:bg-[#161b22] h-full shadow-2xl flex flex-col border-l border-gray-200 dark:border-white/10 animate-in slide-in-from-right duration-300 text-left">
                {/* Drawer Header */}
                <div className="px-4 py-3 border-b border-gray-200 dark:border-white/10 flex items-center justify-between gap-3 shrink-0">
                    <div className="min-w-0">
                        <h3 className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-2 truncate">
                            <UserPlus size={16} className="text-blue-500 shrink-0" />
                            <span className="truncate">Import Parties from CRM</span>
                        </h3>
                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 truncate">
                            Select CRM contacts to add as project parties & directory entries.
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 rounded-lg hover:bg-gray-100 dark:hover:bg-white/5 shrink-0 cursor-pointer"
                    >
                        <X size={16} />
                    </button>
                </div>

                {/* Top Action Bar: Select All, Cancel, Import */}
                <div className="px-4 py-2.5 border-b border-gray-200 dark:border-white/10 bg-gray-50/70 dark:bg-white/[0.02] flex items-center justify-between gap-2 shrink-0">
                    <button
                        type="button"
                        onClick={handleToggleSelectAll}
                        disabled={filteredCrmContacts.length === 0}
                        className="text-xs font-bold text-gray-700 dark:text-gray-300 hover:text-blue-600 dark:hover:text-blue-400 disabled:opacity-40 transition cursor-pointer whitespace-nowrap"
                    >
                        {selectedContactIdsToLink.size === filteredCrmContacts.length &&
                        filteredCrmContacts.length > 0
                            ? 'Deselect All'
                            : `Select All (${filteredCrmContacts.length})`}
                    </button>

                    <div className="flex items-center gap-2 shrink-0">
                        <button
                            type="button"
                            onClick={onClose}
                            className="px-3 py-1.5 text-xs font-semibold text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-white/5 rounded-lg transition cursor-pointer"
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            disabled={selectedContactIdsToLink.size === 0 || isLinking}
                            onClick={handleCommit}
                            className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white rounded-lg text-xs font-bold transition shadow-xs cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
                        >
                            <UserPlus size={13} className="shrink-0" />
                            <span>
                                {isLinking
                                    ? 'Linking...'
                                    : `Import (${selectedContactIdsToLink.size})`}
                            </span>
                        </button>
                    </div>
                </div>

                {/* Search & Category Filter Bar */}
                <div className="p-3 border-b border-gray-200 dark:border-white/10 space-y-2 bg-white dark:bg-[#161b22] shrink-0">
                    <div className="relative">
                        <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
                        <input
                            type="text"
                            placeholder="Search CRM contacts by name or POC..."
                            value={crmSearchQuery}
                            onChange={(e) => setCrmSearchQuery(e.target.value)}
                            className="w-full pl-8 pr-3 py-1.5 text-xs bg-gray-50 dark:bg-[#0d1117] border border-gray-200 dark:border-white/10 rounded-lg outline-none focus:border-blue-500 text-gray-900 dark:text-white"
                        />
                    </div>

                    {/* Category Filter Pills */}
                    <div className="flex items-center gap-1 overflow-x-auto custom-scrollbar py-0.5">
                        {['All', ...CATEGORY_OPTIONS].map((cat) => (
                            <button
                                key={cat}
                                type="button"
                                onClick={() => setCrmCategoryFilter(cat)}
                                className={`px-2 py-0.5 rounded text-[10px] font-bold tracking-tight whitespace-nowrap transition cursor-pointer border shrink-0 ${
                                    crmCategoryFilter === cat
                                        ? 'bg-blue-600 text-white border-blue-600'
                                        : 'bg-white dark:bg-white/5 text-gray-600 dark:text-gray-400 border-gray-200 dark:border-white/10'
                                }`}
                            >
                                {cat}
                            </button>
                        ))}
                    </div>
                </div>

                {/* Row-wise Contacts List */}
                <div className="flex-1 overflow-y-auto divide-y divide-gray-100 dark:divide-white/5 custom-scrollbar">
                    {filteredCrmContacts.length === 0 ? (
                        <div className="text-center py-12 text-xs text-gray-400">
                            No available CRM contacts found to link.
                        </div>
                    ) : (
                        filteredCrmContacts.map((contact) => {
                            const isSelected = selectedContactIdsToLink.has(contact.id);
                            return (
                                <div
                                    key={contact.id}
                                    onClick={() => {
                                        const next = new Set(selectedContactIdsToLink);
                                        if (next.has(contact.id)) next.delete(contact.id);
                                        else next.add(contact.id);
                                        setSelectedContactIdsToLink(next);
                                    }}
                                    className={`px-4 py-2.5 transition cursor-pointer flex items-center justify-between gap-3 ${
                                        isSelected
                                            ? 'bg-blue-50/70 dark:bg-blue-900/20'
                                            : 'hover:bg-gray-50 dark:hover:bg-white/[0.03]'
                                    }`}
                                >
                                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                        <div
                                            className={`w-4 h-4 rounded border flex items-center justify-center transition-colors shrink-0 ${
                                                isSelected
                                                    ? 'bg-blue-600 border-blue-600 text-white'
                                                    : 'border-gray-300 dark:border-white/20'
                                            }`}
                                        >
                                            {isSelected && <Check size={11} className="stroke-[3]" />}
                                        </div>

                                        <span className="text-xs font-semibold text-gray-900 dark:text-white truncate">
                                            {contact.name}
                                        </span>
                                    </div>

                                    {contact.category && (
                                        <span
                                            className={`text-[10px] px-2 py-0.5 rounded-full font-semibold border shrink-0 ${
                                                CATEGORY_BADGE_STYLES[contact.category] ||
                                                'bg-gray-100 text-gray-600 dark:bg-white/10 dark:text-gray-400'
                                            }`}
                                        >
                                            {contact.category}
                                        </span>
                                    )}
                                </div>
                            );
                        })
                    )}
                </div>
                {/* Small Sticky Footer */}
                <div className="px-4 py-2 border-t border-gray-200 dark:border-white/10 bg-gray-50/70 dark:bg-[#161b22] shrink-0 flex items-center justify-between text-[11px] text-gray-500 dark:text-gray-400">
                    <span>
                        <strong className="text-gray-800 dark:text-gray-200">{selectedContactIdsToLink.size}</strong> selected
                    </span>
                    <span>
                        {filteredCrmContacts.length} {filteredCrmContacts.length === 1 ? 'party' : 'parties'} available
                    </span>
                </div>
            </div>
        </div>,
        document.body
    );
};

export default CrmLinkModal;
