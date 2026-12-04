import * as ledgerService from './ledgerService.js';
import AppError from '../../utils/AppError.js';
import { assertProjectAccess } from '../../middleware/auth.js';
import { isAdmin } from '../../utils/userUtils.js';

function getAuthOrgId(req) {
    const orgId = Number(req.user?.org_id);
    if (!orgId || Number.isNaN(orgId)) {
        throw new AppError('Unauthorized: Authenticated user has no organization context', 401);
    }
    return orgId;
}

async function assertLedgerProjectAccess(req, projectId, requiredLevel = 'view') {
    if (projectId) {
        return assertProjectAccess(req, Number(projectId), { requiredLevel, verifyProjectOrg: true });
    }
    if (requiredLevel === 'edit' && !isAdmin(req.user)) {
        throw new AppError('project_id is required', 400);
    }
}

async function assertTransactionAccess(req, txnId, requiredLevel = 'view') {
    const orgId = getAuthOrgId(req);
    const txn = await ledgerService.getTransactionById(txnId);
    if (!txn || Number(txn.org_id) !== orgId) {
        throw new AppError(`Transaction '${txnId}' not found`, 404);
    }
    if (txn.project_id) {
        await assertProjectAccess(req, Number(txn.project_id), { requiredLevel, verifyProjectOrg: true });
    }
    return txn;
}

export async function createTransaction(req, res, next) {
    try {
        const orgId = getAuthOrgId(req);
        const { lines, ...txnData } = req.body;
        if (!lines || !Array.isArray(lines)) {
            throw new AppError('Request body must contain lines array', 400);
        }
        const projectId = txnData.project_id ?? txnData.projectId;
        await assertLedgerProjectAccess(req, projectId, 'edit');
        const createdBy = req.user?.id;
        const result = await ledgerService.createTransaction({ ...txnData, created_by: createdBy, org_id: orgId }, lines);
        res.status(201).json({ status: 'success', data: result });
    } catch (err) {
        next(err);
    }
}

export async function confirmTransaction(req, res, next) {
    try {
        const { id } = req.params;
        await assertTransactionAccess(req, id, 'edit');
        const result = await ledgerService.confirmTransaction(id);
        res.status(200).json({ status: 'success', data: result });
    } catch (err) {
        next(err);
    }
}

export async function cancelTransaction(req, res, next) {
    try {
        const { id } = req.params;
        await assertTransactionAccess(req, id, 'edit');
        const result = await ledgerService.cancelTransaction(id);
        res.status(200).json({ status: 'success', data: result });
    } catch (err) {
        next(err);
    }
}

export async function getTransaction(req, res, next) {
    try {
        const { id } = req.params;
        const result = await assertTransactionAccess(req, id, 'view');
        res.status(200).json({ status: 'success', data: result });
    } catch (err) {
        next(err);
    }
}

export async function listTransactions(req, res, next) {
    try {
        const orgId = getAuthOrgId(req);
        const projectId = req.query.project_id || req.query.projectId || null;
        if (projectId) {
            await assertProjectAccess(req, Number(projectId), { requiredLevel: 'view', verifyProjectOrg: true });
        }
        const filters = {
            org_id:     orgId,
            project_id: projectId,
            txn_type:   req.query.txn_type,
            status:     req.query.status,
            party_id:   req.query.party_id || req.query.partyId,
        };
        const result = await ledgerService.getTransactions(filters);
        res.status(200).json({ status: 'success', results: result.length, data: result });
    } catch (err) {
        next(err);
    }
}

export async function getPartyResourcePosition(req, res, next) {
    try {
        const orgId = getAuthOrgId(req);
        const partyId = req.query.party_id || req.query.partyId;
        const projectResourceId = req.query.project_resource_id || req.query.projectResourceId || null;
        const projectId = req.query.project_id || req.query.projectId || null;

        if (!partyId) throw new AppError('Query parameter party_id is required', 400);
        if (projectId) {
            await assertProjectAccess(req, Number(projectId), { requiredLevel: 'view', verifyProjectOrg: true });
        }

        const result = await ledgerService.getPartyResourcePosition(partyId, projectResourceId, projectId, orgId);
        res.status(200).json({ status: 'success', data: result });
    } catch (err) {
        next(err);
    }
}

export async function getPartyLedger(req, res, next) {
    try {
        const orgId = getAuthOrgId(req);
        const partyId = req.params.party_id || req.query.party_id || req.query.partyId;
        const projectId = req.query.project_id || req.query.projectId || null;
        if (projectId) {
            await assertProjectAccess(req, Number(projectId), { requiredLevel: 'view', verifyProjectOrg: true });
        }
        const result = await ledgerService.getPartyLedger(partyId, projectId, orgId);
        res.status(200).json({ status: 'success', results: result.length, data: result });
    } catch (err) {
        next(err);
    }
}

export async function getProjectParties(req, res, next) {
    try {
        getAuthOrgId(req);
        const projectId = req.params.projectId || req.query.project_id || req.query.projectId;
        if (!projectId) throw new AppError('project_id is required', 400);
        await assertProjectAccess(req, Number(projectId), { requiredLevel: 'view', verifyProjectOrg: true });
        const result = await ledgerService.getProjectParties(projectId);
        res.status(200).json({ status: 'success', results: result.length, data: result });
    } catch (err) {
        next(err);
    }
}

export async function assignSupply(req, res, next) {
    try {
        const orgId = getAuthOrgId(req);
        const projectId = req.body.project_id ?? req.body.projectId;
        await assertLedgerProjectAccess(req, projectId, 'edit');
        const projectResourceId = req.body.project_resource_id || req.body.projectResourceId;
        const result = await ledgerService.assignSupplyToContractor({ ...req.body, projectResourceId, orgId });
        res.status(201).json({ status: 'success', data: result });
    } catch (err) {
        next(err);
    }
}

export async function transferContractor(req, res, next) {
    try {
        const orgId = getAuthOrgId(req);
        const projectId = req.body.project_id ?? req.body.projectId;
        await assertLedgerProjectAccess(req, projectId, 'edit');
        const projectResourceId = req.body.project_resource_id || req.body.projectResourceId;
        const result = await ledgerService.transferBetweenContractors({ ...req.body, projectResourceId, orgId });
        res.status(201).json({ status: 'success', data: result });
    } catch (err) {
        next(err);
    }
}
