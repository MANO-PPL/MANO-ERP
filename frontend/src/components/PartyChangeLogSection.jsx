import React, { useEffect, useMemo, useState } from 'react';
import { History, Loader2 } from 'lucide-react';
import api from '../services/api';
import CustomTable from './CustomTable';

const ACTION_LABELS = {
    create: 'Created',
    update: 'Updated',
    archive: 'Archived',
    restore: 'Restored',
    delete: 'Deleted',
    promote: 'Promoted',
    contact_add: 'Contact added',
    contact_update: 'Contact updated',
    contact_primary: 'Primary contact set',
    contact_delete: 'Contact removed'
};

const IGNORED_FIELDS = new Set([
    'id',
    'org_id',
    'created_by',
    'updated_by',
    'created_at',
    'updated_at'
]);

const FIELD_LABELS = {
    name: 'Company Name',
    category: 'Category',
    sector_id: 'Sector',
    job_nature_id: 'Nature of Job',
    contact_person: 'Primary Contact',
    designation: 'Designation',
    telephone_no: 'Phone',
    mobile: 'Mobile',
    email: 'Email',
    address: 'Address',
    location: 'Location',
    website: 'Website',
    gst_no: 'GST Number',
    constitution: 'Constitution',
    reference: 'Reference',
    remarks: 'Remarks',
    status: 'Status',
    is_primary: 'Primary Contact'
};

const parseAuditJson = (raw) => {
    if (!raw) return null;
    if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
    if (typeof raw === 'string') {
        try {
            const parsed = JSON.parse(raw);
            return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
        } catch {
            return null;
        }
    }
    return null;
};

const humanizeFieldKey = (key) =>
    String(key || '')
        .split('_')
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' ');

const getReadableFieldLabel = (key, isContactLog) => {
    if (key === 'name' && isContactLog) return 'Contact Name';
    return FIELD_LABELS[key] || humanizeFieldKey(key);
};

const normalizeCompareValue = (val, key) => {
    if (val === null || val === undefined) return '';
    if (key === 'is_primary') {
        return val === true || val === 1 || val === '1' || val === 'true' ? 'true' : 'false';
    }
    if (typeof val === 'boolean') return val ? 'true' : 'false';
    return String(val).trim();
};

const formatDisplayValue = (val, key) => {
    if (val === null || val === undefined || String(val).trim() === '') return '—';
    if (key === 'is_primary') {
        return val === true || val === 1 || val === '1' || val === 'true' ? 'Yes' : 'No';
    }
    if (typeof val === 'boolean') return val ? 'Yes' : 'No';
    return String(val).trim();
};

const buildAuditEntries = (log) => {
    const beforeObj = parseAuditJson(log?.before_data);
    const afterObj = parseAuditJson(log?.after_data);
    const isContactLog = String(log?.action || '').startsWith('contact_');

    if (beforeObj && afterObj) {
        const allKeys = Array.from(new Set([...Object.keys(beforeObj), ...Object.keys(afterObj)])).filter(
            (key) => !IGNORED_FIELDS.has(key)
        );
        const diffs = allKeys
            .filter((key) => normalizeCompareValue(beforeObj[key], key) !== normalizeCompareValue(afterObj[key], key))
            .map((key) => ({
                key,
                label: getReadableFieldLabel(key, isContactLog),
                kind: 'diff',
                before: formatDisplayValue(beforeObj[key], key),
                after: formatDisplayValue(afterObj[key], key)
            }));

        return {
            hidden: log?.action === 'update' && diffs.length === 0,
            entries: diffs
        };
    }

    if (afterObj) {
        const entries = Object.keys(afterObj)
            .filter((key) => !IGNORED_FIELDS.has(key) && normalizeCompareValue(afterObj[key], key) !== '')
            .map((key) => ({
                key,
                label: getReadableFieldLabel(key, isContactLog),
                kind: 'created',
                value: formatDisplayValue(afterObj[key], key)
            }));
        return { hidden: false, entries };
    }

    if (beforeObj) {
        const entries = Object.keys(beforeObj)
            .filter((key) => !IGNORED_FIELDS.has(key) && normalizeCompareValue(beforeObj[key], key) !== '')
            .map((key) => ({
                key,
                label: getReadableFieldLabel(key, isContactLog),
                kind: 'deleted',
                value: formatDisplayValue(beforeObj[key], key)
            }));
        return { hidden: false, entries };
    }

    return {
        hidden: log?.action === 'update' && !log?.reason,
        entries: []
    };
};

export default function PartyChangeLogSection({ partyId, variant = 'compact' }) {
    const [logs, setLogs] = useState([]);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        if (!partyId || String(partyId).startsWith('temp_')) return;
        let active = true;
        setLoading(true);
        api.get(`/parties/${partyId}/changelog`)
            .then((res) => {
                if (active) setLogs(res.data?.logs || []);
            })
            .catch(() => {
                if (active) setLogs([]);
            })
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => { active = false; };
    }, [partyId]);

    const visibleLogs = useMemo(
        () =>
            logs
                .map((log) => ({
                    ...log,
                    ...buildAuditEntries(log)
                }))
                .filter((item) => !item.hidden),
        [logs]
    );

    const isFull = variant === 'full';
    if (!isFull && !loading && visibleLogs.length === 0) return null;

    if (isFull) {
        return (
            <CustomTable
                columns={[
                    { label: 'S.No.', headerClassName: 'w-14 text-center' },
                    { label: 'Action', headerClassName: 'w-40' },
                    { label: 'By', headerClassName: 'w-40' },
                    { label: 'Details' },
                    { label: 'Timestamp', headerClassName: 'w-44' }
                ]}
                isLoading={loading}
                loadingText="Loading audit history..."
                isEmpty={visibleLogs.length === 0}
                emptyText="No audit records found."
            >
                {visibleLogs.map((log, idx) => {
                    const label = ACTION_LABELS[log.action] || String(log.action || 'Event').replace(/_/g, ' ');
                    const hasDetails = log.entries.length > 0 || Boolean(log.reason);
                    return (
                        <tr
                            key={log.id || idx}
                            className="hover:bg-gray-50/80 dark:hover:bg-white/[0.02] transition-colors"
                        >
                            <td className="px-3 py-2.5 text-center align-top tabular-nums text-gray-400 dark:text-gray-500 font-medium">
                                {idx + 1}
                            </td>
                            <td className="px-3 py-2.5 align-top font-semibold text-gray-900 dark:text-white whitespace-nowrap">
                                {label}
                            </td>
                            <td className="px-3 py-2.5 align-top text-gray-700 dark:text-gray-300 whitespace-nowrap">
                                {log.user_name || 'System'}
                            </td>
                            <td className="px-3 py-2.5 align-top text-gray-700 dark:text-gray-300 break-words">
                                {!hasDetails ? (
                                    <span className="text-gray-400">—</span>
                                ) : (
                                    <div className="space-y-1">
                                        {log.reason && (
                                            <div className="text-xs text-gray-600 dark:text-gray-300">
                                                {log.reason}
                                            </div>
                                        )}
                                        {log.entries.length > 0 && (
                                            <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs leading-snug">
                                                {log.entries.map((entry) => (
                                                    <div key={entry.key} className="inline-flex flex-wrap items-baseline gap-1">
                                                        <span className="font-semibold text-gray-700 dark:text-gray-200">
                                                            {entry.label}:
                                                        </span>
                                                        {entry.kind === 'diff' ? (
                                                            <>
                                                                <span className="text-gray-500 dark:text-gray-400 line-through decoration-gray-400/60">
                                                                    {entry.before}
                                                                </span>
                                                                <span className="text-gray-400">→</span>
                                                                <span className="font-medium text-blue-600 dark:text-blue-400">
                                                                    {entry.after}
                                                                </span>
                                                            </>
                                                        ) : entry.kind === 'deleted' ? (
                                                            <span className="text-rose-600 dark:text-rose-400">
                                                                {entry.value}
                                                            </span>
                                                        ) : (
                                                            <span className="text-emerald-700 dark:text-emerald-400">
                                                                {entry.value}
                                                            </span>
                                                        )}
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                )}
                            </td>
                            <td className="px-3 py-2.5 align-top text-gray-500 dark:text-gray-400 tabular-nums whitespace-nowrap">
                                {log.at
                                    ? new Date(log.at).toLocaleString('en-GB', {
                                          day: '2-digit',
                                          month: 'short',
                                          year: 'numeric',
                                          hour: '2-digit',
                                          minute: '2-digit'
                                      })
                                    : '—'}
                            </td>
                        </tr>
                    );
                })}
            </CustomTable>
        );
    }

    return (
        <div className="pt-3 border-t border-gray-100 dark:border-white/5">
            <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-1.5">
                    <History size={12} className="text-gray-400" />
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                        Audit History
                    </h3>
                </div>
                {!loading && (
                    <span className="text-[10px] text-gray-400 tabular-nums">{visibleLogs.length}</span>
                )}
            </div>
            {loading ? (
                <div className="flex items-center gap-1.5 text-[11px] text-gray-400 py-1.5">
                    <Loader2 size={12} className="animate-spin" />
                    <span>Loading...</span>
                </div>
            ) : (
                <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                    {visibleLogs.map((log) => {
                        const label = ACTION_LABELS[log.action] || String(log.action || 'Event').replace(/_/g, ' ');
                        return (
                            <div
                                key={log.id}
                                className="flex items-baseline justify-between gap-3 py-0.5 text-[11px]"
                            >
                                <div className="flex items-baseline gap-2 min-w-0 flex-wrap">
                                    <span className="inline-block w-1.5 h-1.5 rounded-full bg-gray-300 dark:bg-gray-600 shrink-0 translate-y-[-1px]" />
                                    <span className="font-semibold text-gray-800 dark:text-gray-200 shrink-0">
                                        {label}
                                    </span>
                                    <span className="text-gray-500 dark:text-gray-400 shrink-0">
                                        by <span className="font-medium text-gray-700 dark:text-gray-300">{log.user_name || 'System'}</span>
                                    </span>
                                    {log.reason && (
                                        <span className="text-gray-500 dark:text-gray-400 break-words">
                                            — {log.reason}
                                        </span>
                                    )}
                                    {log.entries.length > 0 && (
                                        <span className="text-gray-500 dark:text-gray-400 break-words">
                                            ({log.entries
                                                .map((e) =>
                                                    e.kind === 'diff'
                                                        ? `${e.label}: ${e.before} → ${e.after}`
                                                        : `${e.label}: ${e.value}`
                                                )
                                                .join(', ')})
                                        </span>
                                    )}
                                </div>
                                <span className="text-[10px] text-gray-400 tabular-nums shrink-0">
                                    {log.at ? new Date(log.at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}
                                </span>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
