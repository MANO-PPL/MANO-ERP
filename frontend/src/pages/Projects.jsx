import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, ChevronLeft, ChevronRight, Pencil, X, Search, MapPin, Eye, Clock, History } from 'lucide-react';
import CustomTable from '../components/CustomTable';
import FilterPopover, { uniqueSorted } from '../components/FilterPopover';
import SortableColumnHeader from '../components/SortableColumnHeader';
import { projectApi } from '../services/projectApi';
import { useAuth } from '../context/AuthContext';
import { customToast } from '../utils/toast';
import { formatOrdinalDate } from '../utils/dateUtils';

const PROJECT_PAGE_SIZES = [25, 50, 100];
const PROJECT_STATUS_FILTER_OPTIONS = ['Active', 'On Hold', 'Completed', 'Cancelled'];
const DEFAULT_PROJECT_SORT = { key: null, direction: null };
const PROJECT_NAME_SORT_OPTIONS = [
    { direction: 'asc', label: 'Sort A → Z' },
    { direction: 'desc', label: 'Sort Z → A' },
    { direction: 'latest_added', label: 'Newest first', icon: Clock },
    { direction: 'first_added', label: 'Oldest first', icon: History }
];
const DATE_SORT_OPTIONS = [
    { direction: 'desc', label: 'Latest First' },
    { direction: 'asc', label: 'Earliest First' }
];

const formatProjectStatus = (status) => {
    const raw = String(status || 'active')
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, '_');
    if (raw === 'on_hold' || raw === 'onhold') return 'On Hold';
    if (raw === 'completed' || raw === 'complete') return 'Completed';
    if (raw === 'cancelled' || raw === 'canceled') return 'Cancelled';
    if (raw === 'active') return 'Active';
    return raw
        .split('_')
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ');
};

const getProjectStatusColor = (status) => {
    const raw = String(status || 'active')
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, '_');
    if (raw === 'active') return 'text-emerald-600 dark:text-emerald-400';
    if (raw === 'on_hold' || raw === 'onhold') return 'text-amber-600 dark:text-amber-400';
    if (raw === 'cancelled' || raw === 'canceled') return 'text-rose-600 dark:text-rose-400';
    return 'text-blue-600 dark:text-blue-400';
};

const getProjectStatusBadgeColor = (status) => {
    const raw = String(status || 'active')
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, '_');
    if (raw === 'active') return 'bg-[#2E7D32] text-white';
    if (raw === 'on_hold' || raw === 'onhold') return 'bg-amber-600 text-white';
    if (raw === 'cancelled' || raw === 'canceled') return 'bg-rose-600 text-white';
    return 'bg-blue-600 text-white';
};

const toApiProjectStatus = (status) => {
    const raw = String(status || 'active')
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, '_');
    if (raw === 'onhold') return 'on_hold';
    return raw;
};
const PROJECT_COLUMNS_STORAGE_KEY = 'mano_projects_visible_columns_v1';

const PROJECT_COLUMN_OPTIONS = [
    { key: 'name', label: 'Project Name', required: true },
    { key: 'owner', label: 'Owner' },
    { key: 'status', label: 'Status' },
    { key: 'memberCount', label: 'Team Size' },
    { key: 'phases', label: 'Phases' },
    { key: 'startDate', label: 'Start Date' },
    { key: 'endDate', label: 'End Date' },
    { key: 'tags', label: 'Tags' }
];

const DEFAULT_VISIBLE_PROJECT_COLUMNS = PROJECT_COLUMN_OPTIONS.map((col) => col.key);

const loadVisibleProjectColumns = () => {
    try {
        const raw = window.localStorage.getItem(PROJECT_COLUMNS_STORAGE_KEY);
        if (!raw) return DEFAULT_VISIBLE_PROJECT_COLUMNS;
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return DEFAULT_VISIBLE_PROJECT_COLUMNS;
        const validKeys = new Set(DEFAULT_VISIBLE_PROJECT_COLUMNS);
        const sanitized = parsed.filter((key) => validKeys.has(key));
        if (!sanitized.includes('name')) sanitized.unshift('name');
        return sanitized;
    } catch {
        return DEFAULT_VISIBLE_PROJECT_COLUMNS;
    }
};

const buildPageNumbers = (current, total) => {
    if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
    const pages = [1];
    const start = Math.max(2, current - 1);
    const end = Math.min(total - 1, current + 1);
    if (start > 2) pages.push('ellipsis-start');
    for (let p = start; p <= end; p++) pages.push(p);
    if (end < total - 1) pages.push('ellipsis-end');
    pages.push(total);
    return pages;
};

// ─── Helper to strip emojis ──────────────────────────────────────────────────
const stripEmojis = (str) => {
    if (!str) return '';
    return String(str)
        .replace(/[\p{Extended_Pictographic}\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\uFE0F\u200D]|📍|🏢/gu, '')
        .replace(/\s+/g, ' ')
        .trim();
};

// ─── S3 Image Cache & Signing Helpers ─────────────────────────────────────────
const s3SignedUrlCache = new Map();
const bannerCache = new Map();

const getS3SignedUrl = (url, projectId = null) => {
    if (!url) return '';
    if (projectId && bannerCache.has(projectId)) {
        return bannerCache.get(projectId);
    }
    if (s3SignedUrlCache.has(url)) {
        return s3SignedUrlCache.get(url);
    }
    let finalUrl = url;
    if (url.startsWith('/uploads') || url.startsWith('uploads')) {
        const origin = window.location.origin;
        finalUrl = `${origin}${url.startsWith('/') ? '' : '/'}${url}`;
    }
    s3SignedUrlCache.set(url, finalUrl);
    if (projectId) {
        bannerCache.set(projectId, finalUrl);
    }
    return finalUrl;
};

// ─── Project Overview Drawer ──────────────────────────────────────────────────
const ProjectOverviewDrawer = ({ open, onClose, project, navigate, canWrite, onEdit, getIssueStyles }) => {
    const [liveDetails, setLiveDetails] = useState(null);
    const [projectMembers, setProjectMembers] = useState([]);
    const [memberCount, setMemberCount] = useState(project?.memberCount || 0);
    const [isBannerLoading, setIsBannerLoading] = useState(true);
    const [bannerError, setBannerError] = useState(false);

    const projectId = project?.dbId;

    useEffect(() => {
        setLiveDetails(null);
        setProjectMembers([]);
        setMemberCount(project?.memberCount || 0);
        setBannerError(false);
        setIsBannerLoading(true);

        if (!open || !projectId) return;
        let isMounted = true;

        const fetchLiveProject = async () => {
            try {
                const [projRes, membersRes] = await Promise.all([
                    projectApi.getProject(projectId).catch(() => null),
                    projectApi.getProjectMembers(projectId).catch(() => null)
                ]);

                if (!isMounted) return;

                if (projRes && projRes.success && projRes.project) {
                    const p = projRes.project;
                    let meta = {};
                    if (p.metadata) {
                        try {
                            meta = typeof p.metadata === 'string' ? JSON.parse(p.metadata) : p.metadata;
                        } catch (e) {
                            console.error("Failed to parse metadata", e);
                        }
                    }
                    const phasesList = meta.phases || [];
                    const totalPhases = phasesList.length;
                    const completedPhases = phasesList.filter(ph => ph.progress === 100).length;
                    const freshLogoUrl = p.logo_url || meta.logo_url || project.logoUrl || '';

                    if (freshLogoUrl) {
                        const signed = getS3SignedUrl(freshLogoUrl, projectId);
                        bannerCache.set(projectId, signed);
                    }

                    setLiveDetails({
                        name: p.name,
                        code: p.project_code || p.id?.toString(),
                        status: p.status ? p.status.charAt(0).toUpperCase() + p.status.slice(1) : project.status,
                        location: stripEmojis(p.location || project.location),
                        description: meta.description || p.description || project.metadata?.description || '',
                        employer: stripEmojis(p.employer || meta.employer || project.employer || 'System'),
                        client: stripEmojis(p.employer || meta.client || project.client || ''),
                        owner: stripEmojis(p.employer || meta.employer || meta.client || project.owner || 'System'),
                        completion: meta.completion !== undefined ? meta.completion : (project.completion || 0),
                        startDate: p.start_date ? formatOrdinalDate(p.start_date) : project.startDate,
                        endDate: p.end_date ? formatOrdinalDate(p.end_date) : project.endDate,
                        totalPhases: totalPhases || project.totalPhases,
                        completedPhases: completedPhases || project.completedPhases,
                        issues: meta.issues || project.issues || 'None',
                        tags: meta.tags || project.tags || [],
                        logoUrl: freshLogoUrl
                    });
                }

                if (membersRes && membersRes.success && membersRes.members) {
                    setProjectMembers(membersRes.members);
                    setMemberCount(membersRes.members.length);
                }
            } catch (err) {
                console.error("Failed to fetch live project details:", err);
            }
        };

        fetchLiveProject();
        return () => { isMounted = false; };
    }, [open, projectId]);

    if (!open || !project) return null;

    const display = liveDetails || {
        name: project.name,
        code: project.id,
        status: project.status,
        location: stripEmojis(project.location),
        description: project.metadata?.description || '',
        employer: stripEmojis(project.metadata?.employer || project.owner || 'System'),
        client: stripEmojis(project.metadata?.client || ''),
        owner: stripEmojis(project.owner),
        completion: project.completion || 0,
        startDate: project.startDate,
        endDate: project.endDate,
        totalPhases: project.totalPhases,
        completedPhases: project.completedPhases,
        issues: project.issues || 'None',
        tags: project.tags || [],
        logoUrl: project.logoUrl || ''
    };

    const cleanOwner = stripEmojis(display.owner) || 'System';
    const cleanLocation = stripEmojis(display.location);
    const rawLogoUrl = display.logoUrl || project.logoUrl || '';
    const bannerSrc = rawLogoUrl ? (bannerCache.get(projectId) || getS3SignedUrl(rawLogoUrl, projectId)) : '';

    return (
        <div className="fixed inset-0 z-[5000] flex justify-end text-left anim-fade-in font-sans">
            {/* Backdrop */}
            <div className="absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity" onClick={onClose} />

            {/* Slideout Panel */}
            <div className="relative w-full max-w-lg bg-white dark:bg-[#0d1117] shadow-2xl border-l border-gray-200 dark:border-white/10 overflow-hidden flex flex-col h-full anim-slide-left z-10">
                {/* Project Banner Image / Rendering Skeleton */}
                {bannerSrc && !bannerError ? (
                    <div className="w-full h-44 bg-gray-100 dark:bg-white/5 relative overflow-hidden border-b border-gray-100 dark:border-white/10 shrink-0">
                        {/* Skeleton loader while banner image is loading */}
                        {isBannerLoading && (
                            <div className="absolute inset-0 z-10 bg-gradient-to-r from-gray-200 via-gray-300 to-gray-200 dark:from-gray-800 dark:via-gray-700 dark:to-gray-800 animate-pulse flex flex-col items-center justify-center gap-2">
                                <div className="w-7 h-7 rounded-full border-2 border-blue-500/40 border-t-blue-500 animate-spin" />
                                <span className="text-[11px] font-semibold text-gray-500 dark:text-gray-400 tracking-wide uppercase">
                                    Rendering Banner...
                                </span>
                            </div>
                        )}

                        <img
                            key={bannerSrc}
                            src={bannerSrc}
                            alt={display.name}
                            className={`w-full h-full object-cover transition-opacity duration-300 ${isBannerLoading ? 'opacity-0' : 'opacity-100'}`}
                            onLoad={() => setIsBannerLoading(false)}
                            onError={() => {
                                setIsBannerLoading(false);
                                setBannerError(true);
                            }}
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent pointer-events-none" />
                        <div className="absolute bottom-3 left-6 right-6 flex items-center justify-between z-20">
                            <span className="px-2.5 py-1 rounded text-[10px] font-mono font-bold bg-blue-600/90 text-white backdrop-blur-xs shadow-md">
                                {display.code}
                            </span>
                            <span className={`px-2.5 py-1 rounded text-[10px] font-bold shadow-md ${project.statusBadgeColor || 'bg-blue-600 text-white'}`}>
                                {display.status}
                            </span>
                        </div>
                    </div>
                ) : null}

                {/* Header */}
                <div className="px-6 py-5 border-b border-gray-100 dark:border-white/5 flex justify-between items-start bg-gray-50/50 dark:bg-white/[0.02]">
                    <div className="space-y-1 min-w-0 flex-1 pr-3">
                        {(!bannerSrc || bannerError) && (
                            <div className="flex items-center gap-2 mb-1">
                                <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400">
                                    {display.code}
                                </span>
                                <span className={`px-2.5 py-0.5 rounded text-[10px] font-bold ${project.statusBadgeColor || 'bg-blue-600 text-white'}`}>
                                    {display.status}
                                </span>
                            </div>
                        )}
                        <h2 className="text-xl font-bold text-gray-900 dark:text-white leading-tight break-words">{display.name}</h2>
                        {cleanLocation && (
                            <p className="text-xs text-gray-500 dark:text-gray-400 flex items-start gap-1.5 pt-0.5 break-words">
                                <MapPin size={13} className="text-blue-500 shrink-0 mt-0.5" />
                                <span className="break-words">{cleanLocation}</span>
                            </p>
                        )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                        {canWrite && onEdit && (
                            <button
                                onClick={() => { onClose(); onEdit(project); }}
                                className="p-1.5 text-gray-500 hover:text-blue-600 dark:text-gray-400 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-900/20 rounded-full transition-colors cursor-pointer"
                                title="Edit Project Details"
                            >
                                <Pencil size={16} />
                            </button>
                        )}
                        <button
                            onClick={onClose}
                            className="p-1.5 text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/5 rounded-full transition-colors shrink-0 cursor-pointer"
                        >
                            <X size={18} />
                        </button>
                    </div>
                </div>

                {/* Body Content */}
                <div className="p-6 overflow-y-auto flex-1 space-y-6 text-xs text-gray-700 dark:text-gray-300 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                    {/* Overall Progress */}
                    <div className="p-4 bg-blue-50/50 dark:bg-blue-900/10 border border-blue-100 dark:border-blue-500/20 rounded-2xl">
                        <div className="flex justify-between items-center mb-2">
                            <span className="font-bold text-gray-700 dark:text-gray-300 uppercase tracking-wider text-[10px]">Project Completion</span>
                            <span className="font-extrabold text-blue-600 dark:text-blue-400 text-sm">{display.completion}%</span>
                        </div>
                        <div className="w-full bg-gray-200 dark:bg-white/10 h-2 rounded-full overflow-hidden">
                            <div className="bg-blue-600 h-full rounded-full transition-all duration-500" style={{ width: `${display.completion}%` }} />
                        </div>
                    </div>

                    {/* Description (if present) */}
                    {display.description && (
                        <div className="p-4 bg-gray-50 dark:bg-white/[0.02] border border-gray-100 dark:border-white/5 rounded-2xl">
                            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1.5">Description</p>
                            <p className="text-xs text-gray-700 dark:text-gray-300 leading-relaxed whitespace-pre-wrap">{display.description}</p>
                        </div>
                    )}

                    {/* Key Details Grid */}
                    <div className="grid grid-cols-2 gap-4">
                        <div className="p-3.5 bg-gray-50 dark:bg-white/[0.02] border border-gray-100 dark:border-white/5 rounded-xl">
                            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1">Employer / Owner</p>
                            <div className="flex items-center gap-2">
                                <div className="w-6 h-6 rounded-full bg-gradient-to-br from-blue-500 to-indigo-600 flex justify-center items-center text-[10px] font-bold text-white shrink-0 shadow-xs">
                                    {cleanOwner.charAt(0).toUpperCase()}
                                </div>
                                <span className="font-semibold text-gray-900 dark:text-white break-words text-xs">{cleanOwner}</span>
                            </div>
                        </div>

                        {display.client ? (
                            <div className="p-3.5 bg-gray-50 dark:bg-white/[0.02] border border-gray-100 dark:border-white/5 rounded-xl">
                                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1">Client</p>
                                <p className="font-semibold text-gray-900 dark:text-white break-words text-xs">{display.client}</p>
                            </div>
                        ) : null}

                        {/* TEAM SIZE & MEMBER AVATARS */}
                        <div className="p-3.5 bg-gray-50 dark:bg-white/[0.02] border border-gray-100 dark:border-white/5 rounded-xl flex flex-col justify-between">
                            <div className="flex justify-between items-center mb-1">
                                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Team Size</p>
                                <span className="font-bold text-gray-900 dark:text-white text-xs">{memberCount} Members</span>
                            </div>
                            <div className="flex items-center pt-1">
                                {projectMembers && projectMembers.length > 0 ? (
                                    <div className="flex items-center -space-x-2 overflow-hidden py-0.5">
                                        {projectMembers.slice(0, 5).map((m, idx) => {
                                            const avatarSrc = m.profile_image_url ? getS3SignedUrl(m.profile_image_url) : null;
                                            const initial = (m.user_name || 'U').charAt(0).toUpperCase();
                                            const bgColors = [
                                                'from-blue-500 to-indigo-600',
                                                'from-emerald-500 to-teal-600',
                                                'from-purple-500 to-pink-600',
                                                'from-amber-500 to-orange-600',
                                                'from-cyan-500 to-blue-600'
                                            ];
                                            const grad = bgColors[idx % bgColors.length];

                                            return (
                                                <div
                                                    key={m.id || idx}
                                                    className="relative group/avatar cursor-pointer"
                                                    title={`${m.user_name || 'User'} (${m.user_type || 'Member'})`}
                                                >
                                                    {avatarSrc ? (
                                                        <img
                                                            src={avatarSrc}
                                                            alt={m.user_name || 'Member'}
                                                            className="w-7 h-7 rounded-full border-2 border-white dark:border-[#0d1117] object-cover shadow-xs"
                                                            onError={(e) => { e.target.style.display = 'none'; }}
                                                        />
                                                    ) : (
                                                        <div className={`w-7 h-7 rounded-full bg-gradient-to-br ${grad} border-2 border-white dark:border-[#0d1117] flex items-center justify-center text-[10px] font-bold text-white shadow-xs`}>
                                                            {initial}
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                        {projectMembers.length > 5 && (
                                            <div
                                                className="w-7 h-7 rounded-full bg-gray-200 dark:bg-gray-700 border-2 border-white dark:border-[#0d1117] flex items-center justify-center text-[10px] font-extrabold text-gray-700 dark:text-gray-200 shadow-xs"
                                                title={`${projectMembers.length - 5} more members`}
                                            >
                                                +{projectMembers.length - 5}
                                            </div>
                                        )}
                                    </div>
                                ) : (
                                    <span className="text-[11px] font-semibold text-gray-400">
                                        {memberCount > 0 ? `${memberCount} Assigned` : 'No Members'}
                                    </span>
                                )}
                            </div>
                        </div>

                        <div className="p-3.5 bg-gray-50 dark:bg-white/[0.02] border border-gray-100 dark:border-white/5 rounded-xl">
                            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1">Start Date</p>
                            <p className="font-semibold text-gray-900 dark:text-white">{display.startDate}</p>
                        </div>

                        <div className="p-3.5 bg-gray-50 dark:bg-white/[0.02] border border-gray-100 dark:border-white/5 rounded-xl">
                            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1">End Date</p>
                            <p className="font-semibold text-gray-900 dark:text-white">{display.endDate}</p>
                        </div>

                        <div className="p-3.5 bg-gray-50 dark:bg-white/[0.02] border border-gray-100 dark:border-white/5 rounded-xl">
                            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1">Phases Status</p>
                            <p className="font-semibold text-gray-900 dark:text-white">{display.completedPhases} / {display.totalPhases} Completed</p>
                        </div>

                        <div className="p-3.5 bg-gray-50 dark:bg-white/[0.02] border border-gray-100 dark:border-white/5 rounded-xl">
                            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1">Issues Status</p>
                            <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold ${getIssueStyles(display.issues)}`}>
                                {display.issues}
                            </span>
                        </div>
                    </div>

                    {/* Tags */}
                    {display.tags && display.tags.length > 0 && (
                        <div>
                            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2">Tags</p>
                            <div className="flex flex-wrap gap-1.5">
                                {display.tags.map((tag, tIdx) => (
                                    <span key={tIdx} className="px-2.5 py-1 rounded-full text-[10px] font-semibold bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 border border-blue-100 dark:border-blue-500/20">
                                        {stripEmojis(tag)}
                                    </span>
                                ))}
                            </div>
                        </div>
                    )}
                </div>

                {/* Footer Action Buttons */}
                <div className="px-6 py-4 border-t border-gray-100 dark:border-white/5 flex justify-between items-center gap-3 bg-gray-50/50 dark:bg-white/[0.02]">
                    {canWrite && onEdit && (
                        <button
                            onClick={() => { onClose(); onEdit(project); }}
                            className="flex items-center gap-1.5 px-4 py-2 border border-gray-200 dark:border-white/10 rounded-xl text-gray-700 dark:text-gray-300 font-semibold hover:bg-gray-100 dark:hover:bg-white/5 transition-all text-xs cursor-pointer"
                        >
                            <Pencil size={14} /> Edit Details
                        </button>
                    )}

                    <button
                        onClick={() => { onClose(); navigate(`/projects/${project.dbId}`); }}
                        className="flex-1 flex items-center justify-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl shadow-md shadow-blue-500/20 transition-all text-xs cursor-pointer"
                    >
                        <span>Access Project Directory</span>
                        <ChevronRight size={14} />
                    </button>
                </div>
            </div>
        </div>
    );
};

const Projects = () => {
    const navigate = useNavigate();
    const { hasPermission } = useAuth();
    const canWrite = hasPermission('projects', 2);

    const [projectData, setProjectData] = useState([]);
    const [isLoading, setIsLoading] = useState(true);
    const [overviewProject, setOverviewProject] = useState(null);

    // Filter, Search & Pagination States
    const [searchTerm, setSearchTerm] = useState('');
    const [activeFilters, setActiveFilters] = useState({ status: [], owners: [], tags: [] });
    const [sortConfig, setSortConfig] = useState(DEFAULT_PROJECT_SORT);
    const [visibleColumnKeys, setVisibleColumnKeys] = useState(loadVisibleProjectColumns);
    const [currentPage, setCurrentPage] = useState(1);
    const [pageSize, setPageSize] = useState(25);

    useEffect(() => {
        try {
            window.localStorage.setItem(PROJECT_COLUMNS_STORAGE_KEY, JSON.stringify(visibleColumnKeys));
        } catch {
            // ignore storage errors
        }
    }, [visibleColumnKeys]);

    // Tag edit states
    const [activeTagInputProjectId, setActiveTagInputProjectId] = useState(null);
    const [newTagVal, setNewTagVal] = useState('');

    const fetchProjects = async (force = false) => {
        const cacheKey = 'crm_projects_list';
        const cacheTimeKey = 'crm_projects_list_time';
        const CACHE_TTL = 50000; // 50 seconds

        if (force) {
            sessionStorage.removeItem(cacheKey);
            sessionStorage.removeItem(cacheTimeKey);
        }

        const cached = sessionStorage.getItem(cacheKey);
        const cachedTime = sessionStorage.getItem(cacheTimeKey);
        const now = Date.now();

        if (cached && cachedTime) {
            try {
                const parsed = JSON.parse(cached);
                const sanitized = Array.isArray(parsed)
                    ? parsed.map((proj) => ({
                          ...proj,
                          owner: stripEmojis(proj.owner) || 'System',
                          employer: stripEmojis(proj.employer || proj.owner) || 'System',
                          status: formatProjectStatus(proj.status),
                          statusColor: getProjectStatusColor(proj.status),
                          statusBadgeColor: getProjectStatusBadgeColor(proj.status)
                      }))
                    : [];
                setProjectData(sanitized);
                setIsLoading(false);
                if (now - parseInt(cachedTime) < CACHE_TTL) {
                    return;
                }
            } catch (e) {
                console.error("Failed to parse cached projects", e);
            }
        } else {
            setIsLoading(true);
        }

        try {
            const res = await projectApi.listProjects();
            if (res.success) {
                const mappedProjects = res.projects.map(p => {
                    let meta = {};
                    if (p.metadata) {
                        try {
                            meta = typeof p.metadata === 'string' ? JSON.parse(p.metadata) : p.metadata;
                        } catch (e) {
                            console.error("Failed to parse metadata", p.metadata, e);
                        }
                    }

                    const phasesList = meta.phases || [];
                    const totalPhases = phasesList.length;
                    const completedPhases = phasesList.filter(ph => ph.progress === 100).length;
                    const cleanOwnerName = stripEmojis(p.employer || meta.employer) || 'System';

                    return {
                        id: p.project_code || p.id.toString(),
                        dbId: p.id,
                        name: p.name,
                        location: p.location || '',
                        completion: meta.completion !== undefined ? meta.completion : 0,
                        owner: cleanOwnerName,
                        employer: cleanOwnerName,
                        status: formatProjectStatus(p.status),
                        statusColor: getProjectStatusColor(p.status),
                        statusBadgeColor: getProjectStatusBadgeColor(p.status),
                        memberCount: p.member_count || 0,
                        totalPhases,
                        completedPhases,
                        issues: meta.issues || 'None',
                        startDate: p.start_date ? formatOrdinalDate(p.start_date) : 'N/A',
                        endDate: p.end_date ? formatOrdinalDate(p.end_date) : 'N/A',
                        startDateRaw: p.start_date ? p.start_date.split('T')[0] : '',
                        endDateRaw: p.end_date ? p.end_date.split('T')[0] : '',
                        createdAt: p.created_at || '',
                        daysAlert: '',
                        tags: meta.tags || [],
                        metadata: meta
                    };
                });
                setProjectData(mappedProjects);
                sessionStorage.setItem(cacheKey, JSON.stringify(mappedProjects));
                sessionStorage.setItem(cacheTimeKey, now.toString());
            }
        } catch (error) {
            console.error("Failed to fetch projects", error);
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        fetchProjects();
    }, []);

    const handleAddTag = async (project) => {
        if (!newTagVal.trim()) return;
        const newTag = newTagVal.trim();
        const currentTags = project.tags || [];
        if (currentTags.includes(newTag)) {
            setActiveTagInputProjectId(null);
            return;
        }
        const updatedTags = [...currentTags, newTag];
        setActiveTagInputProjectId(null);

        try {
            const updatedPayload = {
                name: project.name,
                location: project.location,
                status: toApiProjectStatus(project.status),
                project_code: project.id,
                start_date: project.startDateRaw || null,
                end_date: project.endDateRaw || null,
                metadata: {
                    ...project.metadata,
                    tags: updatedTags
                }
            };

            const res = await projectApi.updateProject(project.dbId, updatedPayload);
            if (res.success) {
                customToast.success(`Added tag "${newTag}"`, 'Tag Added');
                fetchProjects(true);
            }
        } catch (error) {
            console.error("Failed to add tag", error);
            customToast.error("Failed to add tag", "Error");
        }
    };

    const handleDeleteTag = async (project, tagToDelete) => {
        const currentTags = project.tags || [];
        const updatedTags = currentTags.filter(t => t !== tagToDelete);

        try {
            const updatedPayload = {
                name: project.name,
                location: project.location,
                status: toApiProjectStatus(project.status),
                project_code: project.id,
                start_date: project.startDateRaw || null,
                end_date: project.endDateRaw || null,
                metadata: {
                    ...project.metadata,
                    tags: updatedTags
                }
            };

            const res = await projectApi.updateProject(project.dbId, updatedPayload);
            if (res.success) {
                customToast.info(`Removed tag "${tagToDelete}"`, 'Tag Removed');
                fetchProjects(true);
            }
        } catch (error) {
            console.error("Failed to delete tag", error);
            customToast.error("Failed to delete tag", "Error");
        }
    };

    const handleToggleProjectStatus = async (project) => {
        const newStatus = project.status.toLowerCase() === 'active' ? 'completed' : 'active';
        try {
            const updatedPayload = {
                name: project.name,
                location: project.location,
                status: newStatus,
                project_code: project.id,
                start_date: project.startDateRaw || null,
                end_date: project.endDateRaw || null,
                metadata: project.metadata
            };

            const res = await projectApi.updateProject(project.dbId, updatedPayload);
            if (res.success) {
                customToast.success(`Project status changed to ${newStatus.toUpperCase()}`, 'Status Updated');
                fetchProjects(true);
            }
        } catch (error) {
            console.error("Failed to toggle project status", error);
            customToast.error("Failed to toggle project status", "Error");
        }
    };

    const handleNewProjectClick = () => {
        navigate('/projects/create');
    };

    const handleEditProjectClick = (project) => {
        navigate(`/projects/${project.dbId}/edit`, { state: { from: '/projects' } });
    };

    const getIssueStyles = (status) => {
        switch (status.toLowerCase()) {
            case 'risk':
                return 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/20 dark:text-amber-400 dark:border-amber-500/20';
            case 'blocked':
                return 'bg-red-100 text-red-800 border-red-200 dark:bg-red-950/20 dark:text-red-400 dark:border-red-500/20';
            case 'resolved':
                return 'bg-green-100 text-green-800 border-green-200 dark:bg-green-950/20 dark:text-green-400 dark:border-green-500/20';
            default:
                return 'bg-gray-100 text-gray-700 border-gray-200 dark:bg-gray-800 dark:text-gray-400 dark:border-white/5';
        }
    };

    const allOwners = useMemo(() => uniqueSorted(projectData, (p) => p.owner), [projectData]);
    const allStatuses = useMemo(
        () => uniqueSorted([...PROJECT_STATUS_FILTER_OPTIONS, ...projectData.map((p) => p.status)], (s) => s),
        [projectData]
    );
    const allTags = useMemo(
        () => uniqueSorted(projectData.flatMap((p) => (Array.isArray(p.tags) ? p.tags : [])), (t) => t),
        [projectData]
    );

    const ownerFilterOptions = useMemo(
        () => allOwners.map((owner) => ({ value: owner, label: stripEmojis(owner) || owner })),
        [allOwners]
    );

    const toggleFilterValue = (fieldKey, value) => {
        setActiveFilters((prev) => {
            const list = prev[fieldKey] || [];
            const updated = list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
            return { ...prev, [fieldKey]: updated };
        });
    };

    const clearFilterField = (fieldKey) => {
        setActiveFilters((prev) => ({ ...prev, [fieldKey]: [] }));
    };

    const resetAllFilters = () => {
        setActiveFilters({ status: [], owners: [], tags: [] });
    };

    const projectFilterFields = useMemo(
        () => [
            {
                key: 'status',
                label: 'Status',
                options: allStatuses,
                selected: activeFilters.status,
                onToggle: (val) => toggleFilterValue('status', val),
                onClear: () => clearFilterField('status'),
                placeholder: 'All Statuses',
                searchPlaceholder: 'Search status...',
                searchable: false
            },
            {
                key: 'owners',
                label: 'Employer / Owner',
                options: ownerFilterOptions,
                selected: activeFilters.owners,
                onToggle: (val) => toggleFilterValue('owners', val),
                onClear: () => clearFilterField('owners'),
                placeholder: 'All Owners',
                searchPlaceholder: 'Search owner...',
                emptyLabel: 'No owners found'
            },
            {
                key: 'tags',
                label: 'Tags',
                options: allTags,
                selected: activeFilters.tags,
                onToggle: (val) => toggleFilterValue('tags', val),
                onClear: () => clearFilterField('tags'),
                placeholder: 'All Tags',
                searchPlaceholder: 'Search tag...',
                emptyLabel: 'No tags found'
            }
        ],
        [allStatuses, ownerFilterOptions, allTags, activeFilters]
    );

    const filteredProjects = useMemo(
        () =>
            projectData.filter((project) => {
                const matchSearch =
                    !searchTerm ||
                    project.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
                    project.id.toLowerCase().includes(searchTerm.toLowerCase()) ||
                    project.owner.toLowerCase().includes(searchTerm.toLowerCase());

                const matchActiveStatus = activeFilters.status.length === 0 || activeFilters.status.includes(project.status);
                const matchActiveOwners = activeFilters.owners.length === 0 || activeFilters.owners.includes(project.owner);
                const matchActiveTags =
                    activeFilters.tags.length === 0 ||
                    (Array.isArray(project.tags) && project.tags.some((tag) => activeFilters.tags.includes(tag)));

                return matchSearch && matchActiveStatus && matchActiveOwners && matchActiveTags;
            }),
        [projectData, searchTerm, activeFilters]
    );

    const sortedProjects = useMemo(() => {
        const { key, direction } = sortConfig || {};
        if (!key || !direction) return filteredProjects;

        const compareStrings = (aVal, bVal, dir = 'asc') => {
            const aStr = String(aVal || '').trim();
            const bStr = String(bVal || '').trim();
            if (!aStr && !bStr) return 0;
            if (!aStr) return 1;
            if (!bStr) return -1;
            const res = aStr.localeCompare(bStr, undefined, { sensitivity: 'base', numeric: true });
            return dir === 'desc' ? -res : res;
        };

        const compareDates = (aRaw, bRaw, dir = 'asc') => {
            const aTime = aRaw ? new Date(aRaw).getTime() : NaN;
            const bTime = bRaw ? new Date(bRaw).getTime() : NaN;
            const aValid = Number.isFinite(aTime);
            const bValid = Number.isFinite(bTime);
            if (!aValid && !bValid) return 0;
            if (!aValid) return 1;
            if (!bValid) return -1;
            return dir === 'desc' ? bTime - aTime : aTime - bTime;
        };

        return [...filteredProjects].sort((a, b) => {
            if (key === 'name') {
                if (direction === 'latest_added' || direction === 'first_added') {
                    const aTime = a.createdAt ? new Date(a.createdAt).getTime() : Number(a.dbId) || 0;
                    const bTime = b.createdAt ? new Date(b.createdAt).getTime() : Number(b.dbId) || 0;
                    const diff = direction === 'latest_added' ? bTime - aTime : aTime - bTime;
                    if (diff !== 0) return diff;
                    return direction === 'latest_added'
                        ? (Number(b.dbId) || 0) - (Number(a.dbId) || 0)
                        : (Number(a.dbId) || 0) - (Number(b.dbId) || 0);
                }
                return compareStrings(a.name, b.name, direction);
            }
            if (key === 'owner' || key === 'status') {
                return compareStrings(a[key], b[key], direction);
            }
            if (key === 'memberCount') {
                const diff = (Number(a.memberCount) || 0) - (Number(b.memberCount) || 0);
                return direction === 'desc' ? -diff : diff;
            }
            if (key === 'phases') {
                const aHas = (Number(a.totalPhases) || 0) > 0;
                const bHas = (Number(b.totalPhases) || 0) > 0;
                if (!aHas && !bHas) return 0;
                if (!aHas) return 1;
                if (!bHas) return -1;
                const aRatio = a.completedPhases / a.totalPhases;
                const bRatio = b.completedPhases / b.totalPhases;
                const diff = aRatio !== bRatio ? aRatio - bRatio : a.totalPhases - b.totalPhases;
                return direction === 'desc' ? -diff : diff;
            }
            if (key === 'startDate') return compareDates(a.startDateRaw, b.startDateRaw, direction);
            if (key === 'endDate') return compareDates(a.endDateRaw, b.endDateRaw, direction);
            if (key === 'tags') {
                const aTag = Array.isArray(a.tags) ? [...a.tags].sort().join(', ') : '';
                const bTag = Array.isArray(b.tags) ? [...b.tags].sort().join(', ') : '';
                return compareStrings(aTag, bTag, direction);
            }
            return 0;
        });
    }, [filteredProjects, sortConfig]);

    const activeFilterCount =
        activeFilters.status.length +
        activeFilters.owners.length +
        activeFilters.tags.length;

    useEffect(() => {
        setCurrentPage(1);
    }, [searchTerm, activeFilters, sortConfig]);

    const totalFiltered = sortedProjects.length;
    const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
    const safePage = Math.min(currentPage, totalPages);
    const startIndex = (safePage - 1) * pageSize;
    const paginatedProjects = useMemo(
        () => sortedProjects.slice(startIndex, startIndex + pageSize),
        [sortedProjects, startIndex, pageSize]
    );
    const pageNumbers = useMemo(() => buildPageNumbers(safePage, totalPages), [safePage, totalPages]);

    const visibleColumnSet = useMemo(
        () => new Set(['sno', 'actions', ...visibleColumnKeys]),
        [visibleColumnKeys]
    );

    const handleToggleColumn = (key) => {
        if (key === 'name') return;
        setVisibleColumnKeys((prev) =>
            prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
        );
    };

    const handleResetColumns = () => {
        setVisibleColumnKeys(DEFAULT_VISIBLE_PROJECT_COLUMNS);
    };

    const projectColumns = useMemo(
        () => [
            { key: 'sno', label: 'S.No.', resizable: false, width: 56, minWidth: 56, headerClassName: 'w-14 text-center' },
            {
                key: 'name',
                width: 240,
                minWidth: 160,
                headerClassName: 'min-w-[220px]',
                label: (
                    <SortableColumnHeader
                        label="Project Name"
                        sortKey="name"
                        sortConfig={sortConfig}
                        onSortChange={setSortConfig}
                        defaultSort={DEFAULT_PROJECT_SORT}
                        options={PROJECT_NAME_SORT_OPTIONS}
                        menuWidth={176}
                    />
                )
            },
            {
                key: 'owner',
                width: 170,
                minWidth: 110,
                headerClassName: 'min-w-[150px]',
                label: (
                    <SortableColumnHeader
                        label="Owner"
                        sortKey="owner"
                        sortConfig={sortConfig}
                        onSortChange={setSortConfig}
                        defaultSort={DEFAULT_PROJECT_SORT}
                    />
                )
            },
            {
                key: 'status',
                width: 110,
                minWidth: 90,
                headerClassName: 'w-24',
                label: (
                    <SortableColumnHeader
                        label="Status"
                        sortKey="status"
                        sortConfig={sortConfig}
                        onSortChange={setSortConfig}
                        defaultSort={DEFAULT_PROJECT_SORT}
                    />
                )
            },
            {
                key: 'memberCount',
                width: 120,
                minWidth: 90,
                headerClassName: 'w-28',
                label: (
                    <SortableColumnHeader
                        label="Team Size"
                        sortKey="memberCount"
                        sortConfig={sortConfig}
                        onSortChange={setSortConfig}
                        defaultSort={DEFAULT_PROJECT_SORT}
                    />
                )
            },
            {
                key: 'phases',
                width: 125,
                minWidth: 90,
                headerClassName: 'w-28',
                label: (
                    <SortableColumnHeader
                        label="Phases"
                        sortKey="phases"
                        sortConfig={sortConfig}
                        onSortChange={setSortConfig}
                        defaultSort={DEFAULT_PROJECT_SORT}
                    />
                )
            },
            {
                key: 'startDate',
                width: 135,
                minWidth: 100,
                headerClassName: 'w-32',
                label: (
                    <SortableColumnHeader
                        label="Start Date"
                        sortKey="startDate"
                        sortConfig={sortConfig}
                        onSortChange={setSortConfig}
                        defaultSort={DEFAULT_PROJECT_SORT}
                        options={DATE_SORT_OPTIONS}
                    />
                )
            },
            {
                key: 'endDate',
                width: 135,
                minWidth: 100,
                headerClassName: 'w-32',
                label: (
                    <SortableColumnHeader
                        label="End Date"
                        sortKey="endDate"
                        sortConfig={sortConfig}
                        onSortChange={setSortConfig}
                        defaultSort={DEFAULT_PROJECT_SORT}
                        options={DATE_SORT_OPTIONS}
                    />
                )
            },
            {
                key: 'tags',
                width: 160,
                minWidth: 110,
                headerClassName: 'min-w-[140px]',
                label: (
                    <SortableColumnHeader
                        label="Tags"
                        sortKey="tags"
                        sortConfig={sortConfig}
                        onSortChange={setSortConfig}
                        defaultSort={DEFAULT_PROJECT_SORT}
                    />
                )
            },
            {
                key: 'actions',
                label: 'Actions',
                resizable: false,
                width: 96,
                minWidth: 96,
                headerClassName:
                    'w-24 text-center sticky right-0 z-20 bg-gray-50 dark:bg-[#161b22] shadow-[-1px_0_0_0_rgba(229,231,235,1),-4px_0_8px_-4px_rgba(0,0,0,0.06)] dark:shadow-[-1px_0_0_0_rgba(255,255,255,0.1),-4px_0_8px_-4px_rgba(0,0,0,0.35)]'
            }
        ].filter((col) => visibleColumnSet.has(col.key)),
        [visibleColumnSet, sortConfig]
    );

    return (
        <div className="flex-1 min-h-0 flex flex-col h-full overflow-hidden bg-white dark:bg-[#0d1117] text-gray-900 dark:text-gh-text font-sans">
            {/* Compact Toolbar matching VendorClientListPage */}
            <div className="px-4 py-2.5 border-b border-gray-200 dark:border-white/10 flex flex-wrap items-center justify-between gap-2.5 shrink-0 bg-white dark:bg-[#0d1117]">
                {/* Left side: Clearable search + Filter */}
                <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                    <div className="relative w-64 sm:w-72">
                        <Search
                            size={13}
                            className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none"
                        />
                        <input
                            type="text"
                            placeholder="Search projects by name, code, owner..."
                            className="w-full pl-8 pr-7 py-1.5 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-lg text-xs text-gray-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-blue-500 placeholder-gray-400"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                        />
                        {searchTerm && (
                            <button
                                type="button"
                                onClick={() => setSearchTerm('')}
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 cursor-pointer"
                                aria-label="Clear search"
                            >
                                <X size={13} />
                            </button>
                        )}
                    </div>

                    <FilterPopover
                        align="left"
                        title="Filter Projects"
                        fields={projectFilterFields}
                        activeCount={activeFilterCount}
                        onReset={resetAllFilters}
                        columnOptions={PROJECT_COLUMN_OPTIONS}
                        visibleColumnKeys={visibleColumnKeys}
                        onToggleColumn={handleToggleColumn}
                        onResetColumns={handleResetColumns}
                    />
                </div>

                {/* Right side: Add Project */}
                {canWrite && (
                    <button
                        type="button"
                        onClick={handleNewProjectClick}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition cursor-pointer whitespace-nowrap shrink-0"
                    >
                        <Plus size={13} />
                        <span>Add Project</span>
                    </button>
                )}
            </div>

            {/* Table Shell */}
            <CustomTable
                columns={projectColumns}
                isLoading={isLoading}
                loadingText="Loading projects..."
                isEmpty={paginatedProjects.length === 0}
                emptyText={
                    searchTerm.trim() || activeFilterCount > 0
                        ? 'No matching projects found. Try adjusting your search or filters.'
                        : 'No projects found.'
                }
                emptyColSpan={projectColumns.length}
                stickyHeader={true}
                density="compact"
                containerClassName="flex-1 min-h-0 overflow-y-auto"
                minWidth={1080}
                storageKey="mano_projects_table_widths_v1"
            >
                {paginatedProjects.map((project, idx) => (
                    <tr
                        key={project.dbId}
                        onClick={() => {
                            if (window.getSelection?.()?.toString().trim()) return;
                            navigate(`/projects/${project.dbId}`);
                        }}
                        className="group hover:bg-gray-50/80 dark:hover:bg-white/[0.02] transition-colors cursor-pointer"
                    >
                        <td className="px-3 py-2.5 text-center align-top tabular-nums text-gray-400 dark:text-gray-500 font-medium">
                            {startIndex + idx + 1}
                        </td>
                        <td className="px-3 py-2.5 align-top">
                            <div className="min-w-0">
                                <p
                                    className="font-semibold text-gray-900 dark:text-white leading-snug whitespace-normal [overflow-wrap:anywhere]"
                                    title={project.name}
                                >
                                    {project.name}
                                </p>
                                <p className="text-[11px] font-mono text-gray-500 dark:text-gray-400 leading-snug mt-0.5 whitespace-normal [overflow-wrap:anywhere]">
                                    {project.id}
                                </p>
                            </div>
                        </td>
                        {visibleColumnSet.has('owner') && (
                            <td className="px-3 py-2.5 align-top">
                                <span className="block font-medium text-gray-700 dark:text-gray-300 leading-snug whitespace-normal [overflow-wrap:anywhere]">
                                    {stripEmojis(project.owner) || 'System'}
                                </span>
                            </td>
                        )}
                        {visibleColumnSet.has('status') && (
                            <td className="px-3 py-2.5 align-top">
                                <span className={`font-semibold whitespace-normal ${getProjectStatusColor(project.status)}`}>
                                    {project.status}
                                </span>
                            </td>
                        )}
                        {visibleColumnSet.has('memberCount') && (
                            <td className="px-3 py-2.5 align-top font-medium text-gray-700 dark:text-gray-300 leading-snug whitespace-normal">
                                {project.memberCount} Members
                            </td>
                        )}
                        {visibleColumnSet.has('phases') && (
                            <td className="px-3 py-2.5 align-top">
                                {project.totalPhases === 0 ? (
                                    <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400 uppercase tracking-wider">
                                        Undefined
                                    </span>
                                ) : (
                                    <div className="flex items-center gap-2">
                                        <div className="w-12 bg-gray-200 dark:bg-white/10 h-1.5 rounded-full overflow-hidden flex shrink-0">
                                            <div
                                                className="bg-blue-500 h-full rounded-full"
                                                style={{ width: `${(project.completedPhases / project.totalPhases) * 100}%` }}
                                            />
                                        </div>
                                        <span className="text-gray-500 dark:text-gray-400 font-medium tabular-nums">
                                            {project.completedPhases} / {project.totalPhases}
                                        </span>
                                    </div>
                                )}
                            </td>
                        )}
                        {visibleColumnSet.has('startDate') && (
                            <td className="px-3 py-2.5 align-top text-gray-600 dark:text-gray-300 leading-snug whitespace-normal">{project.startDate}</td>
                        )}
                        {visibleColumnSet.has('endDate') && (
                            <td className="px-3 py-2.5 align-top text-gray-600 dark:text-gray-300 leading-snug whitespace-normal">{project.endDate}</td>
                        )}
                        {visibleColumnSet.has('tags') && (
                            <td className="px-3 py-2.5 align-top group/tags">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                    {project.tags.map((tag, tIdx) => (
                                        <span
                                            key={tIdx}
                                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 border border-blue-100 dark:border-blue-500/20"
                                        >
                                            {tag}
                                            {canWrite && (
                                                <button
                                                    type="button"
                                                    onClick={(e) => { e.stopPropagation(); handleDeleteTag(project, tag); }}
                                                    className="text-blue-400 hover:text-red-500 transition-colors ml-0.5 font-bold cursor-pointer"
                                                >
                                                    &times;
                                                </button>
                                            )}
                                        </span>
                                    ))}

                                    {activeTagInputProjectId === project.dbId ? (
                                        <input
                                            type="text"
                                            autoFocus
                                            placeholder="Enter Tag"
                                            value={newTagVal}
                                            onChange={(e) => setNewTagVal(e.target.value)}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') handleAddTag(project);
                                                else if (e.key === 'Escape') setActiveTagInputProjectId(null);
                                            }}
                                            onBlur={() => setActiveTagInputProjectId(null)}
                                            onClick={(e) => e.stopPropagation()}
                                            className="px-2 py-0.5 text-[10px] border border-blue-400 bg-white dark:bg-[#161b22] rounded focus:outline-none w-20 text-gray-900 dark:text-white"
                                        />
                                    ) : canWrite && (
                                        <button
                                            type="button"
                                            onClick={(e) => { e.stopPropagation(); setActiveTagInputProjectId(project.dbId); setNewTagVal(''); }}
                                            className="opacity-0 group-hover/tags:opacity-100 text-gray-400 hover:text-blue-600 p-1 hover:bg-gray-100 dark:hover:bg-white/5 rounded transition-colors cursor-pointer"
                                            title="Add Tag"
                                        >
                                            <Plus size={13} />
                                        </button>
                                    )}
                                </div>
                            </td>
                        )}
                        <td
                            className="sticky right-0 z-[1] px-3 py-2.5 text-center align-top transition-colors bg-white dark:bg-[#0d1117] group-hover:bg-gray-50 dark:group-hover:bg-[#131820] shadow-[-1px_0_0_0_rgba(229,231,235,0.9),-4px_0_8px_-4px_rgba(0,0,0,0.06)] dark:shadow-[-1px_0_0_0_rgba(255,255,255,0.08),-4px_0_8px_-4px_rgba(0,0,0,0.35)]"
                            onClick={(e) => e.stopPropagation()}
                        >
                            <div className="inline-flex items-center justify-center gap-1">
                                <button
                                    type="button"
                                    onClick={() => setOverviewProject(project)}
                                    className="p-1.5 rounded-lg text-gray-500 hover:text-blue-600 hover:bg-blue-50 dark:text-gray-400 dark:hover:text-blue-400 dark:hover:bg-blue-500/10 transition cursor-pointer"
                                    title="View Project Overview"
                                    aria-label={`View overview for ${project.name}`}
                                >
                                    <Eye size={14} />
                                </button>
                                {canWrite && (
                                    <button
                                        type="button"
                                        onClick={() => handleEditProjectClick(project)}
                                        className="p-1.5 rounded-lg text-gray-500 hover:text-amber-600 hover:bg-amber-50 dark:text-gray-400 dark:hover:text-amber-400 dark:hover:bg-amber-500/10 transition cursor-pointer"
                                        title="Edit Project Details"
                                        aria-label={`Edit ${project.name}`}
                                    >
                                        <Pencil size={14} />
                                    </button>
                                )}
                            </div>
                        </td>
                    </tr>
                ))}
            </CustomTable>

            {/* Overview Sidebar Drawer */}
            <ProjectOverviewDrawer
                key={overviewProject?.dbId || 'none'}
                open={!!overviewProject}
                onClose={() => setOverviewProject(null)}
                project={overviewProject}
                navigate={navigate}
                canWrite={canWrite}
                onEdit={handleEditProjectClick}
                getIssueStyles={getIssueStyles}
            />

            {/* Client-Side Pagination Footer matching VendorClientListPage */}
            <div className="px-4 py-2 border-t border-gray-200 dark:border-white/10 bg-gray-50/60 dark:bg-white/[0.01] text-[11px] text-gray-500 dark:text-gray-400 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-3">
                    <span>
                        {totalFiltered === 0 || paginatedProjects.length === 0 ? (
                            <>
                                Showing <strong className="text-gray-800 dark:text-gray-200">0</strong> of {totalFiltered} projects
                            </>
                        ) : (
                            <>
                                Showing{' '}
                                <strong className="text-gray-800 dark:text-gray-200 tabular-nums">
                                    {startIndex + 1}–{startIndex + paginatedProjects.length}
                                </strong>{' '}
                                of <strong className="text-gray-800 dark:text-gray-200 tabular-nums">{totalFiltered}</strong> projects
                            </>
                        )}
                    </span>

                    <div className="flex items-center gap-1.5">
                        <span className="text-gray-400">Rows:</span>
                        <select
                            value={pageSize}
                            onChange={(e) => {
                                setPageSize(Number(e.target.value));
                                setCurrentPage(1);
                            }}
                            className="px-1.5 py-0.5 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-[#161b22] text-gray-700 dark:text-gray-200 text-[11px] font-semibold focus:outline-none focus:ring-1 focus:ring-blue-500 cursor-pointer"
                            aria-label="Rows per page"
                        >
                            {PROJECT_PAGE_SIZES.map((size) => (
                                <option key={size} value={size}>
                                    {size}
                                </option>
                            ))}
                        </select>
                    </div>
                </div>

                <div className="flex items-center gap-2">
                    <span className="hidden md:inline text-gray-400 mr-2">
                        Click any row to open project
                    </span>

                    <div className="inline-flex items-center gap-1">
                        <button
                            type="button"
                            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                            disabled={safePage <= 1}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-gray-200 dark:border-white/10 bg-white dark:bg-[#161b22] text-gray-700 dark:text-gray-200 font-semibold hover:bg-gray-100 dark:hover:bg-white/5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition"
                        >
                            <ChevronLeft size={12} />
                            <span>Prev</span>
                        </button>

                        {pageNumbers.map((pageItem) =>
                            typeof pageItem === 'number' ? (
                                <button
                                    key={pageItem}
                                    type="button"
                                    onClick={() => setCurrentPage(pageItem)}
                                    className={`min-w-[26px] px-2 py-1 rounded-md border tabular-nums font-semibold transition cursor-pointer ${pageItem === safePage
                                        ? 'border-blue-500/40 bg-blue-50 dark:bg-blue-900/25 text-blue-600 dark:text-blue-400 font-bold'
                                        : 'border-gray-200 dark:border-white/10 bg-white dark:bg-[#161b22] text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5'
                                        }`}
                                >
                                    {pageItem}
                                </button>
                            ) : (
                                <span key={pageItem} className="px-1 text-gray-400">
                                    ...
                                </span>
                            )
                        )}

                        <button
                            type="button"
                            onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                            disabled={safePage >= totalPages}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-gray-200 dark:border-white/10 bg-white dark:bg-[#161b22] text-gray-700 dark:text-gray-200 font-semibold hover:bg-gray-100 dark:hover:bg-white/5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition"
                        >
                            <span>Next</span>
                            <ChevronRight size={12} />
                        </button>
                    </div>
                </div>
            </div>

        </div>
    );
};

export default Projects;

