import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
    ArrowLeft, Package, Layers, Calculator, Edit2, Trash2, Archive, RotateCcw,
    DollarSign, Calendar, History, Plus, Loader2, GitCompare, X, Info,
    ChevronDown, ChevronUp, Save, CheckCircle2, AlertTriangle, Camera,
    MoreVertical, Maximize2, User, Wrench, Pencil
} from 'lucide-react';
import catalogApi from '../../services/resourcesApi';
import { useAuth } from '../../context/AuthContext';
import catalogCache from './resourcesCache';
import { showCatalogErrorToast } from './resourcesErrors';
import { formatMoney, formatQuantity, formatDatePlain, getTodayDateStr, CATALOG_CATEGORY_OPTIONS, formatCategoryLabel } from './resourcesFormat';
import { customToast } from '../../utils/toast';
import ReasonModal from './ReasonModal';
import ChangeLogSection from './ChangeLogSection';
import { PACKAGING_UNIT_CODES } from './ActivityDetailView';
import CategoryBadge from './CategoryBadge';
import ImageAdjustModal from '../../components/ImageAdjustModal';
import PartySection from '../../components/PartySection';
import PartyReadOnlyField from '../../components/PartyReadOnlyField';
import CustomTable from '../../components/CustomTable';

const EDIT_INPUT_CLS =
    'w-full bg-white dark:bg-[#161b22] border border-gray-200 dark:border-gh-border rounded-lg px-2.5 py-1.5 text-sm font-medium text-gray-900 dark:text-gray-100 placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 transition-colors';
const EDIT_LABEL_CLS =
    'block text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1';
const FIELD_LABEL_CLS = 'text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider block';
const FORM_INPUT_CLS = 'w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#0d1117] text-xs';
const MODAL_INPUT_CLS = 'w-full px-2.5 py-1.5 text-xs border rounded-lg bg-white dark:bg-[#0d1117] border-gray-300 dark:border-gh-border text-gray-900 dark:text-gray-100';
const ADD_FORM_CLS = 'p-4 rounded-lg border border-blue-200 dark:border-blue-500/20 bg-blue-50/40 dark:bg-blue-500/[0.04] space-y-3 text-xs animate-fade-in';
const PRIMARY_BTN_CLS = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white transition cursor-pointer shadow-xs';
const ICON_EDIT_CLS = 'p-1.5 rounded-md text-gray-400 hover:text-blue-500 hover:bg-blue-50 dark:hover:bg-blue-500/10 cursor-pointer';
const ICON_DEL_CLS = 'p-1.5 rounded-md text-gray-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer';

const revokeRef = (ref) => {
    if (ref.current) {
        URL.revokeObjectURL(ref.current);
        ref.current = null;
    }
};

export default function CatalogDetailPage(props) {
    const { isAdmin, hasPermission } = useAuth();
    const canWrite = typeof props.canWrite === 'boolean'
        ? props.canWrite
        : (isAdmin || hasPermission('resources', 2));

    return props.type === 'activity'
        ? <ActivityDetailBody {...props} canWrite={canWrite} />
        : <ResourceDetailBody {...props} canWrite={canWrite} />;
}

function useCatalogCategories() {
    const [categories, setCategories] = useState(() => catalogCache.getCategories() || CATALOG_CATEGORY_OPTIONS);
    useEffect(() => {
        const cached = catalogCache.getCategories();
        if (cached?.length > 0) {
            setCategories(cached);
            return;
        }
        catalogApi.listCategories().then((list) => {
            if (Array.isArray(list) && list.length > 0) {
                catalogCache.setCategories(list);
                setCategories(list);
            }
        }).catch(() => {});
    }, []);
    return categories;
}

function useCopyCode(code, label) {
    const [copied, setCopied] = useState(false);
    const copy = () => {
        if (!code) return;
        navigator.clipboard.writeText(String(code));
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
        customToast.info(`${label} code copied`, 'Copied');
    };
    return [copied, copy];
}

function useCatalogImage({ entity, setEntity, isNew, entityLabel, uploadImage, removeImage, invalidateCache, onUpdated }) {
    const [uploadingImage, setUploadingImage] = useState(false);
    const [showImageMenu, setShowImageMenu] = useState(false);
    const [showLightbox, setShowLightbox] = useState(false);
    const [adjustSource, setAdjustSource] = useState(null);
    const [pendingImageFile, setPendingImageFile] = useState(null);
    const [pendingImagePreview, setPendingImagePreview] = useState(null);

    const fileInputRef = useRef(null);
    const imageMenuRef = useRef(null);
    const adjustUrlRef = useRef(null);
    const pendingPreviewUrlRef = useRef(null);
    const optimisticUrlRef = useRef(null);
    const uploadSeqRef = useRef(0);

    useEffect(() => {
        const handleClickOutside = (e) => {
            if (imageMenuRef.current && !imageMenuRef.current.contains(e.target)) setShowImageMenu(false);
        };
        const handleKeyDown = (e) => {
            if (e.key === 'Escape') {
                setShowLightbox(false);
                setShowImageMenu(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleKeyDown);
            revokeRef(adjustUrlRef);
            revokeRef(pendingPreviewUrlRef);
            revokeRef(optimisticUrlRef);
        };
    }, []);

    const clearAdjustSource = useCallback(() => {
        revokeRef(adjustUrlRef);
        setAdjustSource(null);
    }, []);

    const setPendingImage = useCallback((file) => {
        revokeRef(pendingPreviewUrlRef);
        if (file) {
            const url = URL.createObjectURL(file);
            pendingPreviewUrlRef.current = url;
            setPendingImageFile(file);
            setPendingImagePreview(url);
        } else {
            setPendingImageFile(null);
            setPendingImagePreview(null);
        }
    }, []);

    const commitUploadedImage = async (file) => {
        if (isNew) {
            setPendingImage(file);
            if (fileInputRef.current) fileInputRef.current.value = '';
            return;
        }
        if (!entity?.id) return;

        const seq = ++uploadSeqRef.current;
        const previousImageUrl = entity.image_url;
        revokeRef(optimisticUrlRef);
        const localUrl = URL.createObjectURL(file);
        optimisticUrlRef.current = localUrl;
        setEntity(prev => ({ ...prev, image_url: localUrl }));

        try {
            setUploadingImage(true);
            const updated = await uploadImage(entity.id, file);
            if (seq !== uploadSeqRef.current) {
                URL.revokeObjectURL(localUrl);
                return;
            }
            if (updated?.image_url) {
                const swapRemote = () => {
                    if (seq !== uploadSeqRef.current) {
                        URL.revokeObjectURL(localUrl);
                        return;
                    }
                    setEntity(prev => (prev?.image_url === localUrl ? { ...prev, image_url: updated.image_url } : prev));
                    if (optimisticUrlRef.current === localUrl) revokeRef(optimisticUrlRef);
                };
                const preload = new Image();
                preload.onload = swapRemote;
                preload.onerror = swapRemote;
                preload.src = updated.image_url;
                customToast.success(`${entityLabel} image updated successfully`, 'Image Saved');
                onUpdated?.();
            }
        } catch (err) {
            if (seq === uploadSeqRef.current) {
                setEntity(prev => (prev?.image_url === localUrl ? { ...prev, image_url: previousImageUrl } : prev));
                if (optimisticUrlRef.current === localUrl) revokeRef(optimisticUrlRef);
                showCatalogErrorToast(err, 'Failed to upload image');
            } else {
                URL.revokeObjectURL(localUrl);
            }
        } finally {
            if (seq === uploadSeqRef.current) setUploadingImage(false);
            if (fileInputRef.current) fileInputRef.current.value = '';
        }
    };

    const handleImageUpload = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (file.size > 30 * 1024 * 1024) {
            customToast.error('Selected image exceeds 30MB limit. Please choose an image under 30MB.', 'File Too Large');
            if (fileInputRef.current) fileInputRef.current.value = '';
            return;
        }
        if (file.type === 'image/gif') {
            customToast.info('GIFs are uploaded as-is', 'GIF Upload');
            await commitUploadedImage(file);
            return;
        }
        revokeRef(adjustUrlRef);
        const url = URL.createObjectURL(file);
        adjustUrlRef.current = url;
        setAdjustSource({ file, url });
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    const handleAdjustApply = async (file) => {
        clearAdjustSource();
        await commitUploadedImage(file);
    };

    const handleRemoveImage = async () => {
        if (isNew) {
            setPendingImage(null);
            setShowImageMenu(false);
            setShowLightbox(false);
            return;
        }
        if (!entity?.id) return;
        const seq = ++uploadSeqRef.current;
        revokeRef(optimisticUrlRef);
        const previousImageUrl = entity.image_url;
        setEntity(prev => ({ ...prev, image_url: null }));
        setShowImageMenu(false);
        setShowLightbox(false);
        invalidateCache?.();
        customToast.success(`${entityLabel} image removed`, 'Image Removed');
        try {
            await removeImage(entity.id);
            onUpdated?.();
        } catch (err) {
            if (seq === uploadSeqRef.current) {
                setEntity(prev => (prev?.image_url === null ? { ...prev, image_url: previousImageUrl } : prev));
            }
            showCatalogErrorToast(err, 'Failed to remove image');
        }
    };

    return {
        uploadingImage, showImageMenu, setShowImageMenu, showLightbox, setShowLightbox,
        adjustSource, pendingImageFile, pendingImagePreview,
        fileInputRef, imageMenuRef, optimisticUrlRef,
        clearAdjustSource, handleImageUpload, handleAdjustApply, handleRemoveImage
    };
}

function CatalogDetailHeader({
    entity, entityLabel, isEditing, isNew, canWrite, scope, isBehind, savingDetails,
    showDetails, onToggleDetails, onBack, onSave, onCancel, onEdit, onAction, onSync,
    canSave, nameValue, namePlaceholder, onNameChange, metaBadge = null, summary = null
}) {
    const pluralLabel = entityLabel === 'Resource' ? 'Resources' : 'Activities';

    return (
        <>
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 flex-1 min-w-0">
                    {onBack && (
                        <button
                            type="button"
                            onClick={onBack}
                            className="p-1.5 rounded-lg text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100 hover:bg-gray-100 dark:hover:bg-gh-hover transition-colors cursor-pointer shrink-0"
                            title={`Back to ${pluralLabel} list`}
                        >
                            <ArrowLeft size={18} />
                        </button>
                    )}

                    {isEditing || isNew ? (
                        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
                            <input
                                type="text"
                                value={nameValue}
                                onChange={(e) => onNameChange(e.target.value)}
                                placeholder={namePlaceholder}
                                className="text-lg sm:text-xl font-bold text-gray-900 dark:text-gray-100 bg-transparent border-b-2 border-blue-500 focus:outline-none focus:border-blue-600 px-1 py-0.5 w-full max-w-md placeholder:text-gray-400 placeholder:font-normal"
                                autoFocus={isNew}
                                required
                            />
                            {!isNew && (
                                <>
                                    <span className="font-mono font-bold text-xs text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-gh-subtle px-2 py-0.5 rounded border border-gray-200 dark:border-gh-border">
                                        {entity.code}
                                    </span>
                                    {metaBadge}
                                </>
                            )}
                        </div>
                    ) : (
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-gray-100 leading-tight truncate">
                                {entity.name}
                            </h1>
                            <span className="font-mono font-bold text-xs text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-gh-subtle px-2 py-0.5 rounded border border-gray-200 dark:border-gh-border">
                                {entity.code}
                            </span>
                            {metaBadge}
                            <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border ${
                                entity.status === 'active'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200/60 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/40'
                                    : 'bg-amber-50 text-amber-700 border-amber-200/70 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/40'
                            }`}>
                                {entity.status}
                            </span>
                        </div>
                    )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    {isEditing || isNew ? (
                        <>
                            <button
                                type="button"
                                onClick={onCancel}
                                disabled={savingDetails}
                                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-gray-100 hover:bg-gray-200 dark:bg-gh-subtle dark:hover:bg-gh-hover text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-gh-border transition-colors cursor-pointer disabled:opacity-50"
                            >
                                <X size={13} />
                                <span>Cancel</span>
                            </button>
                            <button
                                type="button"
                                onClick={onSave}
                                disabled={savingDetails || !canSave}
                                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer shadow-xs disabled:opacity-50"
                            >
                                {savingDetails ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                                <span>{isNew ? `Create ${entityLabel}` : 'Save Changes'}</span>
                            </button>
                        </>
                    ) : (
                        <>
                            {canWrite && scope === 'project' && isBehind && onSync && (
                                <button
                                    type="button"
                                    onClick={() => onSync(entity)}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-600 text-white transition-colors cursor-pointer shadow-xs animate-pulse"
                                >
                                    <GitCompare size={12} /> Sync with Master
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={onToggleDetails}
                                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-gray-100 hover:bg-gray-200 dark:bg-gh-subtle dark:hover:bg-gh-hover text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-gh-border transition-colors cursor-pointer"
                                title={showDetails ? `Hide ${entityLabel} Overview` : `Show ${entityLabel} Overview`}
                            >
                                {showDetails ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                                <span>{showDetails ? 'Hide Details' : 'Show Details'}</span>
                            </button>
                            {canWrite && (
                                <button type="button" onClick={onEdit} className={PRIMARY_BTN_CLS}>
                                    <Edit2 size={12} />
                                    <span>Edit {entityLabel}</span>
                                </button>
                            )}
                            {canWrite && onAction && (
                                <button
                                    type="button"
                                    onClick={() => onAction(entity, entity.status === 'active' ? 'archive' : 'restore')}
                                    className={`p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 dark:hover:bg-gh-hover transition-colors cursor-pointer ${
                                        entity.status === 'active' ? 'hover:text-amber-600' : 'hover:text-emerald-600'
                                    }`}
                                    title={`${entity.status === 'active' ? 'Archive' : 'Restore'} ${entityLabel}`}
                                >
                                    {entity.status === 'active' ? <Archive size={15} /> : <RotateCcw size={15} />}
                                </button>
                            )}
                        </>
                    )}
                </div>
            </div>

            {!isEditing && !isNew && !showDetails && summary}
        </>
    );
}

function CatalogImageCard({ controller, imageUrl, previewUrl, name, canWrite, isEditing, isNew, entityLabel }) {
    const activeSrc = isNew ? previewUrl : imageUrl;
    const {
        uploadingImage, showImageMenu, setShowImageMenu, setShowLightbox, adjustSource,
        fileInputRef, imageMenuRef, clearAdjustSource, handleImageUpload, handleAdjustApply, handleRemoveImage
    } = controller;

    return (
        <>
            <div className="relative group shrink-0 w-full lg:w-64 xl:w-72 aspect-square rounded-2xl border border-gray-200 dark:border-gh-border bg-white overflow-hidden shadow-xs flex flex-col">
                {activeSrc ? (
                    <>
                        <div className="relative flex-1 w-full h-full cursor-pointer overflow-hidden" onClick={() => setShowLightbox(true)} title="Click to view fullscreen">
                            <img src={activeSrc} alt={name || `${entityLabel} photo`} decoding="async" fetchPriority="high" className="absolute inset-0 w-full h-full object-contain bg-white p-1.5" />
                        </div>

                        {canWrite && (isEditing || isNew) && (
                            <div className="absolute top-2.5 right-2.5 z-10" ref={imageMenuRef}>
                                <button
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); setShowImageMenu(prev => !prev); }}
                                    className="p-1.5 rounded-lg bg-black/40 hover:bg-black/65 text-white backdrop-blur-md transition-all shadow-xs cursor-pointer"
                                    title="Image options"
                                >
                                    <MoreVertical size={15} />
                                </button>

                                {showImageMenu && (
                                    <div className="absolute right-0 mt-1.5 w-40 rounded-xl bg-white dark:bg-[#161b22] border border-gray-200 dark:border-gh-border shadow-xl py-1 z-20 text-xs animate-scale-in" onClick={(e) => e.stopPropagation()}>
                                        <button type="button" onClick={() => { setShowImageMenu(false); setShowLightbox(true); }} className="w-full flex items-center gap-2 px-3 py-2 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gh-hover text-left transition-colors cursor-pointer">
                                            <Maximize2 size={13} className="text-gray-500" /><span>View Fullscreen</span>
                                        </button>
                                        <button type="button" onClick={() => { setShowImageMenu(false); fileInputRef.current?.click(); }} disabled={uploadingImage} className="w-full flex items-center gap-2 px-3 py-2 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gh-hover text-left transition-colors cursor-pointer">
                                            <Camera size={13} className="text-gray-500" /><span>Change Photo</span>
                                        </button>
                                        <div className="my-1 border-t border-gray-100 dark:border-gh-border" />
                                        <button type="button" onClick={() => { setShowImageMenu(false); handleRemoveImage(); }} disabled={uploadingImage} className="w-full flex items-center gap-2 px-3 py-2 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-left transition-colors cursor-pointer">
                                            <Trash2 size={13} /><span>Remove Photo</span>
                                        </button>
                                    </div>
                                )}
                            </div>
                        )}
                    </>
                ) : canWrite && (isEditing || isNew) ? (
                    <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={uploadingImage}
                        className="w-full h-full flex-1 border-2 border-dashed border-gray-300 dark:border-gh-border hover:border-blue-500 dark:hover:border-blue-400 rounded-2xl flex flex-col items-center justify-center gap-2.5 p-6 text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors cursor-pointer group bg-gray-50/50 dark:bg-gh-subtle/40"
                        title={`Upload ${entityLabel} Photo`}
                    >
                        {uploadingImage ? (
                            <div className="flex flex-col items-center gap-2">
                                <Loader2 size={24} className="animate-spin text-blue-500" />
                                <span className="text-xs font-medium text-gray-500">Uploading...</span>
                            </div>
                        ) : (
                            <>
                                <div className="w-12 h-12 rounded-full bg-gray-100 dark:bg-gh-border/50 flex items-center justify-center group-hover:scale-110 transition-transform">
                                    <Camera size={20} className="text-gray-400 group-hover:text-blue-500" />
                                </div>
                                <div className="text-center px-3">
                                    <span className="text-xs font-semibold block text-gray-700 dark:text-gray-300">Add Photo</span>
                                    <span className="text-[10px] text-gray-400 block mt-0.5">PNG, JPG up to 30MB</span>
                                </div>
                            </>
                        )}
                    </button>
                ) : (
                    <div className="w-full h-full flex-1 border-2 border-dashed border-gray-200 dark:border-gh-border rounded-2xl flex flex-col items-center justify-center gap-2 p-6 text-gray-400 bg-gray-50/50 dark:bg-gh-subtle/40">
                        <div className="w-12 h-12 rounded-full bg-gray-100 dark:bg-gh-border/50 flex items-center justify-center">
                            <Camera size={20} className="text-gray-400" />
                        </div>
                        <span className="text-xs font-medium text-gray-500 dark:text-gray-400">No photo available</span>
                    </div>
                )}
                <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/jpg,image/webp,image/gif" onChange={handleImageUpload} className="hidden" />
            </div>

            {adjustSource?.file && (
                <ImageAdjustModal
                    file={adjustSource.file}
                    initialUrl={adjustSource.url}
                    maxSize={1200}
                    onCancel={clearAdjustSource}
                    onApply={handleAdjustApply}
                    title={name || `${entityLabel} Photo`}
                />
            )}
        </>
    );
}

function CatalogTabs({ tabs, active, onChange, actions }) {
    return (
        <div className="border-b border-gray-200 dark:border-gh-border flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-6 overflow-x-auto">
                {tabs.map(({ id, icon: Icon, label, count }) => (
                    <button
                        key={id}
                        type="button"
                        onClick={() => onChange(id)}
                        className={`pb-2.5 px-1 text-xs font-semibold border-b-2 flex items-center gap-2 transition-colors cursor-pointer shrink-0 ${
                            active === id
                                ? 'border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400 font-bold'
                                : 'border-transparent text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'
                        }`}
                    >
                        <Icon size={15} />
                        <span>{count !== undefined ? `${label} ${count}` : label}</span>
                    </button>
                ))}
            </div>
            {actions && <div className="pb-1.5 flex items-center gap-2 shrink-0">{actions}</div>}
        </div>
    );
}

function CatalogLightbox({ isOpen, imageUrl, title, code, alt, onClose }) {
    if (!isOpen || !imageUrl) return null;
    return (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex flex-col items-center justify-center p-4 animate-fade-in" onClick={onClose}>
            <div className="absolute top-4 right-4 flex items-center gap-2 z-10" onClick={(e) => e.stopPropagation()}>
                <button type="button" onClick={onClose} className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer" title="Close (Esc)">
                    <X size={20} />
                </button>
            </div>
            <div className="max-w-4xl max-h-[85vh] flex flex-col items-center justify-center select-none" onClick={(e) => e.stopPropagation()}>
                <img src={imageUrl} alt={alt} className="max-w-full max-h-[75vh] object-contain rounded-xl shadow-2xl" />
                <div className="mt-3 text-center">
                    <span className="text-white text-sm font-semibold block">{title}</span>
                    <span className="text-white/60 text-xs font-mono">{code}</span>
                </div>
            </div>
        </div>
    );
}

function CategoryField({ value, editValue, isEditing, isNew, disabled, categories, onChange }) {
    if (isEditing || isNew) {
        return (
            <div>
                <label className={EDIT_LABEL_CLS}>Category <span className="text-red-500">*</span></label>
                <select value={editValue} onChange={(e) => onChange(e.target.value)} disabled={disabled} className={`${EDIT_INPUT_CLS} disabled:opacity-60 disabled:cursor-default`} required>
                    <option value="">Select Category...</option>
                    {categories.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
                </select>
            </div>
        );
    }
    return (
        <div>
            <span className={FIELD_LABEL_CLS}>Category</span>
            <div className="mt-1"><CategoryBadge category={value} categories={categories} /></div>
        </div>
    );
}

function CatalogNotesSection({ isEditing, isNew, description, remarks, editDescription, editRemarks, onDescriptionChange, onRemarksChange, descLabel, descPlaceholder, remarksLabel, remarksPlaceholder }) {
    return (
        <PartySection number="03" title="Description & Notes" gridClass="md:grid-cols-2" compact>
            {isEditing || isNew ? (
                <>
                    <div>
                        <label className={EDIT_LABEL_CLS}>{descLabel}</label>
                        <textarea rows={2} value={editDescription} onChange={(e) => onDescriptionChange(e.target.value)} placeholder={descPlaceholder} className={`${EDIT_INPUT_CLS} resize-none`} />
                    </div>
                    <div>
                        <label className={EDIT_LABEL_CLS}>{remarksLabel}</label>
                        <textarea rows={2} value={editRemarks} onChange={(e) => onRemarksChange(e.target.value)} placeholder={remarksPlaceholder} className={`${EDIT_INPUT_CLS} resize-none`} />
                    </div>
                </>
            ) : (
                <>
                    <PartyReadOnlyField label={descLabel} value={description} />
                    <PartyReadOnlyField label={remarksLabel} value={remarks} />
                </>
            )}
        </PartySection>
    );
}

function CompatibleUnitOptions({ compatible, resource }) {
    return (
        <>
            {compatible.physicalMetricUnits.length > 0 && (
                <optgroup label={`Physical Metric Units (${resource?.base_unit_category || 'Metrics'})`}>
                    {compatible.physicalMetricUnits.map((u) => (
                        <option key={u.id} value={u.id}>{u.code} &mdash; {u.name}</option>
                    ))}
                </optgroup>
            )}
            {compatible.resourcePackagingUnits.length > 0 && (
                <optgroup label="Resource Packaging Conversions">
                    {compatible.resourcePackagingUnits.map((u) => (
                        <option key={u.id} value={u.id}>{u.code} &mdash; {u.name} ({u.ruleText})</option>
                    ))}
                </optgroup>
            )}
        </>
    );
}

function KindThumb({ imageUrl, kind }) {
    return (
        <div className="w-7 h-7 rounded-lg overflow-hidden border border-gray-200 dark:border-gh-border bg-gray-50 dark:bg-gh-subtle shrink-0 flex items-center justify-center">
            {imageUrl ? (
                <img src={imageUrl} alt="" className="w-full h-full object-cover" />
            ) : (
                <span className="text-gray-400">
                    {kind === 'material' ? <Package size={13} /> : kind === 'labour' ? <User size={13} /> : <Wrench size={13} />}
                </span>
            )}
        </div>
    );
}

function ResourceDetailBody({
    entity: initialResource, scope = 'master', projectId = null, units = [], canWrite,
    onBack, onUpdated, onCreated, onAction, onSync
}) {
    const isNew = canWrite && Boolean(initialResource?.isNew);
    const [resource, setResource] = useState(initialResource || {});
    const [activeTab, setActiveTab] = useState('rates');
    const [showDetails, setShowDetails] = useState(true);
    const [copiedCode, handleCopyCode] = useCopyCode(resource.code, 'Resource');

    const todayStr = useMemo(() => getTodayDateStr(), []);
    const [availableUnits, setAvailableUnits] = useState(units || []);
    const categories = useCatalogCategories();

    const [isEditing, setIsEditing] = useState(Boolean(canWrite && (initialResource?.isNew || initialResource?.startEditing)));
    const [editKind, setEditKind] = useState(initialResource?.kind || 'material');
    const [editCategory, setEditCategory] = useState(initialResource?.category || '');
    const [editCode, setEditCode] = useState(initialResource?.code || '');
    const [editName, setEditName] = useState(initialResource?.name || '');
    const [editBaseUnitId, setEditBaseUnitId] = useState(String(initialResource?.base_unit_id || (units?.[0]?.id || '')));
    const [editDescription, setEditDescription] = useState(initialResource?.description || '');
    const [editRemarks, setEditRemarks] = useState(initialResource?.remarks || '');
    const [initialRateValue, setInitialRateValue] = useState('');
    const [savingDetails, setSavingDetails] = useState(false);

    const [rates, setRates] = useState(() => (!isNew && initialResource?.id ? catalogCache.getRatesList(initialResource.id) || [] : []));
    const [ratesLoading, setRatesLoading] = useState(() => Boolean(!isNew && initialResource?.id && catalogCache.getRatesList(initialResource.id) === undefined));
    const [rateInspectDate, setRateInspectDate] = useState(getTodayDateStr());
    const [showAddRateForm, setShowAddRateForm] = useState(false);
    const [newRateValue, setNewRateValue] = useState('');
    const [newRateUnitId, setNewRateUnitId] = useState('');
    const [newRateFrom, setNewRateFrom] = useState(getTodayDateStr());
    const [newRateNote, setNewRateNote] = useState('');
    const [savingRate, setSavingRate] = useState(false);

    const [correctingRate, setCorrectingRate] = useState(null);
    const [correctRateValue, setCorrectRateValue] = useState('');
    const [correctRateFrom, setCorrectRateFrom] = useState('');
    const [correctRateTo, setCorrectRateTo] = useState('');
    const [correctRateNote, setCorrectRateNote] = useState('');
    const [isCorrectRateModalOpen, setIsCorrectRateModalOpen] = useState(false);
    const [removingRate, setRemovingRate] = useState(null);
    const [isRemoveRateModalOpen, setIsRemoveRateModalOpen] = useState(false);

    const [conversions, setConversions] = useState(() => (!isNew && initialResource?.id ? catalogCache.getConversions(initialResource.id) || [] : []));
    const [conversionsLoading, setConversionsLoading] = useState(() => Boolean(!isNew && initialResource?.id && catalogCache.getConversions(initialResource.id) === undefined));
    const [showAddConvForm, setShowAddConvForm] = useState(false);
    const [fromUnitId, setFromUnitId] = useState('');
    const [toUnitId, setToUnitId] = useState('');
    const [convFactor, setConvFactor] = useState('');
    const [convReason, setConvReason] = useState('');
    const [savingConv, setSavingConv] = useState(false);
    const [removingConv, setRemovingConv] = useState(null);
    const [isRemoveConvModalOpen, setIsRemoveConvModalOpen] = useState(false);

    const imageCtrl = useCatalogImage({
        entity: resource,
        setEntity: setResource,
        isNew,
        entityLabel: 'Resource',
        uploadImage: catalogApi.uploadResourceImage,
        removeImage: catalogApi.removeResourceImage,
        invalidateCache: () => catalogCache.invalidateResources(scope, projectId),
        onUpdated
    });

    const syncEditFields = (src) => {
        setEditCode(src.code || '');
        setEditName(src.name || '');
        setEditCategory(src.category || '');
        setEditBaseUnitId(String(src.base_unit_id || ''));
        setEditDescription(src.description || '');
        setEditRemarks(src.remarks || '');
    };

    const enterEditMode = () => {
        syncEditFields(resource);
        setIsEditing(true);
        setShowDetails(true);
    };

    useEffect(() => {
        if (units?.length > 0) {
            setAvailableUnits(units);
            if (!editBaseUnitId && units[0]?.id) setEditBaseUnitId(String(units[0].id));
        } else {
            catalogApi.listUnits().then(fresh => {
                if (Array.isArray(fresh) && fresh.length > 0) {
                    setAvailableUnits(fresh);
                    if (!editBaseUnitId && fresh[0]?.id) setEditBaseUnitId(String(fresh[0].id));
                }
            }).catch(() => {});
        }
    }, [units]);

    const reloadResource = async () => {
        if (!resource?.id) return;
        try {
            const updated = await catalogApi.getResource(resource.id);
            if (updated) {
                const preservedUrl = imageCtrl.optimisticUrlRef.current;
                const merged = preservedUrl ? { ...updated, image_url: preservedUrl } : updated;
                setResource(merged);
                syncEditFields(updated);
                return merged;
            }
        } catch (_) {}
    };

    const loadRates = async ({ force = false, silent = false } = {}) => {
        if (!resource?.id) return;
        if (!silent) setRatesLoading(true);
        try {
            const list = await catalogCache.fetchRatesList(resource.id, { force });
            setRates(list);
            const activeToday = list.find(r => {
                const from = formatDatePlain(r.effective_from);
                const to = r.effective_to ? formatDatePlain(r.effective_to) : null;
                return from <= todayStr && (!to || to >= todayStr);
            }) || null;
            catalogCache.setRate(resource.id, todayStr, activeToday);
        } catch (err) {
            if (!silent) showCatalogErrorToast(err, 'Failed to load rates');
        } finally {
            setRatesLoading(false);
        }
    };

    const loadConversions = async ({ force = false, silent = false } = {}) => {
        if (!resource?.id) return;
        if (!silent) setConversionsLoading(true);
        try {
            const list = await catalogCache.fetchConversions(resource.id, { force });
            setConversions(list);
        } catch (err) {
            if (!silent) showCatalogErrorToast(err, 'Failed to load packaging units');
        } finally {
            setConversionsLoading(false);
        }
    };

    useEffect(() => {
        if (!resource?.id) return;
        const cachedRates = catalogCache.getRatesList(resource.id);
        const cachedConvs = catalogCache.getConversions(resource.id);
        setRates(cachedRates ?? []);
        setRatesLoading(cachedRates === undefined);
        setConversions(cachedConvs ?? []);
        setConversionsLoading(cachedConvs === undefined);
        if (resource.base_unit_id) {
            setNewRateUnitId(String(resource.base_unit_id));
            setToUnitId(String(resource.base_unit_id));
        }

        let cancelled = false;
        Promise.all([
            loadRates({ silent: cachedRates !== undefined }),
            loadConversions({ silent: cachedConvs !== undefined })
        ]).then(() => {
            if (!cancelled) reloadResource();
        });
        return () => { cancelled = true; };
    }, [resource?.id]);

    const findRateOnDate = useCallback((list, targetDate) => (
        list?.find(r => {
            const from = formatDatePlain(r.effective_from);
            const to = r.effective_to ? formatDatePlain(r.effective_to) : null;
            return from <= targetDate && (!to || to >= targetDate);
        }) || null
    ), []);

    const inspectedRate = useMemo(() => findRateOnDate(rates, rateInspectDate || todayStr), [rates, rateInspectDate, todayStr, findRateOnDate]);
    const cachedTodayRate = useMemo(() => (!isNew && resource?.id ? catalogCache.getRate(resource.id, todayStr) : undefined), [isNew, resource?.id, todayStr, ratesLoading]);
    const activeTodayRate = useMemo(() => {
        if (rates?.length > 0) return findRateOnDate(rates, todayStr);
        return ratesLoading && cachedTodayRate !== undefined ? cachedTodayRate : null;
    }, [rates, ratesLoading, cachedTodayRate, todayStr, findRateOnDate]);

    const primaryPackaging = conversions?.[0] || null;

    const handleSaveDetails = async (e) => {
        e?.preventDefault?.();
        const trimmedName = editName.trim();
        const cleanCode = editCode.trim().toUpperCase();
        if (!trimmedName) return customToast.error('Resource name cannot be empty', 'Missing Name');
        if (!cleanCode) return customToast.error('Resource code cannot be empty', 'Missing Code');
        if (isNew && !editBaseUnitId) return customToast.error('Please select a base unit', 'Missing Unit');
        if (!editCategory) return customToast.error('Please select a category for this resource', 'Missing Category');

        setSavingDetails(true);
        try {
            if (isNew) {
                const created = await catalogApi.createResource({
                    projectId: scope === 'project' && projectId ? Number(projectId) : null,
                    kind: editKind,
                    category: editCategory,
                    code: cleanCode,
                    name: trimmedName,
                    baseUnitId: Number(editBaseUnitId),
                    description: editDescription.trim() || undefined,
                    remarks: editRemarks.trim() || undefined
                });
                if (imageCtrl.pendingImageFile && created?.id) {
                    try {
                        const withImg = await catalogApi.uploadResourceImage(created.id, imageCtrl.pendingImageFile);
                        if (withImg?.image_url) created.image_url = withImg.image_url;
                    } catch (_) {}
                }
                if (initialRateValue.trim() && created?.id) {
                    try {
                        await catalogApi.setRate(created.id, {
                            rate: initialRateValue.trim(),
                            unitId: Number(editBaseUnitId),
                            effectiveFrom: getTodayDateStr(),
                            note: 'Initial baseline rate'
                        });
                    } catch (_) {}
                }
                customToast.success(`Resource ${created.code} created successfully`, 'Resource Created');
                if (onCreated) onCreated(created);
                else {
                    onUpdated?.();
                    onBack?.();
                }
                return;
            }

            await catalogApi.updateResource(resource.id, {
                code: cleanCode,
                name: trimmedName,
                category: editCategory,
                baseUnitId: Number(editBaseUnitId),
                description: editDescription.trim() || undefined,
                remarks: editRemarks.trim() || undefined
            });
            customToast.success('Resource updated', 'Updated');
            setIsEditing(false);
            const fresh = await reloadResource();
            onUpdated?.(fresh);
        } catch (err) {
            showCatalogErrorToast(err, isNew ? 'Failed to create resource' : 'Failed to update resource');
        } finally {
            setSavingDetails(false);
        }
    };

    const refreshRatesAfterMutation = async () => {
        catalogCache.invalidateRate(resource.id);
        await loadRates({ force: true });
        onUpdated?.();
    };

    const handleAddRate = async (e) => {
        e.preventDefault();
        if (!newRateValue.trim() || !newRateUnitId || !newRateFrom) {
            return customToast.error('Please specify rate value, unit, and effective date', 'Missing Fields');
        }
        setSavingRate(true);
        try {
            await catalogApi.setRate(resource.id, {
                rate: newRateValue.trim(), unitId: Number(newRateUnitId),
                effectiveFrom: newRateFrom, note: newRateNote.trim() || undefined
            });
            customToast.success('Rate saved', 'Rate Saved');
            setNewRateValue('');
            setNewRateNote('');
            setShowAddRateForm(false);
            await refreshRatesAfterMutation();
        } catch (err) {
            showCatalogErrorToast(err, 'Failed to add rate');
        } finally {
            setSavingRate(false);
        }
    };

    const handleConfirmCorrectRate = async (reason) => {
        if (!correctingRate) return;
        try {
            await catalogApi.correctRate(correctingRate.id, {
                patch: {
                    rate: correctRateValue.trim(), effectiveFrom: correctRateFrom,
                    effectiveTo: correctRateTo || null, note: correctRateNote.trim() || undefined
                },
                reason
            });
            customToast.success('Rate updated', 'Rate Updated');
            setIsCorrectRateModalOpen(false);
            setCorrectingRate(null);
            await refreshRatesAfterMutation();
        } catch (err) {
            showCatalogErrorToast(err, 'Failed to update rate');
            throw err;
        }
    };

    const handleConfirmRemoveRate = async (reason) => {
        if (!removingRate) return;
        try {
            await catalogApi.removeRate(removingRate.id, reason);
            customToast.success('Rate removed', 'Rate Removed');
            setIsRemoveRateModalOpen(false);
            setRemovingRate(null);
            await refreshRatesAfterMutation();
        } catch (err) {
            showCatalogErrorToast(err, 'Failed to remove rate');
            throw err;
        }
    };

    const refreshConversionsAfterMutation = async () => {
        catalogCache.invalidateConversions(resource.id);
        await loadConversions({ force: true });
        onUpdated?.();
    };

    const handleAddConversion = async (e) => {
        e.preventDefault();
        if (!fromUnitId || !toUnitId || !convFactor.trim()) return customToast.error('Please specify unit, target unit, and factor', 'Missing Fields');
        if (fromUnitId === toUnitId) return customToast.error('Units must be different', 'Invalid Units');
        setSavingConv(true);
        try {
            await catalogApi.setConversion(resource.id, {
                fromUnitId: Number(fromUnitId), toUnitId: Number(toUnitId),
                factor: convFactor.trim(), reason: convReason.trim() || undefined
            });
            customToast.success('Packaging rule saved', 'Saved');
            setConvFactor('');
            setConvReason('');
            setShowAddConvForm(false);
            await refreshConversionsAfterMutation();
        } catch (err) {
            showCatalogErrorToast(err, 'Failed to add packaging rule');
        } finally {
            setSavingConv(false);
        }
    };

    const handleConfirmRemoveConv = async (reason) => {
        if (!removingConv) return;
        try {
            await catalogApi.removeConversion(removingConv.id, reason);
            customToast.success('Packaging rule removed', 'Removed');
            setIsRemoveConvModalOpen(false);
            setRemovingConv(null);
            await refreshConversionsAfterMutation();
        } catch (err) {
            showCatalogErrorToast(err, 'Failed to remove packaging rule');
            throw err;
        }
    };

    const isBehind = scope === 'project' && resource.parent_id && Number(resource.master_version) > Number(resource.synced_version || 0);
    const handleCancelEdit = () => {
        if (isNew) return onBack();
        setIsEditing(false);
        imageCtrl.setShowImageMenu(false);
        syncEditFields(resource);
    };

    const collapsedSummary = (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-gray-500 dark:text-gray-400 pt-1 pb-1">
            {resource.image_url && <img src={resource.image_url} alt="" className="w-5 h-5 rounded-md object-contain bg-white border border-gray-200 dark:border-gh-border shrink-0" />}
            <span>Kind: <strong className="capitalize text-gray-800 dark:text-gray-200">{resource.kind}</strong></span>
            <span>&bull;</span>
            <span>Category: <strong className="text-gray-800 dark:text-gray-200">{formatCategoryLabel(resource.category, categories)}</strong></span>
            <span>&bull;</span>
            <span>Base Unit: <strong className="font-mono text-gray-800 dark:text-gray-200">{resource.base_unit_code || '—'}</strong> ({resource.base_unit_name || 'Unit'})</span>
            <span>&bull;</span>
            <span>Packaging: <strong className="text-purple-600 dark:text-purple-400">{conversionsLoading ? 'Loading...' : `${conversions.length} rules`}</strong></span>
            <span>&bull;</span>
            <span>Rate: <strong className="font-mono text-gray-800 dark:text-gray-200">{ratesLoading ? 'Loading...' : activeTodayRate ? `₹ ${formatMoney(activeTodayRate.rate)} / ${activeTodayRate.unit_code}` : 'No rate'}</strong></span>
            <span>&bull;</span>
            <span>Scope: <strong className="text-gray-800 dark:text-gray-200">{scope === 'master' ? 'Master Standard' : `Project #${resource.project_id || projectId}`}</strong></span>
        </div>
    );

    const resourceTabs = useMemo(() => [
        { id: 'rates', icon: DollarSign, label: 'Rates', count: ratesLoading ? undefined : `(${rates.length})` },
        { id: 'packaging', icon: Package, label: 'Packaging Conversions', count: conversionsLoading ? undefined : `(${conversions.length})` },
        { id: 'history', icon: History, label: 'Audit Change Log' }
    ], [ratesLoading, rates.length, conversionsLoading, conversions.length]);

    const tabAction = activeTab === 'rates' && canWrite ? (
        <button type="button" onClick={() => setShowAddRateForm(prev => !prev)} className={PRIMARY_BTN_CLS}>
            <Plus size={13} /><span>{showAddRateForm ? 'Close' : 'Add Rate'}</span>
        </button>
    ) : activeTab === 'packaging' && canWrite ? (
        <button type="button" onClick={() => setShowAddConvForm(prev => !prev)} className={PRIMARY_BTN_CLS}>
            <Plus size={13} /><span>{showAddConvForm ? 'Close' : 'Add Unit'}</span>
        </button>
    ) : null;

    return (
        <div className="flex-1 min-h-0 flex flex-col space-y-3.5 animate-fade-in">
            <div className="space-y-2">
                <CatalogDetailHeader
                    entity={resource}
                    entityLabel="Resource"
                    isEditing={isEditing}
                    isNew={isNew}
                    canWrite={canWrite}
                    scope={scope}
                    isBehind={isBehind}
                    savingDetails={savingDetails}
                    showDetails={showDetails}
                    onToggleDetails={() => setShowDetails(prev => !prev)}
                    onBack={onBack}
                    onSave={handleSaveDetails}
                    onCancel={handleCancelEdit}
                    onEdit={enterEditMode}
                    onAction={onAction}
                    onSync={onSync}
                    canSave={Boolean(editName.trim() && (!isNew || editCode.trim()) && editCategory)}
                    nameValue={editName}
                    namePlaceholder="Resource Name (e.g. Portland Cement)"
                    onNameChange={setEditName}
                    metaBadge={(
                        <span className="capitalize font-semibold text-xs px-2 py-0.5 rounded bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300 border border-blue-200/60 dark:border-blue-800/40">
                            {resource.kind}
                        </span>
                    )}
                    summary={collapsedSummary}
                />

                {(isEditing || isNew || showDetails) && (
                    <div className="flex flex-col lg:flex-row gap-6 lg:gap-8 items-start pt-1">
                        <div className="flex-1 min-w-0 w-full space-y-3.5">
                            <PartySection number="01" title="Core Specifications" gridClass="sm:grid-cols-2" compact>
                                {isEditing || isNew ? (
                                    <div>
                                        <label className={EDIT_LABEL_CLS}>Resource Code <span className="text-red-500">*</span></label>
                                        <input type="text" value={editCode} onChange={(e) => setEditCode(e.target.value.toUpperCase())} placeholder="e.g. MAT-CEM-53" className={`${EDIT_INPUT_CLS} font-mono font-bold uppercase`} required />
                                    </div>
                                ) : (
                                    <PartyReadOnlyField label="Resource Code" value={resource.code} mono copied={copiedCode} onCopy={handleCopyCode} />
                                )}

                                {isNew ? (
                                    <div>
                                        <label className={EDIT_LABEL_CLS}>Kind <span className="text-red-500">*</span></label>
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            {[
                                                { id: 'material', label: 'Material', icon: Package },
                                                { id: 'labour', label: 'Labour', icon: User },
                                                { id: 'equipment', label: 'Equipment', icon: Wrench }
                                            ].map(({ id, label, icon: Icon }) => (
                                                <button
                                                    key={id}
                                                    type="button"
                                                    onClick={() => setEditKind(id)}
                                                    className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-all cursor-pointer ${
                                                        editKind === id
                                                            ? 'bg-blue-600 text-white border-blue-600 shadow-2xs'
                                                            : 'bg-white dark:bg-[#161b22] border-gray-200 dark:border-gh-border text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gh-hover'
                                                    }`}
                                                >
                                                    <Icon size={12} /><span>{label}</span>
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                ) : (
                                    <PartyReadOnlyField label="Kind" value={resource.kind ? `${resource.kind.charAt(0).toUpperCase()}${resource.kind.slice(1)}` : ''} />
                                )}

                                <CategoryField value={resource.category} editValue={editCategory} isEditing={isEditing} isNew={isNew} disabled={!isNew && Boolean(resource?.category)} categories={categories} onChange={setEditCategory} />

                                {isEditing || isNew ? (
                                    <div>
                                        <label className={EDIT_LABEL_CLS}>Base Unit <span className="text-red-500">*</span></label>
                                        <select value={editBaseUnitId} onChange={(e) => setEditBaseUnitId(e.target.value)} className={`${EDIT_INPUT_CLS} font-mono`} required>
                                            {availableUnits.map(u => <option key={u.id} value={u.id}>{u.code} &mdash; {u.name} ({u.category})</option>)}
                                        </select>
                                    </div>
                                ) : (
                                    <PartyReadOnlyField label="Base Unit" value={resource.base_unit_code ? `${resource.base_unit_code} (${resource.base_unit_name || 'Standard Unit'})` : ''} mono />
                                )}
                            </PartySection>

                            <PartySection number="02" title="Pricing, Packaging & Scope" gridClass="sm:grid-cols-2" compact>
                                {isNew ? (
                                    <div>
                                        <label className={EDIT_LABEL_CLS}>Initial Baseline Rate (Optional)</label>
                                        <div className="flex items-center gap-2">
                                            <div className="relative flex-1 max-w-[180px]">
                                                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 font-bold text-xs">₹</span>
                                                <input type="number" step="any" min="0" value={initialRateValue} onChange={(e) => setInitialRateValue(e.target.value)} placeholder="0.00" className={`${EDIT_INPUT_CLS} pl-6 font-mono font-bold`} />
                                            </div>
                                            <span className="text-xs text-gray-500 font-mono">/ {availableUnits.find(u => String(u.id) === String(editBaseUnitId))?.code || 'unit'}</span>
                                        </div>
                                    </div>
                                ) : (
                                    <div>
                                        <span className={FIELD_LABEL_CLS}>Current Rate (As of Today)</span>
                                        <div className="mt-0.5">
                                            {ratesLoading && cachedTodayRate === undefined ? (
                                                <span className="text-xs text-gray-400 italic inline-flex items-center gap-1.5"><Loader2 size={12} className="animate-spin text-blue-500" /> Loading active rate...</span>
                                            ) : activeTodayRate ? (
                                                <div className="flex flex-wrap items-baseline gap-2">
                                                    <span className="text-base font-mono font-bold text-gray-900 dark:text-gray-100">₹ {formatMoney(activeTodayRate.rate)}</span>
                                                    <span className="text-xs text-gray-500">/ {activeTodayRate.unit_code}</span>
                                                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-0.5 rounded"><CheckCircle2 size={11} /> Active</span>
                                                </div>
                                            ) : (
                                                <span className="text-sm text-gray-400 italic font-normal">Not specified</span>
                                            )}
                                        </div>
                                    </div>
                                )}

                                <div>
                                    <span className={FIELD_LABEL_CLS}>Packaging Conversions</span>
                                    <div className="mt-0.5">
                                        {isNew ? (
                                            <span className="text-sm text-gray-400 italic">Configured after creation</span>
                                        ) : conversionsLoading ? (
                                            <span className="text-xs text-gray-400 italic inline-flex items-center gap-1.5"><Loader2 size={12} className="animate-spin text-purple-500" /> Loading packaging...</span>
                                        ) : primaryPackaging ? (
                                            <span className="text-sm font-mono font-bold text-purple-700 dark:text-purple-300">
                                                1 {primaryPackaging.from_unit_code} = {Number(primaryPackaging.factor)} {primaryPackaging.to_unit_code}
                                                {conversions.length > 1 && <span className="text-gray-400 font-normal ml-1 text-xs">(+{conversions.length - 1} more)</span>}
                                            </span>
                                        ) : (
                                            <span className="text-sm text-gray-400 italic font-normal">Not specified</span>
                                        )}
                                    </div>
                                </div>

                                <PartyReadOnlyField label="Scope" value={scope === 'master' ? 'Master Standard' : `Project #${resource.project_id || projectId}`} />
                                <PartyReadOnlyField label="Version" value={isNew ? 'v1 (Draft)' : `v${resource.version}`} mono />
                            </PartySection>

                            <CatalogNotesSection
                                isEditing={isEditing}
                                isNew={isNew}
                                description={resource.description}
                                remarks={resource.remarks}
                                editDescription={editDescription}
                                editRemarks={editRemarks}
                                onDescriptionChange={setEditDescription}
                                onRemarksChange={setEditRemarks}
                                descLabel="Description & Specs"
                                descPlaceholder="Specifications, technical grade, standard compliance..."
                                remarksLabel="Remarks & Procurement Notes"
                                remarksPlaceholder="Procurement or handling notes..."
                            />
                        </div>

                        <CatalogImageCard
                            controller={imageCtrl}
                            imageUrl={resource.image_url}
                            previewUrl={imageCtrl.pendingImagePreview}
                            name={resource.name}
                            canWrite={canWrite}
                            isEditing={isEditing}
                            isNew={isNew}
                            entityLabel="Resource"
                        />
                    </div>
                )}
            </div>

            {!isNew ? (
                <>
                    <CatalogTabs tabs={resourceTabs} active={activeTab} onChange={setActiveTab} actions={tabAction} />
                    <div className="pt-1">
                        {activeTab === 'rates' && (
                            <div className="space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-white dark:bg-[#161b22] border border-gray-200 dark:border-white/10 text-xs">
                                    <div className="flex flex-wrap items-center gap-2 font-mono">
                                        <span className="text-gray-500 font-sans font-medium">Rate on:</span>
                                        <input type="date" value={rateInspectDate} onChange={(e) => setRateInspectDate(e.target.value)} className="px-2 py-1 text-xs border rounded-md bg-white dark:bg-[#0d1117] border-gray-200 dark:border-gh-border text-gray-900 dark:text-gray-100" />
                                        <button type="button" onClick={() => setRateInspectDate(todayStr)} className="px-2 py-1 text-[11px] font-sans font-semibold text-blue-600 hover:underline cursor-pointer">Today</button>
                                        <span className="text-gray-300 dark:text-gray-600">|</span>
                                        {ratesLoading ? (
                                            <span className="text-gray-400 italic font-sans flex items-center gap-1"><Loader2 size={11} className="animate-spin text-blue-500" /> Loading...</span>
                                        ) : inspectedRate ? (
                                            <span className="font-bold text-emerald-600 dark:text-emerald-400">₹ {formatMoney(inspectedRate.rate)} / {inspectedRate.unit_code}</span>
                                        ) : (
                                            <span className="text-gray-400 italic font-sans">No rate active</span>
                                        )}
                                    </div>
                                </div>

                                {canWrite && showAddRateForm && (
                                    <form onSubmit={handleAddRate} className={ADD_FORM_CLS}>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                                            <div>
                                                <label className={EDIT_LABEL_CLS}>Rate (₹) *</label>
                                                <input type="number" step="any" min="0" value={newRateValue} onChange={(e) => setNewRateValue(e.target.value)} placeholder="e.g. 380.00" className={`${FORM_INPUT_CLS} font-mono font-semibold`} required />
                                            </div>
                                            <div>
                                                <label className={EDIT_LABEL_CLS}>Unit *</label>
                                                <select value={newRateUnitId} onChange={(e) => setNewRateUnitId(e.target.value)} className={`${FORM_INPUT_CLS} font-mono`} required>
                                                    {availableUnits.map(u => <option key={u.id} value={u.id}>{u.code} &mdash; {u.name}</option>)}
                                                </select>
                                            </div>
                                            <div>
                                                <label className={EDIT_LABEL_CLS}>Effective From *</label>
                                                <input type="date" value={newRateFrom} onChange={(e) => setNewRateFrom(e.target.value)} className={FORM_INPUT_CLS} required />
                                            </div>
                                            <div>
                                                <label className={EDIT_LABEL_CLS}>Note / Reference</label>
                                                <input type="text" value={newRateNote} onChange={(e) => setNewRateNote(e.target.value)} placeholder="e.g. Q1 Contract PO-892" className={FORM_INPUT_CLS} />
                                            </div>
                                        </div>
                                        <div className="flex justify-end gap-2">
                                            <button type="button" onClick={() => setShowAddRateForm(false)} className="px-3 py-1.5 rounded-lg text-xs text-gray-500 hover:bg-gray-100 dark:hover:bg-white/5 cursor-pointer">Cancel</button>
                                            <button type="submit" disabled={savingRate || !newRateValue.trim()} className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer">
                                                {savingRate && <Loader2 size={12} className="animate-spin" />}<span>Save Rate</span>
                                            </button>
                                        </div>
                                    </form>
                                )}

                                <CustomTable
                                    bordered
                                    columns={[
                                        { label: 'S.NO', headerClassName: 'w-14 text-center', resizable: false },
                                        { label: 'Status', headerClassName: 'w-28' },
                                        { label: 'Rate / Unit' },
                                        { label: 'Effective Window' },
                                        { label: 'Reference' },
                                        ...(canWrite ? [{ label: 'Actions', headerClassName: 'w-24 text-center', resizable: false }] : [])
                                    ]}
                                    isLoading={ratesLoading}
                                    loadingText="Loading rates..."
                                    isEmpty={rates.length === 0}
                                    emptyText="No rates recorded yet."
                                >
                                    {rates.map((r, idx) => {
                                        const from = formatDatePlain(r.effective_from);
                                        const to = r.effective_to ? formatDatePlain(r.effective_to) : null;
                                        const isCurrent = from <= todayStr && (!to || to >= todayStr);
                                        const isFuture = from > todayStr;
                                        return (
                                            <tr key={r.id} className="hover:bg-gray-50/80 dark:hover:bg-white/[0.02] transition-colors">
                                                <td className="px-3 py-2.5 text-center tabular-nums text-gray-400 dark:text-gray-500 font-medium">{idx + 1}</td>
                                                <td className="px-3 py-2.5">
                                                    <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] uppercase ${
                                                        isCurrent ? 'font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                                                            : isFuture ? 'font-bold bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300'
                                                            : 'font-medium bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400'
                                                    }`}>
                                                        {isCurrent ? 'Active' : isFuture ? 'Scheduled' : 'Past'}
                                                    </span>
                                                </td>
                                                <td className="px-3 py-2.5 font-mono font-bold text-gray-900 dark:text-gray-100">
                                                    ₹ {formatMoney(r.rate)} <span className="text-xs font-normal text-gray-500">/ {r.unit_code}</span>
                                                </td>
                                                <td className="px-3 py-2.5 font-mono text-gray-600 dark:text-gray-300 text-xs">
                                                    {from} &rarr; {to || <span className="text-emerald-600 dark:text-emerald-400 font-semibold">Present</span>}
                                                </td>
                                                <td className="px-3 py-2.5 text-gray-600 dark:text-gray-400">{r.note || <span className="italic text-gray-400">—</span>}</td>
                                                {canWrite && (
                                                    <td className="px-3 py-2.5 text-center">
                                                        <div className="inline-flex items-center justify-center gap-1">
                                                            <button type="button" onClick={() => { setCorrectingRate(r); setCorrectRateValue(String(r.rate)); setCorrectRateFrom(formatDatePlain(r.effective_from)); setCorrectRateTo(r.effective_to ? formatDatePlain(r.effective_to) : ''); setCorrectRateNote(r.note || ''); setIsCorrectRateModalOpen(true); }} title="Edit rate" className={ICON_EDIT_CLS}><Pencil size={13} /></button>
                                                            <button type="button" onClick={() => { setRemovingRate(r); setIsRemoveRateModalOpen(true); }} title="Remove rate" className={ICON_DEL_CLS}><Trash2 size={13} /></button>
                                                        </div>
                                                    </td>
                                                )}
                                            </tr>
                                        );
                                    })}
                                </CustomTable>
                            </div>
                        )}

                        {activeTab === 'packaging' && (
                            <div className="space-y-3">
                                {canWrite && showAddConvForm && (
                                    <form onSubmit={handleAddConversion} className={ADD_FORM_CLS}>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                                            <div>
                                                <label className={EDIT_LABEL_CLS}>Packaging Unit (From) *</label>
                                                <select value={fromUnitId} onChange={(e) => setFromUnitId(e.target.value)} className={`${FORM_INPUT_CLS} font-mono`} required>
                                                    <option value="">Select unit...</option>
                                                    {availableUnits.map(u => <option key={u.id} value={u.id}>{u.code} &mdash; {u.name}</option>)}
                                                </select>
                                            </div>
                                            <div>
                                                <label className={EDIT_LABEL_CLS}>Base Unit (To) *</label>
                                                <select value={toUnitId} onChange={(e) => setToUnitId(e.target.value)} className={`${FORM_INPUT_CLS} font-mono`} required>
                                                    {availableUnits.map(u => <option key={u.id} value={u.id}>{u.code} &mdash; {u.name}</option>)}
                                                </select>
                                            </div>
                                            <div>
                                                <label className={EDIT_LABEL_CLS}>Quantity in Base Unit *</label>
                                                <input type="number" step="any" min="0.0000000001" value={convFactor} onChange={(e) => setConvFactor(e.target.value)} placeholder="e.g. 50 (for 50 kg)" className={`${FORM_INPUT_CLS} font-mono`} required />
                                            </div>
                                            <div>
                                                <label className={EDIT_LABEL_CLS}>Packaging Note</label>
                                                <input type="text" value={convReason} onChange={(e) => setConvReason(e.target.value)} placeholder="e.g. 50 kg bag packaging" className={FORM_INPUT_CLS} />
                                            </div>
                                        </div>
                                        <div className="flex justify-end gap-2">
                                            <button type="button" onClick={() => setShowAddConvForm(false)} className="px-3 py-1.5 rounded-lg text-xs text-gray-500 hover:bg-gray-100 dark:hover:bg-white/5 cursor-pointer">Cancel</button>
                                            <button type="submit" disabled={savingConv || !convFactor.trim() || !fromUnitId} className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer">
                                                {savingConv && <Loader2 size={12} className="animate-spin" />}<span>Save Packaging</span>
                                            </button>
                                        </div>
                                    </form>
                                )}

                                <CustomTable
                                    bordered
                                    columns={[
                                        { label: 'S.NO', headerClassName: 'w-14 text-center', resizable: false },
                                        { label: 'Packaging Unit' },
                                        { label: 'Ratio to Base' },
                                        { label: 'Note' },
                                        ...(canWrite ? [{ label: 'Action', headerClassName: 'w-20 text-center', resizable: false }] : [])
                                    ]}
                                    isLoading={conversionsLoading}
                                    loadingText="Loading packaging units..."
                                    isEmpty={conversions.length === 0}
                                    emptyText="No packaging units declared for this resource."
                                >
                                    {conversions.map((c, idx) => (
                                        <tr key={c.id} className="hover:bg-gray-50/80 dark:hover:bg-white/[0.02] transition-colors">
                                            <td className="px-3 py-2.5 text-center tabular-nums text-gray-400 dark:text-gray-500 font-medium">{idx + 1}</td>
                                            <td className="px-3 py-2.5 font-mono font-bold text-gray-900 dark:text-gray-100">1 {c.from_unit_code}</td>
                                            <td className="px-3 py-2.5 font-mono text-gray-700 dark:text-gray-300">= {Number(c.factor)} {c.to_unit_code}</td>
                                            <td className="px-3 py-2.5 text-gray-600 dark:text-gray-400">{c.reason || <span className="italic text-gray-400">—</span>}</td>
                                            {canWrite && (
                                                <td className="px-3 py-2.5 text-center">
                                                    <button type="button" onClick={() => { setRemovingConv(c); setIsRemoveConvModalOpen(true); }} className={ICON_DEL_CLS} title="Remove"><Trash2 size={13} /></button>
                                                </td>
                                            )}
                                        </tr>
                                    ))}
                                </CustomTable>
                            </div>
                        )}

                        {activeTab === 'history' && <ChangeLogSection entity="resource" entityId={resource.id} />}
                    </div>
                </>
            ) : (
                <div className="py-8 px-6 text-center rounded-2xl border-2 border-dashed border-gray-200 dark:border-gh-border bg-gray-50/50 dark:bg-gh-subtle/30 mt-2">
                    <p className="text-xs font-semibold text-gray-700 dark:text-gray-300">Historical Rates, Packaging Conversions &amp; Change Logs</p>
                    <p className="text-[11px] text-gray-400 mt-1 max-w-md mx-auto">Once created, you can configure effective-dated rates, custom packaging units (e.g. bags, trips, drums), and track historical audit changes.</p>
                </div>
            )}

            <ReasonModal isOpen={isCorrectRateModalOpen} title="Edit Rate" subtitle="Modifying historical rate records requires an audit reason." confirmText="Save Rate" onClose={() => { setIsCorrectRateModalOpen(false); setCorrectingRate(null); }} onConfirm={handleConfirmCorrectRate} />
            <ReasonModal isOpen={isRemoveRateModalOpen} title="Remove Rate" subtitle="Are you sure you want to remove this scheduled rate?" confirmText="Remove" confirmCls="bg-red-600 hover:bg-red-700 text-white" onClose={() => { setIsRemoveRateModalOpen(false); setRemovingRate(null); }} onConfirm={handleConfirmRemoveRate} />
            <ReasonModal isOpen={isRemoveConvModalOpen} title="Remove Packaging Rule" subtitle="Are you sure you want to remove this packaging conversion?" confirmText="Remove" confirmCls="bg-red-600 hover:bg-red-700 text-white" onClose={() => { setIsRemoveConvModalOpen(false); setRemovingConv(null); }} onConfirm={handleConfirmRemoveConv} />

            <CatalogLightbox isOpen={imageCtrl.showLightbox} imageUrl={isNew ? imageCtrl.pendingImagePreview : resource.image_url} alt={resource.name || 'Resource photo'} title={editName || resource.name} code={editCode || resource.code} onClose={() => imageCtrl.setShowLightbox(false)} />
        </div>
    );
}

function ActivityDetailBody({
    entity: initialActivity, scope = 'master', projectId = null, units = [], canWrite,
    onBack, onUpdated, onCreated, onAction, onSync
}) {
    const isNew = canWrite && Boolean(initialActivity?.isNew);
    const [activity, setActivity] = useState(initialActivity || {});
    const [activeSection, setActiveSection] = useState('calculator');
    const [showDetails, setShowDetails] = useState(true);
    const [copiedCode, handleCopyCode] = useCopyCode(activity.code, 'Activity');
    const categories = useCatalogCategories();

    const [isEditing, setIsEditing] = useState(Boolean(canWrite && (initialActivity?.isNew || initialActivity?.startEditing)));
    const [editCode, setEditCode] = useState(initialActivity?.code || '');
    const [editName, setEditName] = useState(initialActivity?.name || '');
    const [editCategory, setEditCategory] = useState(initialActivity?.category || '');
    const [editOutputUnitId, setEditOutputUnitId] = useState(String(initialActivity?.output_unit_id || (units?.[0]?.id || '')));
    const [editDescription, setEditDescription] = useState(initialActivity?.description || '');
    const [editRemarks, setEditRemarks] = useState(initialActivity?.remarks || '');
    const [savingDetails, setSavingDetails] = useState(false);

    useEffect(() => {
        if (!editOutputUnitId && units?.length > 0) setEditOutputUnitId(String(units[0].id));
    }, [units, editOutputUnitId]);

    const [norms, setNorms] = useState([]);
    const [normsLoading, setNormsLoading] = useState(true);
    const [availableResources, setAvailableResources] = useState([]);
    const [showAddNormForm, setShowAddNormForm] = useState(false);
    const [normResId, setNormResId] = useState('');
    const [normQty, setNormQty] = useState('');
    const [normUnitId, setNormUnitId] = useState('');
    const [normWastagePct, setNormWastagePct] = useState('0');
    const [normFrom, setNormFrom] = useState(getTodayDateStr());
    const [normNote, setNormNote] = useState('');
    const [savingNorm, setSavingNorm] = useState(false);

    const [correctingNorm, setCorrectingNorm] = useState(null);
    const [correctQty, setCorrectQty] = useState('');
    const [correctUnitId, setCorrectUnitId] = useState('');
    const [correctWastagePct, setCorrectWastagePct] = useState('0');
    const [correctFrom, setCorrectFrom] = useState('');
    const [correctTo, setCorrectTo] = useState('');
    const [correctNote, setCorrectNote] = useState('');
    const [isCorrectNormModalOpen, setIsCorrectNormModalOpen] = useState(false);
    const [removingNorm, setRemovingNorm] = useState(null);
    const [isRemoveNormModalOpen, setIsRemoveNormModalOpen] = useState(false);

    const imageCtrl = useCatalogImage({
        entity: activity,
        setEntity: setActivity,
        isNew,
        entityLabel: 'Activity',
        uploadImage: catalogApi.uploadActivityImage,
        removeImage: catalogApi.removeActivityImage,
        invalidateCache: () => catalogCache.invalidateActivities(scope, projectId),
        onUpdated
    });

    const [calcDate, setCalcDate] = useState(getTodayDateStr());
    const [calcQty, setCalcQty] = useState('1');
    const [costData, setCostData] = useState(null);
    const [usageData, setUsageData] = useState(null);
    const [calculating, setCalculating] = useState(true);
    const [resourceConversions, setResourceConversions] = useState([]);

    const syncEditFields = (src) => {
        setEditCode(src.code || '');
        setEditName(src.name || '');
        setEditCategory(src.category || '');
        setEditOutputUnitId(String(src.output_unit_id || ''));
        setEditDescription(src.description || '');
        setEditRemarks(src.remarks || '');
    };

    const reloadActivity = async () => {
        if (!activity?.id) return;
        try {
            const list = await catalogApi.listActivities({ scope, projectId: scope === 'project' ? projectId : undefined });
            const updated = (list || []).find(a => a.id === activity.id);
            if (updated) {
                const preservedUrl = imageCtrl.optimisticUrlRef.current;
                const merged = preservedUrl ? { ...updated, image_url: preservedUrl } : updated;
                setActivity(merged);
                syncEditFields(updated);
                return merged;
            }
        } catch (_) {}
    };

    useEffect(() => {
        let active = true;
        const cached = catalogCache.getResources(scope, projectId);
        if (cached) setAvailableResources(cached.filter(r => r.status === 'active'));
        catalogApi.listResources({ scope, projectId: scope === 'project' ? projectId : undefined, status: 'active' })
            .then(list => { if (active) setAvailableResources(list || []); })
            .catch(err => console.error('Failed to load resources for norm picker:', err));
        return () => { active = false; };
    }, [scope, projectId]);

    const loadNorms = useCallback(async () => {
        if (!activity?.id) return;
        setNormsLoading(true);
        try {
            setNorms((await catalogApi.getNorms(activity.id)) || []);
        } catch (err) {
            showCatalogErrorToast(err, 'Failed to load composition norms');
        } finally {
            setNormsLoading(false);
        }
    }, [activity?.id]);

    useEffect(() => { loadNorms(); }, [loadNorms]);

    const selectedNormResource = useMemo(() => availableResources.find(r => String(r.id) === String(normResId)) || null, [availableResources, normResId]);
    const effectiveCategory = (isEditing || isNew) ? editCategory : activity?.category;
    const hasUnsavedCategoryChange = Boolean(isEditing && !isNew && editCategory !== (activity?.category || ''));

    const pickerResources = useMemo(() => (
        availableResources.filter((r) => (effectiveCategory ? r.category === effectiveCategory : !r.category))
    ), [availableResources, effectiveCategory]);

    useEffect(() => {
        if (normResId && !pickerResources.some(r => String(r.id) === String(normResId))) {
            setNormResId('');
            setNormUnitId('');
        }
    }, [normResId, pickerResources]);

    const correctingNormResource = useMemo(() => (
        correctingNorm ? availableResources.find(r => Number(r.id) === Number(correctingNorm.resource_id)) || null : null
    ), [availableResources, correctingNorm]);

    useEffect(() => {
        const targetRes = correctingNormResource || selectedNormResource;
        if (!targetRes?.id) {
            setResourceConversions([]);
            return;
        }
        let active = true;
        catalogApi.listConversions(targetRes.id)
            .then(resList => { if (active) setResourceConversions(resList || []); })
            .catch(() => { if (active) setResourceConversions([]); });
        return () => { active = false; };
    }, [selectedNormResource, correctingNormResource]);

    const getResourceCompatibleUnits = useCallback((res, conversionsList) => {
        if (!res || !units?.length) return { physicalMetricUnits: [], resourcePackagingUnits: [] };
        const baseCat = res.base_unit_category;
        const baseUnitId = Number(res.base_unit_id);
        const physicalMetricUnits = units.filter(u => Number(u.id) === baseUnitId || (u.category === baseCat && !PACKAGING_UNIT_CODES.has(u.code.toLowerCase())));
        const convUnitMap = new Map();
        (conversionsList || []).forEach(c => {
            const fid = Number(c.from_unit_id);
            const tid = Number(c.to_unit_id);
            const label = `1 ${c.from_unit_code} = ${Number(c.factor)} ${c.to_unit_code}`;
            if (tid === baseUnitId || c.to_unit_category === baseCat) convUnitMap.set(fid, label);
            else if (fid === baseUnitId || c.from_unit_category === baseCat) convUnitMap.set(tid, label);
        });
        const resourcePackagingUnits = units.reduce((acc, u) => {
            const uid = Number(u.id);
            if (convUnitMap.has(uid) && uid !== baseUnitId) acc.push({ ...u, ruleText: convUnitMap.get(uid) });
            return acc;
        }, []);
        return { physicalMetricUnits, resourcePackagingUnits };
    }, [units]);

    const { physicalMetricUnits, resourcePackagingUnits } = useMemo(() => getResourceCompatibleUnits(selectedNormResource, resourceConversions), [selectedNormResource, resourceConversions, getResourceCompatibleUnits]);
    const correctingCompatibleUnits = useMemo(() => getResourceCompatibleUnits(correctingNormResource, resourceConversions), [correctingNormResource, resourceConversions, getResourceCompatibleUnits]);

    useEffect(() => {
        if (selectedNormResource) setNormUnitId(String(selectedNormResource.base_unit_id || ''));
    }, [selectedNormResource]);

    const runCalculation = useCallback(async (asOfDate) => {
        if (!activity?.id) return;
        setCalculating(true);
        const targetDate = asOfDate || getTodayDateStr();
        try {
            const [costRes, usageRes] = await Promise.all([
                catalogApi.computeActivityCost(activity.id, targetDate),
                catalogApi.expectedUsage(activity.id, '1', targetDate)
            ]);
            setCostData(costRes);
            setUsageData(usageRes);
        } catch (err) {
            showCatalogErrorToast(err, 'Failed to compute activity cost or usage');
        } finally {
            setCalculating(false);
        }
    }, [activity?.id]);

    useEffect(() => {
        if (activity?.id) runCalculation(calcDate);
    }, [activity?.id, runCalculation]);

    const plannedQty = useMemo(() => {
        const parsed = parseFloat(calcQty);
        return (!isNaN(parsed) && parsed > 0) ? parsed : 1;
    }, [calcQty]);

    const mergedAnalysis = useMemo(() => {
        const costLines = costData?.lines || [];
        const usageItems = usageData?.items || [];
        if (!costLines.length && !usageItems.length) return [];

        const usageMap = new Map(usageItems.map(it => [String(it.resourceId), it]));
        const getImg = (resId) => availableResources.find(r => r.id === resId)?.image_url || null;

        const rows = costLines.map(cl => {
            const ui = usageMap.get(String(cl.resourceId));
            const baseNormQty = Number(cl.netQty || 0);
            const baseGrossQty = Number(cl.grossQty || 0);
            const rate = cl.rate != null ? Number(cl.rate) : null;
            const baseAmount = cl.amount != null ? Number(cl.amount) : null;
            const scaledRecipeGross = baseGrossQty * plannedQty;
            return {
                resourceId: cl.resourceId,
                resourceCode: cl.resourceCode,
                resourceName: cl.resourceName,
                imageUrl: getImg(cl.resourceId),
                kind: cl.kind,
                normQty: baseNormQty,
                normUnitCode: cl.unitCode,
                wastagePct: cl.wastagePct ?? 0,
                recipeNetPlanned: baseNormQty * plannedQty,
                recipeGrossPlanned: scaledRecipeGross,
                costGrossQty: scaledRecipeGross,
                costRate: rate,
                costAmount: baseAmount !== null ? baseAmount * plannedQty : (rate !== null ? scaledRecipeGross * rate : null),
                unitCostAmount: baseAmount,
                bomNetQty: (ui ? Number(ui.netQty || 0) : baseNormQty) * plannedQty,
                bomAllowanceQty: (ui ? Number(ui.allowanceQty || 0) : Math.max(0, baseGrossQty - baseNormQty)) * plannedQty,
                bomGrossQty: (ui ? Number(ui.grossQty || 0) : baseGrossQty) * plannedQty,
                bomBaseUnitCode: ui?.unitCode || ui?.baseUnitCode || cl.unitCode,
                isNormConverted: Boolean(ui?.normUnitCode && ui.normUnitCode !== (ui.unitCode || ui.baseUnitCode))
            };
        });

        usageItems.forEach(ui => {
            if (rows.some(r => String(r.resourceId) === String(ui.resourceId))) return;
            const baseNormQty = Number(ui.normQtyPerUnit || ui.netQty || 0);
            rows.push({
                resourceId: ui.resourceId,
                resourceCode: ui.resourceCode,
                resourceName: ui.resourceName,
                imageUrl: getImg(ui.resourceId),
                kind: ui.kind,
                normQty: baseNormQty,
                normUnitCode: ui.normUnitCode || ui.unitCode,
                wastagePct: ui.wastagePct ?? 0,
                recipeNetPlanned: baseNormQty * plannedQty,
                recipeGrossPlanned: baseNormQty * (1 + (ui.wastagePct || 0) / 100) * plannedQty,
                costGrossQty: null,
                costRate: null,
                costAmount: null,
                unitCostAmount: null,
                bomNetQty: Number(ui.netQty || 0) * plannedQty,
                bomAllowanceQty: Number(ui.allowanceQty || 0) * plannedQty,
                bomGrossQty: Number(ui.grossQty || 0) * plannedQty,
                bomBaseUnitCode: ui.unitCode || ui.baseUnitCode,
                isNormConverted: Boolean(ui.normUnitCode && ui.normUnitCode !== (ui.unitCode || ui.baseUnitCode))
            });
        });

        return rows;
    }, [costData, usageData, plannedQty, availableResources]);

    const dynamicTotalCost = (costData?.total || 0) * plannedQty;

    const enterEditMode = () => {
        syncEditFields(activity);
        setIsEditing(true);
        setShowDetails(true);
    };

    const handleSaveActivityDetails = async (e) => {
        e?.preventDefault?.();
        const cleanName = editName.trim();
        const cleanCode = editCode.trim().toUpperCase();
        if (!cleanName || !cleanCode || !editCategory || !editOutputUnitId) {
            return customToast.error('Code, Name, Category, and Output Unit are required.', 'Missing Fields');
        }

        setSavingDetails(true);
        try {
            if (isNew) {
                const created = await catalogApi.createActivity({
                    projectId: scope === 'project' && projectId ? Number(projectId) : null,
                    code: cleanCode, name: cleanName, category: editCategory, outputUnitId: Number(editOutputUnitId),
                    description: editDescription.trim() || undefined, remarks: editRemarks.trim() || undefined
                });
                if (imageCtrl.pendingImageFile && created?.id) {
                    try {
                        const withImg = await catalogApi.uploadActivityImage(created.id, imageCtrl.pendingImageFile);
                        if (withImg?.image_url) created.image_url = withImg.image_url;
                    } catch (_) {}
                }
                customToast.success(`Activity ${created.code} created successfully`, 'Activity Created');
                if (onCreated) onCreated(created);
                else {
                    onUpdated?.(created);
                    onBack?.();
                }
                return;
            }

            await catalogApi.updateActivity(activity.id, {
                code: cleanCode, name: cleanName, category: editCategory, outputUnitId: Number(editOutputUnitId),
                description: editDescription.trim() || null, remarks: editRemarks.trim() || null
            });
            customToast.success('Activity details updated successfully', 'Activity Saved');
            setIsEditing(false);
            const fresh = await reloadActivity();
            onUpdated?.(fresh);
            runCalculation(calcDate);
        } catch (err) {
            showCatalogErrorToast(err, isNew ? 'Failed to create activity' : 'Failed to update activity');
        } finally {
            setSavingDetails(false);
        }
    };

    const refreshNormsAfterMutation = async () => {
        await loadNorms();
        runCalculation(calcDate);
        onUpdated?.();
    };

    const handleAddNorm = async (e) => {
        e.preventDefault();
        if (hasUnsavedCategoryChange) return customToast.error('Save the updated activity category before adding composition norms.', 'Save Category First');
        if (!normResId || !normQty.trim() || !normUnitId) return customToast.error('Please select resource, unit, and enter quantity.', 'Missing Fields');

        setSavingNorm(true);
        try {
            await catalogApi.setNorm(activity.id, {
                resourceId: Number(normResId), qtyPerUnit: normQty.trim(), unitId: Number(normUnitId),
                wastagePct: normWastagePct.trim() || '0', effectiveFrom: normFrom || getTodayDateStr(), note: normNote.trim() || null
            });
            customToast.success('Composition norm added', 'Norm Added');
            setNormResId('');
            setNormQty('');
            setNormUnitId('');
            setNormWastagePct('0');
            setNormNote('');
            setShowAddNormForm(false);
            catalogCache.invalidateResources(scope, projectId);
            await refreshNormsAfterMutation();
        } catch (err) {
            showCatalogErrorToast(err, 'Failed to add norm');
        } finally {
            setSavingNorm(false);
        }
    };

    const handleOpenCorrectNorm = (norm) => {
        setCorrectingNorm(norm);
        setCorrectQty(String(Number(norm.qty_per_unit)));
        setCorrectUnitId(String(norm.unit_id));
        setCorrectWastagePct(String(Number(norm.wastage_pct || 0)));
        setCorrectFrom(norm.effective_from ? formatDatePlain(norm.effective_from) : getTodayDateStr());
        setCorrectTo(norm.effective_to ? formatDatePlain(norm.effective_to) : '');
        setCorrectNote(norm.note || '');
        setIsCorrectNormModalOpen(true);
    };

    const handleSaveCorrectNorm = async (e) => {
        e.preventDefault();
        if (!correctingNorm || !correctQty.trim() || !correctUnitId) return;
        try {
            await catalogApi.correctNorm(correctingNorm.id, {
                patch: {
                    qtyPerUnit: correctQty.trim(), unitId: Number(correctUnitId),
                    wastagePct: correctWastagePct.trim() || '0', effectiveFrom: correctFrom,
                    effectiveTo: correctTo.trim() || null, note: correctNote.trim() || null
                },
                reason: 'Corrected recipe composition'
            });
            customToast.success('Composition norm corrected', 'Norm Corrected');
            setIsCorrectNormModalOpen(false);
            setCorrectingNorm(null);
            await refreshNormsAfterMutation();
        } catch (err) {
            showCatalogErrorToast(err, 'Failed to correct norm');
        }
    };

    const handleConfirmRemoveNorm = async (reason) => {
        if (!removingNorm) return;
        try {
            await catalogApi.removeNorm(removingNorm.id, reason);
            customToast.success('Norm line removed', 'Norm Removed');
            setIsRemoveNormModalOpen(false);
            setRemovingNorm(null);
            await refreshNormsAfterMutation();
        } catch (err) {
            showCatalogErrorToast(err, 'Failed to remove norm');
            throw err;
        }
    };

    const isBehind = scope === 'project' && activity.parent_id && Number(activity.master_version) > Number(activity.synced_version || 0);
    const handleCancelEdit = () => {
        if (isNew) return onBack();
        setIsEditing(false);
        imageCtrl.setShowImageMenu(false);
        syncEditFields(activity);
    };

    const collapsedSummary = (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-gray-500 dark:text-gray-400 pt-1 pb-1">
            {activity.image_url && <img src={activity.image_url} alt="" className="w-5 h-5 rounded-md object-contain bg-white border border-gray-200 dark:border-gh-border shrink-0" />}
            <span>Category: <strong className="text-gray-800 dark:text-gray-200">{formatCategoryLabel(activity.category, categories)}</strong></span>
            <span>&bull;</span>
            <span>Output: <strong className="font-mono text-gray-800 dark:text-gray-200">{activity.output_unit_code || '—'}</strong> ({activity.output_unit_name || 'Unit'})</span>
            <span>&bull;</span>
            <span>Recipe: <strong className="text-blue-600 dark:text-blue-400">{normsLoading ? 'Loading...' : `${norms.length} lines`}</strong></span>
            <span>&bull;</span>
            <span>Unit Cost: <strong className="font-mono text-gray-800 dark:text-gray-200">{calculating || !costData ? 'Computing...' : `₹ ${formatMoney(costData?.total || 0)} / ${activity.output_unit_code || 'unit'}`}</strong></span>
            <span>&bull;</span>
            <span>Scope: <strong className="text-gray-800 dark:text-gray-200">{activity.project_id ? `Project #${activity.project_id}` : 'Master Standard'}</strong></span>
        </div>
    );

    const activityTabs = useMemo(() => [
        { id: 'calculator', icon: Calculator, label: 'Cost & Usage Calculator' },
        { id: 'norms', icon: Layers, label: 'Composition Norms', count: normsLoading ? undefined : `(${norms.length})` },
        { id: 'changelog', icon: History, label: 'Audit Change Log' }
    ], [normsLoading, norms.length]);

    const tabAction = activeSection === 'norms' && canWrite ? (
        <button type="button" onClick={() => setShowAddNormForm(prev => !prev)} className={PRIMARY_BTN_CLS}>
            <Plus size={13} /><span>{showAddNormForm ? 'Close' : 'Add Norm Line'}</span>
        </button>
    ) : null;

    return (
        <div className="flex-1 min-h-0 flex flex-col space-y-3.5 animate-fade-in">
            <div className="space-y-2">
                <CatalogDetailHeader
                    entity={activity}
                    entityLabel="Activity"
                    isEditing={isEditing}
                    isNew={isNew}
                    canWrite={canWrite}
                    scope={scope}
                    isBehind={isBehind}
                    savingDetails={savingDetails}
                    showDetails={showDetails}
                    onToggleDetails={() => setShowDetails(prev => !prev)}
                    onBack={onBack}
                    onSave={handleSaveActivityDetails}
                    onCancel={handleCancelEdit}
                    onEdit={enterEditMode}
                    onAction={onAction}
                    onSync={onSync}
                    canSave={Boolean(editName.trim() && editCode.trim() && editCategory && editOutputUnitId)}
                    nameValue={editName}
                    namePlaceholder="Activity Name (e.g. Earthwork Excavation)"
                    onNameChange={setEditName}
                    summary={collapsedSummary}
                />

                {(isEditing || isNew || showDetails) && (
                    <div className="flex flex-col lg:flex-row gap-6 lg:gap-8 items-start pt-1">
                        <div className="flex-1 min-w-0 w-full space-y-3.5">
                            <PartySection number="01" title="Core Specifications" gridClass="sm:grid-cols-2" compact>
                                {isEditing || isNew ? (
                                    <div>
                                        <label className={EDIT_LABEL_CLS}>Activity Code <span className="text-red-500">*</span></label>
                                        <input type="text" value={editCode} onChange={(e) => setEditCode(e.target.value.toUpperCase())} placeholder="e.g. ACT-EXC-01" className={`${EDIT_INPUT_CLS} font-mono font-bold uppercase`} required />
                                    </div>
                                ) : (
                                    <PartyReadOnlyField label="Activity Code" value={activity.code} mono copied={copiedCode} onCopy={handleCopyCode} />
                                )}

                                <CategoryField value={activity.category} editValue={editCategory} isEditing={isEditing} isNew={isNew} disabled={!isNew && Boolean(activity.category)} categories={categories} onChange={setEditCategory} />

                                {isEditing || isNew ? (
                                    <div>
                                        <label className={EDIT_LABEL_CLS}>Output Unit <span className="text-red-500">*</span></label>
                                        <select value={editOutputUnitId} onChange={(e) => setEditOutputUnitId(e.target.value)} className={`${EDIT_INPUT_CLS} font-mono`} required>
                                            <option value="">Select Output Unit...</option>
                                            {units.map((u) => <option key={u.id} value={u.id}>{u.code} &mdash; {u.name} ({u.category})</option>)}
                                        </select>
                                    </div>
                                ) : (
                                    <PartyReadOnlyField label="Output Unit" value={activity.output_unit_code ? `${activity.output_unit_code} (${activity.output_unit_name || 'Output Unit'})` : ''} mono />
                                )}

                                <PartyReadOnlyField label="Scope" value={activity.project_id ? `Project #${activity.project_id}` : 'Master Standard'} />
                            </PartySection>

                            <PartySection number="02" title="Composition & Costing" gridClass="sm:grid-cols-2" compact>
                                <div>
                                    <span className={FIELD_LABEL_CLS}>Dynamic Unit Cost (As of Today)</span>
                                    <div className="mt-0.5">
                                        {isNew ? (
                                            <span className="text-sm text-gray-400 italic">Computed after norms are configured</span>
                                        ) : calculating || !costData ? (
                                            <span className="text-xs text-gray-400 italic inline-flex items-center gap-1.5"><Loader2 size={12} className="animate-spin text-blue-500" /> Computing unit rate...</span>
                                        ) : (
                                            <div className="flex flex-wrap items-baseline gap-2">
                                                <span className="text-base font-mono font-bold text-gray-900 dark:text-gray-100">₹ {formatMoney(costData.total || 0)}</span>
                                                <span className="text-xs text-gray-500">/ {activity.output_unit_code || 'unit'}</span>
                                                {costData.complete ? (
                                                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-0.5 rounded"><CheckCircle2 size={11} /> Fully Priced</span>
                                                ) : costData.warnings?.length > 0 ? (
                                                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 px-1.5 py-0.5 rounded"><AlertTriangle size={11} /> {costData.warnings.length} Rate{costData.warnings.length === 1 ? '' : 's'} Missing</span>
                                                ) : null}
                                            </div>
                                        )}
                                    </div>
                                </div>

                                <div>
                                    <span className={FIELD_LABEL_CLS}>Recipe Composition</span>
                                    <div className="mt-0.5">
                                        {isNew ? (
                                            <span className="text-sm text-gray-400 italic">0 norm lines (add after creation)</span>
                                        ) : normsLoading ? (
                                            <span className="text-xs text-gray-400 italic inline-flex items-center gap-1.5"><Loader2 size={12} className="animate-spin text-blue-500" /> Loading recipe norms...</span>
                                        ) : (
                                            <span className="text-sm font-mono font-bold text-blue-600 dark:text-blue-400">{norms.length} resource norm lines active</span>
                                        )}
                                    </div>
                                </div>
                            </PartySection>

                            <CatalogNotesSection
                                isEditing={isEditing}
                                isNew={isNew}
                                description={activity.description}
                                remarks={activity.remarks}
                                editDescription={editDescription}
                                editRemarks={editRemarks}
                                onDescriptionChange={setEditDescription}
                                onRemarksChange={setEditRemarks}
                                descLabel="Description & Scope Notes"
                                descPlaceholder="Specification, work scope, compliance requirements..."
                                remarksLabel="Remarks"
                                remarksPlaceholder="Internal execution notes or machinery remarks..."
                            />
                        </div>

                        <CatalogImageCard
                            controller={imageCtrl}
                            imageUrl={activity.image_url}
                            previewUrl={imageCtrl.pendingImagePreview}
                            name={activity.name}
                            canWrite={canWrite}
                            isEditing={isEditing}
                            isNew={isNew}
                            entityLabel="Activity"
                        />
                    </div>
                )}
            </div>

            {!isNew ? (
                <>
                    <CatalogTabs tabs={activityTabs} active={activeSection} onChange={setActiveSection} actions={tabAction} />
                    <div className="pt-1">
                        {activeSection === 'calculator' && (
                            <div className="space-y-4">
                                <div className="flex flex-wrap items-center justify-between gap-3 pb-1">
                                    <div className="flex items-center gap-3">
                                        <h4 className="text-xs font-bold uppercase tracking-wider text-gray-800 dark:text-gray-200">Cost &amp; Bill of Materials (BOM)</h4>
                                        {calculating ? (
                                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-gray-100 text-gray-600 dark:bg-gh-subtle dark:text-gray-400"><Loader2 size={12} className="animate-spin text-blue-500" /> Computing rates...</span>
                                        ) : costData?.complete ? (
                                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800" title={`All formulation resources have active rates in force for ${costData?.date || calcDate}`}>
                                                <CheckCircle2 size={13} /> Fully Priced
                                            </span>
                                        ) : costData?.warnings?.length > 0 ? (
                                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300 dark:border-amber-800" title={costData.warnings.map(w => w.message).join('\n')}>
                                                <AlertTriangle size={13} /> {costData.warnings.length} Rate{costData.warnings.length === 1 ? '' : 's'} Missing
                                            </span>
                                        ) : null}
                                    </div>
                                    {!calculating && costData?.warnings?.length > 0 && (
                                        <div className="text-[11px] text-amber-700 dark:text-amber-400 flex items-center gap-1.5 bg-amber-50 dark:bg-amber-950/40 px-3 py-1 rounded-lg border border-amber-200 dark:border-amber-800/60">
                                            <AlertTriangle size={12} className="shrink-0" />
                                            <span className="truncate max-w-md">{costData.warnings[0].message}{costData.warnings.length > 1 ? ` (+${costData.warnings.length - 1} more)` : ''}</span>
                                        </div>
                                    )}
                                </div>

                                <div className="border border-gray-200 dark:border-white/10 rounded-lg overflow-hidden bg-white dark:bg-gh-bg">
                                    <div className="overflow-x-auto">
                                        <table className="w-full text-xs text-left min-w-[950px] table-fixed border-collapse">
                                            <colgroup>
                                                <col className="w-[22%]" /><col className="w-[11%]" /><col className="w-[8%]" /><col className="w-[9%]" />
                                                <col className="w-[15%]" /><col className="w-[11%]" /><col className="w-[14%]" /><col className="w-[10%]" />
                                            </colgroup>
                                            <thead>
                                                <tr className="border-b border-gray-200 dark:border-gh-border text-[11px] font-bold uppercase tracking-wider">
                                                    <th colSpan={4} className="py-2.5 px-3 bg-gray-100/90 dark:bg-gh-subtle text-gray-700 dark:text-gray-300">
                                                        <div className="flex items-center justify-between gap-2">
                                                            <span>Composition Norms (Recipe)</span>
                                                            <div className="flex items-center gap-1.5 normal-case font-normal text-xs text-gray-600 dark:text-gray-300">
                                                                <Calendar size={13} className="text-gray-400 shrink-0" />
                                                                <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400">As of:</span>
                                                                <input type="date" value={calcDate} onChange={(e) => { setCalcDate(e.target.value); runCalculation(e.target.value); }} className="px-2 py-0.5 text-xs font-mono border rounded bg-white dark:bg-[#0d1117] border-gray-300 dark:border-gh-border text-gray-900 dark:text-gray-100 cursor-pointer shadow-2xs" />
                                                            </div>
                                                        </div>
                                                    </th>
                                                    <th colSpan={4} className="py-2.5 px-3 bg-blue-50/80 dark:bg-blue-950/30 text-blue-800 dark:text-blue-300 border-l-2 border-gray-300 dark:border-gh-border">
                                                        <div className="flex items-center justify-between gap-2">
                                                            <span>Dynamic Requirements &amp; Cost (BOM)</span>
                                                            <div className="flex items-center gap-2 normal-case font-normal text-xs text-blue-900 dark:text-blue-200">
                                                                <span className="text-[11px] font-medium text-gray-600 dark:text-gray-300">Planned Output:</span>
                                                                <div className="inline-flex items-center gap-1 bg-white dark:bg-[#0d1117] border border-blue-300 dark:border-blue-700 rounded px-1.5 py-0.5 shadow-2xs">
                                                                    <input type="number" min="0" step="any" value={calcQty} onChange={(e) => setCalcQty(e.target.value)} className="w-16 text-center text-xs font-mono font-bold text-gray-900 dark:text-gray-100 bg-transparent focus:outline-none" />
                                                                    <span className="text-[11px] font-semibold text-blue-700 dark:text-blue-400">{activity.output_unit_code || 'unit'}</span>
                                                                </div>
                                                                <button type="button" onClick={() => runCalculation(calcDate)} title="Verify against latest rates from server" disabled={calculating} className="p-1 text-blue-600 dark:text-blue-400 hover:bg-blue-200/50 dark:hover:bg-blue-900/50 rounded transition-colors disabled:opacity-50 cursor-pointer">
                                                                    <RotateCcw size={13} className={calculating ? 'animate-spin' : ''} />
                                                                </button>
                                                            </div>
                                                        </div>
                                                    </th>
                                                </tr>
                                                <tr className="border-b border-gray-200 dark:border-gh-border bg-gray-50 dark:bg-gh-subtle/50 text-[11px] font-semibold uppercase text-gray-600 dark:text-gray-400">
                                                    <th className="py-2 px-3">Resource</th>
                                                    <th className="py-2 px-3 font-mono">Norm Qty</th>
                                                    <th className="py-2 px-3 font-mono">Wastage %</th>
                                                    <th className="py-2 px-3 font-mono">
                                                        <span className="inline-flex items-center gap-1 group relative cursor-help">
                                                            Rate (₹)<Info size={12} className="text-gray-400 group-hover:text-blue-500" />
                                                            <span className="hidden group-hover:block absolute bottom-full left-0 mb-1 z-30 w-48 p-1.5 bg-gray-900 text-white text-[10px] rounded shadow-lg pointer-events-none normal-case font-normal">Active catalog purchase / market rate for this resource.</span>
                                                        </span>
                                                    </th>
                                                    <th className="py-2 px-3 font-mono border-l-2 border-gray-300 dark:border-gh-border">Net Needed</th>
                                                    <th className="py-2 px-3 font-mono">Wastage (+)</th>
                                                    <th className="py-2 px-3 font-mono font-bold text-gray-900 dark:text-gray-100">Total Required</th>
                                                    <th className="py-2 px-3 font-mono text-right font-bold">
                                                        <span className="inline-flex items-center gap-1 justify-end group relative cursor-help">
                                                            Cost (₹)<Info size={12} className="text-gray-400 group-hover:text-blue-500" />
                                                            <span className="hidden group-hover:block absolute bottom-full right-0 mb-1 z-30 w-52 p-1.5 bg-gray-900 text-white text-[10px] rounded shadow-lg pointer-events-none normal-case font-normal text-left">Calculated line cost = Total Required Quantity &times; Rate.</span>
                                                        </span>
                                                    </th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-gray-200 dark:divide-gh-border">
                                                {calculating || normsLoading ? (
                                                    <tr><td colSpan={8} className="py-12 text-center text-gray-400"><Loader2 size={20} className="animate-spin mx-auto mb-2 text-blue-500" /><span className="text-xs font-medium">Computing cost &amp; BOM requirements...</span></td></tr>
                                                ) : mergedAnalysis.length > 0 ? (
                                                    mergedAnalysis.map((row, idx) => (
                                                        <tr key={idx} className="hover:bg-gray-50/80 dark:hover:bg-gh-hover/30 transition-colors">
                                                            <td className="py-2.5 px-3 font-medium text-gray-900 dark:text-gray-100">
                                                                <div className="flex items-center gap-2.5">
                                                                    <KindThumb imageUrl={row.imageUrl} kind={row.kind} />
                                                                    <div className="min-w-0">
                                                                        <div className="font-semibold truncate" title={row.resourceName}>{row.resourceName}</div>
                                                                        <span className="font-mono text-[11px] text-gray-400">{row.resourceCode}</span>
                                                                    </div>
                                                                </div>
                                                            </td>
                                                            <td className="py-2.5 px-3 font-mono whitespace-nowrap">{formatQuantity(row.normQty)} {row.normUnitCode}</td>
                                                            <td className="py-2.5 px-3 font-mono text-amber-600 dark:text-amber-400 font-medium whitespace-nowrap">{row.wastagePct ?? 0}%</td>
                                                            <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                                                                {row.costRate !== null ? (
                                                                    <span className="group relative cursor-help">
                                                                        ₹ {formatMoney(row.costRate)}
                                                                        <span className="hidden group-hover:block absolute bottom-full left-0 mb-1 z-30 w-44 p-1.5 bg-gray-900 text-white text-[10px] rounded shadow-lg pointer-events-none normal-case">Rate: ₹ {formatMoney(row.costRate)} per {row.normUnitCode}</span>
                                                                    </span>
                                                                ) : <span className="text-amber-500 italic">No rate</span>}
                                                            </td>
                                                            <td className="py-2.5 px-3 font-mono border-l-2 border-gray-300 dark:border-gh-border">
                                                                <div className="font-medium text-gray-900 dark:text-gray-100 whitespace-nowrap">{formatQuantity(row.bomNetQty)} {row.bomBaseUnitCode}</div>
                                                                {row.isNormConverted && <div className="text-[10px] text-gray-400 font-sans truncate" title={`norm: ${formatQuantity(row.recipeNetPlanned)} ${row.normUnitCode}`}>norm: {formatQuantity(row.recipeNetPlanned)} {row.normUnitCode}</div>}
                                                            </td>
                                                            <td className="py-2.5 px-3 font-mono text-gray-500 whitespace-nowrap">{row.bomAllowanceQty !== undefined ? `+${formatQuantity(row.bomAllowanceQty)} ${row.bomBaseUnitCode}` : '—'}</td>
                                                            <td className="py-2.5 px-3 font-mono font-bold text-gray-900 dark:text-gray-100">
                                                                <div className="text-emerald-700 dark:text-emerald-400 whitespace-nowrap">{formatQuantity(row.bomGrossQty)} {row.bomBaseUnitCode}</div>
                                                                {row.isNormConverted && <div className="text-[10px] text-gray-400 font-normal font-sans truncate" title={`gross: ${formatQuantity(row.recipeGrossPlanned)} ${row.normUnitCode}`}>gross: {formatQuantity(row.recipeGrossPlanned)} {row.normUnitCode}</div>}
                                                            </td>
                                                            <td className="py-2.5 px-3 font-mono text-right font-bold text-gray-900 dark:text-gray-100 whitespace-nowrap">
                                                                {row.costAmount !== null ? (
                                                                    <span className="group relative cursor-help inline-block">
                                                                        ₹ {formatMoney(row.costAmount)}
                                                                        <span className="hidden group-hover:block absolute bottom-full right-0 mb-1 z-30 w-64 p-1.5 bg-gray-900 text-white text-[10px] rounded shadow-lg pointer-events-none normal-case text-left">
                                                                            <div className="font-semibold text-emerald-300 mb-0.5">Calculation Formula:</div>
                                                                            <div>{formatQuantity(row.costGrossQty)} {row.normUnitCode} &times; ₹ {formatMoney(row.costRate)}/{row.normUnitCode} = <strong className="text-white">₹ {formatMoney(row.costAmount)}</strong></div>
                                                                            {plannedQty !== 1 && <div className="text-gray-300 mt-0.5 text-[9px]">(Unit Rate: ₹ {formatMoney(row.unitCostAmount)} / {activity.output_unit_code || 'unit'} &times; {plannedQty})</div>}
                                                                        </span>
                                                                    </span>
                                                                ) : '—'}
                                                            </td>
                                                        </tr>
                                                    ))
                                                ) : (
                                                    <tr><td colSpan={8} className="py-8 text-center text-gray-400 italic">No composition norms defined for this activity. Add norm lines to see cost and BOM calculations.</td></tr>
                                                )}
                                            </tbody>
                                            {!calculating && !normsLoading && mergedAnalysis.length > 0 && (
                                                <tfoot className="bg-gray-50 dark:bg-gh-subtle font-bold border-t border-gray-200 dark:border-gh-border text-xs">
                                                    <tr>
                                                        <td colSpan={4} className="py-2.5 px-3 text-gray-500 dark:text-gray-400">{mergedAnalysis.length} Norm Resources</td>
                                                        <td colSpan={2} className="py-2.5 px-3 border-l-2 border-gray-300 dark:border-gh-border text-gray-600 dark:text-gray-300">
                                                            <div className="flex items-center justify-between pr-2">
                                                                <span>Total requirements for {plannedQty} {activity.output_unit_code || 'unit'}</span>
                                                                <span className="text-[11px] font-mono font-normal text-gray-500 dark:text-gray-400">Unit Rate: <strong className="text-gray-800 dark:text-gray-200 font-semibold">₹ {formatMoney(costData?.total || 0)}</strong> / {activity.output_unit_code || 'unit'}</span>
                                                            </div>
                                                        </td>
                                                        <td className="py-2.5 px-2 text-right text-gray-700 dark:text-gray-300 font-bold whitespace-nowrap text-[11px]">{plannedQty === 1 ? 'Total Unit Cost:' : 'Total Cost:'}</td>
                                                        <td className="py-2.5 px-3 font-mono text-right text-blue-600 dark:text-blue-400 text-sm font-bold whitespace-nowrap">₹ {formatMoney(dynamicTotalCost)}</td>
                                                    </tr>
                                                </tfoot>
                                            )}
                                        </table>
                                    </div>
                                </div>
                            </div>
                        )}

                        {activeSection === 'norms' && (
                            <div className="space-y-3">
                                {canWrite && showAddNormForm && (
                                    <form onSubmit={handleAddNorm} className={ADD_FORM_CLS}>
                                        {hasUnsavedCategoryChange && (
                                            <div className="px-3 py-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 text-amber-700 dark:text-amber-300 text-xs">
                                                Category changed to <strong>{formatCategoryLabel(editCategory, categories)}</strong>. Click <strong>Save Changes</strong> above before adding composition norms.
                                            </div>
                                        )}
                                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                                            <div className="sm:col-span-2">
                                                <div className="flex items-center justify-between gap-2 mb-1">
                                                    <label className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Resource <span className="text-red-500">*</span></label>
                                                    <span className="text-[10px] text-gray-500 dark:text-gray-400">
                                                        {effectiveCategory ? `Showing ${formatCategoryLabel(effectiveCategory, categories)} resources` : 'Assign an activity category first to attach categorized resources'}
                                                    </span>
                                                </div>
                                                <select value={normResId} onChange={(e) => setNormResId(e.target.value)} disabled={hasUnsavedCategoryChange} className={`${FORM_INPUT_CLS} disabled:opacity-60 disabled:cursor-not-allowed`} required>
                                                    <option value="">Select Resource</option>
                                                    {pickerResources.map((r) => <option key={r.id} value={r.id}>{r.code} &mdash; {r.name} ({r.kind}, base: {r.base_unit_code})</option>)}
                                                </select>
                                            </div>
                                            <div>
                                                <label className={EDIT_LABEL_CLS}>Net Qty per 1 {activity.output_unit_code || 'unit'} *</label>
                                                <input type="number" step="any" min="0.000001" value={normQty} onChange={(e) => setNormQty(e.target.value)} placeholder="1.0" className={`${FORM_INPUT_CLS} font-mono`} required />
                                            </div>
                                            <div>
                                                <label className={EDIT_LABEL_CLS}>Consumption Unit *</label>
                                                <select value={normUnitId} onChange={(e) => setNormUnitId(e.target.value)} className={FORM_INPUT_CLS} required>
                                                    <option value="">Select Unit</option>
                                                    <CompatibleUnitOptions compatible={{ physicalMetricUnits, resourcePackagingUnits }} resource={selectedNormResource} />
                                                </select>
                                            </div>
                                        </div>
                                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                            <div>
                                                <label className={EDIT_LABEL_CLS}>Wastage / Allowance %</label>
                                                <input type="number" step="any" min="0" max="100" value={normWastagePct} onChange={(e) => setNormWastagePct(e.target.value)} placeholder="0" className={`${FORM_INPUT_CLS} font-mono`} />
                                            </div>
                                            <div>
                                                <label className={EDIT_LABEL_CLS}>Effective From</label>
                                                <input type="date" value={normFrom} onChange={(e) => setNormFrom(e.target.value)} className={FORM_INPUT_CLS} required />
                                            </div>
                                            <div>
                                                <label className={EDIT_LABEL_CLS}>Notes / Ratio Reason</label>
                                                <input type="text" value={normNote} onChange={(e) => setNormNote(e.target.value)} placeholder="e.g. Standard mix allowance" className={FORM_INPUT_CLS} />
                                            </div>
                                        </div>
                                        <div className="flex justify-end gap-2">
                                            <button type="button" onClick={() => setShowAddNormForm(false)} className="px-3 py-1.5 rounded-lg text-xs text-gray-500 hover:bg-gray-100 dark:hover:bg-white/5 cursor-pointer">Cancel</button>
                                            <button type="submit" disabled={savingNorm || hasUnsavedCategoryChange} className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer">
                                                {savingNorm && <Loader2 size={12} className="animate-spin" />}<span>Add Norm Line</span>
                                            </button>
                                        </div>
                                    </form>
                                )}

                                <CustomTable
                                    bordered
                                    columns={[
                                        { label: 'S.NO', headerClassName: 'w-14 text-center', resizable: false },
                                        { label: 'Resource' }, { label: 'Net Qty' }, { label: 'Unit' }, { label: 'Wastage %' },
                                        { label: 'Effective Period' }, { label: 'Note' },
                                        ...(canWrite ? [{ label: 'Actions', headerClassName: 'w-24 text-center', resizable: false }] : [])
                                    ]}
                                    isLoading={normsLoading}
                                    loadingText="Loading norms..."
                                    isEmpty={norms.length === 0}
                                    emptyText="No composition norms defined for this activity yet."
                                >
                                    {norms.map((n, idx) => (
                                        <tr key={n.id} className="hover:bg-gray-50/80 dark:hover:bg-white/[0.02] transition-colors">
                                            <td className="px-3 py-2.5 text-center tabular-nums text-gray-400 dark:text-gray-500 font-medium">{idx + 1}</td>
                                            <td className="px-3 py-2.5 font-medium text-gray-900 dark:text-gray-100">
                                                <div className="flex items-center gap-2.5">
                                                    <KindThumb imageUrl={n.resource_image_url} kind={n.resource_kind} />
                                                    <div className="min-w-0">
                                                        <div>{n.resource_name}</div>
                                                        <span className="font-mono text-[11px] text-gray-400">{n.resource_code}</span>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="px-3 py-2.5 font-mono font-bold text-gray-900 dark:text-gray-100">{formatQuantity(n.qty_per_unit)}</td>
                                            <td className="px-3 py-2.5 font-mono text-blue-600 dark:text-blue-400">{n.unit_code}</td>
                                            <td className="px-3 py-2.5 font-mono text-amber-600 dark:text-amber-400">{Number(n.wastage_pct || 0)}%</td>
                                            <td className="px-3 py-2.5 text-[11px] text-gray-500 font-mono">{formatDatePlain(n.effective_from)} &rarr; {n.effective_to ? formatDatePlain(n.effective_to) : 'Present'}</td>
                                            <td className="px-3 py-2.5 text-[11px] text-gray-500">{n.note || '—'}</td>
                                            {canWrite && (
                                                <td className="px-3 py-2.5 text-center">
                                                    <div className="inline-flex items-center justify-center gap-1">
                                                        <button type="button" onClick={() => handleOpenCorrectNorm(n)} className={ICON_EDIT_CLS} title="Correct Norm"><Pencil size={13} /></button>
                                                        <button type="button" onClick={() => { setRemovingNorm(n); setIsRemoveNormModalOpen(true); }} className={ICON_DEL_CLS} title="Remove Norm"><Trash2 size={13} /></button>
                                                    </div>
                                                </td>
                                            )}
                                        </tr>
                                    ))}
                                </CustomTable>
                            </div>
                        )}

                        {activeSection === 'changelog' && <ChangeLogSection entity="activity" entityId={activity.id} />}
                    </div>
                </>
            ) : (
                <div className="py-8 px-6 text-center rounded-2xl border-2 border-dashed border-gray-200 dark:border-gh-border bg-gray-50/50 dark:bg-gh-subtle/30 mt-2">
                    <p className="text-xs font-semibold text-gray-700 dark:text-gray-300">Resource Norms, Unit Rate Analysis &amp; Warehouse BOM</p>
                    <p className="text-[11px] text-gray-400 mt-1 max-w-md mx-auto">Once created, you can define material/labour/equipment recipe norms, auto-calculate dynamic costs across dates, and plan project BOM requirements.</p>
                </div>
            )}

            {canWrite && isCorrectNormModalOpen && correctingNorm && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
                    <div className="relative w-full max-w-md bg-white dark:bg-[#161b22] border border-gray-200 dark:border-gh-border rounded-xl shadow-2xl p-5 max-h-[90vh] overflow-y-auto">
                        <button type="button" onClick={() => setIsCorrectNormModalOpen(false)} className="absolute top-4 right-4 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 cursor-pointer"><X size={18} /></button>
                        <h3 className="text-sm font-bold text-gray-900 dark:text-gray-100 mb-1">Correct Norm: {correctingNorm.resource_name}</h3>
                        <p className="text-xs text-gray-500 mb-4">Update quantity, unit, or wastage for this recipe ingredient.</p>
                        <form onSubmit={handleSaveCorrectNorm} className="space-y-3">
                            <div>
                                <label className="block text-[11px] font-semibold text-gray-700 dark:text-gray-300 mb-1">Quantity per 1 {activity.output_unit_code || 'unit'} <span className="text-red-500">*</span></label>
                                <input type="number" step="any" min="0.000001" value={correctQty} onChange={(e) => setCorrectQty(e.target.value)} className={`${MODAL_INPUT_CLS} font-mono`} required />
                            </div>
                            <div>
                                <label className="block text-[11px] font-semibold text-gray-700 dark:text-gray-300 mb-1">Unit <span className="text-red-500">*</span></label>
                                <select value={correctUnitId} onChange={(e) => setCorrectUnitId(e.target.value)} className={MODAL_INPUT_CLS} required>
                                    <CompatibleUnitOptions compatible={correctingCompatibleUnits} resource={correctingNormResource} />
                                </select>
                            </div>
                            <div>
                                <label className="block text-[11px] font-semibold text-gray-700 dark:text-gray-300 mb-1">Wastage / Allowance %</label>
                                <input type="number" step="any" min="0" max="100" value={correctWastagePct} onChange={(e) => setCorrectWastagePct(e.target.value)} className={`${MODAL_INPUT_CLS} font-mono`} />
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                                <div>
                                    <label className="block text-[11px] font-semibold text-gray-700 dark:text-gray-300 mb-1">Effective From</label>
                                    <input type="date" value={correctFrom} onChange={(e) => setCorrectFrom(e.target.value)} className={MODAL_INPUT_CLS} required />
                                </div>
                                <div>
                                    <label className="block text-[11px] font-semibold text-gray-700 dark:text-gray-300 mb-1">Effective To (Optional)</label>
                                    <input type="date" value={correctTo} onChange={(e) => setCorrectTo(e.target.value)} className={MODAL_INPUT_CLS} />
                                </div>
                            </div>
                            <div>
                                <label className="block text-[11px] font-semibold text-gray-700 dark:text-gray-300 mb-1">Correction Note</label>
                                <input type="text" value={correctNote} onChange={(e) => setCorrectNote(e.target.value)} placeholder="e.g. Adjusted according to lab mix" className={MODAL_INPUT_CLS} />
                            </div>
                            <div className="flex justify-end gap-2 pt-2 border-t border-gray-100 dark:border-gh-border">
                                <button type="button" onClick={() => setIsCorrectNormModalOpen(false)} className="px-3 py-1.5 text-xs text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gh-hover rounded-lg cursor-pointer">Cancel</button>
                                <button type="submit" className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white cursor-pointer shadow-xs">Save Correction</button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            <ReasonModal
                isOpen={isRemoveNormModalOpen}
                title="Remove Norm Line"
                subtitle={removingNorm ? `Removing norm: ${removingNorm.resource_name} (${formatQuantity(removingNorm.qty_per_unit)} ${removingNorm.unit_code})` : ''}
                confirmText="Remove Norm"
                confirmCls="bg-red-600 hover:bg-red-700 text-white"
                onClose={() => { setIsRemoveNormModalOpen(false); setRemovingNorm(null); }}
                onConfirm={handleConfirmRemoveNorm}
            />

            <CatalogLightbox isOpen={imageCtrl.showLightbox} imageUrl={isNew ? imageCtrl.pendingImagePreview : activity.image_url} alt={activity.name || 'Activity photo'} title={editName || activity.name} code={editCode || activity.code} onClose={() => imageCtrl.setShowLightbox(false)} />
        </div>
    );
}
