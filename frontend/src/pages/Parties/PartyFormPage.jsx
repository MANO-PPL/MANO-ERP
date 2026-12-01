import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
    ArrowLeft,
    ChevronRight,
    ChevronDown,
    Plus,
    Trash2,
    Save,
    X,
    Users,
    MessageSquare,
    History,
    Star,
    Pencil,
    Loader2
} from 'lucide-react';
import { toast } from 'react-toastify';
import api from '../../services/api';
import { createPartyApi } from '../../services/partyApi';
import ManageMetadataModal from '../../components/ManageMetadataModal';
import MetadataSearchSelect from '../../components/MetadataSearchSelect';
import PartyChangeLogSection from '../../components/PartyChangeLogSection';
import PartySection from '../../components/PartySection';
import PartyTable from '../../components/PartyTable';

const INTERACTION_TYPES = ['Call', 'WhatsApp', 'Email', 'Site Visit', 'Meeting'];

const EMPTY_CONTACT_FORM = {
    name: '',
    designation: '',
    telephone_no: '',
    mobile: '',
    email: '',
    is_primary: false
};

const createEmptyInteractionForm = () => ({
    type: 'Call',
    interaction_date: new Date().toISOString().split('T')[0],
    follow_up_date: '',
    remarks: ''
});

const buildInitialFormData = (initialData = null) => {
    const list = Array.isArray(initialData?.contact_persons) ? initialData.contact_persons : [];
    const primary = list.find((c) => c.is_primary) || list[0];
    return initialData
        ? {
              name: initialData.name || '',
              category: initialData.category || '',
              gst_no: initialData.gst_no || '',
              email: initialData.email || primary?.email || '',
              website: initialData.website || '',
              address: initialData.address || '',
              reference: initialData.reference || '',
              remarks: initialData.remarks || initialData.self_remark || '',
              job_nature: initialData.job_name || initialData.job_nature || '',
              location: initialData.location || '',
              sector: initialData.sector_name || initialData.sector || '',
              responsibility: initialData.responsibility || ''
          }
        : {
              name: '',
              category: '',
              gst_no: '',
              email: '',
              website: '',
              address: '',
              reference: '',
              remarks: '',
              job_nature: '',
              location: '',
              sector: '',
              responsibility: ''
          };
};

const normalizeInitialContacts = (initialData) => {
    if (!initialData) return [];
    const list = Array.isArray(initialData.contact_persons) ? initialData.contact_persons : [];
    if (list.length > 0) {
        return list.map((cp, idx) => ({
            ...cp,
            _localKey: cp.id ? `cp_${cp.id}` : `cp_init_${idx}`,
            is_primary: Boolean(cp.is_primary)
        }));
    }
    if (initialData.contact_person || initialData.telephone_no || initialData.mobile || initialData.email) {
        return [
            {
                _localKey: 'cp_legacy_0',
                name: initialData.contact_person || 'Primary Contact',
                designation: initialData.designation || '',
                telephone_no: initialData.telephone_no || initialData.contact_no || '',
                mobile: initialData.mobile || '',
                email: initialData.email || '',
                is_primary: true
            }
        ];
    }
    return [];
};

const formatDateShort = (val) =>
    val
        ? new Date(val).toLocaleDateString('en-GB', {
              day: '2-digit',
              month: 'short',
              year: 'numeric'
          })
        : null;

/**
 * Full-page form for adding or editing a single Client / Vendor, matching PartyFullDetailPage's
 * visual layout, section order, and bottom Contact Persons / Interactions / Audit Logs tabs.
 */
export default function PartyFormPage({
    initialMode = 'client',
    initialData = null,
    isLoading = false,
    canWriteClients = true,
    canWriteVendors = true,
    allJobNatures = [],
    allSectors = [],
    jobOptions = [],
    sectorOptions = [],
    categoryOptions = ['Consultant', 'Contractor', 'Supplier', 'Manufacturer', 'Other'],
    onRefreshMetadata,
    onSaveBatch,
    onBack
}) {
    const isEdit = Boolean(initialData);
    const defaultMode =
        initialMode === 'vendor' && canWriteVendors
            ? 'vendor'
            : initialMode === 'client' && canWriteClients
                ? 'client'
                : canWriteClients
                    ? 'client'
                    : 'vendor';

    const [partyType, setPartyType] = useState(defaultMode);
    const [formData, setFormData] = useState(() => buildInitialFormData(initialData));
    const [openCategoryMenu, setOpenCategoryMenu] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [nameError, setNameError] = useState('');
    const [isCheckingName, setIsCheckingName] = useState(false);
    const nameCheckTimerRef = useRef(null);
    const nameCheckSeqRef = useRef(0);
    const [metadataModal, setMetadataModal] = useState({
        isOpen: false,
        type: 'job_natures',
        title: 'Manage Nature of Jobs'
    });

    // Bottom tabs state (Contact Persons | Interactions | Audit Logs)
    const [activeTab, setActiveTab] = useState('contacts');

    // Contact Persons tab state
    const [contacts, setContacts] = useState(() => normalizeInitialContacts(initialData));
    const [contactEditingKey, setContactEditingKey] = useState(null); // null | 'new' | _localKey
    const [contactForm, setContactForm] = useState(EMPTY_CONTACT_FORM);

    // Interactions tab state
    const [interactions, setInteractions] = useState(() =>
        Array.isArray(initialData?.interactions) ? initialData.interactions : []
    );
    const [interactionsLoading, setInteractionsLoading] = useState(false);
    const [isLoggingInteraction, setIsLoggingInteraction] = useState(false);
    const [interactionForm, setInteractionForm] = useState(createEmptyInteractionForm);

    useEffect(() => {
        return () => {
            if (nameCheckTimerRef.current) {
                clearTimeout(nameCheckTimerRef.current);
            }
        };
    }, []);

    useEffect(() => {
        if (initialData) {
            setPartyType(defaultMode);
            setFormData(buildInitialFormData(initialData));
            setContacts(normalizeInitialContacts(initialData));
            setContactEditingKey(null);
            setNameError('');
            if (Array.isArray(initialData.interactions)) {
                setInteractions(initialData.interactions);
            }
            if (initialData.id && !String(initialData.id).startsWith('temp_')) {
                let active = true;
                setInteractionsLoading(true);
                api.get(`/parties/${initialData.id}/interactions`)
                    .then((res) => {
                        if (!active) return;
                        const list = res.data?.interactions || res.data?.logs || [];
                        setInteractions(Array.isArray(list) ? list : []);
                    })
                    .catch(() => {
                        if (active) {
                            setInteractions(Array.isArray(initialData.interactions) ? initialData.interactions : []);
                        }
                    })
                    .finally(() => {
                        if (active) setInteractionsLoading(false);
                    });
                return () => {
                    active = false;
                };
            }
        }
    }, [initialData, defaultMode]);

    const combinedJobOptions = useMemo(() => {
        const set = new Set();
        (jobOptions || []).forEach((o) => o && set.add(String(o).trim()));
        (allJobNatures || []).forEach((j) => {
            const n = typeof j === 'object' ? j?.job_name || j?.name : String(j || '');
            if (n && n.trim()) set.add(n.trim());
        });
        return Array.from(set).sort((a, b) => a.localeCompare(b));
    }, [jobOptions, allJobNatures]);

    const combinedSectorOptions = useMemo(() => {
        const set = new Set();
        (sectorOptions || []).forEach((o) => o && set.add(String(o).trim()));
        (allSectors || []).forEach((s) => {
            const n = typeof s === 'object' ? s?.sector_name || s?.name : String(s || '');
            if (n && n.trim()) set.add(n.trim());
        });
        return Array.from(set).sort((a, b) => a.localeCompare(b));
    }, [sectorOptions, allSectors]);

    const checkRemoteDuplicateName = async (targetType, rawName) => {
        const trimmed = String(rawName || '').trim();
        const reqSeq = nameCheckSeqRef.current + 1;
        nameCheckSeqRef.current = reqSeq;

        if (!trimmed) {
            setIsCheckingName(false);
            setNameError('');
            return '';
        }

        setIsCheckingName(true);
        try {
            const partyApi = createPartyApi(targetType);
            const res = await partyApi.list({ company: trimmed, status: 'all', limit: 25 });
            if (nameCheckSeqRef.current !== reqSeq) return '';

            const list = res?.parties || res?.clients || res?.vendors || [];
            const normalized = trimmed.toLowerCase();
            const currentEditId = initialData?.id ? String(initialData.id) : null;
            const match = (Array.isArray(list) ? list : []).find((row) => {
                if (currentEditId && String(row.id) === currentEditId) return false;
                return String(row.name || '').trim().toLowerCase() === normalized;
            });

            if (match) {
                const label = targetType === 'vendor' ? 'vendor' : 'client';
                const errMsg =
                    match.status === 'archived'
                        ? `A ${label} with the name "${trimmed}" already exists (Archived). Restore it instead or use another name.`
                        : `A ${label} with the name "${trimmed}" already exists.`;
                setNameError(errMsg);
                return errMsg;
            }

            setNameError('');
            return '';
        } catch {
            return '';
        } finally {
            if (nameCheckSeqRef.current === reqSeq) {
                setIsCheckingName(false);
            }
        }
    };

    const scheduleRemoteDuplicateCheck = (targetType, rawName) => {
        if (nameCheckTimerRef.current) {
            clearTimeout(nameCheckTimerRef.current);
        }
        if (!String(rawName || '').trim()) {
            nameCheckSeqRef.current += 1;
            setIsCheckingName(false);
            setNameError('');
            return;
        }
        nameCheckTimerRef.current = setTimeout(() => {
            checkRemoteDuplicateName(targetType, rawName);
        }, 300);
    };

    const handleTopToggle = (nextType) => {
        if (isEdit || nextType === partyType) return;
        if (nextType === 'client' && !canWriteClients) {
            toast.warning('You do not have permission to add Clients.');
            return;
        }
        if (nextType === 'vendor' && !canWriteVendors) {
            toast.warning('You do not have permission to add Vendors.');
            return;
        }
        setPartyType(nextType);
        setOpenCategoryMenu(false);
        checkRemoteDuplicateName(nextType, formData.name);
    };

    const updateField = (field, value) => {
        setFormData((prev) => ({ ...prev, [field]: value }));
        if (field === 'name') {
            setNameError('');
            scheduleRemoteDuplicateCheck(partyType, value);
        }
    };

    // Contact Persons tab handlers (staged until main Save / Submit)
    const startAddContact = () => {
        setContactEditingKey('new');
        setContactForm({
            ...EMPTY_CONTACT_FORM,
            is_primary: contacts.length === 0
        });
    };

    const startEditContact = (cp) => {
        setContactEditingKey(cp._localKey);
        setContactForm({
            name: cp.name || '',
            designation: cp.designation || '',
            telephone_no: cp.telephone_no || cp.mobile || '',
            mobile: cp.mobile || '',
            email: cp.email || '',
            is_primary: Boolean(cp.is_primary)
        });
    };

    const handleSaveContact = (e) => {
        e.preventDefault();
        if (!contactForm.name.trim()) {
            toast.warning('Contact person name is required');
            return;
        }

        const shouldBePrimary = Boolean(contactForm.is_primary) || contacts.length === 0;
        if (contactEditingKey === 'new') {
            const newItem = {
                _localKey: `cp_new_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                name: contactForm.name.trim(),
                designation: contactForm.designation.trim(),
                telephone_no: contactForm.telephone_no.trim(),
                mobile: contactForm.mobile.trim(),
                email: contactForm.email.trim(),
                is_primary: shouldBePrimary
            };
            setContacts((prev) => {
                const base = shouldBePrimary ? prev.map((c) => ({ ...c, is_primary: false })) : prev;
                return [...base, newItem];
            });
        } else {
            setContacts((prev) => {
                const updated = prev.map((c) => {
                    if (c._localKey !== contactEditingKey) {
                        return shouldBePrimary ? { ...c, is_primary: false } : c;
                    }
                    return {
                        ...c,
                        name: contactForm.name.trim(),
                        designation: contactForm.designation.trim(),
                        telephone_no: contactForm.telephone_no.trim(),
                        mobile: contactForm.mobile.trim(),
                        email: contactForm.email.trim(),
                        is_primary: shouldBePrimary
                    };
                });
                if (!updated.some((c) => c.is_primary) && updated.length > 0) {
                    updated[0] = { ...updated[0], is_primary: true };
                }
                return updated;
            });
        }
        setContactEditingKey(null);
    };

    const handleSetPrimaryContact = (localKey) => {
        setContacts((prev) => prev.map((c) => ({ ...c, is_primary: c._localKey === localKey })));
    };

    const handleDeleteContact = (localKey) => {
        setContacts((prev) => {
            const remaining = prev.filter((c) => c._localKey !== localKey);
            if (remaining.length > 0 && !remaining.some((c) => c.is_primary)) {
                remaining[0] = { ...remaining[0], is_primary: true };
            }
            return remaining;
        });
        if (contactEditingKey === localKey) {
            setContactEditingKey(null);
        }
    };

    // Interactions tab handlers (staged locally and persisted with the party)
    const handleSaveStagedInteraction = (e) => {
        e.preventDefault();
        if (!interactionForm.interaction_date) {
            toast.warning('Interaction date is required');
            return;
        }
        const stagedItem = {
            _localKey: `int_new_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            type: interactionForm.type || 'Call',
            interaction_date: interactionForm.interaction_date,
            follow_up_date: interactionForm.follow_up_date || null,
            remarks: interactionForm.remarks.trim(),
            interacted_by_name: 'You (Pending Save)'
        };
        setInteractions((prev) => [stagedItem, ...prev]);
        setInteractionForm(createEmptyInteractionForm());
        setIsLoggingInteraction(false);
    };

    const handleRemoveStagedInteraction = (localKey) => {
        setInteractions((prev) => prev.filter((item) => item._localKey !== localKey));
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (isSaving) return;

        if (!formData.name.trim()) {
            toast.warning('Please enter Company Name');
            return;
        }
        if (partyType === 'vendor' && !formData.category) {
            toast.warning('Please select a Category');
            return;
        }

        const primaryIndex = Math.max(0, contacts.findIndex((c) => c.is_primary));
        const syncedContacts = contacts.map((cp, idx) => ({
            ...(cp.id ? { id: cp.id } : {}),
            name: cp.name,
            designation: cp.designation || '',
            telephone_no: cp.telephone_no || '',
            mobile: cp.mobile || '',
            email: idx === primaryIndex && !cp.email && formData.email ? formData.email : (cp.email || ''),
            is_primary: idx === primaryIndex
        }));
        const primaryPoc = syncedContacts[primaryIndex] || {};
        const pendingInteractions = interactions
            .filter((item) => !item.id)
            .map((item) => ({
                type: item.type,
                interaction_date: item.interaction_date,
                follow_up_date: item.follow_up_date || null,
                remarks: item.remarks || null
            }));

        const dataPayload = {
            ...formData,
            email: formData.email || primaryPoc.email || '',
            ...(syncedContacts.length > 0
                ? {
                      contact_person: primaryPoc.name || '',
                      designation: primaryPoc.designation || '',
                      contact_no: primaryPoc.telephone_no || '',
                      telephone_no: primaryPoc.telephone_no || '',
                      mobile: primaryPoc.mobile || '',
                      contact_persons: syncedContacts
                  }
                : {}),
            ...(pendingInteractions.length > 0 ? { interactions: pendingInteractions } : {})
        };

        setIsSaving(true);
        try {
            const dupError = await checkRemoteDuplicateName(partyType, formData.name);
            if (dupError) {
                toast.error(dupError);
                return;
            }

            await onSaveBatch([{ partyType, data: dataPayload }]);
        } catch (err) {
            const errMsg = err?.response?.data?.message || err?.message || '';
            if (err?.response?.status === 409 || /already exists/i.test(errMsg)) {
                setNameError(errMsg);
            }
        } finally {
            setIsSaving(false);
        }
    };

    const inputClasses =
        'w-full bg-white dark:bg-[#161b22] border border-gray-200 dark:border-gh-border rounded-lg px-2.5 py-1.5 text-sm font-medium text-gray-900 dark:text-gray-100 placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 transition-colors';
    const labelClasses =
        'block text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1';

    const isVendor = partyType === 'vendor';
    const entityLabel = isVendor ? 'Vendor' : 'Client';
    const entityPlural = isVendor ? 'Vendors' : 'Clients';
    const pageTitle = isEdit ? (initialData?.name || `Edit ${entityLabel}`) : `Add New ${entityLabel}`;

    return (
        <div className="flex-1 min-h-0 h-full flex flex-col bg-gray-50/50 dark:bg-gh-bg text-gray-900 dark:text-gh-text overflow-hidden">
            {/* Breadcrumbs Bar (matches PartyFullDetailPage) */}
            <div className="flex items-center px-4 sm:px-6 py-2 border-b border-gray-200 dark:border-gh-border bg-gray-50/50 dark:bg-[#161b22]/30 text-xs text-gray-500 dark:text-gray-400 shrink-0 select-none">
                <button
                    type="button"
                    onClick={onBack}
                    className="text-blue-600 dark:text-blue-400 hover:underline font-medium cursor-pointer"
                >
                    Parties
                </button>
                <ChevronRight size={12} className="text-gray-400 dark:text-gray-600 mx-1.5 shrink-0" />
                <button
                    type="button"
                    onClick={onBack}
                    className="text-blue-600 dark:text-blue-400 hover:underline font-medium cursor-pointer"
                >
                    {entityPlural}
                </button>
                <ChevronRight size={12} className="text-gray-400 dark:text-gray-600 mx-1.5 shrink-0" />
                <span className="text-gray-900 dark:text-white font-semibold truncate">
                    {isEdit ? `Edit ${pageTitle}` : pageTitle}
                </span>
            </div>

            {/* Scrollable Body (matches PartyFullDetailPage) */}
            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-3.5 pb-10">
                {/* Open Header */}
                <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3 flex-1 min-w-0">
                            <button
                                type="button"
                                onClick={onBack}
                                className="p-1.5 rounded-lg text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100 hover:bg-gray-100 dark:hover:bg-gh-hover transition-colors cursor-pointer shrink-0"
                                title={`Back to ${entityPlural}`}
                            >
                                <ArrowLeft size={18} />
                            </button>

                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                                <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-gray-100 leading-tight truncate">
                                    {isEdit ? `Edit ${pageTitle}` : pageTitle}
                                </h1>

                                {isEdit ? (
                                    <>
                                        <span className="capitalize font-semibold text-xs px-2 py-0.5 rounded bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300 border border-blue-200/60 dark:border-blue-800/40">
                                            {entityLabel}
                                        </span>
                                        <span
                                            className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border ${
                                                initialData?.status === 'archived'
                                                    ? 'bg-amber-50 text-amber-700 border-amber-200/70 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/40'
                                                    : 'bg-emerald-50 text-emerald-700 border-emerald-200/60 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/40'
                                            }`}
                                        >
                                            {initialData?.status === 'archived' ? 'Archived' : 'Active'}
                                        </span>
                                    </>
                                ) : (
                                    <div className="inline-flex items-center bg-gray-100 dark:bg-gh-subtle p-0.5 rounded-lg border border-gray-200 dark:border-gh-border text-xs font-semibold shrink-0 ml-1">
                                        <button
                                            type="button"
                                            onClick={() => handleTopToggle('client')}
                                            disabled={!canWriteClients}
                                            className={`px-3 py-1 rounded-md transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                                partyType === 'client'
                                                    ? 'bg-white dark:bg-[#161b22] text-blue-600 dark:text-blue-400 shadow-xs font-bold'
                                                    : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
                                            }`}
                                        >
                                            Client
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => handleTopToggle('vendor')}
                                            disabled={!canWriteVendors}
                                            className={`px-3 py-1 rounded-md transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                                partyType === 'vendor'
                                                    ? 'bg-white dark:bg-[#161b22] text-blue-600 dark:text-blue-400 shadow-xs font-bold'
                                                    : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
                                            }`}
                                        >
                                            Vendor
                                        </button>
                                    </div>
                                )}

                                {isLoading && <Loader2 size={14} className="animate-spin text-blue-500" />}
                            </div>
                        </div>

                        {/* Top-Right Actions */}
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                                type="button"
                                onClick={onBack}
                                disabled={isSaving}
                                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-gray-100 hover:bg-gray-200 dark:bg-gh-subtle dark:hover:bg-gh-hover text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-gh-border transition-colors cursor-pointer disabled:opacity-50"
                            >
                                <X size={13} />
                                <span>Cancel</span>
                            </button>

                            <button
                                type="submit"
                                form="partyFullForm"
                                disabled={isSaving || isLoading}
                                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer shadow-xs disabled:opacity-50"
                            >
                                {isSaving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                                <span>
                                    {isSaving ? 'Saving...' : isEdit ? `Update ${entityLabel}` : `Add ${entityLabel}`}
                                </span>
                            </button>
                        </div>
                    </div>

                    {isLoading ? (
                        <div className="min-h-[12rem] flex items-center justify-center text-xs text-gray-400">
                            <Loader2 size={16} className="animate-spin text-blue-500 mr-2" />
                            <span>Loading {entityLabel.toLowerCase()} details...</span>
                        </div>
                    ) : (
                        <form id="partyFullForm" onSubmit={handleSubmit} className="space-y-3.5 pt-1">
                            {/* 01 Company Information */}
                            <PartySection
                                number="01"
                                title="Company Information"
                                gridClass={isVendor ? 'sm:grid-cols-2 lg:grid-cols-4' : 'md:grid-cols-3'}
                                compact
                            >
                                <div>
                                    <label className={labelClasses}>
                                        Company Name <span className="text-red-500">*</span>
                                    </label>
                                    <div className="relative">
                                        <input
                                            type="text"
                                            value={formData.name}
                                            onChange={(e) => updateField('name', e.target.value)}
                                            onBlur={(e) => {
                                                if (nameCheckTimerRef.current) {
                                                    clearTimeout(nameCheckTimerRef.current);
                                                }
                                                checkRemoteDuplicateName(partyType, e.target.value);
                                            }}
                                            placeholder="Enter company name"
                                            aria-invalid={Boolean(nameError)}
                                            className={`${inputClasses} ${isCheckingName ? 'pr-8' : ''} ${
                                                nameError
                                                    ? '!border-rose-500 dark:!border-rose-500 focus:!ring-rose-500/30 focus:!border-rose-500'
                                                    : ''
                                            }`}
                                            required
                                        />
                                        {isCheckingName && (
                                            <Loader2
                                                size={13}
                                                className="animate-spin text-gray-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
                                            />
                                        )}
                                    </div>
                                    {nameError && (
                                        <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                                            {nameError}
                                        </p>
                                    )}
                                </div>

                                {isVendor ? (
                                    <>
                                        <div className="relative">
                                            <label className={labelClasses}>
                                                Category <span className="text-red-500">*</span>
                                            </label>
                                            <div className="relative">
                                                <div
                                                    className={`${inputClasses} flex items-center justify-between cursor-pointer`}
                                                    onClick={() => setOpenCategoryMenu((prev) => !prev)}
                                                >
                                                    <span
                                                        className={
                                                            formData.category
                                                                ? 'text-gray-900 dark:text-gray-100 capitalize'
                                                                : 'text-gray-400'
                                                        }
                                                    >
                                                        {formData.category || 'Select category'}
                                                    </span>
                                                    <ChevronDown
                                                        size={14}
                                                        className={`text-gray-400 transition-transform duration-200 ${
                                                            openCategoryMenu ? 'rotate-180' : ''
                                                        }`}
                                                    />
                                                </div>

                                                {openCategoryMenu && (
                                                    <>
                                                        <div
                                                            className="fixed inset-0 z-[5500]"
                                                            onClick={() => setOpenCategoryMenu(false)}
                                                        />
                                                        <div className="absolute z-[6000] w-full mt-1 bg-white dark:bg-[#161b22] border border-gray-200 dark:border-white/10 rounded-lg shadow-xl overflow-hidden flex flex-col">
                                                            {categoryOptions.map((cat) => (
                                                                <div
                                                                    key={cat}
                                                                    className="px-4 py-2 hover:bg-blue-50 dark:hover:bg-white/5 cursor-pointer text-sm text-gray-700 dark:text-gray-300 capitalize"
                                                                    onClick={() => {
                                                                        updateField('category', cat);
                                                                        setOpenCategoryMenu(false);
                                                                    }}
                                                                >
                                                                    {cat}
                                                                </div>
                                                            ))}
                                                        </div>
                                                    </>
                                                )}
                                            </div>
                                        </div>

                                        <div>
                                            <label className={labelClasses}>GST Number</label>
                                            <input
                                                type="text"
                                                value={formData.gst_no}
                                                onChange={(e) => updateField('gst_no', e.target.value)}
                                                placeholder="Enter GST number"
                                                className={inputClasses}
                                            />
                                        </div>
                                    </>
                                ) : (
                                    <MetadataSearchSelect
                                        label="Sector"
                                        name="sector"
                                        value={formData.sector}
                                        options={combinedSectorOptions}
                                        placeholder="Select sector"
                                        createEndpoint="/admin/sectors"
                                        createField="sector_name"
                                        createLabel="Sectors"
                                        onChange={(val) => updateField('sector', val)}
                                        onManage={() =>
                                            setMetadataModal({
                                                isOpen: true,
                                                type: 'sectors',
                                                title: 'Manage Sectors'
                                            })
                                        }
                                        onRefreshMetadata={onRefreshMetadata}
                                        inputClasses={inputClasses}
                                    />
                                )}

                                <MetadataSearchSelect
                                    label="Nature of Job"
                                    name="job_nature"
                                    value={formData.job_nature}
                                    options={combinedJobOptions}
                                    placeholder="Select nature of job"
                                    createEndpoint="/admin/job-natures"
                                    createField="job_name"
                                    createLabel="Nature of Jobs"
                                    onChange={(val) => updateField('job_nature', val)}
                                    onManage={() =>
                                        setMetadataModal({
                                            isOpen: true,
                                            type: 'job_natures',
                                            title: 'Manage Nature of Jobs'
                                        })
                                    }
                                    onRefreshMetadata={onRefreshMetadata}
                                    inputClasses={inputClasses}
                                />
                            </PartySection>

                            {/* 02 Business Details */}
                            <PartySection
                                number="02"
                                title="Business Details"
                                gridClass="sm:grid-cols-2 lg:grid-cols-4"
                                compact
                            >
                                <div>
                                    <label className={labelClasses}>Email</label>
                                    <input
                                        type="email"
                                        value={formData.email}
                                        onChange={(e) => updateField('email', e.target.value)}
                                        placeholder="name@company.com"
                                        className={inputClasses}
                                    />
                                </div>
                                <div>
                                    <label className={labelClasses}>Website</label>
                                    <input
                                        type="text"
                                        value={formData.website}
                                        onChange={(e) => updateField('website', e.target.value)}
                                        placeholder="https://"
                                        className={inputClasses}
                                    />
                                </div>
                                <div>
                                    <label className={labelClasses}>Reference</label>
                                    <input
                                        type="text"
                                        value={formData.reference}
                                        onChange={(e) => updateField('reference', e.target.value)}
                                        placeholder="Enter reference"
                                        className={inputClasses}
                                    />
                                </div>
                                <div>
                                    <label className={labelClasses}>
                                        {isVendor ? 'Location / City' : 'Location'}
                                    </label>
                                    <input
                                        type="text"
                                        value={formData.location}
                                        onChange={(e) => updateField('location', e.target.value)}
                                        placeholder="e.g. Mumbai, Indore"
                                        className={inputClasses}
                                    />
                                </div>
                            </PartySection>

                            {/* 03 Address & Additional Information */}
                            <PartySection
                                number="03"
                                title="Address & Additional Information"
                                gridClass="md:grid-cols-2"
                                compact
                            >
                                <div>
                                    <label className={labelClasses}>
                                        {isVendor ? 'Full Address' : 'Address'}
                                    </label>
                                    <textarea
                                        rows={2}
                                        value={formData.address}
                                        onChange={(e) => updateField('address', e.target.value)}
                                        placeholder="Enter complete address"
                                        className={`${inputClasses} resize-none`}
                                    />
                                </div>
                                <div>
                                    <label className={labelClasses}>Remarks</label>
                                    <textarea
                                        rows={2}
                                        value={formData.remarks}
                                        onChange={(e) => updateField('remarks', e.target.value)}
                                        placeholder="Additional information..."
                                        className={`${inputClasses} resize-none`}
                                    />
                                </div>
                            </PartySection>
                        </form>
                    )}
                </div>

                {/* Bottom Tabs & Actions (matches PartyFullDetailPage) */}
                <div className="border-b border-gray-200 dark:border-gh-border flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-6 overflow-x-auto">
                        {[
                            { id: 'contacts', label: `Contact Persons (${contacts.length})`, icon: Users },
                            {
                                id: 'interactions',
                                label: `Interactions ${interactionsLoading ? '' : `(${interactions.length})`}`,
                                icon: MessageSquare
                            },
                            { id: 'audit', label: 'Audit Logs', icon: History }
                        ].map(({ id, label, icon: Icon }) => {
                            const isActive = activeTab === id;
                            return (
                                <button
                                    key={id}
                                    type="button"
                                    onClick={() => setActiveTab(id)}
                                    className={`pb-2.5 px-1 text-xs font-semibold border-b-2 flex items-center gap-2 transition-colors cursor-pointer shrink-0 ${
                                        isActive
                                            ? 'border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400 font-bold'
                                            : 'border-transparent text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'
                                    }`}
                                >
                                    <Icon size={15} />
                                    <span>{label}</span>
                                </button>
                            );
                        })}
                    </div>

                    {activeTab === 'contacts' && (
                        <div className="pb-1.5 flex items-center gap-2 shrink-0">
                            <button
                                type="button"
                                onClick={startAddContact}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white transition cursor-pointer shadow-xs"
                            >
                                <Plus size={13} />
                                <span>Add Contact Person</span>
                            </button>
                        </div>
                    )}

                    {activeTab === 'interactions' && (
                        <div className="pb-1.5 flex flex-wrap items-center gap-2 shrink-0">
                            <button
                                type="button"
                                onClick={() => setIsLoggingInteraction((prev) => !prev)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white transition cursor-pointer shadow-xs"
                            >
                                <Plus size={13} />
                                <span>Log Interaction</span>
                            </button>
                        </div>
                    )}
                </div>

                {/* Tab Content */}
                <div className="pt-1">
                    {/* TAB 1: CONTACT PERSONS */}
                    {activeTab === 'contacts' && (
                        <div className="space-y-3">
                            {contactEditingKey !== null && (
                                <form
                                    onSubmit={handleSaveContact}
                                    className="p-4 rounded-lg border border-blue-200 dark:border-blue-500/20 bg-blue-50/40 dark:bg-blue-500/[0.04] space-y-3 text-xs"
                                >
                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                                        <input
                                            type="text"
                                            placeholder="Contact Name *"
                                            value={contactForm.name}
                                            onChange={(e) => setContactForm((p) => ({ ...p, name: e.target.value }))}
                                            className="px-3 py-2 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#0d1117] text-xs"
                                            required
                                        />
                                        <input
                                            type="text"
                                            placeholder="Designation"
                                            value={contactForm.designation}
                                            onChange={(e) => setContactForm((p) => ({ ...p, designation: e.target.value }))}
                                            className="px-3 py-2 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#0d1117] text-xs"
                                        />
                                        <input
                                            type="text"
                                            placeholder="Phone Number"
                                            value={contactForm.telephone_no}
                                            onChange={(e) => setContactForm((p) => ({ ...p, telephone_no: e.target.value }))}
                                            className="px-3 py-2 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#0d1117] text-xs"
                                        />
                                        <input
                                            type="email"
                                            placeholder="Email Address"
                                            value={contactForm.email}
                                            onChange={(e) => setContactForm((p) => ({ ...p, email: e.target.value }))}
                                            className="px-3 py-2 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#0d1117] text-xs"
                                        />
                                    </div>
                                    <div className="flex items-center justify-between">
                                        <label className="inline-flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300 cursor-pointer">
                                            <input
                                                type="checkbox"
                                                checked={contactForm.is_primary}
                                                onChange={(e) => setContactForm((p) => ({ ...p, is_primary: e.target.checked }))}
                                            />
                                            Set as Primary Contact
                                        </label>
                                        <div className="flex items-center gap-2">
                                            <button
                                                type="button"
                                                onClick={() => setContactEditingKey(null)}
                                                className="px-3 py-1.5 rounded-lg text-xs text-gray-500 hover:bg-gray-100 dark:hover:bg-white/5 cursor-pointer"
                                            >
                                                Cancel
                                            </button>
                                            <button
                                                type="submit"
                                                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
                                            >
                                                Save Contact
                                            </button>
                                        </div>
                                    </div>
                                </form>
                            )}

                            <PartyTable
                                columns={[
                                    { label: 'S.No.', headerClassName: 'w-14 text-center' },
                                    { label: 'Name' },
                                    { label: 'Designation' },
                                    { label: 'Phone' },
                                    { label: 'Email' },
                                    { label: 'Actions', headerClassName: 'w-28 text-center' }
                                ]}
                                isEmpty={contacts.length === 0}
                                emptyText="No contact persons recorded."
                            >
                                {contacts.map((cp, idx) => {
                                    const cpPhone = cp.telephone_no || cp.mobile;
                                    return (
                                        <tr
                                            key={cp._localKey || cp.id || idx}
                                            className="hover:bg-gray-50/80 dark:hover:bg-white/[0.02] transition-colors"
                                        >
                                            <td className="px-3 py-2.5 text-center tabular-nums text-gray-400 dark:text-gray-500 font-medium">
                                                {idx + 1}
                                            </td>
                                            <td className="px-3 py-2.5 font-semibold text-gray-900 dark:text-white">
                                                <div className="flex items-center gap-2 flex-wrap">
                                                    <span>{cp.name}</span>
                                                    {Boolean(cp.is_primary) && (
                                                        <span className="px-1.5 py-0.5 rounded border text-[9px] font-bold uppercase bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-500/20">
                                                            Primary
                                                        </span>
                                                    )}
                                                </div>
                                            </td>
                                            <td className="px-3 py-2.5 text-gray-700 dark:text-gray-300">
                                                {cp.designation || <span className="text-gray-400">—</span>}
                                            </td>
                                            <td className="px-3 py-2.5 whitespace-nowrap">
                                                {cpPhone ? (
                                                    <a href={`tel:${cpPhone}`} className="text-blue-600 dark:text-blue-400 hover:underline">
                                                        {cpPhone}
                                                    </a>
                                                ) : (
                                                    <span className="text-gray-400">—</span>
                                                )}
                                            </td>
                                            <td className="px-3 py-2.5">
                                                {cp.email ? (
                                                    <a href={`mailto:${cp.email}`} className="text-blue-600 dark:text-blue-400 hover:underline break-all">
                                                        {cp.email}
                                                    </a>
                                                ) : (
                                                    <span className="text-gray-400">—</span>
                                                )}
                                            </td>
                                            <td className="px-3 py-2.5 text-center">
                                                <div className="inline-flex items-center justify-center gap-1">
                                                    {!cp.is_primary && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleSetPrimaryContact(cp._localKey)}
                                                            title="Set as Primary Contact"
                                                            className="p-1.5 rounded-md text-gray-400 hover:text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-500/10 cursor-pointer"
                                                        >
                                                            <Star size={13} />
                                                        </button>
                                                    )}
                                                    <button
                                                        type="button"
                                                        onClick={() => startEditContact(cp)}
                                                        title="Edit contact"
                                                        className="p-1.5 rounded-md text-gray-400 hover:text-blue-500 hover:bg-blue-50 dark:hover:bg-blue-500/10 cursor-pointer"
                                                    >
                                                        <Pencil size={13} />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDeleteContact(cp._localKey)}
                                                        title="Delete contact"
                                                        className="p-1.5 rounded-md text-gray-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                                                    >
                                                        <Trash2 size={13} />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </PartyTable>
                        </div>
                    )}

                    {/* TAB 2: INTERACTIONS */}
                    {activeTab === 'interactions' && (
                        <div className="space-y-3">
                            {isLoggingInteraction && (
                                <form
                                    onSubmit={handleSaveStagedInteraction}
                                    className="p-4 rounded-lg border border-blue-200 dark:border-blue-500/20 bg-blue-50/40 dark:bg-blue-500/[0.04] space-y-3 text-xs"
                                >
                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                                        <div>
                                            <label className="block text-[10px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-1">
                                                Type
                                            </label>
                                            <select
                                                value={interactionForm.type}
                                                onChange={(e) => setInteractionForm((p) => ({ ...p, type: e.target.value }))}
                                                className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#0d1117] text-xs"
                                            >
                                                {INTERACTION_TYPES.map((t) => (
                                                    <option key={t} value={t}>
                                                        {t}
                                                    </option>
                                                ))}
                                            </select>
                                        </div>
                                        <div>
                                            <label className="block text-[10px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-1">
                                                Date *
                                            </label>
                                            <input
                                                type="date"
                                                value={interactionForm.interaction_date}
                                                onChange={(e) =>
                                                    setInteractionForm((p) => ({ ...p, interaction_date: e.target.value }))
                                                }
                                                className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#0d1117] text-xs"
                                                required
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-[10px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-1">
                                                Follow-up Date
                                            </label>
                                            <input
                                                type="date"
                                                value={interactionForm.follow_up_date}
                                                onChange={(e) =>
                                                    setInteractionForm((p) => ({ ...p, follow_up_date: e.target.value }))
                                                }
                                                className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#0d1117] text-xs"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-[10px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-1">
                                                Remarks
                                            </label>
                                            <input
                                                type="text"
                                                placeholder="Enter discussion notes..."
                                                value={interactionForm.remarks}
                                                onChange={(e) =>
                                                    setInteractionForm((p) => ({ ...p, remarks: e.target.value }))
                                                }
                                                className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#0d1117] text-xs"
                                            />
                                        </div>
                                    </div>
                                    <div className="flex items-center justify-end gap-2">
                                        <button
                                            type="button"
                                            onClick={() => setIsLoggingInteraction(false)}
                                            className="px-3 py-1.5 rounded-lg text-xs text-gray-500 hover:bg-gray-100 dark:hover:bg-white/5 cursor-pointer"
                                        >
                                            Cancel
                                        </button>
                                        <button
                                            type="submit"
                                            className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
                                        >
                                            Save Interaction
                                        </button>
                                    </div>
                                </form>
                            )}

                            <PartyTable
                                columns={[
                                    { label: 'S.No.', headerClassName: 'w-14 text-center' },
                                    { label: 'Type', headerClassName: 'w-28' },
                                    { label: 'Date', headerClassName: 'w-32' },
                                    { label: 'Remarks' },
                                    { label: 'Follow-up', headerClassName: 'w-32' },
                                    { label: 'By', headerClassName: 'w-36' },
                                    ...(interactions.some((i) => !i.id)
                                        ? [{ label: 'Actions', headerClassName: 'w-20 text-center' }]
                                        : [])
                                ]}
                                isLoading={interactionsLoading}
                                loadingText="Loading interactions..."
                                isEmpty={interactions.length === 0}
                                emptyText="No interactions logged yet."
                            >
                                {interactions.map((item, idx) => (
                                    <tr
                                        key={item.id || item._localKey || idx}
                                        className="hover:bg-gray-50/80 dark:hover:bg-white/[0.02] transition-colors"
                                    >
                                        <td className="px-3 py-2.5 text-center tabular-nums text-gray-400 dark:text-gray-500 font-medium">
                                            {idx + 1}
                                        </td>
                                        <td className="px-3 py-2.5 font-semibold text-blue-700 dark:text-blue-400 whitespace-nowrap">
                                            {item.type}
                                        </td>
                                        <td className="px-3 py-2.5 text-gray-700 dark:text-gray-300 tabular-nums whitespace-nowrap">
                                            {formatDateShort(item.interaction_date) || '—'}
                                        </td>
                                        <td className="px-3 py-2.5 text-gray-700 dark:text-gray-300 whitespace-pre-wrap break-words">
                                            {item.remarks || <span className="text-gray-400 italic">No remarks</span>}
                                        </td>
                                        <td className="px-3 py-2.5 tabular-nums whitespace-nowrap">
                                            {item.follow_up_date ? (
                                                <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400">
                                                    {formatDateShort(item.follow_up_date)}
                                                </span>
                                            ) : (
                                                <span className="text-gray-400">—</span>
                                            )}
                                        </td>
                                        <td className="px-3 py-2.5 text-gray-500 dark:text-gray-400 whitespace-nowrap">
                                            {item.interacted_by_name || 'System'}
                                        </td>
                                        {interactions.some((i) => !i.id) && (
                                            <td className="px-3 py-2.5 text-center">
                                                {!item.id ? (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleRemoveStagedInteraction(item._localKey)}
                                                        title="Remove staged interaction"
                                                        className="p-1.5 rounded-md text-gray-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                                                    >
                                                        <Trash2 size={13} />
                                                    </button>
                                                ) : (
                                                    <span className="text-gray-300 dark:text-gray-700">—</span>
                                                )}
                                            </td>
                                        )}
                                    </tr>
                                ))}
                            </PartyTable>
                        </div>
                    )}

                    {/* TAB 3: AUDIT LOGS */}
                    {activeTab === 'audit' && <PartyChangeLogSection partyId={initialData?.id} variant="full" />}
                </div>
            </div>

            {metadataModal.isOpen && (
                <ManageMetadataModal
                    isOpen={metadataModal.isOpen}
                    onClose={() => {
                        setMetadataModal((prev) => ({ ...prev, isOpen: false }));
                        onRefreshMetadata?.();
                    }}
                    type={metadataModal.type}
                    title={metadataModal.title}
                    onUpdate={() => onRefreshMetadata?.()}
                />
            )}
        </div>
    );
}
