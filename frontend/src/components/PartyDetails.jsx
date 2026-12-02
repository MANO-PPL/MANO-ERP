import React, { useState, useEffect, useMemo } from 'react';
import { X, Copy, Plus, Phone, Mail, Globe, Clock, Check, Edit3, User, Trash2, Archive, RotateCcw, ChevronDown, Star, Pencil } from 'lucide-react';
import api from '../services/api';
import { toast } from 'react-toastify';
import CustomDatePicker from './CustomDatePicker';
import CustomSelect from './CustomSelect';
import ConfirmModal from './ConfirmModal';
import PartyChangeLogSection from './PartyChangeLogSection';

const EMPTY_CONTACT_FORM = {
    name: '',
    designation: '',
    telephone_no: '',
    mobile: '',
    email: '',
    is_primary: false
};

const INTERACTION_TYPES = ['All', 'Call', 'WhatsApp', 'Email', 'Site Visit', 'Meeting'];
const typeOptions = INTERACTION_TYPES.slice(1).map(t => ({ label: t, value: t }));

const PartyDetails = ({
    isOpen,
    onClose,
    party,
    partyType = 'client',
    onUpdate,
    onEdit,
    onArchive,
    onRestore,
    onDelete,
    canWrite = true
}) => {
    const isVendor = partyType === 'vendor';
    const entityLabel = isVendor ? 'Vendor' : 'Client';

    const [copiedAll, setCopiedAll] = useState(false);
    const [copiedField, setCopiedField] = useState(null);
    const [isLogging, setIsLogging] = useState(false);
    const [activeTab, setActiveTab] = useState('All');
    const [localInteractions, setLocalInteractions] = useState([]);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [expandedId, setExpandedId] = useState(null);
    const [form, setForm] = useState({
        type: 'Call',
        interaction_date: new Date().toISOString().split('T')[0],
        follow_up_date: '',
        remarks: ''
    });
    const [deleteModal, setDeleteModal] = useState({
        isOpen: false,
        interactionId: null,
        interactionType: '',
        isLoading: false
    });
    const [contacts, setContacts] = useState([]);
    const [selectedContactId, setSelectedContactId] = useState(null);
    const [contactDropdownOpen, setContactDropdownOpen] = useState(false);
    const [contactEditingId, setContactEditingId] = useState(null);
    const [contactForm, setContactForm] = useState(EMPTY_CONTACT_FORM);
    const [contactSaving, setContactSaving] = useState(false);

    const isTempParty = !party?.id || String(party.id).startsWith('temp_') || isNaN(Number(party.id));

    useEffect(() => {
        setLocalInteractions(party?.interactions || []);
        const list = Array.isArray(party?.contact_persons) ? party.contact_persons : [];
        setContacts(list);
        const primary = list.find((c) => c.is_primary) || list[0];
        setSelectedContactId(primary?.id || null);
        setContactDropdownOpen(false);
        setContactEditingId(null);
    }, [party]);

    const filteredHistory = useMemo(() => {
        if (activeTab === 'All') return localInteractions;
        return localInteractions.filter(i => i.type?.toLowerCase() === activeTab.toLowerCase());
    }, [localInteractions, activeTab]);

    const typeCounts = useMemo(() => {
        const counts = { All: localInteractions.length };
        INTERACTION_TYPES.slice(1).forEach(type => {
            counts[type] = localInteractions.filter(i => i.type?.toLowerCase() === type.toLowerCase()).length;
        });
        return counts;
    }, [localInteractions]);

    if (!isOpen || !party) return null;

    const phoneValue = party.contact_no || party.telephone_no || party.mobile;

    const handleCopy = (text, label) => {
        if (!text || text === '-' || text === 'NA') return;
        navigator.clipboard.writeText(text);
        setCopiedField(label);
        setTimeout(() => setCopiedField(null), 2000);
        toast.info(`${label} copied!`);
    };

    const handleCopyAll = () => {
        const lines = [
            `${entityLabel}: ${party.name || ''}`,
            party.category && `Category: ${party.category}`,
            !isVendor && (party.sector_name || party.sector) && `Sector: ${party.sector_name || party.sector}`,
            isVendor && party.gst_no && `GST No: ${party.gst_no}`,
            party.responsibility && `Responsibility: ${party.responsibility}`,
            (party.job_name || party.job_nature) && `Job: ${party.job_name || party.job_nature}`,
            party.location && `Location: ${party.location}`,
            party.contact_person && `Contact: ${party.contact_person}${party.designation ? ` (${party.designation})` : ''}`,
            phoneValue && `Phone: ${phoneValue}`,
            party.email && `Email: ${party.email}`,
            party.website && `Website: ${party.website}`,
            party.address && `Address: ${party.address}`,
            party.remarks && `Remarks: ${party.remarks}`
        ].filter(Boolean).join('\n');

        navigator.clipboard.writeText(lines);
        setCopiedAll(true);
        setTimeout(() => setCopiedAll(false), 2000);
        toast.info(`${entityLabel} details copied!`);
    };

    const handleInteractionSubmit = async (e) => {
        e.preventDefault();
        if (isTempParty) {
            toast.warning(`Please save this ${entityLabel.toLowerCase()} before logging interactions.`);
            return;
        }
        setIsSubmitting(true);
        try {
            const res = await api.post(`/parties/${party.id}/interactions`, form);
            if (res.data.success) {
                toast.success('Interaction logged!');
                setLocalInteractions(prev => [{ ...form, id: res.data.id, interacted_by_name: 'You' }, ...prev]);
                setIsLogging(false);
                setForm({ type: 'Call', interaction_date: new Date().toISOString().split('T')[0], follow_up_date: '', remarks: '' });
                if (onUpdate) onUpdate();
            }
        } catch (error) {
            console.error('Error logging interaction:', error);
            toast.error(error.response?.data?.message || 'Failed to log interaction');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleDeleteInteractionClick = (e, item) => {
        e.stopPropagation();
        setDeleteModal({
            isOpen: true,
            interactionId: item.id,
            interactionType: item.type || 'Interaction',
            isLoading: false
        });
    };

    const handleConfirmDeleteInteraction = async () => {
        if (!deleteModal.interactionId) return;
        setDeleteModal(prev => ({ ...prev, isLoading: true }));
        try {
            await api.delete(`/parties/${party.id}/interactions/${deleteModal.interactionId}`);
            toast.success('Interaction deleted successfully');
            setLocalInteractions(prev => prev.filter(item => item.id !== deleteModal.interactionId));
            setDeleteModal({ isOpen: false, interactionId: null, interactionType: '', isLoading: false });
            if (onUpdate) onUpdate();
        } catch (error) {
            console.error('Error deleting interaction:', error);
            toast.error(error.response?.data?.message || 'Failed to delete interaction');
            setDeleteModal(prev => ({ ...prev, isLoading: false }));
        }
    };

    const getFollowUpStatus = (dateStr) => {
        if (!dateStr) return null;
        const target = new Date(dateStr);
        if (isNaN(target.getTime())) return null;

        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const targetDate = new Date(target);
        targetDate.setHours(0, 0, 0, 0);

        const diffDays = Math.round((targetDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

        if (diffDays < 0) {
            return {
                type: 'passed',
                color: 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-400 border-rose-200/60 dark:border-rose-500/20',
                label: 'Passed'
            };
        }
        if (diffDays <= 3) {
            return {
                type: 'urgent',
                color: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400 border-amber-200/60 dark:border-amber-500/20',
                label: diffDays === 0 ? 'Today' : `${diffDays}d left`
            };
        }
        return {
            type: 'upcoming',
            color: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400 border-emerald-200/60 dark:border-emerald-500/20',
            label: 'Upcoming'
        };
    };

    const companyFields = [
        isVendor
            ? { label: 'GST No', value: party.gst_no }
            : { label: 'Sector', value: party.sector_name || party.sector },
        { label: 'Created By', value: party.created_by_name || party.responsibility },
        { label: 'Nature of Job', value: party.job_name || party.job_nature },
        { label: 'Location', value: party.location },
        { label: 'Created At', value: party.created_at ? new Date(party.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : null }
    ];

    const activeContact = contacts.find((c) => c.id === selectedContactId) || contacts.find((c) => c.is_primary) || contacts[0] || null;
    const displayContactName = activeContact ? activeContact.name : party.contact_person;
    const displayDesignation = activeContact ? activeContact.designation : party.designation;
    const displayPhone = activeContact ? (activeContact.telephone_no || activeContact.mobile) : phoneValue;
    const displayEmail = activeContact ? activeContact.email : party.email;

    const reloadContacts = async (preferId = null) => {
        const res = await api.get(`/parties/${party.id}/contacts`);
        const next = res.data?.contacts || [];
        setContacts(next);
        if (preferId && next.some((c) => c.id === preferId)) {
            setSelectedContactId(preferId);
        } else {
            const primary = next.find((c) => c.is_primary) || next[0];
            setSelectedContactId(primary?.id || null);
        }
        onUpdate?.();
    };

    const startAddContact = () => {
        setContactDropdownOpen(false);
        setContactEditingId('new');
        setContactForm({ ...EMPTY_CONTACT_FORM, is_primary: contacts.length === 0 });
    };

    const startEditContact = (cp) => {
        setContactDropdownOpen(false);
        setContactEditingId(cp.id);
        setContactForm({
            name: cp.name || '',
            designation: cp.designation || '',
            telephone_no: cp.telephone_no || '',
            mobile: cp.mobile || '',
            email: cp.email || '',
            is_primary: Boolean(cp.is_primary)
        });
    };

    const handleSaveContact = async (e) => {
        e.preventDefault();
        if (!contactForm.name.trim()) {
            toast.warning('Contact person name is required');
            return;
        }
        setContactSaving(true);
        try {
            let savedId = contactEditingId;
            if (contactEditingId === 'new') {
                const res = await api.post(`/parties/${party.id}/contacts`, contactForm);
                savedId = res.data?.contact?.id || null;
                toast.success('Contact person added');
            } else {
                await api.patch(`/parties/${party.id}/contacts/${contactEditingId}`, contactForm);
                toast.success('Contact person updated');
            }
            setContactEditingId(null);
            await reloadContacts(savedId);
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to save contact person');
        } finally {
            setContactSaving(false);
        }
    };

    const handleSetPrimaryContact = async (personId) => {
        setContactSaving(true);
        try {
            await api.patch(`/parties/${party.id}/contacts/${personId}/primary`);
            toast.success('Primary contact updated');
            await reloadContacts(personId);
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to set primary contact');
        } finally {
            setContactSaving(false);
        }
    };

    const handleDeleteContact = async (personId) => {
        setContactSaving(true);
        try {
            await api.delete(`/parties/${party.id}/contacts/${personId}`);
            toast.success('Contact person removed');
            await reloadContacts();
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to remove contact person');
        } finally {
            setContactSaving(false);
        }
    };

    const contactItems = [
        {
            label: 'Contact Person',
            value: displayContactName,
            displayValue: displayContactName,
            subText: displayDesignation,
            Icon: User
        },
        {
            label: 'Phone',
            value: displayPhone,
            displayValue: displayPhone,
            href: `tel:${displayPhone}`,
            Icon: Phone
        },
        {
            label: 'Email',
            value: displayEmail,
            displayValue: displayEmail,
            href: `mailto:${displayEmail}`,
            Icon: Mail
        },
        {
            label: 'Website',
            value: party.website,
            displayValue: party.website,
            href: party.website?.startsWith('http') ? party.website : `https://${party.website}`,
            Icon: Globe,
            target: '_blank'
        }
    ];

    return (
        <div className="fixed inset-0 z-[5000] flex justify-end anim-fade-in text-left">
            <div className="absolute inset-0 bg-black/60 backdrop-blur-xs cursor-pointer" onClick={onClose} />

            <div className="relative w-full max-w-3xl bg-white dark:bg-[#0d1117] shadow-2xl border-l border-gray-200/80 dark:border-white/10 flex flex-col h-full anim-slide-left z-10">
                {/* 1. Header */}
                <div className="px-6 py-4 border-b border-gray-200/80 dark:border-white/10 flex items-center justify-between shrink-0">
                    <div className="min-w-0 pr-3">
                        <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-bold text-blue-600 dark:text-blue-400 uppercase tracking-widest bg-blue-50 dark:bg-blue-500/10 px-2 py-0.5 rounded">
                                {party.category || entityLabel.toUpperCase()}
                            </span>
                            {party.status === 'archived' && (
                                <span className="text-[10px] font-bold text-amber-700 dark:text-amber-400 uppercase tracking-widest bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20 px-2 py-0.5 rounded">
                                    ARCHIVED
                                </span>
                            )}
                        </div>
                        <h2 className="text-base sm:text-lg font-bold text-gray-900 dark:text-white truncate mt-1">
                            {party.name}
                        </h2>
                    </div>
                    <button onClick={onClose} className="p-1.5 text-gray-400 hover:text-gray-700 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/5 rounded-lg cursor-pointer">
                        <X size={18} />
                    </button>
                </div>

                {/* Body */}
                <div className="p-6 overflow-y-auto custom-scrollbar flex-1 space-y-6">
                    {/* 2. Company Information */}
                    <div>
                        <h3 className="text-[11px] font-bold uppercase tracking-wider text-gray-400 dark:text-gray-500 mb-3">
                            Company Information
                        </h3>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                            {companyFields.map(({ label, value }) => (
                                <div key={label}>
                                    <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-0.5">{label}</p>
                                    <p className="text-xs sm:text-sm font-medium text-gray-800 dark:text-gray-200 break-words">{value || 'Not specified'}</p>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* 3. Contact Information (2x2 Grid + POC Dropdown) */}
                    <div>
                        <div className="flex items-center justify-between gap-2 mb-2.5">
                            <div className="flex items-center gap-1.5">
                                <h3 className="text-[11px] font-bold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                                    Contact Information
                                </h3>
                                {Boolean(activeContact?.is_primary) && (
                                    <span className="px-1.5 py-0.5 rounded border text-[9px] font-bold uppercase bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-500/20">
                                        Primary
                                    </span>
                                )}
                            </div>
                            {!isTempParty && (
                                <div className="flex items-center gap-1">
                                    <div className="relative">
                                        <button
                                            type="button"
                                            onClick={() => setContactDropdownOpen((prev) => !prev)}
                                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/[0.03] hover:bg-gray-100 dark:hover:bg-white/[0.06] text-[11px] font-medium text-gray-700 dark:text-gray-200 cursor-pointer"
                                        >
                                            <span className="max-w-[140px] truncate">
                                                {activeContact ? activeContact.name : (canWrite ? 'Add / Select Contact' : 'No Contacts')}
                                            </span>
                                            {contacts.length > 1 && (
                                                <span className="text-[10px] text-gray-400">({contacts.length})</span>
                                            )}
                                            <ChevronDown size={12} className="text-gray-400 shrink-0" />
                                        </button>

                                        {contactDropdownOpen && (
                                            <>
                                                <div className="fixed inset-0 z-10" onClick={() => setContactDropdownOpen(false)} />
                                                <div className="absolute right-0 mt-1 w-64 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#161b22] shadow-xl z-20 overflow-hidden">
                                                    <div className="max-h-52 overflow-y-auto divide-y divide-gray-100 dark:divide-white/5">
                                                        {contacts.length > 0 ? (
                                                            contacts.map((cp) => (
                                                                <button
                                                                    key={cp.id}
                                                                    type="button"
                                                                    onClick={() => {
                                                                        setSelectedContactId(cp.id);
                                                                        setContactDropdownOpen(false);
                                                                    }}
                                                                    className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-xs hover:bg-blue-50 dark:hover:bg-white/5 cursor-pointer ${
                                                                        activeContact?.id === cp.id ? 'bg-blue-50/70 dark:bg-blue-500/10' : ''
                                                                    }`}
                                                                >
                                                                    <div className="min-w-0">
                                                                        <div className="font-semibold text-gray-800 dark:text-gray-100 truncate">
                                                                            {cp.name}
                                                                        </div>
                                                                        {(cp.designation || cp.telephone_no || cp.mobile) && (
                                                                            <div className="text-[10px] text-gray-500 dark:text-gray-400 truncate">
                                                                                {[cp.designation, cp.telephone_no || cp.mobile].filter(Boolean).join(' · ')}
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                    {Boolean(cp.is_primary) && (
                                                                        <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-500/20 shrink-0">
                                                                            Primary
                                                                        </span>
                                                                    )}
                                                                </button>
                                                            ))
                                                        ) : (
                                                            <div className="px-3 py-2 text-[11px] text-gray-400">
                                                                No contact persons added yet.
                                                            </div>
                                                        )}
                                                    </div>
                                                    {canWrite && (
                                                        <button
                                                            type="button"
                                                            onClick={startAddContact}
                                                            className="w-full px-3 py-2 text-left text-xs font-semibold text-blue-600 dark:text-blue-400 border-t border-gray-100 dark:border-white/10 hover:bg-blue-50 dark:hover:bg-blue-500/10 flex items-center gap-1.5 cursor-pointer"
                                                        >
                                                            <Plus size={12} /> Add New Contact
                                                        </button>
                                                    )}
                                                </div>
                                            </>
                                        )}
                                    </div>

                                    {canWrite && activeContact && (
                                        <>
                                            {!activeContact.is_primary && (
                                                <button
                                                    type="button"
                                                    disabled={contactSaving}
                                                    onClick={() => handleSetPrimaryContact(activeContact.id)}
                                                    title="Set as Primary Contact"
                                                    className="p-1.5 rounded text-gray-400 hover:text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-500/10 cursor-pointer"
                                                >
                                                    <Star size={12} />
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                disabled={contactSaving}
                                                onClick={() => startEditContact(activeContact)}
                                                title="Edit selected contact"
                                                className="p-1.5 rounded text-gray-400 hover:text-blue-500 hover:bg-blue-50 dark:hover:bg-blue-500/10 cursor-pointer"
                                            >
                                                <Pencil size={12} />
                                            </button>
                                            <button
                                                type="button"
                                                disabled={contactSaving}
                                                onClick={() => handleDeleteContact(activeContact.id)}
                                                title="Remove selected contact"
                                                className="p-1.5 rounded text-gray-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                                            >
                                                <Trash2 size={12} />
                                            </button>
                                        </>
                                    )}
                                </div>
                            )}
                        </div>

                        {contactEditingId !== null && (
                            <form onSubmit={handleSaveContact} className="mb-2.5 p-2.5 rounded-lg border border-blue-200 dark:border-blue-500/20 bg-blue-50/30 dark:bg-blue-500/[0.04] space-y-2 text-xs">
                                <div className="grid grid-cols-2 gap-2">
                                    <input
                                        type="text"
                                        placeholder="Name *"
                                        value={contactForm.name}
                                        onChange={(e) => setContactForm((p) => ({ ...p, name: e.target.value }))}
                                        className="px-2 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-[#0d1117] text-xs"
                                        required
                                    />
                                    <input
                                        type="text"
                                        placeholder="Designation"
                                        value={contactForm.designation}
                                        onChange={(e) => setContactForm((p) => ({ ...p, designation: e.target.value }))}
                                        className="px-2 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-[#0d1117] text-xs"
                                    />
                                    <input
                                        type="text"
                                        placeholder="Phone / Telephone"
                                        value={contactForm.telephone_no}
                                        onChange={(e) => setContactForm((p) => ({ ...p, telephone_no: e.target.value }))}
                                        className="px-2 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-[#0d1117] text-xs"
                                    />
                                    <input
                                        type="email"
                                        placeholder="Email"
                                        value={contactForm.email}
                                        onChange={(e) => setContactForm((p) => ({ ...p, email: e.target.value }))}
                                        className="px-2 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-[#0d1117] text-xs"
                                    />
                                </div>
                                <div className="flex items-center justify-between">
                                    <label className="inline-flex items-center gap-1.5 text-[11px] text-gray-600 dark:text-gray-300 cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={contactForm.is_primary}
                                            onChange={(e) => setContactForm((p) => ({ ...p, is_primary: e.target.checked }))}
                                        />
                                        Set as Primary Contact
                                    </label>
                                    <div className="flex items-center gap-1.5">
                                        <button
                                            type="button"
                                            onClick={() => setContactEditingId(null)}
                                            className="px-2 py-1 rounded text-[11px] text-gray-500 hover:bg-gray-100 dark:hover:bg-white/5 cursor-pointer"
                                        >
                                            Cancel
                                        </button>
                                        <button
                                            type="submit"
                                            disabled={contactSaving}
                                            className="px-2.5 py-1 rounded text-[11px] font-semibold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                                        >
                                            {contactSaving ? 'Saving...' : 'Save'}
                                        </button>
                                    </div>
                                </div>
                            </form>
                        )}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            {contactItems.map(({ label, value, displayValue, subText, href, Icon, target }) => {
                                const isValid = Boolean(value && value !== '-' && value !== 'NA');
                                return (
                                    <div
                                        key={label}
                                        className="p-2.5 rounded-lg bg-gray-50/70 dark:bg-white/[0.02] border border-gray-100/80 dark:border-white/5 flex flex-col justify-between min-h-[58px]"
                                    >
                                        <div className="flex items-center justify-between mb-1">
                                            <div className="flex items-center gap-1.5 text-gray-400">
                                                <Icon size={12} className="text-blue-500 shrink-0" />
                                                <span className="text-[10px] font-semibold uppercase tracking-wider">
                                                    {label}
                                                </span>
                                            </div>
                                            {isValid && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleCopy(value, label)}
                                                    title={`Copy ${label}`}
                                                    className="p-1 -mr-1 -mt-1 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 cursor-pointer rounded transition"
                                                >
                                                    {copiedField === label ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
                                                </button>
                                            )}
                                        </div>
                                        <div className="min-w-0">
                                            {isValid ? (
                                                href ? (
                                                    <a
                                                        href={href}
                                                        target={target}
                                                        rel="noopener noreferrer"
                                                        className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline truncate block"
                                                        title={displayValue}
                                                    >
                                                        {displayValue}
                                                    </a>
                                                ) : (
                                                    <span className="text-xs font-semibold text-gray-900 dark:text-white truncate block" title={displayValue}>
                                                        {displayValue}
                                                        {subText && (
                                                            <span className="text-[11px] font-normal text-gray-500 dark:text-gray-400 ml-1">
                                                                • {subText}
                                                            </span>
                                                        )}
                                                    </span>
                                                )
                                            ) : (
                                                <span className="text-xs text-gray-400">Not specified</span>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    {/* 4. Address & Notes */}
                    <div>
                        <h3 className="text-[11px] font-bold uppercase tracking-wider text-gray-400 dark:text-gray-500 mb-2.5">
                            Address & Notes
                        </h3>
                        <div className="space-y-2.5">
                            <div>
                                <div className="flex items-center justify-between mb-0.5">
                                    <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Address</span>
                                    {party.address && (
                                        <button onClick={() => handleCopy(party.address, 'Address')} className="text-[10px] text-gray-400 hover:text-blue-600 flex items-center gap-1 cursor-pointer">
                                            {copiedField === 'Address' ? <Check size={11} className="text-emerald-500" /> : <Copy size={11} />}
                                            <span>{copiedField === 'Address' ? 'Copied' : 'Copy'}</span>
                                        </button>
                                    )}
                                </div>
                                <div className="p-2.5 bg-gray-50/70 dark:bg-white/[0.02] rounded-lg text-xs sm:text-sm text-gray-800 dark:text-gray-300">
                                    {party.address || 'No address provided.'}
                                </div>
                            </div>
                            <div>
                                <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 block mb-0.5">Remarks / Notes</span>
                                <div className="p-2.5 bg-gray-50/70 dark:bg-white/[0.02] rounded-lg text-xs sm:text-sm text-gray-800 dark:text-gray-300">
                                    {party.remarks || 'No remarks recorded.'}
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* 5. Interactions & History */}
                    <div>
                        <div className="flex items-center justify-between mb-2.5">
                            <div className="flex items-center gap-2">
                                <h3 className="text-[11px] font-bold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                                    Interactions & History
                                </h3>
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300">
                                    {localInteractions.length}
                                </span>
                            </div>
                            <button
                                disabled={isTempParty}
                                onClick={() => !isTempParty && setIsLogging(!isLogging)}
                                className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold transition ${
                                    isTempParty
                                        ? 'opacity-40 cursor-not-allowed bg-gray-100 text-gray-400 dark:bg-white/5'
                                        : isLogging
                                        ? 'bg-red-50 text-red-600 dark:bg-red-500/10 cursor-pointer'
                                        : 'bg-blue-50 text-blue-600 dark:bg-blue-500/10 hover:bg-blue-100 cursor-pointer'
                                }`}
                                title={isTempParty ? `Save ${entityLabel.toLowerCase()} before logging interactions` : isLogging ? 'Cancel' : 'Log'}
                            >
                                {isLogging ? <X size={12} /> : <Plus size={12} />}
                                <span>{isLogging ? 'Cancel' : 'Log'}</span>
                            </button>
                        </div>

                        {isTempParty && (
                            <div className="mb-2.5 p-2 bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/40 rounded-lg text-xs text-amber-700 dark:text-amber-300">
                                This {entityLabel.toLowerCase()} is newly added and not yet saved to the database. Please save the grid changes before logging interactions.
                            </div>
                        )}

                        {isLogging && (
                            <form onSubmit={handleInteractionSubmit} className="mb-3 p-3 bg-gray-50 dark:bg-white/[0.02] border border-gray-200/60 dark:border-white/10 rounded-lg space-y-2.5 anim-fade-in">
                                <div className="grid grid-cols-2 gap-2.5">
                                    <CustomSelect label="TYPE" options={typeOptions} value={form.type} onChange={e => setForm({ ...form, type: e.target.value })} />
                                    <CustomDatePicker label="DATE" value={form.interaction_date} onChange={e => setForm({ ...form, interaction_date: e.target.value })} />
                                </div>
                                <CustomDatePicker label="FOLLOW UP DATE" value={form.follow_up_date} onChange={e => setForm({ ...form, follow_up_date: e.target.value })} />
                                <textarea
                                    className="w-full bg-white dark:bg-[#0d1117] border border-gray-200 dark:border-white/10 rounded-md p-2 text-xs text-gray-900 dark:text-gray-100 focus:ring-1 focus:ring-blue-500 outline-none resize-none h-16"
                                    placeholder="Enter remarks..."
                                    value={form.remarks}
                                    onChange={e => setForm({ ...form, remarks: e.target.value })}
                                />
                                <div className="flex justify-end gap-2">
                                    <button type="button" onClick={() => setIsLogging(false)} className="px-2.5 py-1 text-xs text-gray-500 cursor-pointer">Cancel</button>
                                    <button type="submit" disabled={isSubmitting} className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded text-xs font-semibold disabled:opacity-50 cursor-pointer">
                                        {isSubmitting ? 'Saving...' : 'Save'}
                                    </button>
                                </div>
                            </form>
                        )}

                        <div className="flex gap-1 overflow-x-auto pb-1 mb-2.5 custom-scrollbar">
                            {INTERACTION_TYPES.map(type => (
                                <button
                                    key={type}
                                    onClick={() => setActiveTab(type)}
                                    className={`px-2 py-1 rounded text-xs font-medium shrink-0 cursor-pointer transition ${
                                        activeTab === type
                                            ? 'bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-400 font-semibold'
                                            : 'text-gray-500 hover:text-gray-800 dark:hover:text-gray-200'
                                    }`}
                                >
                                    {type} {typeCounts[type] ? `(${typeCounts[type]})` : ''}
                                </button>
                            ))}
                        </div>

                        {filteredHistory.length > 0 ? (
                            <div className="overflow-x-auto -mx-1 px-1 custom-scrollbar">
                                <table className="w-full text-left text-xs border-collapse">
                                    <thead>
                                        <tr className="border-b border-gray-200/80 dark:border-white/10 text-[10px] font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider">
                                            <th className="py-2 pr-2.5 font-semibold whitespace-nowrap">Type</th>
                                            <th className="py-2 px-2 font-semibold whitespace-nowrap">Date</th>
                                            <th className="py-2 px-2 font-semibold min-w-[130px]">Description</th>
                                            <th className="py-2 px-2 font-semibold whitespace-nowrap">Follow-up</th>
                                            <th className="py-2 px-2 font-semibold whitespace-nowrap">By</th>
                                            <th className="py-2 pl-2 pr-1 font-semibold whitespace-nowrap text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-gray-100 dark:divide-white/5">
                                        {filteredHistory.map((item, i) => {
                                            const rowKey = item.id || i;
                                            const isExpanded = expandedId === rowKey;
                                            const followUp = getFollowUpStatus(item.follow_up_date);
                                            return (
                                                <React.Fragment key={rowKey}>
                                                    <tr
                                                        onClick={() => item.remarks && setExpandedId(isExpanded ? null : rowKey)}
                                                        className={`hover:bg-gray-50/70 dark:hover:bg-white/[0.02] transition-colors ${item.remarks ? 'cursor-pointer' : ''}`}
                                                        title={item.remarks ? (isExpanded ? 'Click to collapse' : 'Click to view full description') : ''}
                                                    >
                                                        <td className="py-2.5 pr-2.5 whitespace-nowrap">
                                                            <span className="font-semibold text-gray-900 dark:text-gray-100 text-xs">
                                                                {item.type}
                                                            </span>
                                                        </td>
                                                        <td className="py-2.5 px-2 whitespace-nowrap text-gray-500 dark:text-gray-400 text-xs">
                                                            {item.interaction_date ? new Date(item.interaction_date).toLocaleDateString(undefined, { day: '2-digit', month: 'short' }) : ''}
                                                        </td>
                                                        <td className="py-2.5 px-2 text-gray-700 dark:text-gray-300 text-xs max-w-[160px] truncate" title={item.remarks}>
                                                            {item.remarks || <span className="text-gray-400 italic">No description</span>}
                                                        </td>
                                                        <td className="py-2.5 px-2 whitespace-nowrap">
                                                            {followUp ? (
                                                                <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold border ${followUp.color}`} title={followUp.label}>
                                                                    <Clock size={10} className="shrink-0" />
                                                                    {new Date(item.follow_up_date).toLocaleDateString(undefined, { day: '2-digit', month: 'short' })}
                                                                </span>
                                                            ) : (
                                                                <span className="text-gray-300 dark:text-gray-600 text-xs">—</span>
                                                            )}
                                                        </td>
                                                        <td className="py-2.5 px-2 whitespace-nowrap text-gray-500 dark:text-gray-400 text-xs truncate max-w-[90px]" title={item.interacted_by_name || 'System'}>
                                                            {item.interacted_by_name || 'System'}
                                                        </td>
                                                        <td className="py-2.5 pl-2 pr-1 whitespace-nowrap text-right" onClick={(e) => e.stopPropagation()}>
                                                            <button
                                                                type="button"
                                                                onClick={(e) => handleDeleteInteractionClick(e, item)}
                                                                title="Delete interaction"
                                                                className="p-1 text-gray-400 hover:text-rose-600 dark:hover:text-rose-400 rounded hover:bg-gray-100 dark:hover:bg-white/5 transition-colors cursor-pointer"
                                                            >
                                                                <Trash2 size={13} />
                                                            </button>
                                                        </td>
                                                    </tr>
                                                    {isExpanded && (
                                                        <tr className="bg-blue-50/25 dark:bg-blue-500/[0.03]">
                                                            <td colSpan={6} className="py-2.5 px-3 text-xs border-b border-gray-100 dark:border-white/5">
                                                                <div className="flex items-start justify-between gap-3">
                                                                    <div className="space-y-1 min-w-0 flex-1">
                                                                        <div className="flex items-center gap-2">
                                                                            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Full Description / Remarks</span>
                                                                            {item.follow_up_date && (
                                                                                <span className={`text-[10px] font-semibold ${
                                                                                    followUp?.type === 'passed' ? 'text-rose-600 dark:text-rose-400' :
                                                                                    followUp?.type === 'urgent' ? 'text-amber-600 dark:text-amber-400' :
                                                                                    'text-emerald-600 dark:text-emerald-400'
                                                                                }`}>
                                                                                    • Follow-up: {new Date(item.follow_up_date).toLocaleDateString()} ({followUp?.label})
                                                                                </span>
                                                                            )}
                                                                        </div>
                                                                        <p className="text-xs text-gray-800 dark:text-gray-200 whitespace-pre-wrap leading-relaxed">
                                                                            {item.remarks}
                                                                        </p>
                                                                    </div>
                                                                    <button
                                                                        type="button"
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            setExpandedId(null);
                                                                        }}
                                                                        className="text-xs text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 cursor-pointer p-0.5"
                                                                    >
                                                                        ✕
                                                                    </button>
                                                                </div>
                                                            </td>
                                                        </tr>
                                                    )}
                                                </React.Fragment>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        ) : (
                            <p className="text-xs text-gray-400 py-3 text-center italic">No interactions recorded.</p>
                        )}
                    </div>

                    <PartyChangeLogSection partyId={party.id} />
                </div>

                {/* 6. Footer */}
                <div className="px-5 py-3 border-t border-gray-200/80 dark:border-white/10 flex items-center justify-end gap-2 shrink-0">
                    <button
                        onClick={handleCopyAll}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-gray-100 hover:bg-gray-200 dark:bg-white/5 dark:hover:bg-white/10 text-gray-700 dark:text-gray-300 rounded-lg text-xs font-semibold cursor-pointer"
                    >
                        {copiedAll ? <Check size={13} className="text-emerald-500" /> : <Copy size={13} />}
                        <span>{copiedAll ? 'Copied' : 'Copy Details'}</span>
                    </button>
                    {canWrite && party.status === 'archived' && onRestore && (
                        <button
                            onClick={() => onRestore(party.id)}
                            className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold transition cursor-pointer"
                        >
                            <RotateCcw size={13} />
                            <span>Restore</span>
                        </button>
                    )}
                    {canWrite && party.status !== 'archived' && onArchive && (
                        <button
                            onClick={() => onArchive(party.id)}
                            className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-semibold transition cursor-pointer"
                        >
                            <Archive size={13} />
                            <span>Archive</span>
                        </button>
                    )}
                    {canWrite && (
                        <button
                            onClick={() => onEdit?.(party)}
                            className="flex items-center gap-1.5 px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold transition active:scale-[0.98] cursor-pointer"
                        >
                            <Edit3 size={13} />
                            <span>Edit {entityLabel}</span>
                        </button>
                    )}
                    {canWrite && onDelete && (
                        <button
                            onClick={() => onDelete(party.id)}
                            className="flex items-center gap-1.5 px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-semibold transition cursor-pointer"
                        >
                            <Trash2 size={13} />
                            <span>Delete</span>
                        </button>
                    )}
                </div>
            </div>

            <ConfirmModal
                isOpen={deleteModal.isOpen}
                onClose={() => !deleteModal.isLoading && setDeleteModal(prev => ({ ...prev, isOpen: false }))}
                onConfirm={handleConfirmDeleteInteraction}
                title="Delete Interaction"
                message={`Are you sure you want to delete this ${deleteModal.interactionType.toLowerCase()} interaction? This action cannot be undone.`}
                confirmText="Delete"
                cancelText="Cancel"
                variant="danger"
                isLoading={deleteModal.isLoading}
            />
        </div>
    );
};

export default PartyDetails;
