import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
    Users,
    UserMinus,
    Search,
    X,
    Loader2,
    Save,
    Star
} from 'lucide-react';
import { toast } from 'react-toastify';
import { generalDocsApi } from '../../../../../services/generalDocsApi';

const companyId = (p) => p?.contact_id || p?.party_id || p?.id;
const toKey = (id) => (id !== null && id !== undefined && id !== '' ? String(id) : '');

const mapPartyPersons = (p, cid) =>
    Array.isArray(p?.persons)
        ? p.persons
            .filter((person) => person?.id && !String(person.id).startsWith('temp_'))
            .map((person) => ({
                id: person.id,
                contact_id: cid,
                name: person.contact_person || person.name || '',
                designation: person.designation || '',
                is_primary: Boolean(person.is_primary),
                assigned: Boolean(person.assigned),
                responsibilities: person.responsibilities || ''
            }))
        : [];

const matchesMemberSearch = (m, query) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
        (m.name || '').toLowerCase().includes(q) ||
        (m.designation || '').toLowerCase().includes(q) ||
        (m.companyName || '').toLowerCase().includes(q)
    );
};

const PartyTeamMembersDrawer = ({
    isOpen,
    onClose,
    projectId,
    parties = [],
    initialPartyId = null,
    onSaved
}) => {
    const [activeCompanyId, setActiveCompanyId] = useState(null);
    const [loadedCompanyIds, setLoadedCompanyIds] = useState(new Set());
    const [membersByCompany, setMembersByCompany] = useState({});
    const [selectedMemberIdsByCompany, setSelectedMemberIdsByCompany] = useState({});
    const [responsibilitiesById, setResponsibilitiesById] = useState({});
    const [activeView, setActiveView] = useState('add'); // 'add' | 'assigned' | 'preview'
    const [searchQuery, setSearchQuery] = useState('');
    const [assignedSearchQuery, setAssignedSearchQuery] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [isSaving, setIsSaving] = useState(false);

    const editedCompaniesRef = useRef(new Set());
    const editedResponsibilitiesRef = useRef(new Set());
    const serverLoadedCompaniesRef = useRef(new Set());
    const wasOpenRef = useRef(false);
    const initialSelectedByCompanyRef = useRef({});
    const initialResponsibilitiesByIdRef = useRef({});
    const requestSeqRef = useRef(0);
    const membersByCompanyRef = useRef({});
    membersByCompanyRef.current = membersByCompany;

    const activeParty =
        parties.find((p) => toKey(companyId(p)) === toKey(activeCompanyId)) || null;

    const loadCompanyMembers = useCallback(
        async (companyIdValue, { silent = false } = {}) => {
            const key = toKey(companyIdValue);
            if (!projectId || !key) return;
            if (!silent && serverLoadedCompaniesRef.current.has(key)) return;

            const reqSeq = ++requestSeqRef.current;
            if (!silent) setIsLoading(true);
            try {
                const res = await generalDocsApi.getProjectPartyMembers(projectId, key);
                if (requestSeqRef.current !== reqSeq) return;

                const list = Array.isArray(res?.members) ? res.members : [];
                serverLoadedCompaniesRef.current.add(key);
                setMembersByCompany((prev) => ({ ...prev, [key]: list }));

                initialSelectedByCompanyRef.current[key] = new Set(
                    list.filter((m) => m.assigned).map((m) => m.id)
                );
                for (const m of list) {
                    initialResponsibilitiesByIdRef.current[m.id] = String(m.responsibilities || '').trim();
                }

                if (!editedCompaniesRef.current.has(key)) {
                    setSelectedMemberIdsByCompany((prev) => ({
                        ...prev,
                        [key]: new Set(list.filter((m) => m.assigned).map((m) => m.id))
                    }));
                }
                setResponsibilitiesById((prev) => {
                    const next = { ...prev };
                    for (const m of list) {
                        if (!editedResponsibilitiesRef.current.has(m.id)) {
                            next[m.id] = m.responsibilities || '';
                        }
                    }
                    return next;
                });
            } catch (err) {
                if (requestSeqRef.current !== reqSeq) return;
                console.error('Failed to load party team members:', err);
                if (!silent) {
                    toast.error(err?.response?.data?.message || 'Failed to load team members');
                }
            } finally {
                if (requestSeqRef.current === reqSeq) {
                    setIsLoading(false);
                }
            }
        },
        [projectId]
    );

    useEffect(() => {
        if (!isOpen) {
            wasOpenRef.current = false;
            return;
        }
        if (wasOpenRef.current) return;
        wasOpenRef.current = true;

        const initial =
            parties.find((p) => toKey(companyId(p)) === toKey(initialPartyId)) ||
            parties[0] ||
            null;
        const initialKey = initial ? toKey(companyId(initial)) : null;

        const seededSelected = {};
        const seededResp = {};
        const seededMembers = {};
        for (const p of parties) {
            const cid = toKey(companyId(p));
            if (!cid) continue;
            const mapped = mapPartyPersons(p, cid);
            if (mapped.length > 0) {
                seededMembers[cid] = mapped;
                seededSelected[cid] = new Set(mapped.filter((m) => m.assigned).map((m) => m.id));
                for (const m of mapped) {
                    seededResp[m.id] = m.responsibilities || '';
                }
            }
        }

        requestSeqRef.current += 1;
        editedCompaniesRef.current = new Set();
        editedResponsibilitiesRef.current = new Set();
        serverLoadedCompaniesRef.current = new Set();
        initialSelectedByCompanyRef.current = Object.fromEntries(
            Object.entries(seededSelected).map(([cid, set]) => [cid, new Set(set)])
        );
        initialResponsibilitiesByIdRef.current = Object.fromEntries(
            Object.entries(seededResp).map(([id, text]) => [id, String(text || '').trim()])
        );
        membersByCompanyRef.current = seededMembers;

        setActiveCompanyId(initialKey);
        setLoadedCompanyIds(new Set(initialKey ? [initialKey] : []));
        setMembersByCompany(seededMembers);
        setSelectedMemberIdsByCompany(seededSelected);
        setResponsibilitiesById(seededResp);
        setActiveView('add');
        setSearchQuery('');
        setAssignedSearchQuery('');
        setIsLoading(false);

        if (initialKey) {
            loadCompanyMembers(initialKey, { silent: Boolean(seededMembers[initialKey]) });
        }
    }, [isOpen, initialPartyId, parties, loadCompanyMembers]);

    const handleCancel = useCallback(() => {
        if (isSaving) return;
        const restoredSelected = {};
        Object.entries(initialSelectedByCompanyRef.current || {}).forEach(([cid, set]) => {
            restoredSelected[cid] = new Set(set);
        });
        setSelectedMemberIdsByCompany(restoredSelected);
        setResponsibilitiesById({ ...(initialResponsibilitiesByIdRef.current || {}) });
        editedCompaniesRef.current = new Set();
        editedResponsibilitiesRef.current = new Set();
        setSearchQuery('');
        setAssignedSearchQuery('');
        setActiveView('add');
        onClose();
    }, [isSaving, onClose]);

    useEffect(() => {
        if (!isOpen) return undefined;
        const onKeyDown = (e) => {
            if (e.key === 'Escape' && !isSaving) handleCancel();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [isOpen, isSaving, handleCancel]);

    const handleCompanyChange = (nextId) => {
        const key = toKey(nextId);
        setActiveCompanyId(key || null);
        if (!key) return;
        if (!loadedCompanyIds.has(key)) {
            setLoadedCompanyIds((prev) => {
                const next = new Set(prev);
                next.add(key);
                return next;
            });
            loadCompanyMembers(key, { silent: Boolean(membersByCompanyRef.current[key]) });
        }
    };

    const allMembers = useMemo(
        () =>
            parties.flatMap((p) => {
                const cid = toKey(companyId(p));
                const list = membersByCompany[cid] || mapPartyPersons(p, cid);
                return list.map((m) => ({
                    ...m,
                    companyId: cid,
                    companyName: p.name || 'Unnamed company'
                }));
            }),
        [parties, membersByCompany]
    );

    const activeCompanyMembers = useMemo(() => {
        const cid = toKey(activeCompanyId);
        if (!cid) return [];
        const companyName = activeParty?.name || 'Unnamed company';
        return (membersByCompany[cid] || []).map((m) => ({
            ...m,
            companyId: cid,
            companyName
        }));
    }, [activeCompanyId, activeParty, membersByCompany]);

    const isSelected = useCallback(
        (m) => Boolean(selectedMemberIdsByCompany[m.companyId]?.has(m.id)),
        [selectedMemberIdsByCompany]
    );

    const filteredMembers = useMemo(
        () => activeCompanyMembers.filter((m) => matchesMemberSearch(m, searchQuery)),
        [activeCompanyMembers, searchQuery]
    );

    const allFilteredSelected =
        filteredMembers.length > 0 && filteredMembers.every(isSelected);

    const activeCount = useMemo(
        () =>
            Object.values(selectedMemberIdsByCompany).reduce(
                (sum, set) => sum + (set instanceof Set ? set.size : 0),
                0
            ),
        [selectedMemberIdsByCompany]
    );

    const selectedRows = useMemo(
        () => allMembers.filter(isSelected),
        [allMembers, isSelected]
    );

    const previewChanges = useMemo(() => {
        const added = [];
        const unassigned = [];
        const edited = [];

        for (const m of allMembers) {
            const wasAssigned = Boolean(initialSelectedByCompanyRef.current[m.companyId]?.has(m.id));
            const isNowAssigned = isSelected(m);
            const prevResp = String(initialResponsibilitiesByIdRef.current[m.id] || '').trim();
            const currResp = String(responsibilitiesById[m.id] || '').trim();

            if (!wasAssigned && isNowAssigned) {
                added.push(m);
            } else if (wasAssigned && !isNowAssigned) {
                unassigned.push(m);
            } else if (wasAssigned && isNowAssigned && prevResp !== currResp) {
                edited.push(m);
            }
        }

        return { added, unassigned, edited };
    }, [allMembers, isSelected, responsibilitiesById]);

    const pendingChangesCount =
        previewChanges.added.length +
        previewChanges.unassigned.length +
        previewChanges.edited.length;

    const filteredAssignedRows = useMemo(
        () => selectedRows.filter((m) => matchesMemberSearch(m, assignedSearchQuery)),
        [selectedRows, assignedSearchQuery]
    );

    const toggleMember = (m) => {
        editedCompaniesRef.current.add(m.companyId);
        setSelectedMemberIdsByCompany((prev) => {
            const current = new Set(prev[m.companyId] || []);
            if (current.has(m.id)) current.delete(m.id);
            else current.add(m.id);
            return { ...prev, [m.companyId]: current };
        });
    };

    const handleToggleSelectAll = () => {
        setSelectedMemberIdsByCompany((prev) => {
            const next = { ...prev };
            for (const m of filteredMembers) {
                editedCompaniesRef.current.add(m.companyId);
                const s = new Set(next[m.companyId] || []);
                if (allFilteredSelected) s.delete(m.id);
                else s.add(m.id);
                next[m.companyId] = s;
            }
            return next;
        });
    };

    const handleClear = () => {
        const cid = toKey(activeCompanyId);
        if (!cid) return;
        editedCompaniesRef.current.add(cid);
        setSelectedMemberIdsByCompany((prev) => ({
            ...prev,
            [cid]: new Set()
        }));
    };

    const handleUnassignMember = (m) => {
        editedCompaniesRef.current.add(m.companyId);
        setLoadedCompanyIds((prev) => {
            if (prev.has(m.companyId)) return prev;
            const next = new Set(prev);
            next.add(m.companyId);
            return next;
        });
        setSelectedMemberIdsByCompany((prev) => {
            const current = new Set(prev[m.companyId] || []);
            current.delete(m.id);
            return { ...prev, [m.companyId]: current };
        });
    };

    const handleSave = async () => {
        if (isSaving) return;
        setIsSaving(true);
        const results = [];

        try {
            const companiesToSave = parties.filter((p) => {
                const cid = toKey(companyId(p));
                if (!cid || !loadedCompanyIds.has(cid)) return false;
                if (!membersByCompanyRef.current[cid]) return false;
                const currSet = selectedMemberIdsByCompany[cid] || new Set();
                const initSet = initialSelectedByCompanyRef.current[cid] || new Set();
                return (
                    currSet.size !== initSet.size ||
                    Array.from(currSet).some((id) => !initSet.has(id))
                );
            });

            for (const company of companiesToSave) {
                const cid = toKey(companyId(company));
                const ids = Array.from(selectedMemberIdsByCompany[cid] || []);
                try {
                    await generalDocsApi.saveProjectPartyMembers(projectId, cid, ids);
                } catch (err) {
                    results.push(err);
                }
            }

            const responsibilityTasks = allMembers
                .filter(isSelected)
                .map((m) => {
                    const currResp = String(responsibilitiesById[m.id] || '').trim();
                    const prevResp = String(initialResponsibilitiesByIdRef.current[m.id] || '').trim();
                    const wasAssigned = Boolean(initialSelectedByCompanyRef.current[m.companyId]?.has(m.id));
                    const shouldSaveResp = currResp !== '' && (!wasAssigned || currResp !== prevResp);
                    return shouldSaveResp
                        ? generalDocsApi
                            .saveProjectPersonResponsibilities(projectId, m.id, currResp)
                            .catch((err) => results.push(err))
                        : Promise.resolve();
                });

            await Promise.all(responsibilityTasks);

            if (results.length > 0) {
                toast.warning('Some updates could not be saved. Please review.');
            } else {
                const summaryParts = [];
                const addedCount = previewChanges.added.length;
                const unassignedCount = previewChanges.unassigned.length;
                const editedCount = previewChanges.edited.length;

                if (addedCount > 0) {
                    summaryParts.push(`${addedCount} ${addedCount === 1 ? 'member' : 'members'} added`);
                }
                if (unassignedCount > 0) {
                    summaryParts.push(`${unassignedCount} unassigned`);
                }
                if (editedCount > 0) {
                    summaryParts.push(
                        `${editedCount} ${editedCount === 1 ? 'responsibility' : 'responsibilities'} updated`
                    );
                }

                if (summaryParts.length > 0) {
                    toast.success(`Assignment saved: ${summaryParts.join(', ')}`);
                } else {
                    toast.info('No changes to save');
                }
            }
            if (onSaved) await onSaved();
            onClose();
        } finally {
            setIsSaving(false);
        }
    };

    if (!isOpen || !parties.length) return null;

    return createPortal(
        <div
            className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in"
            onClick={handleCancel}
        >
            <div
                className="relative w-full max-w-4xl h-[86vh] max-h-[92vh] bg-white dark:bg-[#161b22] border border-gray-200 dark:border-gh-border rounded-xl shadow-2xl overflow-hidden flex flex-col text-left"
                onClick={(e) => e.stopPropagation()}
            >
                {/* HEADER */}
                <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 dark:border-gh-border">
                    <div className="flex items-center gap-2.5">
                        <div className="p-2 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400">
                            <Users size={20} />
                        </div>
                        <div>
                            <h3 className="text-base font-semibold text-gray-900 dark:text-gray-100">
                                Assign Team Members
                            </h3>
                            <p className="text-xs text-gray-500 dark:text-gray-400">
                                Company: <span className="font-medium">{activeParty?.name || 'Select a company'}</span>
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={handleCancel}
                        disabled={isSaving}
                        className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 disabled:opacity-50 cursor-pointer"
                    >
                        <X size={18} />
                    </button>
                </div>

                {/* TABS */}
                <div className="flex items-center gap-1 border-b border-gray-200 dark:border-gh-border px-6">
                    <button
                        type="button"
                        onClick={() => setActiveView('add')}
                        className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${activeView === 'add'
                            ? 'border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
                            : 'border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400'
                            }`}
                    >
                        Add Members
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveView('assigned')}
                        className={`px-3 py-2 text-xs font-semibold border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer ${activeView === 'assigned'
                            ? 'border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
                            : 'border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400'
                            }`}
                    >
                        Assigned Members
                        <span className="rounded-full bg-gray-200 dark:bg-white/10 text-gray-700 dark:text-gray-200 text-[10px] px-1.5 py-0.5 leading-none font-bold">
                            {activeCount}
                        </span>
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveView('preview')}
                        className={`px-3 py-2 text-xs font-semibold border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer ${activeView === 'preview'
                            ? 'border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
                            : 'border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400'
                            }`}
                    >
                        Preview
                        <span className="rounded-full bg-blue-600 text-white text-[10px] px-1.5 py-0.5 leading-none font-bold">
                            {pendingChangesCount}
                        </span>
                    </button>
                </div>

                {/* CONTENT */}
                <div className="flex-1 overflow-y-auto p-6">
                    {activeView === 'add' ? (
                        <div className="space-y-4">
                            <div className="flex flex-col sm:flex-row flex-wrap gap-3 items-center justify-between">
                                <div className="flex items-center gap-2 w-full sm:w-64">
                                    <label className="text-[11px] font-semibold uppercase text-gray-400 shrink-0">
                                        Company
                                    </label>
                                    <select
                                        value={activeCompanyId || ''}
                                        disabled={isSaving}
                                        onChange={(e) => handleCompanyChange(e.target.value)}
                                        className="w-full py-1.5 px-2 text-xs rounded-lg border border-gray-300 dark:border-gh-border bg-gray-50 dark:bg-gh-subtle text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500/50 cursor-pointer"
                                    >
                                        {parties.map((p) => {
                                            const pid = toKey(companyId(p));
                                            return (
                                                <option key={pid} value={pid} className="bg-white dark:bg-[#161b22]">
                                                    {p.name || 'Unnamed company'}
                                                </option>
                                            );
                                        })}
                                    </select>
                                </div>

                                <div className="relative w-full sm:w-64">
                                    <Search size={14} className="absolute left-3 top-2.5 text-gray-400 pointer-events-none" />
                                    <input
                                        type="text"
                                        value={searchQuery}
                                        onChange={(e) => setSearchQuery(e.target.value)}
                                        placeholder="Search team members..."
                                        className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border bg-gray-50 dark:bg-gh-subtle border-gray-300 dark:border-gh-border text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                                    />
                                </div>

                                <div className="flex items-center gap-3 text-xs">
                                    <button
                                        type="button"
                                        onClick={handleToggleSelectAll}
                                        className="text-blue-600 dark:text-blue-400 hover:underline font-medium cursor-pointer"
                                    >
                                        {allFilteredSelected ? 'Deselect All' : `Select All (${filteredMembers.length})`}
                                    </button>
                                    <span className="text-gray-300 dark:text-gray-600">|</span>
                                    <button
                                        type="button"
                                        onClick={handleClear}
                                        className="text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 font-medium cursor-pointer"
                                    >
                                        Clear
                                    </button>
                                </div>
                            </div>

                            {/* ONLY THREE COLUMNS */}
                            <div className="border border-gray-200 dark:border-gh-border rounded-lg overflow-hidden max-h-[54vh] overflow-y-auto">
                                <table className="w-full text-xs text-left table-fixed">
                                    <thead className="bg-gray-100 dark:bg-gh-subtle border-b border-gray-200 dark:border-gh-border text-gray-600 dark:text-gray-400 font-semibold uppercase sticky top-0 z-10">
                                        <tr>
                                            <th className="py-2.5 px-3 w-14 text-center">Select</th>
                                            <th className="py-2.5 px-3 w-52">Team Member</th>
                                            <th className="py-2.5 px-3">Responsibilities (optional)</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-gray-200 dark:divide-gh-border">
                                        {filteredMembers.map((m) => {
                                            const checked = isSelected(m);
                                            return (
                                                <tr
                                                    key={`${m.companyId}-${m.id}`}
                                                    onClick={() => toggleMember(m)}
                                                    className={`cursor-pointer transition-colors ${checked
                                                        ? 'bg-blue-50/60 dark:bg-blue-950/30'
                                                        : 'hover:bg-gray-50 dark:hover:bg-gh-hover/40'
                                                        }`}
                                                >
                                                    <td className="py-2.5 px-3 text-center" onClick={(e) => e.stopPropagation()}>
                                                        <input
                                                            type="checkbox"
                                                            checked={checked}
                                                            disabled={isSaving}
                                                            onChange={() => toggleMember(m)}
                                                            className="rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                                                        />
                                                    </td>
                                                    <td className="py-2.5 px-3 align-top">
                                                        <div className="font-medium text-gray-900 dark:text-gray-100 flex items-center gap-1.5 break-words">
                                                            <span className="break-words">{m.name}</span>
                                                            {m.is_primary && (
                                                                <Star size={11} className="text-amber-500 fill-amber-500 shrink-0" />
                                                            )}
                                                        </div>
                                                        <div className="text-[11px] text-gray-400 break-words">
                                                            {m.companyName}{m.designation ? ` · ${m.designation}` : ''}
                                                        </div>
                                                    </td>
                                                    <td className="py-2 px-3 align-top" onClick={(e) => e.stopPropagation()}>
                                                        <textarea
                                                            rows={2}
                                                            value={responsibilitiesById[m.id] || ''}
                                                            onChange={(e) => {
                                                                editedCompaniesRef.current.add(m.companyId);
                                                                editedResponsibilitiesRef.current.add(m.id);
                                                                setResponsibilitiesById((prev) => ({
                                                                    ...prev,
                                                                    [m.id]: e.target.value
                                                                }));
                                                            }}
                                                            placeholder="Add responsibilities..."
                                                            className="w-full px-2.5 py-1.5 text-xs rounded-md border border-gray-200 dark:border-gh-border bg-white dark:bg-[#0d1117] text-gray-800 dark:text-gray-200 placeholder:text-gray-400 focus:outline-none focus:ring-1 focus:ring-blue-500 whitespace-pre-wrap break-words leading-snug resize-y"
                                                        />
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>

                            <p className="text-[11px] text-gray-400">
                                Responsibilities are optional. Leave blank if not specified.
                            </p>

                            {isLoading && (
                                <div className="flex items-center justify-center gap-2 py-6 text-xs text-gray-400">
                                    <Loader2 size={16} className="animate-spin text-blue-500" />
                                    Loading team members...
                                </div>
                            )}
                            {!isLoading && filteredMembers.length === 0 && (
                                <div className="text-center py-8 text-xs text-gray-400">
                                    No team members found for this company.
                                </div>
                            )}
                        </div>
                    ) : activeView === 'assigned' ? (
                        <div className="space-y-3">
                            <div className="flex flex-col sm:flex-row gap-2 items-center justify-between">
                                <h4 className="text-xs font-bold uppercase text-gray-400">
                                    Assigned members ({activeCount})
                                </h4>
                                <div className="relative w-full sm:w-64">
                                    <Search size={14} className="absolute left-3 top-2.5 text-gray-400 pointer-events-none" />
                                    <input
                                        type="text"
                                        value={assignedSearchQuery}
                                        onChange={(e) => setAssignedSearchQuery(e.target.value)}
                                        placeholder="Search assigned members..."
                                        className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border bg-gray-50 dark:bg-gh-subtle border-gray-300 dark:border-gh-border text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                                    />
                                </div>
                            </div>

                            <div className="border border-gray-200 dark:border-gh-border rounded-lg overflow-hidden divide-y divide-gray-100 dark:divide-gh-border max-h-[58vh] overflow-y-auto">
                                {filteredAssignedRows.length === 0 ? (
                                    <div className="px-4 py-12 text-center text-xs text-gray-400">
                                        {selectedRows.length === 0
                                            ? 'No assigned members yet.'
                                            : 'No matching assigned members.'}
                                    </div>
                                ) : (
                                    filteredAssignedRows.map((m) => (
                                        <div
                                            key={`${m.companyId}-${m.id}`}
                                            className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-gray-50 dark:hover:bg-gh-hover/40"
                                        >
                                            <div className="min-w-0">
                                                <div className="text-xs font-semibold text-gray-900 dark:text-gray-100 flex items-center gap-1.5">
                                                    <span className="truncate">{m.name}</span>
                                                    {m.is_primary && (
                                                        <Star size={11} className="text-amber-500 fill-amber-500 shrink-0" />
                                                    )}
                                                </div>
                                                <div className="text-[11px] text-gray-400 truncate">
                                                    {m.companyName}{m.designation ? ` · ${m.designation}` : ''}
                                                </div>
                                            </div>
                                            <button
                                                type="button"
                                                disabled={isSaving}
                                                onClick={() => handleUnassignMember(m)}
                                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30 hover:bg-rose-100 dark:hover:bg-rose-900/40 border border-rose-200/80 dark:border-rose-500/20 transition cursor-pointer shrink-0 disabled:opacity-40"
                                            >
                                                <UserMinus size={12} />
                                                <span>Unassign</span>
                                            </button>
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>
                    ) : (
                        <div className="space-y-3">
                            <div className="flex items-center justify-between">
                                <h4 className="text-xs font-bold uppercase text-gray-400">
                                    Pending changes ({pendingChangesCount})
                                </h4>
                                <button
                                    type="button"
                                    onClick={() => setActiveView('add')}
                                    className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                                >
                                    Back to add members
                                </button>
                            </div>

                            <div className="border border-gray-200 dark:border-gh-border rounded-lg overflow-hidden divide-y divide-gray-100 dark:divide-gh-border max-h-[58vh] overflow-y-auto">
                                {pendingChangesCount === 0 ? (
                                    <div className="px-4 py-12 text-center text-xs text-gray-400">
                                        No pending changes yet. Add, unassign, or edit responsibilities to see a preview.
                                    </div>
                                ) : (
                                    [
                                        ...previewChanges.added.map((m) => ({ ...m, changeType: 'added' })),
                                        ...previewChanges.unassigned.map((m) => ({ ...m, changeType: 'unassigned' })),
                                        ...previewChanges.edited.map((m) => ({ ...m, changeType: 'edited' }))
                                    ].map((m) => {
                                        const badgeCls =
                                            m.changeType === 'added'
                                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-400 dark:border-emerald-500/20'
                                                : m.changeType === 'unassigned'
                                                    ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/30 dark:text-rose-400 dark:border-rose-500/20'
                                                    : 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/30 dark:text-amber-400 dark:border-amber-500/20';
                                        const badgeLabel =
                                            m.changeType === 'added'
                                                ? 'Newly Added'
                                                : m.changeType === 'unassigned'
                                                    ? 'To Be Unassigned'
                                                    : 'Edited Responsibilities';
                                        return (
                                            <div key={`${m.companyId}-${m.id}`} className="px-4 py-3 flex items-start justify-between gap-3">
                                                <div className="min-w-0">
                                                    <div className="text-xs font-semibold text-gray-900 dark:text-gray-100">
                                                        {m.name}
                                                        {m.is_primary && (
                                                            <Star size={11} className="inline ml-1 text-amber-500 fill-amber-500" />
                                                        )}
                                                        <span className="font-normal text-gray-400"> · {m.companyName}</span>
                                                    </div>
                                                    {m.changeType !== 'unassigned' && (
                                                        <div className="text-[11px] text-gray-600 dark:text-gray-300 mt-1">
                                                            <span className="font-semibold">Responsibilities:</span>{' '}
                                                            {String(responsibilitiesById[m.id] || '').trim() || '—'}
                                                        </div>
                                                    )}
                                                </div>
                                                <span className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold shrink-0 ${badgeCls}`}>
                                                    {badgeLabel}
                                                </span>
                                            </div>
                                        );
                                    })
                                )}
                            </div>
                        </div>
                    )}
                </div>

                {/* FOOTER */}
                <div className="flex items-center justify-between px-6 py-3 border-t border-gray-200 dark:border-gh-border bg-gray-50 dark:bg-gh-subtle">
                    <span className="text-xs text-gray-500 dark:text-gray-400">
                        {activeCount} team member(s) selected
                    </span>
                    <div className="flex gap-2">
                        <button
                            type="button"
                            onClick={handleCancel}
                            disabled={isSaving}
                            className="px-4 py-2 text-xs font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gh-hover border border-gray-300 dark:border-gh-border rounded-lg hover:bg-gray-100 dark:hover:bg-gh-subtle cursor-pointer"
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            onClick={handleSave}
                            disabled={isSaving}
                            className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50 shadow-sm cursor-pointer"
                        >
                            {isSaving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                            Save Assignment ({pendingChangesCount})
                        </button>
                    </div>
                </div>
            </div>
        </div>,
        document.body
    );
};

export default PartyTeamMembersDrawer;
