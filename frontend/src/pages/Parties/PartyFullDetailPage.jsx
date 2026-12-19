import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    ArrowLeft,
    ChevronUp,
    ChevronDown,
    Copy,
    Check,
    Edit2,
    Save,
    X,
    Archive,
    RotateCcw,
    Trash2,
    Users,
    MessageSquare,
    History,
    Plus,
    Star,
    Pencil,
    Loader2
} from 'lucide-react';
import { toast } from 'react-toastify';
import api from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useBreadcrumbs } from '../../context/BreadcrumbContext';
import { buildPartiesCrumb, buildPartyTypeCrumb } from '../../config/breadcrumbRoutes';
import PartyChangeLogSection from '../../components/PartyChangeLogSection';
import PartySection from '../../components/PartySection';
import PartyReadOnlyField from '../../components/PartyReadOnlyField';
import CustomTable from '../../components/CustomTable';
import ManageMetadataModal from '../../components/ManageMetadataModal';
import MetadataSearchSelect from '../../components/MetadataSearchSelect';

const buildEditFormFromParty = (partyData) => {
    const contactsList = Array.isArray(partyData?.contact_persons) ? partyData.contact_persons : [];
    const primaryContact = contactsList.find((c) => c.is_primary) || contactsList[0];
    return {
        name: partyData?.name || '',
        category: partyData?.category || '',
        gst_no: partyData?.gst_no || '',
        website: partyData?.website || '',
        address: partyData?.address || '',
        reference: partyData?.reference || '',
        remarks: partyData?.remarks || partyData?.self_remark || '',
        job_nature: partyData?.job_name || partyData?.job_nature || '',
        location: partyData?.location || '',
        sector: partyData?.sector_name || partyData?.sector || '',
        email: partyData?.email || primaryContact?.email || '',
        responsibility: partyData?.responsibility || ''
    };
};

const EMPTY_CONTACT_FORM = {
    name: '',
    designation: '',
    telephone_no: '',
    mobile: '',
    email: '',
    is_primary: false
};

const normalizePartyContacts = (party) => {
    if (!party) return [];
    const list = Array.isArray(party.contact_persons) ? party.contact_persons : [];
    if (list.length > 0) return list;
    if (party.contact_person || party.telephone_no || party.mobile || party.email) {
        return [
            {
                id: 'legacy-primary',
                name: party.contact_person || 'Primary Contact',
                designation: party.designation || '',
                telephone_no: party.telephone_no || party.contact_no || '',
                mobile: party.mobile || '',
                email: party.email || '',
                is_primary: true,
                _isLegacyFallback: true
            }
        ];
    }
    return [];
};

const buildPartySummaryText = (party, isVendor, entityLabel) => {
    const phoneValue = party.contact_no || party.telephone_no || party.mobile;
    return [
        `${entityLabel}: ${party.name || ''}`,
        party.category && `Category: ${party.category}`,
        !isVendor && (party.sector_name || party.sector) && `Sector: ${party.sector_name || party.sector}`,
        isVendor && party.gst_no && `GST Number: ${party.gst_no}`,
        (party.job_name || party.job_nature) && `Nature of Job: ${party.job_name || party.job_nature}`,
        party.location && `Location: ${party.location}`,
        party.contact_person && `Primary Contact: ${party.contact_person}${party.designation ? ` (${party.designation})` : ''}`,
        phoneValue && `Phone: ${phoneValue}`,
        party.email && `Email: ${party.email}`,
        party.website && `Website: ${party.website}`,
        party.address && `Address: ${party.address}`,
        party.reference && `Reference: ${party.reference}`,
        party.remarks && `Remarks: ${party.remarks}`,
        party.created_at && `Created At: ${new Date(party.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}`
    ]
        .filter(Boolean)
        .join('\n');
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
 * Full-page client / vendor detail view modeled after CatalogPage / ResourceDetailPage.
 * Displays breadcrumbs, collapsible structured party profile, and tabbed management
 * for Contact Persons, Interactions, and Audit Change Log.
 */
export default function PartyFullDetailPage({
    party,
    partyType = 'client',
    partyApi,
    initialTab = 'contacts',
    isLoading = false,
    canWrite = true,
    allJobNatures = [],
    allSectors = [],
    categoryOptions = ['Consultant', 'Contractor', 'Supplier', 'Manufacturer', 'Other'],
    onRefreshMetadata,
    onBack,
    onReloadParty,
    onArchive,
    onRestore,
    onDelete
}) {
    const navigate = useNavigate();
    const { hasPermission } = useAuth();
    const isVendor = partyType === 'vendor';
    const entityLabel = isVendor ? 'Vendor' : 'Client';
    const entityPlural = isVendor ? 'Vendors' : 'Clients';

    const resolvedInitialTab = ['contacts', 'interactions', 'audit'].includes(initialTab) ? initialTab : 'contacts';
    const [activeTab, setActiveTab] = useState(resolvedInitialTab); // 'contacts' | 'interactions' | 'audit'

    useEffect(() => {
        setActiveTab(resolvedInitialTab);
    }, [resolvedInitialTab, party?.id]);
    const [showDetails, setShowDetails] = useState(true);
    const [copiedAll, setCopiedAll] = useState(false);
    const [copiedField, setCopiedField] = useState(null);

    // Inline edit state
    const [isEditing, setIsEditing] = useState(false);

    useBreadcrumbs(
        () => [
            buildPartiesCrumb(hasPermission),
            buildPartyTypeCrumb(partyType, onBack),
            { label: party ? (isEditing ? `Edit ${party.name}` : party.name) : 'Loading...' }
        ],
        [party?.id, party?.name, partyType, isEditing, hasPermission, onBack]
    );
    const [editForm, setEditForm] = useState(() => buildEditFormFromParty(party));
    const [isSavingEdit, setIsSavingEdit] = useState(false);
    const [openCategoryMenu, setOpenCategoryMenu] = useState(false);
    const [nameError, setNameError] = useState('');
    const [isCheckingName, setIsCheckingName] = useState(false);
    const nameCheckTimerRef = useRef(null);
    const nameCheckSeqRef = useRef(0);
    const [metadataModal, setMetadataModal] = useState({
        isOpen: false,
        type: 'job_natures',
        title: 'Manage Nature of Jobs'
    });

    // Contacts state
    const [contacts, setContacts] = useState([]);
    const [contactEditingId, setContactEditingId] = useState(null);
    const [contactForm, setContactForm] = useState(EMPTY_CONTACT_FORM);
    const [contactSaving, setContactSaving] = useState(false);

    // Interactions state
    const [interactions, setInteractions] = useState([]);
    const [interactionsLoading, setInteractionsLoading] = useState(false);

    useEffect(() => {
        return () => {
            if (nameCheckTimerRef.current) {
                clearTimeout(nameCheckTimerRef.current);
            }
        };
    }, []);

    useEffect(() => {
        if (nameCheckTimerRef.current) {
            clearTimeout(nameCheckTimerRef.current);
        }
        nameCheckSeqRef.current += 1;
        setIsEditing(false);
        setOpenCategoryMenu(false);
        setNameError('');
        setIsCheckingName(false);
    }, [party?.id, partyType]);

    const combinedJobOptions = useMemo(() => {
        const set = new Set();
        (allJobNatures || []).forEach((j) => {
            const n = typeof j === 'object' ? j?.job_name || j?.name : String(j || '');
            if (n && n.trim()) set.add(n.trim());
        });
        return Array.from(set).sort((a, b) => a.localeCompare(b));
    }, [allJobNatures]);

    const combinedSectorOptions = useMemo(() => {
        const set = new Set();
        (allSectors || []).forEach((s) => {
            const n = typeof s === 'object' ? s?.sector_name || s?.name : String(s || '');
            if (n && n.trim()) set.add(n.trim());
        });
        return Array.from(set).sort((a, b) => a.localeCompare(b));
    }, [allSectors]);

    const loadInteractions = useCallback(async () => {
        if (!party?.id || String(party.id).startsWith('temp_')) return;
        setInteractionsLoading(true);
        try {
            const res = await api.get(`/parties/${party.id}/interactions`);
            const list = res.data?.interactions || res.data?.logs || [];
            setInteractions(Array.isArray(list) ? list : []);
        } catch {
            setInteractions(Array.isArray(party.interactions) ? party.interactions : []);
        } finally {
            setInteractionsLoading(false);
        }
    }, [party?.id, party?.interactions]);

    useEffect(() => {
        setContacts(normalizePartyContacts(party));
        setContactEditingId(null);
        if (Array.isArray(party?.interactions)) {
            setInteractions(party.interactions);
            setInteractionsLoading(false);
        } else if (!isLoading && party?.id) {
            loadInteractions();
        }
    }, [party, isLoading, loadInteractions]);

    if (!party) {
        return (
            <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-3 bg-gray-50/50 dark:bg-gh-bg text-xs text-gray-400">
                {isLoading ? (
                    <div className="flex items-center">
                        <Loader2 size={16} className="animate-spin text-blue-500 mr-2" />
                        <span>Loading {entityLabel.toLowerCase()} details...</span>
                    </div>
                ) : (
                    <>
                        <span>{entityLabel} details could not be loaded.</span>
                        {onBack && (
                            <button
                                type="button"
                                onClick={onBack}
                                className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5 font-semibold cursor-pointer"
                            >
                                Back to list
                            </button>
                        )}
                    </>
                )}
            </div>
        );
    }

    const handleCopy = (text, label) => {
        if (!text) return;
        navigator.clipboard.writeText(String(text));
        setCopiedField(label);
        setTimeout(() => setCopiedField(null), 1800);
        toast.info(`${label} copied`);
    };

    const handleCopyAll = () => {
        navigator.clipboard.writeText(buildPartySummaryText(party, isVendor, entityLabel));
        setCopiedAll(true);
        setTimeout(() => setCopiedAll(false), 1800);
        toast.info(`${entityLabel} details copied`);
    };

    const checkRemoteDuplicateName = async (rawName) => {
        const trimmed = String(rawName || '').trim();
        const reqSeq = nameCheckSeqRef.current + 1;
        nameCheckSeqRef.current = reqSeq;

        if (!trimmed || !partyApi) {
            setIsCheckingName(false);
            setNameError('');
            return '';
        }

        setIsCheckingName(true);
        try {
            const res = await partyApi.list({ company: trimmed, status: 'all', limit: 25 });
            if (nameCheckSeqRef.current !== reqSeq) return '';

            const list = res?.parties || res?.clients || res?.vendors || [];
            const normalized = trimmed.toLowerCase();
            const currentId = party?.id ? String(party.id) : null;
            const match = (Array.isArray(list) ? list : []).find((row) => {
                if (currentId && String(row.id) === currentId) return false;
                return String(row.name || '').trim().toLowerCase() === normalized;
            });

            if (match) {
                const label = isVendor ? 'vendor' : 'client';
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

    const scheduleRemoteDuplicateCheck = (rawName) => {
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
            checkRemoteDuplicateName(rawName);
        }, 300);
    };

    const startInlineEdit = () => {
        if (!canWrite) return;
        if (nameCheckTimerRef.current) {
            clearTimeout(nameCheckTimerRef.current);
        }
        nameCheckSeqRef.current += 1;
        setEditForm(buildEditFormFromParty(party));
        setOpenCategoryMenu(false);
        setNameError('');
        setIsCheckingName(false);
        setShowDetails(true);
        setIsEditing(true);
        onRefreshMetadata?.();
    };

    const cancelInlineEdit = () => {
        if (nameCheckTimerRef.current) {
            clearTimeout(nameCheckTimerRef.current);
        }
        nameCheckSeqRef.current += 1;
        setOpenCategoryMenu(false);
        setNameError('');
        setIsCheckingName(false);
        setIsEditing(false);
    };

    const updateEditField = (field, value) => {
        setEditForm((prev) => ({ ...prev, [field]: value }));
        if (field === 'name') {
            setNameError('');
            scheduleRemoteDuplicateCheck(value);
        }
    };

    const handleSavePartyEdit = async (e) => {
        e?.preventDefault?.();
        if (isSavingEdit || !partyApi || !party?.id) return;

        if (!editForm.name.trim()) {
            toast.warning('Please enter Company Name');
            return;
        }
        if (isVendor && !editForm.category) {
            toast.warning('Please select a Category');
            return;
        }

        const payload = {
            name: editForm.name,
            category: editForm.category,
            gst_no: editForm.gst_no,
            website: editForm.website,
            address: editForm.address,
            reference: editForm.reference,
            remarks: editForm.remarks,
            job_nature: editForm.job_nature,
            location: editForm.location,
            sector: editForm.sector,
            email: editForm.email
        };

        setIsSavingEdit(true);
        try {
            const dupError = await checkRemoteDuplicateName(editForm.name);
            if (dupError) {
                toast.error(dupError);
                return;
            }

            await partyApi.update(party.id, payload);
            toast.success(`${entityLabel} updated successfully!`);
            setIsEditing(false);
            await onReloadParty?.(party.id);
        } catch (err) {
            const errMsg = err?.response?.data?.message || err?.message || `Failed to update ${entityLabel.toLowerCase()}`;
            if (err?.response?.status === 409 || /already exists/i.test(errMsg)) {
                setNameError(errMsg);
            }
            toast.error(errMsg);
        } finally {
            setIsSavingEdit(false);
        }
    };

    const editInputClasses =
        'w-full bg-white dark:bg-[#161b22] border border-gray-200 dark:border-gh-border rounded-lg px-2.5 py-1.5 text-sm font-medium text-gray-900 dark:text-gray-100 placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 transition-colors';
    const editLabelClasses =
        'block text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1';

    const openInteractionsPage = (openLogModal = false) => {
        navigate('/interactions', {
            state: {
                mode: partyType,
                contactId: party.id,
                contactName: party.name,
                ...(openLogModal ? { openLogModal: true } : {})
            }
        });
    };

    const startAddContact = () => {
        setContactEditingId('new');
        setContactForm({
            ...EMPTY_CONTACT_FORM,
            is_primary: contacts.filter((c) => !c._isLegacyFallback).length === 0
        });
    };

    const startEditContact = (cp) => {
        setContactEditingId(cp._isLegacyFallback ? 'new' : cp.id);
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
        if (!contactForm.name.trim() || !partyApi) {
            toast.warning('Contact person name is required');
            return;
        }
        setContactSaving(true);
        try {
            if (contactEditingId === 'new') {
                await partyApi.addContact(party.id, contactForm);
                toast.success('Contact added');
            } else {
                await partyApi.updateContact(party.id, contactEditingId, contactForm);
                toast.success('Contact updated');
            }
            setContactEditingId(null);
            await onReloadParty?.(party.id);
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to save contact');
        } finally {
            setContactSaving(false);
        }
    };

    const handleSetPrimary = async (personId) => {
        if (!partyApi) return;
        setContactSaving(true);
        try {
            await partyApi.setPrimaryContact(party.id, personId);
            toast.success('Primary contact updated');
            await onReloadParty?.(party.id);
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to set primary contact');
        } finally {
            setContactSaving(false);
        }
    };

    const handleDeleteContact = async (personId) => {
        if (!partyApi) return;
        setContactSaving(true);
        try {
            await partyApi.deleteContact(party.id, personId);
            toast.success('Contact removed');
            await onReloadParty?.(party.id);
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to remove contact');
        } finally {
            setContactSaving(false);
        }
    };

    const websiteHref = party.website
        ? party.website.startsWith('http')
            ? party.website
            : `https://${party.website}`
        : null;
    const createdAtFormatted = formatDateShort(party.created_at);

    const primaryContactEmail = contacts.find((c) => c.is_primary)?.email || contacts[0]?.email || '';
    const displayEmail = party.email || primaryContactEmail;

    const companySection = {
        number: '01',
        title: 'Company Information',
        gridClass: isVendor ? 'sm:grid-cols-2 lg:grid-cols-4' : 'md:grid-cols-3',
        fields: isVendor
            ? [
                { label: 'Company Name', value: party.name },
                { label: 'Category', value: party.category || 'Vendor' },
                { label: 'GST Number', value: party.gst_no, mono: true },
                { label: 'Nature of Job', value: party.job_name || party.job_nature }
            ]
            : [
                { label: 'Company Name', value: party.name },
                { label: 'Sector', value: party.sector_name || party.sector },
                { label: 'Nature of Job', value: party.job_name || party.job_nature }
            ]
    };

    const trailingSections = [
        {
            number: '02',
            title: 'Business Details',
            gridClass: 'sm:grid-cols-2 lg:grid-cols-4',
            fields: [
                {
                    label: 'Email',
                    value: displayEmail,
                    href: displayEmail ? `mailto:${displayEmail}` : null,
                    copyKey: 'Email'
                },
                { label: 'Website', value: party.website, href: websiteHref, external: true, copyKey: 'Website' },
                { label: 'Reference', value: party.reference },
                { label: isVendor ? 'Location / City' : 'Location', value: party.location }
            ]
        },
        {
            number: '03',
            title: 'Address & Additional Information',
            gridClass: 'md:grid-cols-2',
            fields: [
                { label: isVendor ? 'Full Address' : 'Address', value: party.address, copyKey: 'Address' },
                { label: 'Remarks', value: party.remarks },
                ...(party.responsibility ? [{ label: 'Responsibility', value: party.responsibility }] : []),
                { label: 'Created At', value: createdAtFormatted }
            ]
        }
    ];

    const renderReadOnlySection = (sec) => (
        <PartySection key={sec.number} number={sec.number} title={sec.title} gridClass={sec.gridClass} compact>
            {sec.fields.map((f) => (
                <PartyReadOnlyField
                    key={f.label}
                    label={f.label}
                    value={f.value}
                    href={f.href}
                    external={f.external}
                    mono={f.mono}
                    copied={Boolean(f.copyKey && copiedField === f.copyKey)}
                    onCopy={f.copyKey ? () => handleCopy(f.value, f.copyKey) : undefined}
                />
            ))}
        </PartySection>
    );

    return (
        <div className="flex-1 min-h-0 h-full flex flex-col bg-gray-50/50 dark:bg-gh-bg text-gray-900 dark:text-gh-text overflow-hidden">
            {/* Scrollable Body */}
            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-3.5 pb-10">
                {/* Open Header (ResourceDetailPage style) */}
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
                                    {party.name}
                                </h1>
                                <span className="capitalize font-semibold text-xs px-2 py-0.5 rounded bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300 border border-blue-200/60 dark:border-blue-800/40">
                                    {isVendor ? (party.category || 'Vendor') : 'Client'}
                                </span>
                                {!isVendor && (party.sector_name || party.sector) && (
                                    <span className="font-semibold text-xs px-2 py-0.5 rounded bg-gray-100 text-gray-700 dark:bg-gh-subtle dark:text-gray-300 border border-gray-200 dark:border-gh-border">
                                        {party.sector_name || party.sector}
                                    </span>
                                )}
                                <span
                                    className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border ${party.status === 'archived'
                                            ? 'bg-amber-50 text-amber-700 border-amber-200/70 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/40'
                                            : 'bg-emerald-50 text-emerald-700 border-emerald-200/60 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/40'
                                        }`}
                                >
                                    {party.status === 'archived' ? 'Archived' : 'Active'}
                                </span>
                                {isLoading && <Loader2 size={14} className="animate-spin text-blue-500" />}
                            </div>
                        </div>

                        {/* Top-Right Actions */}
                        <div className="flex flex-wrap items-center gap-2">
                            {!isEditing && (
                                <button
                                    type="button"
                                    onClick={() => setShowDetails((prev) => !prev)}
                                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-gray-100 hover:bg-gray-200 dark:bg-gh-subtle dark:hover:bg-gh-hover text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-gh-border transition-colors cursor-pointer"
                                >
                                    {showDetails ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                                    <span>{showDetails ? 'Hide Details' : 'Show Details'}</span>
                                </button>
                            )}

                            <button
                                type="button"
                                onClick={handleCopyAll}
                                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-gray-100 hover:bg-gray-200 dark:bg-gh-subtle dark:hover:bg-gh-hover text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-gh-border transition-colors cursor-pointer"
                            >
                                {copiedAll ? <Check size={13} className="text-emerald-500" /> : <Copy size={13} />}
                                <span>{copiedAll ? 'Copied' : 'Copy'}</span>
                            </button>

                            {canWrite && (
                                isEditing ? (
                                    <>
                                        <button
                                            type="button"
                                            onClick={cancelInlineEdit}
                                            disabled={isSavingEdit}
                                            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-gray-100 hover:bg-gray-200 dark:bg-gh-subtle dark:hover:bg-gh-hover text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-gh-border transition-colors cursor-pointer disabled:opacity-50"
                                        >
                                            <X size={13} />
                                            <span>Cancel</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={handleSavePartyEdit}
                                            disabled={isSavingEdit || isLoading}
                                            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer shadow-xs disabled:opacity-50"
                                        >
                                            {isSavingEdit ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                                            <span>{isSavingEdit ? 'Saving...' : 'Save Changes'}</span>
                                        </button>
                                    </>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={startInlineEdit}
                                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer shadow-xs"
                                    >
                                        <Edit2 size={12} />
                                        <span>Edit {entityLabel}</span>
                                    </button>
                                )
                            )}

                            {canWrite && (
                                party.status === 'archived'
                                    ? onRestore && (
                                        <button
                                            type="button"
                                            onClick={() => onRestore(party)}
                                            className="p-1.5 rounded-lg text-gray-400 hover:text-emerald-600 hover:bg-gray-100 dark:hover:bg-gh-hover transition-colors cursor-pointer"
                                            title={`Restore ${entityLabel}`}
                                        >
                                            <RotateCcw size={15} />
                                        </button>
                                    )
                                    : onArchive && (
                                        <button
                                            type="button"
                                            onClick={() => onArchive(party)}
                                            className="p-1.5 rounded-lg text-gray-400 hover:text-amber-600 hover:bg-gray-100 dark:hover:bg-gh-hover transition-colors cursor-pointer"
                                            title={`Archive ${entityLabel}`}
                                        >
                                            <Archive size={15} />
                                        </button>
                                    )
                            )}

                            {canWrite && onDelete && (
                                <button
                                    type="button"
                                    onClick={() => onDelete(party)}
                                    className="p-1.5 rounded-lg text-gray-400 hover:text-rose-600 hover:bg-gray-100 dark:hover:bg-gh-hover transition-colors cursor-pointer"
                                    title={`Delete ${entityLabel}`}
                                >
                                    <Trash2 size={15} />
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Overview Details Section */}
                    {isEditing ? (
                        <form id="partyInlineEditForm" onSubmit={(e) => e.preventDefault()} className="space-y-3.5 pt-1">
                            {/* 01 Company Information */}
                            <PartySection
                                number="01"
                                title="Company Information"
                                gridClass={isVendor ? 'sm:grid-cols-2 lg:grid-cols-4' : 'md:grid-cols-3'}
                                compact
                            >
                                <div>
                                    <label className={editLabelClasses}>
                                        Company Name <span className="text-red-500">*</span>
                                    </label>
                                    <div className="relative">
                                        <input
                                            type="text"
                                            value={editForm.name}
                                            onChange={(e) => updateEditField('name', e.target.value)}
                                            onBlur={(e) => {
                                                if (nameCheckTimerRef.current) {
                                                    clearTimeout(nameCheckTimerRef.current);
                                                }
                                                checkRemoteDuplicateName(e.target.value);
                                            }}
                                            placeholder="Enter company name"
                                            aria-invalid={Boolean(nameError)}
                                            className={`${editInputClasses} ${isCheckingName ? 'pr-8' : ''} ${nameError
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
                                            <label className={editLabelClasses}>
                                                Category <span className="text-red-500">*</span>
                                            </label>
                                            <div className="relative">
                                                <div
                                                    className={`${editInputClasses} flex items-center justify-between cursor-pointer`}
                                                    onClick={() => setOpenCategoryMenu((prev) => !prev)}
                                                >
                                                    <span
                                                        className={
                                                            editForm.category
                                                                ? 'text-gray-900 dark:text-gray-100 capitalize'
                                                                : 'text-gray-400'
                                                        }
                                                    >
                                                        {editForm.category || 'Select category'}
                                                    </span>
                                                    <ChevronDown
                                                        size={14}
                                                        className={`text-gray-400 transition-transform duration-200 ${openCategoryMenu ? 'rotate-180' : ''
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
                                                                        updateEditField('category', cat);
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
                                            <label className={editLabelClasses}>GST Number</label>
                                            <input
                                                type="text"
                                                value={editForm.gst_no}
                                                onChange={(e) => updateEditField('gst_no', e.target.value)}
                                                placeholder="Enter GST number"
                                                className={editInputClasses}
                                            />
                                        </div>
                                    </>
                                ) : (
                                    <MetadataSearchSelect
                                        label="Sector"
                                        name="sector"
                                        value={editForm.sector}
                                        options={combinedSectorOptions}
                                        placeholder="Select sector"
                                        createEndpoint="/admin/sectors"
                                        createField="sector_name"
                                        createLabel="Sectors"
                                        onChange={(val) => updateEditField('sector', val)}
                                        onManage={() =>
                                            setMetadataModal({
                                                isOpen: true,
                                                type: 'sectors',
                                                title: 'Manage Sectors'
                                            })
                                        }
                                        onRefreshMetadata={onRefreshMetadata}
                                        inputClasses={editInputClasses}
                                    />
                                )}

                                <MetadataSearchSelect
                                    label="Nature of Job"
                                    name="job_nature"
                                    value={editForm.job_nature}
                                    options={combinedJobOptions}
                                    placeholder="Select nature of job"
                                    createEndpoint="/admin/job-natures"
                                    createField="job_name"
                                    createLabel="Nature of Jobs"
                                    onChange={(val) => updateEditField('job_nature', val)}
                                    onManage={() =>
                                        setMetadataModal({
                                            isOpen: true,
                                            type: 'job_natures',
                                            title: 'Manage Nature of Jobs'
                                        })
                                    }
                                    onRefreshMetadata={onRefreshMetadata}
                                    inputClasses={editInputClasses}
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
                                    <label className={editLabelClasses}>Email</label>
                                    <input
                                        type="email"
                                        value={editForm.email}
                                        onChange={(e) => updateEditField('email', e.target.value)}
                                        placeholder="name@company.com"
                                        className={editInputClasses}
                                    />
                                </div>
                                <div>
                                    <label className={editLabelClasses}>Website</label>
                                    <input
                                        type="text"
                                        value={editForm.website}
                                        onChange={(e) => updateEditField('website', e.target.value)}
                                        placeholder="https://"
                                        className={editInputClasses}
                                    />
                                </div>
                                <div>
                                    <label className={editLabelClasses}>Reference</label>
                                    <input
                                        type="text"
                                        value={editForm.reference}
                                        onChange={(e) => updateEditField('reference', e.target.value)}
                                        placeholder="Enter reference"
                                        className={editInputClasses}
                                    />
                                </div>
                                <div>
                                    <label className={editLabelClasses}>
                                        {isVendor ? 'Location / City' : 'Location'}
                                    </label>
                                    <input
                                        type="text"
                                        value={editForm.location}
                                        onChange={(e) => updateEditField('location', e.target.value)}
                                        placeholder="e.g. Mumbai, Indore"
                                        className={editInputClasses}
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
                                    <label className={editLabelClasses}>
                                        {isVendor ? 'Full Address' : 'Address'}
                                    </label>
                                    <textarea
                                        rows={2}
                                        value={editForm.address}
                                        onChange={(e) => updateEditField('address', e.target.value)}
                                        placeholder="Enter complete address"
                                        className={`${editInputClasses} resize-none`}
                                    />
                                </div>
                                <div>
                                    <label className={editLabelClasses}>Remarks</label>
                                    <textarea
                                        rows={2}
                                        value={editForm.remarks}
                                        onChange={(e) => updateEditField('remarks', e.target.value)}
                                        placeholder="Additional information..."
                                        className={`${editInputClasses} resize-none`}
                                    />
                                </div>
                                {party.responsibility && (
                                    <PartyReadOnlyField label="Responsibility" value={party.responsibility} />
                                )}
                                <PartyReadOnlyField label="Created At" value={createdAtFormatted} />
                            </PartySection>
                        </form>
                    ) : !showDetails ? (
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-gray-500 dark:text-gray-400 pt-1 pb-1">
                            <span>
                                {isVendor ? 'Category' : 'Sector'}:{' '}
                                <strong className="text-gray-800 dark:text-gray-200">
                                    {(isVendor ? party.category : party.sector_name || party.sector) || '—'}
                                </strong>
                            </span>
                            <span>&bull;</span>
                            <span>
                                Nature of Job:{' '}
                                <strong className="text-gray-800 dark:text-gray-200">
                                    {party.job_name || party.job_nature || '—'}
                                </strong>
                            </span>
                            <span>&bull;</span>
                            <span>
                                Primary Contact:{' '}
                                <strong className="text-gray-800 dark:text-gray-200">
                                    {party.contact_person || '—'}
                                </strong>
                            </span>
                            <span>&bull;</span>
                            <span>
                                Location:{' '}
                                <strong className="text-gray-800 dark:text-gray-200">
                                    {party.location || '—'}
                                </strong>
                            </span>
                            <span>&bull;</span>
                            <span>
                                Contacts: <strong className="text-blue-600 dark:text-blue-400">{contacts.length}</strong>
                            </span>
                            <span>&bull;</span>
                            <span>
                                Interactions: <strong className="text-blue-600 dark:text-blue-400">{interactions.length}</strong>
                            </span>
                        </div>
                    ) : (
                        <div className="space-y-3.5 pt-1">
                            {/* 01 Company Information */}
                            {renderReadOnlySection(companySection)}

                            {/* 02 Business Details & 03 Address & Additional Information */}
                            {trailingSections.map(renderReadOnlySection)}
                        </div>
                    )}
                </div>

                {/* Navigation Tabs & Active Tab Actions (ResourceDetailPage style) */}
                <div className="border-b border-gray-200 dark:border-gh-border flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-6 overflow-x-auto">
                        {[
                            { id: 'contacts', label: `Team Members (${contacts.length})`, icon: Users },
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
                                    className={`pb-2.5 px-1 text-xs font-semibold border-b-2 flex items-center gap-2 transition-colors cursor-pointer shrink-0 ${isActive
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

                    {activeTab === 'contacts' && canWrite && (
                        <div className="pb-1.5 flex items-center gap-2 shrink-0">
                            <button
                                type="button"
                                onClick={startAddContact}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white transition cursor-pointer shadow-xs"
                            >
                                <Plus size={13} />
                                <span>Add Team Member</span>
                            </button>
                        </div>
                    )}

                    {activeTab === 'interactions' && (
                        <div className="pb-1.5 flex flex-wrap items-center gap-2 shrink-0">
                            <button
                                type="button"
                                onClick={() => openInteractionsPage()}
                                className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gh-border bg-white dark:bg-gh-subtle hover:bg-gray-100 dark:hover:bg-gh-hover text-xs font-semibold text-gray-700 dark:text-gray-200 cursor-pointer"
                            >
                                View Full Interactions
                            </button>
                            {canWrite && (
                                <button
                                    type="button"
                                    onClick={() => openInteractionsPage(true)}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white transition cursor-pointer shadow-xs"
                                >
                                    <Plus size={13} />
                                    <span>Log Interaction</span>
                                </button>
                            )}
                        </div>
                    )}
                </div>

                {/* Tab Content */}
                <div className="pt-1">
                    {/* TAB 1: TEAM MEMBERS */}
                    {activeTab === 'contacts' && (
                        <div className="space-y-3">
                            {contactEditingId !== null && (
                                <form
                                    onSubmit={handleSaveContact}
                                    className="p-4 rounded-lg border border-blue-200 dark:border-blue-500/20 bg-blue-50/40 dark:bg-blue-500/[0.04] space-y-3 text-xs"
                                >
                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                                        <input
                                            type="text"
                                            placeholder="Team Member Name *"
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
                                            Set as Primary Member
                                        </label>
                                        <div className="flex items-center gap-2">
                                            <button
                                                type="button"
                                                onClick={() => setContactEditingId(null)}
                                                className="px-3 py-1.5 rounded-lg text-xs text-gray-500 hover:bg-gray-100 dark:hover:bg-white/5 cursor-pointer"
                                            >
                                                Cancel
                                            </button>
                                            <button
                                                type="submit"
                                                disabled={contactSaving}
                                                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                                            >
                                                {contactSaving ? 'Saving...' : 'Save Team Member'}
                                            </button>
                                        </div>
                                    </div>
                                </form>
                            )}

                            <CustomTable
                                columns={[
                                    { label: 'S.NO', headerClassName: 'w-16 whitespace-nowrap text-center' },
                                    { label: 'Name' },
                                    { label: 'Designation' },
                                    { label: 'Assigned Projects', headerClassName: 'min-w-[200px]' },
                                    { label: 'Phone' },
                                    { label: 'Email' },
                                    ...(canWrite ? [{ label: 'Actions', headerClassName: 'w-28 text-center' }] : [])
                                ]}
                                isEmpty={contacts.length === 0}
                                emptyText="No team members recorded."
                            >
                                {contacts.map((cp, idx) => {
                                    const cpPhone = cp.telephone_no || cp.mobile;
                                    const memberProjects = Array.isArray(cp?.assigned_projects) ? cp.assigned_projects : [];
                                    return (
                                        <tr
                                            key={cp.id || idx}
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
                                            <td className="px-3 py-2.5">
                                                {memberProjects.length > 0 ? (
                                                    <div className="flex flex-wrap gap-1">
                                                        {memberProjects.map((p) => (
                                                            <button
                                                                key={p.id}
                                                                type="button"
                                                                onClick={() => navigate(`/projects/${p.id}`)}
                                                                className="rounded border border-gray-200 bg-gray-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-600 hover:bg-blue-50 hover:border-blue-300 dark:border-white/10 dark:bg-white/5 dark:text-blue-400 dark:hover:bg-blue-500/10 dark:hover:border-blue-500/30 transition-colors cursor-pointer"
                                                                title={`Open ${p.code ? `${p.code} - ${p.name}` : p.name} dashboard`}
                                                            >
                                                                {p.code ? `${p.code} - ${p.name}` : p.name}
                                                            </button>
                                                        ))}
                                                    </div>
                                                ) : (
                                                    <span className="text-gray-400">—</span>
                                                )}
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
                                            {canWrite && (
                                                <td className="px-3 py-2.5 text-center">
                                                    <div className="inline-flex items-center justify-center gap-1">
                                                        {!cp.is_primary && !cp._isLegacyFallback && (
                                                            <button
                                                                type="button"
                                                                disabled={contactSaving}
                                                                onClick={() => handleSetPrimary(cp.id)}
                                                                title="Set as Primary Member"
                                                                className="p-1.5 rounded-md text-gray-400 hover:text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-500/10 cursor-pointer"
                                                            >
                                                                <Star size={13} />
                                                            </button>
                                                        )}
                                                        <button
                                                            type="button"
                                                            disabled={contactSaving}
                                                            onClick={() => startEditContact(cp)}
                                                            title="Edit team member"
                                                            className="p-1.5 rounded-md text-gray-400 hover:text-blue-500 hover:bg-blue-50 dark:hover:bg-blue-500/10 cursor-pointer"
                                                        >
                                                            <Pencil size={13} />
                                                        </button>
                                                        {!cp._isLegacyFallback && (
                                                            <button
                                                                type="button"
                                                                disabled={contactSaving}
                                                                onClick={() => handleDeleteContact(cp.id)}
                                                                title="Delete team member"
                                                                className="p-1.5 rounded-md text-gray-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                                                            >
                                                                <Trash2 size={13} />
                                                            </button>
                                                        )}
                                                    </div>
                                                </td>
                                            )}
                                        </tr>
                                    );
                                })}
                            </CustomTable>
                        </div>
                    )}

                    {/* TAB 2: INTERACTIONS */}
                    {activeTab === 'interactions' && (
                        <CustomTable
                            columns={[
                                { label: 'S.NO', headerClassName: 'w-14 text-center' },
                                { label: 'Type', headerClassName: 'w-28' },
                                { label: 'Date', headerClassName: 'w-32' },
                                { label: 'Remarks' },
                                { label: 'Follow-up', headerClassName: 'w-32' },
                                { label: 'By', headerClassName: 'w-36' }
                            ]}
                            isLoading={interactionsLoading}
                            loadingText="Loading interactions..."
                            isEmpty={interactions.length === 0}
                            emptyText="No interactions logged yet."
                        >
                            {interactions.map((item, idx) => (
                                <tr
                                    key={item.id || idx}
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
                                </tr>
                            ))}
                        </CustomTable>
                    )}

                    {/* TAB 3: AUDIT LOGS */}
                    {activeTab === 'audit' && <PartyChangeLogSection partyId={party.id} variant="full" />}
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
