import React, { useState, useEffect, useCallback, useMemo } from 'react';
import api from '../../services/api';
import {
    Play,
    CheckCircle2,
    XCircle,
    AlertTriangle,
    RefreshCw,
    Plus,
    Trash2,
    RotateCcw,
    Edit3,
    Eye,
    Layers,
    ShieldCheck,
    Terminal,
    Zap,
    ArrowRightLeft
} from 'lucide-react';

const API_BASE = '/dev/events';

const EVENT_TYPE_LABELS = {
    SUPPLY: 'Material Supply',
    TRANSFER: 'Material Transfer',
    DELIVERY: 'Delivery Receipt',
    WRITE_OFF: 'Stock Write-Off',
    DAILY_REPORT: 'Daily Progress Report',
};

const formatEventTypeLabel = (code) =>
    EVENT_TYPE_LABELS[code] ||
    String(code || '')
        .toLowerCase()
        .replace(/_/g, ' ')
        .replace(/\b\w/g, c => c.toUpperCase());

const flattenLocations = (nodes = [], prefix = '') => {
    const out = [];
    for (const n of nodes) {
        const label = prefix ? `${prefix} / ${n.name}` : n.name;
        out.push({ id: n.id, label, depth: n.depth });
        if (Array.isArray(n.children) && n.children.length > 0) {
            out.push(...flattenLocations(n.children, label));
        }
    }
    return out;
};

const makeEmptyLine = (lineType = '', extra = {}) => ({
    lineType,
    partyId: '',
    resourceId: '',
    activityId: '',
    locationId: '',
    qty: '',
    unitId: '',
    lineDataJson: '',
    ...extra,
});

const buildDefaultLinesForType = (typeCode, allowedLineTypes = []) => {
    const has = (code) => allowedLineTypes.some(lt => lt.code === code);
    if (typeCode === 'SUPPLY' && has('SUPPLY_GIVE') && has('SUPPLY_RECEIVE')) {
        return [makeEmptyLine('SUPPLY_GIVE'), makeEmptyLine('SUPPLY_RECEIVE')];
    }
    if (typeCode === 'TRANSFER' && has('TRANSFER_GIVE') && has('TRANSFER_RECEIVE')) {
        return [makeEmptyLine('TRANSFER_GIVE'), makeEmptyLine('TRANSFER_RECEIVE')];
    }
    if (typeCode === 'DELIVERY' && has('DELIVERY_LINE')) {
        return [makeEmptyLine('DELIVERY_LINE', { lineDataJson: '{"challan_no":"","vehicle_no":"","rejected_qty":0}' })];
    }
    if (typeCode === 'WRITE_OFF' && has('LOSS_LINE')) {
        return [makeEmptyLine('LOSS_LINE', { lineDataJson: '{"loss_reason":"damaged"}' })];
    }
    if (typeCode === 'DAILY_REPORT' && has('PROGRESS_LINE')) {
        return [makeEmptyLine('PROGRESS_LINE')];
    }
    const zeroSumLines = allowedLineTypes.filter(lt => lt.zero_sum === 1 || lt.zero_sum === true);
    if (zeroSumLines.length >= 2) {
        const give = zeroSumLines.find(lt => String(lt.stock_effect || '').toLowerCase() === 'outward') || zeroSumLines[0];
        const recv = zeroSumLines.find(lt => String(lt.stock_effect || '').toLowerCase() === 'inward' && lt.code !== give.code) || zeroSumLines[1];
        return [makeEmptyLine(give.code), makeEmptyLine(recv.code)];
    }
    return allowedLineTypes.length > 0 ? [makeEmptyLine(allowedLineTypes[0].code)] : [];
};

const defaultHeaderForType = (typeCode) => (
    typeCode === 'DAILY_REPORT'
        ? '{"weather":"clear","site_condition":"dry","notes":""}'
        : ''
);

const stockEffectBadge = (effect) => {
    const norm = String(effect || '').toLowerCase();
    if (norm === 'outward' || norm === 'negative') {
        return <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-rose-950 text-rose-300 border border-rose-800">- OUT</span>;
    }
    if (norm === 'inward' || norm === 'positive') {
        return <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-950 text-emerald-300 border border-emerald-800">+ IN</span>;
    }
    return <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-slate-800 text-slate-300 border border-slate-700">NO EFFECT</span>;
};

export default function EventLab() {
    const [projects, setProjects] = useState([]);
    const [projectId, setProjectId] = useState('');
    const [entities, setEntities] = useState({ parties: [], resources: [], activities: [], locationTree: [], units: [] });
    const [eventTypes, setEventTypes] = useState([]);
    const [allLineTypes, setAllLineTypes] = useState([]);
    const [events, setEvents] = useState([]);
    const [selectedEvent, setSelectedEvent] = useState(null);
    const [rawInspector, setRawInspector] = useState(null);

    // Composer state
    const [typeCode, setTypeCode] = useState('SUPPLY');
    const [eventDate, setEventDate] = useState(() => new Date().toISOString().slice(0, 10));
    const [refEventId, setRefEventId] = useState('');
    const [remarks, setRemarks] = useState('');
    const [headerJson, setHeaderJson] = useState('');
    const [lines, setLines] = useState([]);
    const [draftId, setDraftId] = useState(null);
    const [validationResult, setValidationResult] = useState(null);
    const [composerError, setComposerError] = useState('');

    // Analytics & Integrity
    const [asOfDate, setAsOfDate] = useState('');
    const [stockRows, setStockRows] = useState([]);
    const [supplierTotals, setSupplierTotals] = useState([]);
    const [passbookPartyId, setPassbookPartyId] = useState('');
    const [passbookResourceId, setPassbookResourceId] = useState('');
    const [passbook, setPassbook] = useState(null);
    const [seeding, setSeeding] = useState(false);
    const [progressRows, setProgressRows] = useState([]);
    const [usageRows, setUsageRows] = useState([]);
    const [locationFilter, setLocationFilter] = useState('');
    const [integrityViolations, setIntegrityViolations] = useState(null);
    const [testReport, setTestReport] = useState(null);
    const [runningTests, setRunningTests] = useState(false);
    const [callLog, setCallLog] = useState([]);
    const [activeTab, setActiveTab] = useState('composer');

    // Custom Event Builder state
    const makeBuilderLine = () => ({
        mode: 'new',
        lineTypeId: '',
        code: '',
        party_rule: 'required',
        resource_rule: 'required',
        resource_kinds: ['material'],
        activity_rule: 'forbidden',
        location_rule: 'optional',
        stock_effect: 'outward',
        posting_rule: 'stock',
        zero_sum: false,
    });
    const [builderCode, setBuilderCode] = useState('');
    const [builderRefTypeId, setBuilderRefTypeId] = useState('');
    const [builderRefRequired, setBuilderRefRequired] = useState(false);
    const [builderLines, setBuilderLines] = useState([makeBuilderLine()]);
    const [builderMsg, setBuilderMsg] = useState(null);

    const logCall = useCallback((action, ok, codeOrMsg, durationMs) => {
        setCallLog(prev => [
            { id: Date.now() + Math.random(), at: new Date().toLocaleTimeString(), action, ok, codeOrMsg, durationMs },
            ...prev.slice(0, 49)
        ]);
    }, []);

    const execApi = useCallback(async (label, fn) => {
        const t0 = Date.now();
        try {
            const res = await fn();
            logCall(label, true, 'OK', Date.now() - t0);
            setComposerError('');
            return res.data;
        } catch (err) {
            const code = err?.response?.data?.error?.code || err?.response?.status || 'ERR';
            const msg = err?.response?.data?.error?.message || err.message;
            logCall(label, false, `${code}: ${msg}`, Date.now() - t0);
            setComposerError(`[${code}] ${msg}`);
            throw err;
        }
    }, [logCall]);

    const refreshEventTypes = useCallback(async () => {
        const [typesRes, ltRes] = await Promise.all([
            api.get(`${API_BASE}/types`),
            api.get(`${API_BASE}/line-types`),
        ]);
        const ets = typesRes.data?.data || [];
        setEventTypes(ets);
        setAllLineTypes(ltRes.data?.data || []);
        return ets;
    }, []);

    useEffect(() => {
        (async () => {
            try {
                const [projRes, ets] = await Promise.all([
                    api.get(`${API_BASE}/projects`),
                    refreshEventTypes(),
                ]);
                const projs = projRes.data?.data || [];
                setProjects(projs);
                if (projs.length > 0) setProjectId(String(projs[0].id));
                if (ets.length > 0) {
                    const initialCode = ets.some(e => e.code === 'SUPPLY') ? 'SUPPLY' : ets[0].code;
                    const initialEt = ets.find(e => e.code === initialCode);
                    setTypeCode(initialCode);
                    setHeaderJson(defaultHeaderForType(initialCode));
                    setLines(buildDefaultLinesForType(initialCode, initialEt?.line_types || []));
                }
            } catch (err) {
                logCall('init', false, err.message, 0);
            }
        })();
    }, [logCall, refreshEventTypes]);

    const refreshProjectData = useCallback(async (pid) => {
        if (!pid) return;
        try {
            const [entRes, evtRes, stockRes, pbRes, progRes, useRes, supRes] = await Promise.all([
                api.get(`${API_BASE}/project-entities`, { params: { projectId: pid } }),
                api.get(`${API_BASE}`, { params: { projectId: pid, limit: 50 } }),
                api.get(`${API_BASE}/stock-position`, { params: { projectId: pid, asOf: asOfDate || undefined } }),
                api.get(`${API_BASE}/party-passbook`, {
                    params: {
                        projectId: pid,
                        partyId: passbookPartyId ? Number(passbookPartyId) : undefined,
                        resourceId: passbookResourceId ? Number(passbookResourceId) : undefined,
                    },
                }),
                api.get(`${API_BASE}/progress-totals`, { params: { projectId: pid, locationId: locationFilter || undefined } }),
                api.get(`${API_BASE}/usage-totals`, { params: { projectId: pid, locationId: locationFilter || undefined } }),
                api.get(`${API_BASE}/supplier-totals`, { params: { projectId: pid, asOf: asOfDate || undefined } }),
            ]);
            setEntities(entRes.data?.data || { parties: [], resources: [], activities: [], locationTree: [], units: [] });
            setEvents(evtRes.data?.data?.items || []);
            setStockRows(stockRes.data?.data || []);
            setPassbook({
                partyId: passbookPartyId ? Number(passbookPartyId) : null,
                resourceId: passbookResourceId ? Number(passbookResourceId) : null,
                rows: pbRes.data?.data || [],
            });
            setProgressRows(progRes.data?.data || []);
            setUsageRows(useRes.data?.data || []);
            setSupplierTotals(supRes.data?.data || []);
        } catch (err) {
            logCall('refreshProjectData', false, err.message, 0);
        }
    }, [asOfDate, locationFilter, passbookPartyId, passbookResourceId, logCall]);

    useEffect(() => {
        if (projectId) refreshProjectData(projectId);
    }, [projectId, refreshProjectData]);

    const currentEventType = useMemo(
        () => eventTypes.find(e => e.code === typeCode),
        [eventTypes, typeCode]
    );
    const allowedLineTypes = useMemo(
        () => currentEventType?.line_types || [],
        [currentEventType]
    );
    const flatLocations = useMemo(
        () => flattenLocations(entities.locationTree || []),
        [entities.locationTree]
    );
    const postedRefCandidates = useMemo(() => {
        const targetTypeId = currentEventType?.ref_type_id ? Number(currentEventType.ref_type_id) : null;
        return events.filter(ev =>
            ev.status === 'posted' &&
            !ev.reverses_event_id &&
            (!targetTypeId || Number(ev.type_id) === targetTypeId)
        );
    }, [events, currentEventType]);

    const partyNameMap = useMemo(() => new Map(entities.parties.map(p => [Number(p.id), p.name])), [entities.parties]);
    const resourceMap = useMemo(() => new Map(entities.resources.map(r => [Number(r.id), r])), [entities.resources]);
    const activityMap = useMemo(() => new Map(entities.activities.map(a => [Number(a.id), a])), [entities.activities]);
    const locationMap = useMemo(() => new Map(flatLocations.map(l => [Number(l.id), l.label])), [flatLocations]);
    const unitMap = useMemo(() => new Map(entities.units.map(u => [Number(u.id), u.code])), [entities.units]);

    const handleTypeChange = (nextCode) => {
        const nextEt = eventTypes.find(e => e.code === nextCode);
        setTypeCode(nextCode);
        setDraftId(null);
        setRefEventId('');
        setRemarks('');
        setValidationResult(null);
        setComposerError('');
        setHeaderJson(defaultHeaderForType(nextCode));
        setLines(buildDefaultLinesForType(nextCode, nextEt?.line_types || []));
    };

    const resetComposer = () => handleTypeChange(typeCode);

    const addLineByCode = (code = '') => {
        const targetCode = code || allowedLineTypes[0]?.code || '';
        const extra = targetCode === 'DELIVERY_LINE'
            ? { lineDataJson: '{"challan_no":"","vehicle_no":"","rejected_qty":0}' }
            : targetCode === 'LOSS_LINE'
                ? { lineDataJson: '{"loss_reason":"damaged"}' }
                : {};
        setValidationResult(null);
        setComposerError('');
        setLines(prev => [...prev, makeEmptyLine(targetCode, extra)]);
    };

    const addMovementPair = () => {
        const zeroSum = allowedLineTypes.filter(lt => lt.zero_sum === 1 || lt.zero_sum === true);
        const pool = zeroSum.length >= 2 ? zeroSum : allowedLineTypes;
        const give = pool.find(lt => String(lt.stock_effect || '').toLowerCase() === 'outward') || pool[0];
        const recv = pool.find(lt => String(lt.stock_effect || '').toLowerCase() === 'inward' && lt.code !== give?.code) || pool[1];
        if (give && recv) {
            setValidationResult(null);
            setComposerError('');
            setLines(prev => [...prev, makeEmptyLine(give.code), makeEmptyLine(recv.code)]);
        }
    };

    const updateLineField = (idx, patch) => {
        setValidationResult(null);
        setComposerError('');
        setLines(prev => prev.map((x, i) => {
            if (i !== idx) return x;
            const updated = { ...x, ...patch };
            // Auto-fill default unit when picking resource or activity if unitId is empty
            if (patch.resourceId && !updated.unitId) {
                const res = resourceMap.get(Number(patch.resourceId));
                if (res?.base_unit_id) updated.unitId = String(res.base_unit_id);
            }
            if (patch.activityId && !updated.unitId) {
                const act = activityMap.get(Number(patch.activityId));
                if (act?.output_unit_id) updated.unitId = String(act.output_unit_id);
            }
            if (patch.lineType && patch.lineType !== x.lineType) {
                const lt = allowedLineTypes.find(a => a.code === patch.lineType);
                if (lt?.party_rule === 'forbidden') updated.partyId = '';
                if (lt?.resource_rule === 'forbidden') updated.resourceId = '';
                if (lt?.activity_rule === 'forbidden') updated.activityId = '';
                if (lt?.location_rule === 'forbidden') updated.locationId = '';
            }
            return updated;
        }));
    };

    const isMovementType = useMemo(() => (
        typeCode === 'SUPPLY' ||
        typeCode === 'TRANSFER' ||
        allowedLineTypes.some(lt => lt.zero_sum === 1 || lt.zero_sum === true)
    ), [typeCode, allowedLineTypes]);

    const applyBuilderPreset = (preset) => {
        setBuilderMsg(null);
        if (preset === 'movement') {
            const base = (builderCode || 'CUSTOM_MOVE').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
            setBuilderLines([
                {
                    ...makeBuilderLine(),
                    code: `${base}_GIVE`.slice(0, 30),
                    party_rule: 'required',
                    resource_rule: 'required',
                    resource_kinds: ['material'],
                    activity_rule: 'forbidden',
                    location_rule: 'forbidden',
                    stock_effect: 'outward',
                    posting_rule: 'movement',
                    zero_sum: true,
                },
                {
                    ...makeBuilderLine(),
                    code: `${base}_RECEIVE`.slice(0, 30),
                    party_rule: 'required',
                    resource_rule: 'required',
                    resource_kinds: ['material'],
                    activity_rule: 'forbidden',
                    location_rule: 'forbidden',
                    stock_effect: 'inward',
                    posting_rule: 'movement',
                    zero_sum: true,
                },
            ]);
        } else if (preset === 'stock_out') {
            const base = (builderCode || 'CUSTOM_ISSUE').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
            setBuilderLines([
                {
                    ...makeBuilderLine(),
                    code: `${base}_LINE`.slice(0, 30),
                    party_rule: 'required',
                    resource_rule: 'required',
                    resource_kinds: ['material'],
                    activity_rule: 'optional',
                    location_rule: 'optional',
                    stock_effect: 'outward',
                    posting_rule: 'stock',
                    zero_sum: false,
                },
            ]);
        } else if (preset === 'progress') {
            const base = (builderCode || 'CUSTOM_LOG').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
            setBuilderLines([
                {
                    ...makeBuilderLine(),
                    code: `${base}_LINE`.slice(0, 30),
                    party_rule: 'optional',
                    resource_rule: 'forbidden',
                    resource_kinds: [],
                    activity_rule: 'required',
                    location_rule: 'required',
                    stock_effect: 'no_effect',
                    posting_rule: 'progress',
                    zero_sum: false,
                },
            ]);
        }
    };

    const handleCreateCustomEventType = async () => {
        setBuilderMsg(null);
        try {
            const payload = {
                code: builderCode,
                refTypeId: builderRefTypeId ? Number(builderRefTypeId) : null,
                refRequired: builderRefRequired,
                lineTypes: builderLines.map(bl => (
                    bl.mode === 'existing'
                        ? { lineTypeId: Number(bl.lineTypeId) }
                        : {
                            code: bl.code,
                            party_rule: bl.party_rule,
                            resource_rule: bl.resource_rule,
                            resource_kinds: bl.resource_rule === 'forbidden' ? null : bl.resource_kinds,
                            activity_rule: bl.activity_rule,
                            location_rule: bl.location_rule,
                            stock_effect: bl.stock_effect,
                            posting_rule: bl.posting_rule,
                            zero_sum: bl.zero_sum,
                        }
                )),
            };
            const res = await execApi('createCustomEventType', () => api.post(`${API_BASE}/types`, payload));
            const created = res.data;
            await refreshEventTypes();
            setBuilderMsg({ ok: true, text: `Created event type "${created.code}" with ${created.line_types?.length || 0} line type(s).` });
            setBuilderCode('');
            setBuilderRefTypeId('');
            setBuilderRefRequired(false);
            setBuilderLines([makeBuilderLine()]);
        } catch (err) {
            const msg = err?.response?.data?.error?.message || err.message;
            setBuilderMsg({ ok: false, text: msg });
        }
    };

    const handleDeleteCustomEventType = async (et) => {
        if (!window.confirm(`Delete event type "${et.code}"?`)) return;
        setBuilderMsg(null);
        try {
            await execApi('deleteCustomEventType', () => api.delete(`${API_BASE}/types/${et.id}`));
            const ets = await refreshEventTypes();
            if (typeCode === et.code && ets.length > 0) {
                setTypeCode(ets[0].code);
                setLines(buildDefaultLinesForType(ets[0].code, ets[0].line_types || []));
            }
            setBuilderMsg({ ok: true, text: `Deleted event type "${et.code}".` });
        } catch (err) {
            const msg = err?.response?.data?.error?.message || err.message;
            setBuilderMsg({ ok: false, text: msg });
        }
    };
    const movementPrecheckError = useMemo(() => {
        if (!isMovementType) return null;
        if (lines.length < 2) {
            return `${typeCode} requires at least 2 lines (a GIVE line and a RECEIVE line).`;
        }
        const byRes = new Map();
        for (const l of lines) {
            if (!l.resourceId) continue;
            const resId = Number(l.resourceId);
            if (!byRes.has(resId)) {
                byRes.set(resId, { give: 0, receive: 0, hasGive: false, hasReceive: false, units: new Set() });
            }
            const entry = byRes.get(resId);
            const lt = allowedLineTypes.find(a => a.code === l.lineType);
            const se = String(lt?.stock_effect || '').toLowerCase();
            const isGive = se === 'outward' || se === 'negative' || l.lineType.endsWith('_GIVE');
            const isReceive = se === 'inward' || se === 'positive' || l.lineType.endsWith('_RECEIVE');
            const q = Number(l.qty) || 0;
            if (l.unitId) entry.units.add(String(l.unitId));
            if (isGive) {
                entry.hasGive = true;
                entry.give += q;
            } else if (isReceive) {
                entry.hasReceive = true;
                entry.receive += q;
            }
        }
        for (const [resId, entry] of byRes.entries()) {
            const resName = resourceMap.get(resId)?.name || `#${resId}`;
            if (!entry.hasGive || !entry.hasReceive) {
                return `${typeCode} for ${resName} must include both a GIVE and a RECEIVE line.`;
            }
            if (entry.units.size <= 1 && Math.abs(entry.give - entry.receive) > 1e-6) {
                return `Not zero-sum for ${resName}: GIVE (${entry.give}) ≠ RECEIVE (${entry.receive}).`;
            }
        }
        return null;
    }, [isMovementType, typeCode, lines, allowedLineTypes, resourceMap]);

    const buildPayload = () => {
        let parsedHeader = null;
        try {
            parsedHeader = headerJson.trim() ? JSON.parse(headerJson) : null;
        } catch (_) {
            parsedHeader = null;
        }
        return {
            projectId: Number(projectId),
            typeCode,
            eventDate,
            refEventId: refEventId ? Number(refEventId) : null,
            remarks: remarks || null,
            headerData: parsedHeader,
            lines: lines.map((l, i) => {
                let ld = null;
                if (l.lineDataJson?.trim()) {
                    try { ld = JSON.parse(l.lineDataJson); } catch (_) { ld = {}; }
                }
                return {
                    lineNo: i + 1,
                    lineType: l.lineType,
                    partyId: l.partyId ? Number(l.partyId) : null,
                    resourceId: l.resourceId ? Number(l.resourceId) : null,
                    activityId: l.activityId ? Number(l.activityId) : null,
                    locationId: l.locationId ? Number(l.locationId) : null,
                    qty: Number(l.qty),
                    unitId: Number(l.unitId),
                    lineData: ld,
                };
            }),
        };
    };

    const handleSaveDraft = async () => {
        if (movementPrecheckError) {
            setComposerError(movementPrecheckError);
            return null;
        }
        const payload = buildPayload();
        const res = draftId
            ? await execApi('updateDraft', () => api.put(`${API_BASE}/${draftId}`, payload))
            : await execApi('createDraft', () => api.post(`${API_BASE}`, payload));
        setDraftId(res.data.id);
        setSelectedEvent(res.data);
        setValidationResult(null);
        await refreshProjectData(projectId);
        return res.data.id;
    };

    const handleValidate = async () => {
        if (movementPrecheckError) {
            setComposerError(movementPrecheckError);
            return;
        }
        const id = await handleSaveDraft();
        if (!id) return;
        const res = await execApi('validateDraft', () => api.post(`${API_BASE}/${id}/validate`));
        setValidationResult(res.data);
    };

    const handlePost = async () => {
        if (movementPrecheckError) {
            setComposerError(movementPrecheckError);
            return;
        }
        const id = await handleSaveDraft();
        if (!id) return;
        const res = await execApi('postEvent', () => api.post(`${API_BASE}/${id}/post`));
        setSelectedEvent(res.data);
        resetComposer();
        await refreshProjectData(projectId);
    };

    const loadDraftIntoComposer = async (id) => {
        const evRes = await execApi('loadDraft', () => api.get(`${API_BASE}/${id}`));
        const ev = evRes.data;
        if (!ev) return;
        setDraftId(ev.id);
        setTypeCode(ev.type_code);
        setEventDate(ev.event_date);
        setRefEventId(ev.ref_event_id ? String(ev.ref_event_id) : '');
        setRemarks(ev.remarks || '');
        setHeaderJson(ev.header_data ? JSON.stringify(ev.header_data) : defaultHeaderForType(ev.type_code));
        setLines((ev.lines || []).map(l => ({
            lineType: l.line_type,
            partyId: l.party_id ? String(l.party_id) : '',
            resourceId: l.resource_id ? String(l.resource_id) : '',
            activityId: l.activity_id ? String(l.activity_id) : '',
            locationId: l.location_id ? String(l.location_id) : '',
            qty: String(l.qty),
            unitId: String(l.unit_id),
            lineDataJson: l.line_data ? JSON.stringify(l.line_data) : '',
        })));
        setValidationResult(null);
        setActiveTab('composer');
    };

    const handleDeleteDraft = async (id) => {
        if (!window.confirm(`Delete draft event #${id}?`)) return;
        await execApi('deleteDraft', () => api.delete(`${API_BASE}/${id}`));
        if (Number(draftId) === Number(id)) {
            resetComposer();
        }
        if (Number(rawInspector?.event?.id) === Number(id)) {
            setRawInspector(null);
            setSelectedEvent(null);
        }
        await refreshProjectData(projectId);
    };

    const handleReverse = async (id) => {
        const reason = window.prompt('Enter reversal reason:');
        if (!reason) return;
        await execApi('reverseEvent', () => api.post(`${API_BASE}/${id}/reverse`, { reason }));
        await refreshProjectData(projectId);
    };

    const handleCorrect = async (id) => {
        const reason = window.prompt('Enter correction reason:');
        if (!reason) return;
        const res = await execApi('correctEvent', () => api.post(`${API_BASE}/${id}/correct`, { reason }));
        const draft = res.data?.draft;
        if (draft) {
            setDraftId(draft.id);
            setTypeCode(draft.type_code);
            setEventDate(draft.event_date);
            setRefEventId(draft.ref_event_id ? String(draft.ref_event_id) : '');
            setRemarks(draft.remarks || '');
            setHeaderJson(draft.header_data ? JSON.stringify(draft.header_data) : defaultHeaderForType(draft.type_code));
            setLines((draft.lines || []).map(l => ({
                lineType: l.line_type,
                partyId: l.party_id ? String(l.party_id) : '',
                resourceId: l.resource_id ? String(l.resource_id) : '',
                activityId: l.activity_id ? String(l.activity_id) : '',
                locationId: l.location_id ? String(l.location_id) : '',
                qty: String(l.qty),
                unitId: String(l.unit_id),
                lineDataJson: l.line_data ? JSON.stringify(l.line_data) : '',
            })));
            setActiveTab('composer');
        }
        await refreshProjectData(projectId);
    };

    const handleConcurrencyDoublePost = async () => {
        if (movementPrecheckError) {
            setComposerError(movementPrecheckError);
            return;
        }
        const id = await handleSaveDraft();
        if (!id) return;
        await Promise.allSettled([
            execApi('concurrentPost#1', () => api.post(`${API_BASE}/${id}/post`)),
            execApi('concurrentPost#2', () => api.post(`${API_BASE}/${id}/post`)),
        ]);
        resetComposer();
        await refreshProjectData(projectId);
    };

    const handleInspectEvent = async (id) => {
        const [evRes, rawRes] = await Promise.all([
            execApi('getEvent', () => api.get(`${API_BASE}/${id}`)),
            execApi('getRawEvent', () => api.get(`${API_BASE}/${id}/raw`)),
        ]);
        setSelectedEvent(evRes.data);
        setRawInspector(rawRes.data);
    };

    const handleOpenPassbook = async (partyId = '', resourceId = '') => {
        const pidStr = partyId ? String(partyId) : '';
        const ridStr = resourceId ? String(resourceId) : '';
        setPassbookPartyId(pidStr);
        setPassbookResourceId(ridStr);
        const res = await execApi('getPartyPassbook', () => api.get(`${API_BASE}/party-passbook`, {
            params: {
                projectId,
                partyId: pidStr ? Number(pidStr) : undefined,
                resourceId: ridStr ? Number(ridStr) : undefined,
            },
        }));
        setPassbook({
            partyId: pidStr ? Number(pidStr) : null,
            resourceId: ridStr ? Number(ridStr) : null,
            rows: res.data || [],
        });
    };

    const handleSeedSample = async () => {
        if (!projectId) return;
        setSeeding(true);
        try {
            await execApi('seedSampleDay', () => api.post(`${API_BASE}/seed-sample`, { projectId: Number(projectId) }));
            await refreshProjectData(projectId);
        } finally {
            setSeeding(false);
        }
    };

    const handleUnseedSample = async (all = false) => {
        if (!projectId) return;
        const msg = all
            ? 'Remove ALL events (or reverse posted ones) on this project?'
            : 'Remove all [SEED-EVENT-DEV] sample events from this project?';
        if (!window.confirm(msg)) return;
        setSeeding(true);
        try {
            await execApi(all ? 'clearAllEvents' : 'unseedSampleDay', () => api.delete(`${API_BASE}/seed-sample`, {
                params: { projectId: Number(projectId), all: all ? 'true' : undefined }
            }));
            await refreshProjectData(projectId);
        } finally {
            setSeeding(false);
        }
    };

    const handleIntegrity = async () => {
        const res = await execApi('checkIntegrity', () => api.get(`${API_BASE}/integrity`, { params: { projectId } }));
        setIntegrityViolations(res.data || []);
        setActiveTab('tests');
    };

    const handleRunTests = async () => {
        setRunningTests(true);
        setActiveTab('tests');
        try {
            const res = await execApi('runTests(58)', () => api.post(`${API_BASE}/run-tests`, {}));
            setTestReport(res.data);
        } finally {
            setRunningTests(false);
        }
    };

    const parseHeaderObj = () => {
        try {
            return headerJson.trim() ? JSON.parse(headerJson) : {};
        } catch (_) {
            return {};
        }
    };

    const updateDailyHeaderField = (field, val) => {
        const cur = parseHeaderObj();
        setHeaderJson(JSON.stringify({ ...cur, [field]: val }));
    };

    const lineErrorsByNo = useMemo(() => {
        const map = new Map();
        for (const e of (validationResult?.errors || [])) {
            if (e.lineNo) {
                if (!map.has(e.lineNo)) map.set(e.lineNo, []);
                map.get(e.lineNo).push(e);
            }
        }
        return map;
    }, [validationResult]);

    return (
        <div className="p-4 sm:p-6 w-full max-w-[1600px] mx-auto space-y-6 text-slate-100 overflow-x-hidden">
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-700 pb-4">
                <div>
                    <h1 className="text-2xl font-bold flex items-center gap-2.5">
                        <Layers className="w-6 h-6 text-blue-400" />
                        Module 3: Event Kernel Dev Lab
                    </h1>
                    <p className="text-sm text-slate-400 mt-1">
                        Rule-aware event composer, stock passbook, progress &amp; usage rollups, integrity check, and 58-case test runner
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                    <select
                        value={projectId}
                        onChange={e => setProjectId(e.target.value)}
                        className="bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 text-sm min-w-[240px]"
                    >
                        {projects.map(p => (
                            <option key={p.id} value={p.id}>
                                #{p.id} — {p.name}
                            </option>
                        ))}
                    </select>
                    <button
                        onClick={() => refreshProjectData(projectId)}
                        className="px-3.5 py-2 bg-slate-700 hover:bg-slate-600 rounded-lg text-sm flex items-center gap-1.5"
                    >
                        <RefreshCw className="w-4 h-4" /> Refresh
                    </button>
                    <button
                        onClick={handleSeedSample}
                        disabled={seeding || !projectId}
                        className="px-3.5 py-2 bg-amber-600 hover:bg-amber-500 rounded-lg text-sm flex items-center gap-1.5 disabled:opacity-50"
                    >
                        <Plus className="w-4 h-4" /> {seeding ? 'Working...' : 'Seed Sample Data'}
                    </button>
                    <button
                        onClick={() => handleUnseedSample(false)}
                        disabled={seeding || !projectId}
                        className="px-3.5 py-2 bg-rose-700 hover:bg-rose-600 rounded-lg text-sm flex items-center gap-1.5 disabled:opacity-50"
                    >
                        <Trash2 className="w-4 h-4" /> Remove Seed
                    </button>
                    <button
                        onClick={handleIntegrity}
                        className="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-600 rounded-lg text-sm flex items-center gap-1.5"
                    >
                        <ShieldCheck className="w-4 h-4" /> Check Integrity
                    </button>
                    <button
                        onClick={handleRunTests}
                        disabled={runningTests}
                        className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 rounded-lg text-sm flex items-center gap-1.5 disabled:opacity-50"
                    >
                        <Play className="w-4 h-4" /> {runningTests ? 'Running 58 Cases...' : 'Run 58 Tests'}
                    </button>
                </div>
            </div>

            {/* Tabs */}
            <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3 text-sm">
                {[
                    ['composer', 'Event Composer & List'],
                    ['builder', 'Custom Event Builder'],
                    ['stock', 'Event Lines & Passbook'],
                    ['tests', 'Tests & Integrity'],
                ].map(([key, label]) => (
                    <button
                        key={key}
                        onClick={() => setActiveTab(key)}
                        className={`px-4 py-2 rounded-lg font-medium transition ${activeTab === key ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
                    >
                        {label}
                    </button>
                ))}
            </div>

            {activeTab === 'composer' && (
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
                    {/* Composer (7 cols) */}
                    <div className="xl:col-span-7 min-w-0 bg-slate-900 border border-slate-700 rounded-xl p-5 space-y-5">
                        <div className="flex justify-between items-center border-b border-slate-800 pb-3">
                            <div>
                                <h2 className="font-semibold text-lg">
                                    {draftId ? `Editing Draft #${draftId}` : `New ${typeCode} Draft`}
                                </h2>
                                {currentEventType?.code && (
                                    <p className="text-xs text-slate-400 mt-0.5">{formatEventTypeLabel(currentEventType.code)}</p>
                                )}
                            </div>
                            <button
                                onClick={resetComposer}
                                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg text-xs text-slate-200"
                            >
                                Reset / New Draft
                            </button>
                        </div>

                        {/* Top Event Header Fields */}
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
                            <div>
                                <label className="block text-xs font-medium text-slate-400 mb-1.5">Event Type</label>
                                <select
                                    value={typeCode}
                                    onChange={e => handleTypeChange(e.target.value)}
                                    disabled={Boolean(draftId)}
                                    className="w-full bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 disabled:opacity-60"
                                >
                                    {eventTypes.map(et => <option key={et.code} value={et.code}>{et.code}</option>)}
                                </select>
                            </div>
                            <div>
                                <label className="block text-xs font-medium text-slate-400 mb-1.5">Event Date (IST)</label>
                                <input
                                    type="date"
                                    value={eventDate}
                                    onChange={e => setEventDate(e.target.value)}
                                    className="w-full bg-slate-800 border border-slate-600 rounded-lg px-3 py-2"
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-medium text-slate-400 mb-1.5">Remarks</label>
                                <input
                                    value={remarks}
                                    onChange={e => setRemarks(e.target.value)}
                                    placeholder="Optional remarks..."
                                    className="w-full bg-slate-800 border border-slate-600 rounded-lg px-3 py-2"
                                />
                            </div>
                        </div>

                        {/* Referenced Event Picker (for DELIVERY or any ref_required / ref_type_id event type) */}
                        {(currentEventType?.ref_required || currentEventType?.ref_type_id) && (
                            <div className="bg-blue-950/30 border border-blue-800/60 rounded-lg p-3.5 text-sm">
                                <label className="block text-xs font-semibold text-blue-300 mb-1.5">
                                    Referenced Posted Event {currentEventType?.ref_required ? `(Required for ${typeCode})` : `(Optional for ${typeCode})`}
                                </label>
                                <select
                                    value={refEventId}
                                    onChange={e => setRefEventId(e.target.value)}
                                    className="w-full bg-slate-900 border border-slate-600 rounded-lg px-3 py-2 text-sm"
                                >
                                    <option value="">-- Select a posted event --</option>
                                    {postedRefCandidates.map(s => (
                                        <option key={s.id} value={s.id}>
                                            {s.type_code} #{s.doc_no} (ID {s.id}) — {s.event_date} {s.remarks ? `· ${s.remarks}` : ''}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        )}

                        {/* DAILY_REPORT Structured Header */}
                        {typeCode === 'DAILY_REPORT' && (
                            <div className="bg-slate-800/50 border border-slate-700 rounded-lg p-3.5 space-y-2 text-sm">
                                <div className="text-xs font-semibold text-slate-300">Daily Report Header</div>
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                    <div>
                                        <label className="block text-xs text-slate-400 mb-1">Weather</label>
                                        <select
                                            value={parseHeaderObj().weather || 'clear'}
                                            onChange={e => updateDailyHeaderField('weather', e.target.value)}
                                            className="w-full bg-slate-900 border border-slate-600 rounded-lg px-3 py-1.5"
                                        >
                                            <option value="clear">clear</option>
                                            <option value="cloudy">cloudy</option>
                                            <option value="rainy">rainy</option>
                                            <option value="hot">hot</option>
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block text-xs text-slate-400 mb-1">Site Condition</label>
                                        <select
                                            value={parseHeaderObj().site_condition || 'dry'}
                                            onChange={e => updateDailyHeaderField('site_condition', e.target.value)}
                                            className="w-full bg-slate-900 border border-slate-600 rounded-lg px-3 py-1.5"
                                        >
                                            <option value="dry">dry</option>
                                            <option value="wet">wet</option>
                                            <option value="muddy">muddy</option>
                                            <option value="waterlogged">waterlogged</option>
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block text-xs text-slate-400 mb-1">Site Notes</label>
                                        <input
                                            value={parseHeaderObj().notes || ''}
                                            onChange={e => updateDailyHeaderField('notes', e.target.value)}
                                            placeholder="Optional site notes"
                                            className="w-full bg-slate-900 border border-slate-600 rounded-lg px-3 py-1.5"
                                        />
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Movement guidance banner */}
                        {isMovementType && (
                            <div className={`rounded-lg px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 border ${movementPrecheckError ? 'bg-amber-950/40 border-amber-700 text-amber-200' : 'bg-slate-800/70 border-slate-700 text-slate-300'}`}>
                                <div className="flex items-center gap-2">
                                    <ArrowRightLeft className="w-4 h-4 text-blue-400 shrink-0" />
                                    <span>
                                        {typeCode === 'SUPPLY'
                                            ? 'SUPPLY requires paired SUPPLY_GIVE (Supplier, - OUT) and SUPPLY_RECEIVE (Contractor/Store, + IN) lines summing to 0 per resource.'
                                            : typeCode === 'TRANSFER'
                                                ? 'TRANSFER requires paired TRANSFER_GIVE (Non-supplier, - OUT) and TRANSFER_RECEIVE (+ IN) lines summing to 0 per resource.'
                                                : `${typeCode} requires paired GIVE (- OUT) and RECEIVE (+ IN) lines summing to 0 per resource.`}
                                    </span>
                                </div>
                                <button
                                    onClick={addMovementPair}
                                    className="px-2.5 py-1 bg-blue-700 hover:bg-blue-600 rounded text-white font-medium shrink-0"
                                >
                                    + Add Pair
                                </button>
                            </div>
                        )}

                        {/* Lines Section */}
                        <div className="space-y-3">
                            <div className="flex flex-wrap justify-between items-center gap-2">
                                <span className="text-sm font-semibold">Event Lines ({lines.length})</span>
                                <div className="flex flex-wrap gap-1.5">
                                    {allowedLineTypes.map(lt => (
                                        <button
                                            key={lt.code}
                                            onClick={() => addLineByCode(lt.code)}
                                            className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg text-xs flex items-center gap-1"
                                        >
                                            <Plus className="w-3.5 h-3.5 text-blue-400" /> {lt.code}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {lines.map((l, idx) => {
                                const lt = allowedLineTypes.find(x => x.code === l.lineType) || allowedLineTypes[0];
                                const lineErrs = lineErrorsByNo.get(idx + 1) || [];

                                // Filter parties for built-in giving lines
                                const filteredParties = entities.parties.filter(p => {
                                    // Clients are never part of the event kernel
                                    if (String(p.category || '').toLowerCase() === 'client') return false;
                                    if (lt?.code === 'SUPPLY_GIVE') return Boolean(p.is_supplier);
                                    if (lt?.code === 'TRANSFER_GIVE') return !p.is_supplier;
                                    return true;
                                });

                                // Filter resources by lt.resource_kinds
                                const allowedKinds = Array.isArray(lt?.resource_kinds) ? lt.resource_kinds : null;
                                const filteredResources = entities.resources.filter(r =>
                                    !allowedKinds || allowedKinds.includes(r.kind)
                                );

                                return (
                                    <div
                                        key={idx}
                                        className={`bg-slate-800/60 border rounded-xl p-3.5 space-y-3 text-sm ${lineErrs.length > 0 ? 'border-rose-600' : 'border-slate-700'}`}
                                    >
                                        <div className="flex flex-wrap gap-2 items-center justify-between">
                                            <div className="flex items-center gap-2 flex-1 min-w-[220px]">
                                                <span className="text-xs font-mono text-slate-400 w-6">#{idx + 1}</span>
                                                <select
                                                    value={l.lineType}
                                                    onChange={e => updateLineField(idx, { lineType: e.target.value })}
                                                    className="bg-slate-900 border border-slate-600 rounded-lg px-2.5 py-1.5 text-sm font-medium flex-1"
                                                >
                                                    {allowedLineTypes.map(a => <option key={a.code} value={a.code}>{a.code}</option>)}
                                                </select>
                                                {lt && stockEffectBadge(lt.stock_effect)}
                                            </div>
                                            <button
                                                onClick={() => setLines(prev => prev.filter((_, i) => i !== idx))}
                                                className="p-1.5 text-rose-400 hover:text-rose-300 hover:bg-rose-950/40 rounded-lg"
                                                title="Remove line"
                                            >
                                                <Trash2 className="w-4 h-4" />
                                            </button>
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                                            {lt?.party_rule !== 'forbidden' && (
                                                <div>
                                                    <label className="block text-[11px] text-slate-400 mb-1">
                                                        Party ({lt?.party_rule}{lt?.code === 'SUPPLY_GIVE' ? ' · Supplier only' : lt?.code === 'TRANSFER_GIVE' ? ' · Non-supplier' : ''})
                                                    </label>
                                                    <select
                                                        value={l.partyId}
                                                        onChange={e => updateLineField(idx, { partyId: e.target.value })}
                                                        className="w-full bg-slate-900 border border-slate-600 rounded-lg px-2.5 py-1.5 text-sm"
                                                    >
                                                        <option value="">-- Select Party --</option>
                                                        {filteredParties.map(p => (
                                                            <option key={p.id} value={p.id}>
                                                                {p.name} {p.is_supplier ? '(Supplier)' : `(${p.category || 'Party'})`}
                                                            </option>
                                                        ))}
                                                    </select>
                                                </div>
                                            )}

                                            {lt?.resource_rule !== 'forbidden' && (
                                                <div>
                                                    <label className="block text-[11px] text-slate-400 mb-1">
                                                        Resource ({lt?.resource_rule}{allowedKinds ? ` · ${allowedKinds.join('/')}` : ''})
                                                    </label>
                                                    <select
                                                        value={l.resourceId}
                                                        onChange={e => updateLineField(idx, { resourceId: e.target.value })}
                                                        className="w-full bg-slate-900 border border-slate-600 rounded-lg px-2.5 py-1.5 text-sm"
                                                    >
                                                        <option value="">-- Select Resource --</option>
                                                        {filteredResources.map(r => (
                                                            <option key={r.id} value={r.id}>{r.name} ({r.kind})</option>
                                                        ))}
                                                    </select>
                                                </div>
                                            )}

                                            {lt?.activity_rule !== 'forbidden' && (
                                                <div>
                                                    <label className="block text-[11px] text-slate-400 mb-1">Activity ({lt?.activity_rule})</label>
                                                    <select
                                                        value={l.activityId}
                                                        onChange={e => updateLineField(idx, { activityId: e.target.value })}
                                                        className="w-full bg-slate-900 border border-slate-600 rounded-lg px-2.5 py-1.5 text-sm"
                                                    >
                                                        <option value="">-- Select Activity --</option>
                                                        {entities.activities.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                                                    </select>
                                                </div>
                                            )}

                                            {lt?.location_rule !== 'forbidden' && (
                                                <div>
                                                    <label className="block text-[11px] text-slate-400 mb-1">Location ({lt?.location_rule})</label>
                                                    <select
                                                        value={l.locationId}
                                                        onChange={e => updateLineField(idx, { locationId: e.target.value })}
                                                        className="w-full bg-slate-900 border border-slate-600 rounded-lg px-2.5 py-1.5 text-sm"
                                                    >
                                                        <option value="">-- Select Location --</option>
                                                        {flatLocations.map(loc => <option key={loc.id} value={loc.id}>{loc.label}</option>)}
                                                    </select>
                                                </div>
                                            )}

                                            <div>
                                                <label className="block text-[11px] text-slate-400 mb-1">Quantity (&gt; 0)</label>
                                                <input
                                                    type="number"
                                                    min="0.000001"
                                                    step="any"
                                                    placeholder="e.g. 10"
                                                    value={l.qty}
                                                    onChange={e => updateLineField(idx, { qty: e.target.value })}
                                                    className="w-full bg-slate-900 border border-slate-600 rounded-lg px-2.5 py-1.5 text-sm"
                                                />
                                            </div>

                                            <div>
                                                <label className="block text-[11px] text-slate-400 mb-1">Unit</label>
                                                <select
                                                    value={l.unitId}
                                                    onChange={e => updateLineField(idx, { unitId: e.target.value })}
                                                    className="w-full bg-slate-900 border border-slate-600 rounded-lg px-2.5 py-1.5 text-sm"
                                                >
                                                    <option value="">-- Select Unit --</option>
                                                    {entities.units.map(u => <option key={u.id} value={u.id}>{u.code} ({u.name})</option>)}
                                                </select>
                                            </div>
                                        </div>

                                        {/* Line Data JSON */}
                                        <div>
                                            <label className="block text-[11px] text-slate-400 mb-1">
                                                Line Data JSON {lt?.code === 'DELIVERY_LINE' ? '(challan_no, vehicle_no, rejected_qty)' : lt?.code === 'LOSS_LINE' ? '(loss_reason)' : lt?.code === 'USAGE_LABOUR' ? '(optional headcount)' : '(optional)'}
                                            </label>
                                            <input
                                                placeholder={lt?.code === 'DELIVERY_LINE' ? '{"challan_no":"CH-1","vehicle_no":"MH01","rejected_qty":0}' : lt?.code === 'LOSS_LINE' ? '{"loss_reason":"damaged"}' : '{"notes":"..."}'}
                                                value={l.lineDataJson}
                                                onChange={e => updateLineField(idx, { lineDataJson: e.target.value })}
                                                className="w-full bg-slate-900 border border-slate-600 rounded-lg px-2.5 py-1.5 font-mono text-xs"
                                            />
                                        </div>

                                        {lineErrs.length > 0 && (
                                            <div className="text-xs text-rose-300 bg-rose-950/50 border border-rose-800 rounded px-2.5 py-1.5 space-y-0.5">
                                                {lineErrs.map((e, ei) => <div key={ei}>[{e.code}] {e.message}</div>)}
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>

                        {(composerError || movementPrecheckError) && (
                            <div className="p-3 rounded-lg text-xs bg-rose-950/60 border border-rose-700 text-rose-200 flex items-center gap-2">
                                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                                <span>{movementPrecheckError || composerError}</span>
                            </div>
                        )}

                        <div className="flex flex-wrap gap-2.5 pt-2 border-t border-slate-800">
                            <button
                                onClick={handleSaveDraft}
                                disabled={Boolean(movementPrecheckError)}
                                title={movementPrecheckError || 'Save Draft'}
                                className="px-4 py-2 bg-slate-700 hover:bg-slate-600 rounded-lg text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                                Save Draft
                            </button>
                            <button
                                onClick={handleValidate}
                                className="px-4 py-2 bg-amber-600 hover:bg-amber-500 rounded-lg text-sm font-medium"
                            >
                                Validate
                            </button>
                            <button
                                onClick={handlePost}
                                disabled={Boolean(movementPrecheckError)}
                                title={movementPrecheckError || 'Post Event'}
                                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 rounded-lg text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                                Post Event
                            </button>
                            <button
                                onClick={handleConcurrencyDoublePost}
                                disabled={Boolean(movementPrecheckError)}
                                title={movementPrecheckError || 'Double-Post Race'}
                                className="px-4 py-2 bg-purple-700 hover:bg-purple-600 rounded-lg text-sm font-medium flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                                <Zap className="w-4 h-4" /> Double-Post Race
                            </button>
                        </div>

                        {validationResult && (
                            <div className={`p-3.5 rounded-lg text-xs border ${validationResult.ok ? 'bg-emerald-950/50 border-emerald-700' : 'bg-rose-950/50 border-rose-700'}`}>
                                <div className="font-semibold text-sm mb-1">
                                    {validationResult.ok ? 'Validation Passed (0 errors)' : `Validation Failed (${validationResult.errors.length} errors)`}
                                </div>
                                {validationResult.errors.map((e, i) => (
                                    <div key={i} className="text-rose-300">Line {e.lineNo ?? '-'}: [{e.code}] {e.message}</div>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Event List & Raw Inspector (5 cols) */}
                    <div className="xl:col-span-5 min-w-0 space-y-5">
                        <div className="bg-slate-900 border border-slate-700 rounded-xl p-5">
                            <div className="flex items-center justify-between gap-2 mb-3">
                                <h2 className="font-semibold text-lg">Project Events ({events.length})</h2>
                                {events.length > 0 && (
                                    <button
                                        onClick={() => handleUnseedSample(true)}
                                        disabled={seeding}
                                        className="px-2.5 py-1 bg-rose-900/70 hover:bg-rose-800 border border-rose-700 rounded-lg text-xs text-rose-200 flex items-center gap-1 disabled:opacity-50"
                                    >
                                        <Trash2 className="w-3.5 h-3.5" /> Clear All
                                    </button>
                                )}
                            </div>
                            <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                                {events.length === 0 && (
                                    <div className="text-sm text-slate-400 py-4 text-center">No events recorded for this project yet.</div>
                                )}
                                {events.map(ev => (
                                    <div key={ev.id} className="flex flex-wrap items-center justify-between gap-2 bg-slate-800/70 border border-slate-700 rounded-lg px-3.5 py-2.5 text-xs">
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-2 flex-wrap">
                                                <span className="font-mono font-semibold text-sm text-slate-100">{ev.type_code}</span>
                                                <span className="text-slate-300">{ev.doc_no ? `#${ev.doc_no}` : `(Draft ${ev.id})`}</span>
                                                <span className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${ev.status === 'posted' ? 'bg-emerald-800 text-emerald-200' : ev.status === 'reversed' ? 'bg-rose-900 text-rose-200' : 'bg-slate-700 text-slate-200'}`}>
                                                    {ev.status}
                                                </span>
                                            </div>
                                            <div className="text-slate-400 mt-0.5 truncate">{ev.event_date} {ev.remarks ? `· ${ev.remarks}` : ''}</div>
                                        </div>
                                        <div className="flex gap-1.5 shrink-0">
                                            <button onClick={() => handleInspectEvent(ev.id)} title="Inspect" className="p-1.5 bg-slate-700 rounded-lg hover:bg-slate-600"><Eye className="w-4 h-4" /></button>
                                            {ev.status === 'draft' && (
                                                <>
                                                    <button onClick={() => loadDraftIntoComposer(ev.id)} title="Edit Draft" className="p-1.5 bg-blue-700 rounded-lg hover:bg-blue-600"><Edit3 className="w-4 h-4" /></button>
                                                    <button onClick={() => handleDeleteDraft(ev.id)} title="Delete Draft" className="p-1.5 bg-rose-800 rounded-lg hover:bg-rose-700"><Trash2 className="w-4 h-4" /></button>
                                                </>
                                            )}
                                            {ev.status === 'posted' && !ev.reverses_event_id && (
                                                <>
                                                    <button onClick={() => handleReverse(ev.id)} title="Reverse" className="p-1.5 bg-rose-800 rounded-lg hover:bg-rose-700"><RotateCcw className="w-4 h-4" /></button>
                                                    <button onClick={() => handleCorrect(ev.id)} title="Correct" className="p-1.5 bg-amber-700 rounded-lg hover:bg-amber-600"><Edit3 className="w-4 h-4" /></button>
                                                </>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>

                        {rawInspector && (
                            <div className="bg-slate-900 border border-slate-700 rounded-xl p-5 text-xs">
                                <h3 className="font-semibold text-sm mb-2">Raw Row Inspector (Event #{rawInspector.event?.id})</h3>
                                {selectedEvent && (
                                    <div className="mb-2 text-slate-300 flex flex-wrap gap-3">
                                        {selectedEvent.reverses && <span>Reverses: #{selectedEvent.reverses.doc_no}</span>}
                                        {selectedEvent.reversed_by && <span>Reversed by: #{selectedEvent.reversed_by.doc_no}</span>}
                                        {selectedEvent.refers_to && <span>Refers to: {selectedEvent.refers_to.type_code} #{selectedEvent.refers_to.doc_no}</span>}
                                    </div>
                                )}
                                <pre className="bg-slate-950 p-3 rounded-lg overflow-x-auto max-h-80 font-mono text-[11px]">
                                    {JSON.stringify(rawInspector, null, 2)}
                                </pre>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {activeTab === 'stock' && (
                <div className="bg-slate-900 border border-slate-700 rounded-xl p-5 space-y-3 min-w-0">
                    <div>
                        <h2 className="font-semibold text-lg">Supplied by Suppliers</h2>
                        <p className="text-xs text-slate-400">Suppliers have no stock account (Qty Left shows — in the passbook). This is the total each supplier has supplied (posted, not reversed), in the resource's base unit.</p>
                    </div>
                    {supplierTotals.length > 0 ? (
                        <table className="w-full text-sm">
                            <thead>
                                <tr className="text-left text-slate-400 border-b border-slate-700 text-xs">
                                    <th className="py-2 pr-3">Supplier</th>
                                    <th className="pr-3">Resource</th>
                                    <th className="pr-3 text-right">Supplied Qty</th>
                                    <th className="text-right">Supplies</th>
                                </tr>
                            </thead>
                            <tbody>
                                {supplierTotals.map((r, i) => {
                                    const res = resourceMap.get(Number(r.resource_id));
                                    return (
                                        <tr key={i} className="border-b border-slate-800">
                                            <td className="py-2 pr-3">{partyNameMap.get(Number(r.party_id)) || `#${r.party_id}`}</td>
                                            <td className="pr-3">{res?.name || `#${r.resource_id}`}</td>
                                            <td className="pr-3 text-right font-mono">{r.supplied_qty} <span className="text-slate-500 text-xs">{res?.base_unit_code || unitMap.get(Number(res?.base_unit_id)) || ''}</span></td>
                                            <td className="text-right font-mono">{r.event_count}</td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    ) : <div className="text-sm text-slate-400">No posted supplies yet.</div>}
                </div>
            )}

            {activeTab === 'stock' && (
                <div className="bg-slate-900 border border-slate-700 rounded-xl p-5 space-y-4 min-w-0">
                    <div className="flex flex-wrap justify-between items-center gap-3">
                        <div>
                            <h2 className="font-semibold text-lg">All Event Lines &amp; Company Passbook</h2>
                            <p className="text-xs text-slate-400">
                                Every counted event line (inward, outward, and no_effect) with running quantity left per company &amp; resource.
                            </p>
                        </div>
                        <div className="flex flex-wrap gap-2 text-xs">
                            <select
                                value={passbookPartyId}
                                onChange={e => handleOpenPassbook(e.target.value, passbookResourceId)}
                                className="bg-slate-800 border border-slate-600 rounded-lg px-3 py-1.5 text-sm"
                            >
                                <option value="">All Companies (Parties)</option>
                                {entities.parties.filter(p => !p.is_supplier).map(p => (
                                    <option key={p.id} value={p.id}>
                                        {p.name} {p.is_supplier ? '(Supplier)' : `(${p.category || 'Party'})`}
                                    </option>
                                ))}
                            </select>
                            <select
                                value={passbookResourceId}
                                onChange={e => handleOpenPassbook(passbookPartyId, e.target.value)}
                                className="bg-slate-800 border border-slate-600 rounded-lg px-3 py-1.5 text-sm"
                            >
                                <option value="">All Resources &amp; Activities</option>
                                {entities.resources.map(r => (
                                    <option key={r.id} value={r.id}>{r.name} ({r.kind})</option>
                                ))}
                            </select>
                        </div>
                    </div>

                    {passbook && passbook.rows.length > 0 ? (
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead>
                                    <tr className="text-left text-slate-400 border-b border-slate-700 text-xs">
                                        <th className="py-2 pr-3">Date</th>
                                        <th className="pr-3">Doc</th>
                                        <th className="pr-3">Company (Party)</th>
                                        <th className="pr-3">Line Type</th>
                                        <th className="pr-3">Resource / Activity</th>
                                        <th className="pr-3 text-right">Qty</th>
                                        <th className="pr-3 text-right">Stock Change</th>
                                        <th className="pr-3 text-right">Qty Left</th>
                                        <th>Remarks</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {passbook.rows.map((r, i) => {
                                        const effNum = Number(r.effect);
                                        const resObj = r.resource_id ? resourceMap.get(Number(r.resource_id)) : null;
                                        const actObj = r.activity_id ? activityMap.get(Number(r.activity_id)) : null;
                                        const itemLabel = r.resource_id
                                            ? (resObj?.name || `Resource #${r.resource_id}`)
                                            : (actObj?.name || `Activity #${r.activity_id}`);
                                        const baseUnitCode = resObj
                                            ? (resObj.base_unit_code || unitMap.get(Number(resObj.base_unit_id)) || unitMap.get(Number(r.unit_id)) || '')
                                            : (actObj?.output_unit_code || unitMap.get(Number(actObj?.output_unit_id)) || unitMap.get(Number(r.unit_id)) || '');
                                        const uSuffix = baseUnitCode ? ` ${baseUnitCode}` : '';
                                        return (
                                            <tr key={i} className="border-b border-slate-800 hover:bg-slate-800/40">
                                                <td className="py-2 pr-3 whitespace-nowrap">{r.event_date}</td>
                                                <td className="pr-3 font-mono whitespace-nowrap">{r.type_code} #{r.doc_no}</td>
                                                <td className="pr-3">
                                                    {r.party_id ? (
                                                        <button
                                                            onClick={() => handleOpenPassbook(r.party_id, passbookResourceId)}
                                                            className="text-blue-300 hover:underline text-left"
                                                        >
                                                            {partyNameMap.get(Number(r.party_id)) || `#${r.party_id}`}
                                                        </button>
                                                    ) : '—'}
                                                </td>
                                                <td className="pr-3 whitespace-nowrap">
                                                    <span className="text-xs text-slate-300 mr-1.5">{r.line_type}</span>
                                                    {stockEffectBadge(r.stock_effect)}
                                                </td>
                                                <td className="pr-3">{itemLabel}</td>
                                                <td className="pr-3 text-right font-mono text-slate-300 whitespace-nowrap">{Number(r.base_qty ?? r.qty)}{uSuffix}</td>
                                                <td className={`pr-3 text-right font-mono font-semibold whitespace-nowrap ${effNum < 0 ? 'text-rose-400' : effNum > 0 ? 'text-emerald-400' : 'text-slate-500'}`}>
                                                    {effNum > 0 ? `+${effNum}${uSuffix}` : effNum < 0 ? `${effNum}${uSuffix}` : '0'}
                                                </td>
                                                <td className="pr-3 text-right font-mono font-bold text-slate-100 whitespace-nowrap">
                                                    {r.running_balance !== null && r.running_balance !== undefined ? `${Number(r.running_balance)}${uSuffix}` : '—'}
                                                </td>
                                                <td className="text-xs text-slate-400 truncate max-w-[180px]">{r.notes || r.remarks || '-'}</td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    ) : (
                        <div className="text-sm text-slate-400 py-6 text-center">No counted event lines for this filter.</div>
                    )}
                </div>
            )}

            {activeTab === 'builder' && (
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
                    {/* Left: Builder Form (7 cols) */}
                    <div className="xl:col-span-7 min-w-0 bg-slate-900 border border-slate-700 rounded-xl p-5 space-y-5">
                        <div className="flex flex-wrap justify-between items-center gap-3 border-b border-slate-800 pb-3">
                            <div>
                                <h2 className="font-semibold text-lg">Create Custom Event Type</h2>
                                <p className="text-xs text-slate-400 mt-0.5">
                                    Configure which fields (Party, Resource, Activity, Location) each line uses and what happens on post.
                                </p>
                            </div>
                            <div className="flex flex-wrap gap-1.5 text-xs">
                                <button onClick={() => applyBuilderPreset('movement')} className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg">
                                    Preset: Paired Movement
                                </button>
                                <button onClick={() => applyBuilderPreset('stock_out')} className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg">
                                    Preset: Stock Deduction
                                </button>
                                <button onClick={() => applyBuilderPreset('progress')} className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg">
                                    Preset: Progress Log
                                </button>
                            </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                            <div>
                                <label className="block text-xs text-slate-400 mb-1">Event Code</label>
                                <input
                                    value={builderCode}
                                    onChange={e => setBuilderCode(e.target.value.toUpperCase())}
                                    placeholder="e.g. MATERIAL_RETURN"
                                    className="w-full bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 font-mono text-sm"
                                />
                            </div>
                            <div>
                                <label className="block text-xs text-slate-400 mb-1">References Event Type</label>
                                <select
                                    value={builderRefTypeId}
                                    onChange={e => setBuilderRefTypeId(e.target.value)}
                                    className="w-full bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 text-sm"
                                >
                                    <option value="">None</option>
                                    {eventTypes.map(et => (
                                        <option key={et.id} value={et.id}>{et.code}</option>
                                    ))}
                                </select>
                            </div>
                            <div className="flex items-end pb-2">
                                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={builderRefRequired}
                                        onChange={e => setBuilderRefRequired(e.target.checked)}
                                        className="rounded border-slate-600 bg-slate-800"
                                    />
                                    Reference Required
                                </label>
                            </div>
                        </div>

                        <div className="space-y-3">
                            <div className="flex flex-wrap justify-between items-center gap-2">
                                <span className="text-sm font-semibold">Line Types ({builderLines.length})</span>
                                <div className="flex gap-2 text-xs">
                                    <button
                                        onClick={() => setBuilderLines(prev => [...prev, makeBuilderLine()])}
                                        className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg flex items-center gap-1"
                                    >
                                        <Plus className="w-3.5 h-3.5 text-blue-400" /> New Line Type
                                    </button>
                                    <button
                                        onClick={() => setBuilderLines(prev => [...prev, { ...makeBuilderLine(), mode: 'existing', lineTypeId: allLineTypes[0]?.id ? String(allLineTypes[0].id) : '' }])}
                                        className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg flex items-center gap-1"
                                    >
                                        <Plus className="w-3.5 h-3.5 text-emerald-400" /> Reuse Existing Line Type
                                    </button>
                                </div>
                            </div>

                            {builderLines.map((bl, idx) => (
                                <div key={idx} className="bg-slate-800/60 border border-slate-700 rounded-xl p-4 space-y-3 text-xs">
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="font-semibold text-sm text-slate-200">
                                            Line Type #{idx + 1} ({bl.mode === 'existing' ? 'Existing' : 'New'})
                                        </span>
                                        {builderLines.length > 1 && (
                                            <button
                                                onClick={() => setBuilderLines(prev => prev.filter((_, i) => i !== idx))}
                                                className="p-1 text-rose-400 hover:text-rose-300"
                                                title="Remove"
                                            >
                                                <Trash2 className="w-4 h-4" />
                                            </button>
                                        )}
                                    </div>

                                    {bl.mode === 'existing' ? (
                                        <div>
                                            <label className="block text-[11px] text-slate-400 mb-1">Select Existing Line Type</label>
                                            <select
                                                value={bl.lineTypeId}
                                                onChange={e => setBuilderLines(prev => prev.map((x, i) => i === idx ? { ...x, lineTypeId: e.target.value } : x))}
                                                className="w-full bg-slate-900 border border-slate-600 rounded-lg px-2.5 py-1.5 text-sm"
                                            >
                                                <option value="">-- Select Line Type --</option>
                                                {allLineTypes.map(lt => (
                                                    <option key={lt.id} value={lt.id}>
                                                        {lt.code} ({lt.stock_effect}, {lt.posting_rule})
                                                    </option>
                                                ))}
                                            </select>
                                        </div>
                                    ) : (
                                        <>
                                            <div>
                                                <label className="block text-[11px] text-slate-400 mb-1">Line Type Code</label>
                                                <input
                                                    value={bl.code}
                                                    onChange={e => setBuilderLines(prev => prev.map((x, i) => i === idx ? { ...x, code: e.target.value.toUpperCase() } : x))}
                                                    placeholder="e.g. RETURN_GIVE"
                                                    className="w-full bg-slate-900 border border-slate-600 rounded-lg px-2.5 py-1.5 font-mono text-sm"
                                                />
                                            </div>

                                            {/* Field Usage Rules */}
                                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
                                                {[
                                                    ['party_rule', 'Party'],
                                                    ['resource_rule', 'Resource'],
                                                    ['activity_rule', 'Activity'],
                                                    ['location_rule', 'Location'],
                                                ].map(([field, title]) => (
                                                    <div key={field}>
                                                        <label className="block text-[11px] text-slate-400 mb-1">{title} Field</label>
                                                        <select
                                                            value={bl[field]}
                                                            onChange={e => setBuilderLines(prev => prev.map((x, i) => i === idx ? { ...x, [field]: e.target.value } : x))}
                                                            className="w-full bg-slate-900 border border-slate-600 rounded-lg px-2 py-1.5 text-xs"
                                                        >
                                                            <option value="required">required</option>
                                                            <option value="optional">optional</option>
                                                            <option value="forbidden">forbidden</option>
                                                        </select>
                                                    </div>
                                                ))}
                                            </div>

                                            {/* Resource Kinds */}
                                            {bl.resource_rule !== 'forbidden' && (
                                                <div className="flex flex-wrap items-center gap-4 pt-1">
                                                    <span className="text-[11px] text-slate-400">Allowed Resource Kinds:</span>
                                                    {['material', 'labour', 'equipment'].map(kind => {
                                                        const checked = bl.resource_kinds.includes(kind);
                                                        return (
                                                            <label key={kind} className="flex items-center gap-1.5 cursor-pointer text-slate-200">
                                                                <input
                                                                    type="checkbox"
                                                                    checked={checked}
                                                                    onChange={() => {
                                                                        setBuilderLines(prev => prev.map((x, i) => {
                                                                            if (i !== idx) return x;
                                                                            const next = checked
                                                                                ? x.resource_kinds.filter(k => k !== kind)
                                                                                : [...x.resource_kinds, kind];
                                                                            return { ...x, resource_kinds: next };
                                                                        }));
                                                                    }}
                                                                    className="rounded border-slate-600 bg-slate-900"
                                                                />
                                                                {kind}
                                                            </label>
                                                        );
                                                    })}
                                                </div>
                                            )}

                                            {/* Posting Effect Rules */}
                                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-700/70">
                                                <div>
                                                    <label className="block text-[11px] text-slate-400 mb-1">Stock Effect (What Happens)</label>
                                                    <select
                                                        value={bl.stock_effect}
                                                        onChange={e => setBuilderLines(prev => prev.map((x, i) => i === idx ? { ...x, stock_effect: e.target.value } : x))}
                                                        className="w-full bg-slate-900 border border-slate-600 rounded-lg px-2.5 py-1.5 text-xs"
                                                    >
                                                        <option value="inward">inward (+ IN)</option>
                                                        <option value="outward">outward (- OUT)</option>
                                                        <option value="no_effect">no_effect (NO EFFECT)</option>
                                                    </select>
                                                </div>
                                                <div>
                                                    <label className="block text-[11px] text-slate-400 mb-1">Posting Rule (Validation &amp; Math)</label>
                                                    <select
                                                        value={bl.posting_rule}
                                                        onChange={e => setBuilderLines(prev => prev.map((x, i) => i === idx ? { ...x, posting_rule: e.target.value } : x))}
                                                        className="w-full bg-slate-900 border border-slate-600 rounded-lg px-2.5 py-1.5 text-xs"
                                                    >
                                                        <option value="movement">movement (Zero-sum transfer/supply)</option>
                                                        <option value="stock">stock (Check stock sufficiency)</option>
                                                        <option value="delivery">delivery (Cap against ref supply)</option>
                                                        <option value="progress">progress (Activity progress rollup)</option>
                                                        <option value="usage">usage (Labour/Equipment usage)</option>
                                                    </select>
                                                </div>
                                                <div className="flex items-end pb-1.5">
                                                    <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                                                        <input
                                                            type="checkbox"
                                                            checked={bl.zero_sum}
                                                            onChange={e => setBuilderLines(prev => prev.map((x, i) => i === idx ? { ...x, zero_sum: e.target.checked } : x))}
                                                            className="rounded border-slate-600 bg-slate-900"
                                                        />
                                                        Zero-Sum Paired Movement
                                                    </label>
                                                </div>
                                            </div>
                                        </>
                                    )}
                                </div>
                            ))}
                        </div>

                        {builderMsg && (
                            <div className={`p-3 rounded-lg text-xs border ${builderMsg.ok ? 'bg-emerald-950/50 border-emerald-700 text-emerald-200' : 'bg-rose-950/60 border-rose-700 text-rose-200'}`}>
                                {builderMsg.text}
                            </div>
                        )}

                        <div className="pt-2 border-t border-slate-800">
                            <button
                                onClick={handleCreateCustomEventType}
                                className="px-4 py-2 bg-blue-600 hover:bg-blue-500 rounded-lg text-sm font-medium"
                            >
                                Create Event Type
                            </button>
                        </div>
                    </div>

                    {/* Right: Configured Event Types (5 cols) */}
                    <div className="xl:col-span-5 min-w-0 bg-slate-900 border border-slate-700 rounded-xl p-5 space-y-4">
                        <h2 className="font-semibold text-lg">Configured Event Types ({eventTypes.length})</h2>
                        <div className="space-y-3 max-h-[700px] overflow-y-auto pr-1">
                            {eventTypes.map(et => (
                                <div key={et.id} className="bg-slate-800/60 border border-slate-700 rounded-xl p-3.5 space-y-2 text-xs">
                                    <div className="flex items-center justify-between gap-2">
                                        <div>
                                            <span className="font-mono font-bold text-sm text-white">{et.code}</span>
                                            <span className="text-slate-400 ml-2">{formatEventTypeLabel(et.code)}</span>
                                            {et.ref_required ? <span className="ml-2 px-1.5 py-0.5 rounded bg-blue-950 text-blue-300 text-[10px]">ref required</span> : null}
                                        </div>
                                        <div className="flex gap-1.5 shrink-0">
                                            <button
                                                onClick={() => { handleTypeChange(et.code); setActiveTab('composer'); }}
                                                className="px-2.5 py-1 bg-blue-700 hover:bg-blue-600 rounded text-[11px] font-medium"
                                            >
                                                Use
                                            </button>
                                            <button
                                                onClick={() => handleDeleteCustomEventType(et)}
                                                className="p-1 bg-rose-900/70 hover:bg-rose-800 rounded text-rose-200"
                                                title="Delete unused event type"
                                            >
                                                <Trash2 className="w-3.5 h-3.5" />
                                            </button>
                                        </div>
                                    </div>
                                    <div className="space-y-1.5">
                                        {(et.line_types || []).map(lt => (
                                            <div key={lt.id} className="bg-slate-900/80 border border-slate-700/80 rounded-lg px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2">
                                                <div className="flex items-center gap-2">
                                                    <span className="font-mono font-semibold text-slate-200">{lt.code}</span>
                                                    {stockEffectBadge(lt.stock_effect)}
                                                    <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px]">{lt.posting_rule}</span>
                                                    {lt.zero_sum ? <span className="px-1.5 py-0.5 rounded bg-indigo-950 text-indigo-300 text-[10px]">zero-sum</span> : null}
                                                </div>
                                                <div className="text-[11px] text-slate-400">
                                                    P:{lt.party_rule} · R:{lt.resource_rule}{lt.resource_kinds ? `(${lt.resource_kinds.join(',')})` : ''} · A:{lt.activity_rule} · L:{lt.location_rule}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            )}

            {activeTab === 'tests' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <div className="bg-slate-900 border border-slate-700 rounded-xl p-5 space-y-3">
                        <h2 className="font-semibold text-lg">Integrity Check</h2>
                        {integrityViolations === null ? (
                            <p className="text-sm text-slate-400">Click "Check Integrity" in the header to run all invariant checks.</p>
                        ) : integrityViolations.length === 0 ? (
                            <div className="text-emerald-400 text-sm flex items-center gap-2"><CheckCircle2 className="w-4 h-4" /> Zero violations</div>
                        ) : (
                            <pre className="text-xs text-rose-300 font-mono overflow-auto max-h-72">{JSON.stringify(integrityViolations, null, 2)}</pre>
                        )}
                    </div>
                    <div className="bg-slate-900 border border-slate-700 rounded-xl p-5 space-y-3">
                        <h2 className="font-semibold text-lg">58-Case Test Suite Report</h2>
                        {testReport ? (
                            <div className="space-y-2 text-xs">
                                <div className="font-semibold text-sm">
                                    {testReport.passed}/{testReport.total} PASSED, {testReport.failed} FAILED ({testReport.durationMs}ms)
                                </div>
                                <div className="max-h-72 overflow-y-auto space-y-1">
                                    {testReport.results.map(r => (
                                        <div key={r.num} className="flex items-center gap-2">
                                            {r.status === 'PASS' ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> : <XCircle className="w-3.5 h-3.5 text-rose-400" />}
                                            <span>Case {r.num}: {r.name}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        ) : <p className="text-sm text-slate-400">Click "Run 58 Tests" in the header.</p>}
                    </div>
                </div>
            )}

            {/* Call Log */}
            <div className="bg-slate-900 border border-slate-700 rounded-xl p-4">
                <h2 className="font-semibold text-sm flex items-center gap-2 mb-2">
                    <Terminal className="w-4 h-4 text-slate-400" /> Service Call Log
                </h2>
                <div className="max-h-40 overflow-y-auto space-y-1 text-xs font-mono">
                    {callLog.map(entry => (
                        <div key={entry.id} className={entry.ok ? 'text-emerald-300' : 'text-rose-300'}>
                            [{entry.at}] {entry.action} → {entry.codeOrMsg} ({entry.durationMs}ms)
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
}
