import React, { useState, useRef, useEffect, useMemo } from 'react';
import { useNavigate, useParams, useLocation } from 'react-router-dom';
import {
    Clock, Upload, Trash2, Eye, Image as ImageIcon,
    ArrowLeft, Plus, Save, Loader2, Sparkles, X, AlertCircle
} from 'lucide-react';
import CustomInput from '../../components/CustomInput';
import CustomDatePicker from '../../components/CustomDatePicker';
import CustomSelect from '../../components/CustomSelect';
import ConfirmModal from '../../components/ConfirmModal';
import PartySection from '../../components/PartySection';
import AccessRestricted from '../Auth/AccessRestricted';
import { projectApi } from '../../services/projectApi';
import { customToast } from '../../utils/toast';
import { useAuth } from '../../context/AuthContext';
import { useBreadcrumbs } from '../../context/BreadcrumbContext';
import { buildProjectsCrumb } from '../../config/breadcrumbRoutes';

const INITIAL_FORM_DATA = {
    name: '',
    projectCode: '',
    description: '',
    location: '',
    startDate: '',
    endDate: '',
    status: 'active'
};

const CREATE_STATUS_OPTIONS = [
    { label: 'Active - Ongoing Work', value: 'active' },
    { label: 'On Hold - Pending Approval', value: 'on_hold' }
];

const EDIT_STATUS_OPTIONS = [
    ...CREATE_STATUS_OPTIONS,
    { label: 'Completed - Finished Work', value: 'completed' },
    { label: 'Cancelled - Stopped Work', value: 'cancelled' }
];

const normalizeStatusValue = (value) => {
    const raw = String(value || 'active')
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, '_');
    if (raw === 'onhold') return 'on_hold';
    if (raw === 'complete') return 'completed';
    if (raw === 'canceled') return 'cancelled';
    return raw || 'active';
};

const toDateInputValue = (value) => {
    if (!value) return '';
    const str = String(value).trim();
    const isoPrefix = str.match(/^(\d{4}-\d{2}-\d{2})/);
    if (isoPrefix) return isoPrefix[1];
    const parsed = new Date(str);
    return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString().slice(0, 10);
};

const LABEL_CLASSES = 'block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5';

const CreateProject = () => {
    const navigate = useNavigate();
    const { id } = useParams();
    const location = useLocation();
    const isEdit = Boolean(id);
    const { user, hasPermission } = useAuth();
    const canCreateProject = Boolean(hasPermission?.('projects', 2));
    const returnTarget = location.state?.from || (isEdit ? `/projects/${id}` : '/projects');

    const [logoFile, setLogoFile] = useState(null);
    const [logoPreview, setLogoPreview] = useState('');
    const [initialLogoUrl, setInitialLogoUrl] = useState('');
    const [isLoadingProject, setIsLoadingProject] = useState(isEdit);
    const [loadError, setLoadError] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [isDragging, setIsDragging] = useState(false);
    const [showFullLogoModal, setShowFullLogoModal] = useState(false);
    const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
    const [nameTouched, setNameTouched] = useState(false);
    const [submitAttempted, setSubmitAttempted] = useState(false);

    const fileInputRef = useRef(null);
    const skipLeaveGuardRef = useRef(false);

    const [formData, setFormData] = useState(INITIAL_FORM_DATA);
    const [initialSnapshot, setInitialSnapshot] = useState(INITIAL_FORM_DATA);
    const [existingMetadata, setExistingMetadata] = useState({});
    const [loadedProjectName, setLoadedProjectName] = useState('');

    useBreadcrumbs(
        () =>
            isEdit
                ? [
                      buildProjectsCrumb(hasPermission),
                      { label: loadedProjectName || `Project ${id}`, to: `/projects/${id}` },
                      { label: 'Edit', to: `/projects/${id}/edit` }
                  ]
                : null,
        [isEdit, id, loadedProjectName, hasPermission]
    );

    useEffect(() => {
        if (!isEdit) {
            setFormData(INITIAL_FORM_DATA);
            setInitialSnapshot(INITIAL_FORM_DATA);
            setExistingMetadata({});
            setInitialLogoUrl('');
            setLogoFile(null);
            setLogoPreview('');
            setLoadedProjectName('');
            setIsLoadingProject(false);
            setLoadError('');
            return undefined;
        }
        if (!canCreateProject) {
            setIsLoadingProject(false);
            return undefined;
        }

        let cancelled = false;
        setIsLoadingProject(true);
        setLoadError('');

        projectApi
            .getProject(id)
            .then((res) => {
                if (cancelled) return;
                const p = res?.project || res;
                if (!p || !p.id) {
                    setLoadError(res?.message || 'Project not found.');
                    return;
                }

                let meta = {};
                if (p.metadata) {
                    try {
                        meta = typeof p.metadata === 'string' ? JSON.parse(p.metadata) : p.metadata;
                    } catch {
                        meta = {};
                    }
                }

                const loadedData = {
                    name: p.name || '',
                    projectCode: p.project_code || '',
                    description: meta?.description || p.description || '',
                    location: p.location || '',
                    startDate: toDateInputValue(p.start_date),
                    endDate: toDateInputValue(p.end_date),
                    status: normalizeStatusValue(p.status)
                };

                setFormData(loadedData);
                setInitialSnapshot(loadedData);
                setExistingMetadata(meta && typeof meta === 'object' ? meta : {});
                setLoadedProjectName(p.name || '');
                const resolvedLogo = p.logo_url || meta?.logo_url || '';
                setInitialLogoUrl(resolvedLogo);
                setLogoPreview(resolvedLogo);
                setLogoFile(null);
                setNameTouched(false);
                setSubmitAttempted(false);
            })
            .catch((err) => {
                if (cancelled) return;
                setLoadError(err?.response?.data?.message || err?.message || 'Failed to load project details.');
            })
            .finally(() => {
                if (!cancelled) setIsLoadingProject(false);
            });

        return () => {
            cancelled = true;
        };
    }, [isEdit, id, canCreateProject]);

    const hasUnsavedChanges = useMemo(() => {
        if (isLoadingProject) return false;
        if (logoFile) return true;
        if (isEdit) {
            const logoCleared = Boolean(initialLogoUrl) && !logoPreview;
            return (
                logoCleared ||
                formData.name !== initialSnapshot.name ||
                formData.projectCode !== initialSnapshot.projectCode ||
                formData.description !== initialSnapshot.description ||
                formData.location !== initialSnapshot.location ||
                formData.startDate !== initialSnapshot.startDate ||
                formData.endDate !== initialSnapshot.endDate ||
                formData.status !== initialSnapshot.status
            );
        }
        return Boolean(
            formData.name.trim() ||
                formData.projectCode.trim() ||
                formData.description.trim() ||
                formData.location.trim() ||
                formData.startDate ||
                formData.endDate ||
                formData.status !== INITIAL_FORM_DATA.status ||
                logoPreview
        );
    }, [isEdit, isLoadingProject, formData, initialSnapshot, logoFile, logoPreview, initialLogoUrl]);

    useEffect(() => {
        if (!hasUnsavedChanges || isSubmitting) return undefined;
        const handleBeforeUnload = (e) => {
            if (skipLeaveGuardRef.current) return;
            e.preventDefault();
            e.returnValue = '';
        };
        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => window.removeEventListener('beforeunload', handleBeforeUnload);
    }, [hasUnsavedChanges, isSubmitting]);

    const nameError =
        (nameTouched || submitAttempted) && !formData.name.trim()
            ? 'Project Name is required.'
            : '';

    const handleInputChange = (field, value) => {
        setFormData((prev) => ({ ...prev, [field]: value }));
    };

    const handleLogoSelect = (file) => {
        if (file) {
            if (!file.type.startsWith('image/')) {
                customToast.error('Please upload a valid image file (PNG, JPG, WEBP, SVG)', 'Invalid File');
                return;
            }
            if (file.size > 5 * 1024 * 1024) {
                customToast.error('Logo file size must be less than 5MB', 'File Too Large');
                return;
            }
            setLogoFile(file);
            setLogoPreview(URL.createObjectURL(file));
        }
    };

    const handleFileInputChange = (e) => {
        const file = e.target.files[0];
        handleLogoSelect(file);
    };

    const handleDragOver = (e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(true);
    };

    const handleDragLeave = (e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(false);
    };

    const handleDrop = (e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(false);
        if (e.dataTransfer.files && e.dataTransfer.files[0]) {
            handleLogoSelect(e.dataTransfer.files[0]);
        }
    };

    const removeLogo = () => {
        setLogoFile(null);
        setLogoPreview('');
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    // Auto-generate project code from project name
    const handleGenerateCode = () => {
        if (!formData.name.trim()) {
            setNameTouched(true);
            customToast.info('Enter a project name first to generate a code', 'Notice');
            return;
        }
        const initials = formData.name
            .trim()
            .split(/\s+/)
            .map((w) => w[0]?.toUpperCase())
            .join('')
            .slice(0, 4);
        const year = new Date().getFullYear().toString().slice(-2);
        const randomNum = Math.floor(10 + Math.random() * 90);
        const generated = `${initials || 'PRJ'}-${year}${randomNum}`;
        handleInputChange('projectCode', generated);
    };

    // Calculate project duration
    const getProjectDuration = () => {
        if (!formData.startDate || !formData.endDate) return null;
        const start = new Date(formData.startDate);
        const end = new Date(formData.endDate);
        const diffTime = end - start;
        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
        if (isNaN(diffDays)) return null;
        if (diffDays < 0) return { text: 'End date precedes start date', isNegative: true };
        const months = (diffDays / 30.44).toFixed(1);
        return { text: `${diffDays} Days (~${months} Months)`, isNegative: false };
    };

    const durationInfo = getProjectDuration();

    const handleLeaveRequest = () => {
        if (isSubmitting) return;
        if (hasUnsavedChanges) {
            setShowLeaveConfirm(true);
            return;
        }
        navigate(returnTarget);
    };

    const handleSubmit = async (e) => {
        if (e) e.preventDefault();
        setSubmitAttempted(true);

        if (!formData.name.trim()) {
            customToast.error('Project Name is required', 'Validation Error');
            return;
        }

        setIsSubmitting(true);
        try {
            if (isEdit) {
                const payload = {
                    name: formData.name.trim(),
                    project_code: formData.projectCode.trim() || null,
                    location: formData.location.trim() || null,
                    status: formData.status,
                    start_date: formData.startDate || null,
                    end_date: formData.endDate || null,
                    ...(initialLogoUrl && !logoPreview && !logoFile ? { logo_url: null } : {}),
                    metadata: {
                        ...existingMetadata,
                        description: formData.description.trim()
                    }
                };

                const res = await projectApi.updateProject(id, payload);
                if (res.success === false) {
                    throw new Error(res.message || 'Failed to update project');
                }

                if (logoFile) {
                    try {
                        await projectApi.uploadLogo(id, logoFile);
                    } catch (logoErr) {
                        console.error('Failed to upload logo image:', logoErr);
                        customToast.error('Project saved but failed to upload logo image', 'Logo Upload Error');
                    }
                }

                sessionStorage.removeItem('crm_projects_list');
                sessionStorage.removeItem('crm_projects_list_time');
                window.dispatchEvent(
                    new CustomEvent('active-project-updated', {
                        detail: { id, name: payload.name, project_code: payload.project_code }
                    })
                );

                skipLeaveGuardRef.current = true;
                customToast.success(`Project "${formData.name.trim()}" updated successfully`, 'Project Updated');
                navigate(returnTarget);
            } else {
                const payload = {
                    name: formData.name.trim(),
                    project_code: formData.projectCode.trim() || undefined,
                    location: formData.location.trim() || undefined,
                    status: formData.status,
                    start_date: formData.startDate || undefined,
                    end_date: formData.endDate || undefined,
                    metadata: {
                        description: formData.description.trim(),
                        employer: user?.organization_name || user?.user_name || 'System'
                    }
                };

                const res = await projectApi.createProject(payload);

                if (res.success || res.project_id || res.project) {
                    const createdId = res.project_id || res.project?.id || res.project?.project_id || res.id;

                    // If logo was attached, upload it
                    if (logoFile && createdId) {
                        try {
                            await projectApi.uploadLogo(createdId, logoFile);
                        } catch (logoErr) {
                            console.error('Failed to upload logo image:', logoErr);
                        }
                    }

                    // Invalidate session cache
                    sessionStorage.removeItem('crm_projects_list');
                    sessionStorage.removeItem('crm_projects_list_time');

                    skipLeaveGuardRef.current = true;
                    customToast.success(`Project "${formData.name.trim()}" created successfully`, 'Project Created');
                    navigate(createdId ? `/projects/${createdId}` : '/projects');
                } else {
                    throw new Error(res.message || 'Failed to create project');
                }
            }
        } catch (error) {
            console.error(isEdit ? 'Failed to update project:' : 'Failed to create project:', error);
            const msg = error.response?.data?.message || error.message || (isEdit ? 'Failed to update project' : 'Failed to create project');
            customToast.error(msg, isEdit ? 'Update Failed' : 'Creation Failed');
        } finally {
            setIsSubmitting(false);
        }
    };

    const statusOptions = useMemo(() => {
        const base = isEdit ? EDIT_STATUS_OPTIONS : CREATE_STATUS_OPTIONS;
        if (formData.status && !base.some((opt) => opt.value === formData.status)) {
            return [...base, { label: formData.status, value: formData.status }];
        }
        return base;
    }, [isEdit, formData.status]);

    if (!canCreateProject) {
        return (
            <AccessRestricted
                type="permission_denied"
                title="Access Restricted"
                message={isEdit ? 'You do not have permission to edit projects.' : 'You do not have permission to create projects.'}
                redirectTo="/projects"
                redirectLabel="Back to Projects"
            />
        );
    }

    return (
        <div className="w-full flex-1 overflow-y-auto bg-white dark:bg-[#0d1117] min-h-full">
            {/* Sticky Header & Action Bar aligned with Form Width */}
            <div className="sticky top-0 z-20 bg-white/95 dark:bg-[#0d1117]/95 backdrop-blur-md border-b border-gray-200 dark:border-white/10">
                <div className="w-full px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                        <button
                            type="button"
                            onClick={handleLeaveRequest}
                            disabled={isSubmitting}
                            className="p-1.5 rounded-lg border border-gray-200 dark:border-white/10 text-gray-500 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/5 transition-colors cursor-pointer disabled:opacity-50"
                            title="Back to Projects"
                        >
                            <ArrowLeft size={16} />
                        </button>
                        <div className="min-w-0">
                            <h1 className="text-base sm:text-lg font-bold text-gray-900 dark:text-white tracking-tight truncate">
                                {isEdit ? 'Edit Project' : 'Create New Project'}
                            </h1>
                        </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                        <button
                            type="button"
                            onClick={handleLeaveRequest}
                            disabled={isSubmitting}
                            className="px-3.5 py-1.5 border border-gray-200 dark:border-white/10 rounded-lg text-xs font-semibold text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 transition-colors cursor-pointer disabled:opacity-50"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            form="createProjectForm"
                            disabled={isSubmitting || isLoadingProject || Boolean(loadError)}
                            className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg shadow-xs transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                        >
                            {isSubmitting ? (
                                <Loader2 size={14} className="animate-spin" />
                            ) : isEdit ? (
                                <Save size={14} />
                            ) : (
                                <Plus size={14} />
                            )}
                            <span>
                                {isEdit
                                    ? isSubmitting
                                        ? 'Saving...'
                                        : 'Save Changes'
                                    : isSubmitting
                                    ? 'Creating...'
                                    : 'Create Project'}
                            </span>
                        </button>
                    </div>
                </div>
            </div>

            {isLoadingProject ? (
                <div className="min-h-[16rem] flex items-center justify-center text-xs text-gray-400">
                    <Loader2 size={16} className="animate-spin text-blue-500 mr-2" />
                    <span>Loading project details...</span>
                </div>
            ) : loadError ? (
                <div className="max-w-md mx-auto my-12 p-6 rounded-xl border border-red-200 dark:border-red-900/40 bg-red-50/60 dark:bg-red-950/20 text-center space-y-3">
                    <p className="text-xs font-semibold text-red-600 dark:text-red-400">{loadError}</p>
                    <button
                        type="button"
                        onClick={() => navigate('/projects')}
                        className="px-4 py-1.5 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#161b22] text-xs font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-white/5 cursor-pointer"
                    >
                        Back to Projects
                    </button>
                </div>
            ) : (
            /* Flat Numbered Form Sections */
            <form
                id="createProjectForm"
                noValidate
                onSubmit={handleSubmit}
                className="w-full px-4 sm:px-6 py-6 space-y-7"
            >
                {/* 01 General Project Information */}
                <PartySection number="01" title="General Project Information" gridClass="md:grid-cols-2">
                    <div>
                        <label className={LABEL_CLASSES}>
                            Project Name <span className="text-red-500">*</span>
                        </label>
                        <CustomInput
                            value={formData.name}
                            onChange={(e) => handleInputChange('name', e.target.value)}
                            onBlur={() => setNameTouched(true)}
                            placeholder="e.g. Skyline Residency Phase I"
                            required
                            aria-invalid={Boolean(nameError)}
                            className={
                                nameError
                                    ? '!border-red-500 dark:!border-red-500 focus:!ring-red-500 focus:!border-red-500'
                                    : ''
                            }
                        />
                        {nameError && (
                            <p role="alert" className="mt-1 flex items-center gap-1 text-[11px] font-medium text-red-600 dark:text-red-400">
                                <AlertCircle size={12} className="shrink-0" />
                                <span>{nameError}</span>
                            </p>
                        )}
                    </div>

                    <div>
                        <div className="flex items-center justify-between mb-1.5">
                            <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                                Project Code
                            </label>
                            <button
                                type="button"
                                onClick={handleGenerateCode}
                                className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer flex items-center gap-1"
                            >
                                <Sparkles size={12} /> Auto Generate
                            </button>
                        </div>
                        <CustomInput
                            value={formData.projectCode}
                            onChange={(e) => handleInputChange('projectCode', e.target.value)}
                            placeholder="e.g. SKY-01 or PRJ-2601"
                        />
                    </div>

                    <div>
                        <label className={LABEL_CLASSES}>{isEdit ? 'Status' : 'Initial Status'}</label>
                        <CustomSelect
                            value={formData.status}
                            onChange={(e) => handleInputChange('status', e.target.value)}
                            options={statusOptions}
                        />
                    </div>

                    <div>
                        <label className={LABEL_CLASSES}>Project Location</label>
                        <CustomInput
                            value={formData.location}
                            onChange={(e) => handleInputChange('location', e.target.value)}
                            placeholder="City / Site address (e.g. Downtown Site, Chennai)"
                        />
                    </div>

                    <div className="md:col-span-2">
                        <label className={LABEL_CLASSES}>Project Description</label>
                        <CustomInput
                            rows={4}
                            value={formData.description}
                            onChange={(e) => handleInputChange('description', e.target.value)}
                            placeholder="Describe project scope, specifications, or key deliverables..."
                        />
                    </div>
                </PartySection>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-7 items-start">
                    {/* 02 Timeline & Schedule */}
                    <PartySection number="02" title="Timeline & Schedule" gridClass="md:grid-cols-1">
                        <div>
                            <label className={LABEL_CLASSES}>Start Date</label>
                            <CustomDatePicker
                                value={formData.startDate}
                                onChange={(val) => handleInputChange('startDate', val.target.value)}
                            />
                        </div>

                        <div>
                            <label className={LABEL_CLASSES}>Target End Date</label>
                            <CustomDatePicker
                                value={formData.endDate}
                                onChange={(val) => handleInputChange('endDate', val.target.value)}
                            />
                        </div>

                        {durationInfo && (
                            <div>
                                <div
                                    className={`px-3 py-2 rounded-lg border flex items-center gap-2 text-xs font-medium ${
                                        durationInfo.isNegative
                                            ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900/40 text-red-600 dark:text-red-400'
                                            : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/40 text-emerald-700 dark:text-emerald-300'
                                    }`}
                                >
                                    <Clock size={14} className="shrink-0" />
                                    <div>
                                        <span className="font-semibold">Project Duration: </span>
                                        <span>{durationInfo.text}</span>
                                    </div>
                                </div>
                            </div>
                        )}
                    </PartySection>

                    {/* 03 Organisation Logo */}
                    <PartySection
                        number="03"
                        title="Organisation Logo"
                        action={
                            logoPreview ? (
                                <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
                                    Selected
                                </span>
                            ) : null
                        }
                        gridClass=""
                    >
                        <input
                            type="file"
                            ref={fileInputRef}
                            accept="image/*"
                            onChange={handleFileInputChange}
                            className="hidden"
                        />

                        <div>
                            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 mb-1.5">
                                <label className="text-xs font-semibold text-gray-700 dark:text-gray-300 shrink-0">
                                    Logo File
                                </label>
                                <span className="text-[11px] text-gray-400 dark:text-gray-500 font-normal leading-tight">
                                    This logo will automatically feature on all DPR (Daily Progress Reports), PDF exports, and project headers.
                                </span>
                            </div>
                            {logoPreview ? (
                                <div className="h-24 px-3 bg-gray-50 dark:bg-[#161b22] border border-gray-200 dark:border-white/10 rounded-lg flex items-center justify-between gap-3">
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className="w-16 h-16 rounded-md bg-white dark:bg-[#0d1117] border border-gray-200 dark:border-white/10 flex items-center justify-center p-1.5 shrink-0">
                                            <img
                                                src={logoPreview}
                                                alt="Project Logo Preview"
                                                className="max-h-full max-w-full object-contain"
                                            />
                                        </div>
                                        <div className="min-w-0">
                                            <p className="text-xs font-semibold text-gray-800 dark:text-gray-200 truncate">
                                                {logoFile?.name || 'Organisation Logo'}
                                            </p>
                                            <p className="text-[11px] text-gray-400 mt-0.5">Ready for upload</p>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-1 shrink-0">
                                        <button
                                            type="button"
                                            onClick={() => setShowFullLogoModal(true)}
                                            className="p-1.5 rounded-md text-gray-500 hover:text-blue-600 hover:bg-blue-50 dark:text-gray-400 dark:hover:text-blue-400 dark:hover:bg-blue-500/10 transition-colors cursor-pointer"
                                            title="View Full Logo"
                                        >
                                            <Eye size={14} />
                                        </button>
                                        <button
                                            type="button"
                                            onClick={removeLogo}
                                            className="p-1.5 rounded-md text-gray-500 hover:text-red-600 hover:bg-red-50 dark:text-gray-400 dark:hover:text-red-400 dark:hover:bg-red-500/10 transition-colors cursor-pointer"
                                            title="Remove Logo"
                                        >
                                            <Trash2 size={14} />
                                        </button>
                                    </div>
                                </div>
                            ) : (
                                <div
                                    onDragOver={handleDragOver}
                                    onDragLeave={handleDragLeave}
                                    onDrop={handleDrop}
                                    onClick={() => fileInputRef.current?.click()}
                                    className={`w-full h-24 border border-dashed rounded-lg px-4 flex items-center gap-3 transition-all cursor-pointer group ${
                                        isDragging
                                            ? 'border-blue-500 bg-blue-500/10'
                                            : 'border-gray-300 dark:border-white/15 hover:border-blue-500 dark:hover:border-blue-400 bg-gray-50/60 dark:bg-[#161b22]'
                                    }`}
                                >
                                    <div className="p-2 bg-white dark:bg-[#0d1117] rounded-lg border border-gray-200 dark:border-white/10 text-gray-500 group-hover:text-blue-500 dark:group-hover:text-blue-400 transition-colors shrink-0">
                                        <Upload size={16} />
                                    </div>
                                    <div className="min-w-0">
                                        <p className="text-xs font-semibold text-gray-700 dark:text-gray-200 truncate">
                                            {isDragging ? 'Drop logo image here' : 'Click or Drag & Drop Logo'}
                                        </p>
                                        <p className="text-[11px] text-gray-400 mt-0.5 truncate">
                                            PNG, JPG, WEBP or SVG (Max 5MB)
                                        </p>
                                    </div>
                                </div>
                            )}
                        </div>
                    </PartySection>
                </div>
            </form>
            )}

            {/* Unsaved Changes Confirm Modal */}
            <ConfirmModal
                isOpen={showLeaveConfirm}
                onClose={() => setShowLeaveConfirm(false)}
                onConfirm={() => {
                    skipLeaveGuardRef.current = true;
                    setShowLeaveConfirm(false);
                    navigate(returnTarget);
                }}
                variant="warning"
                title="Discard unsaved changes?"
                message={
                    isEdit
                        ? 'You have unsaved changes to this project. Leaving now will discard them.'
                        : 'You have entered project details that have not been saved yet. Leaving now will discard them.'
                }
                confirmText="Discard Changes"
                cancelText="Keep Editing"
            />

            {/* Full Image Preview Modal */}
            {showFullLogoModal && logoPreview && (
                <div
                    className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
                    onClick={() => setShowFullLogoModal(false)}
                >
                    <div
                        className="relative bg-white dark:bg-[#161b22] border border-gray-200 dark:border-white/10 rounded-xl max-w-xl w-full p-5 shadow-2xl"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between pb-3 border-b border-gray-200 dark:border-white/10 mb-3">
                            <h3 className="text-xs font-bold text-gray-900 dark:text-white flex items-center gap-2">
                                <ImageIcon size={15} className="text-blue-500" />
                                Organisation Logo Preview
                            </h3>
                            <button
                                type="button"
                                onClick={() => setShowFullLogoModal(false)}
                                className="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-white rounded-lg cursor-pointer"
                            >
                                <X size={16} />
                            </button>
                        </div>
                        <div className="bg-gray-50 dark:bg-[#0d1117] border border-gray-200 dark:border-white/10 rounded-xl p-6 flex items-center justify-center max-h-[380px]">
                            <img src={logoPreview} alt="Full Logo" className="max-h-[320px] max-w-full object-contain" />
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default CreateProject;
