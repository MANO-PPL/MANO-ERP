
import jwt from 'jsonwebtoken';
import { db } from '../config/database.js';
import AppError from '../utils/AppError.js';
import catchAsync from '../utils/catchAsync.js';
import { isAdmin, isClient } from '../utils/userUtils.js';

export const authenticateJWT = catchAsync(async (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const rawBearer = authHeader && authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
    const bearerToken = (rawBearer && rawBearer !== 'null' && rawBearer !== 'undefined' && rawBearer !== '') ? rawBearer : null;
    const rawCookie = req.cookies?.accessToken ? String(req.cookies.accessToken).trim() : null;
    const cookieToken = (rawCookie && rawCookie !== 'null' && rawCookie !== 'undefined' && rawCookie !== '') ? rawCookie : null;

    const candidateTokens = [bearerToken, cookieToken].filter(Boolean);

    if (candidateTokens.length === 0) {
        return res.status(401).json({ success: false, message: "Unauthorized: No token provided" });
    }

    let decoded = null;
    let lastError = null;
    for (const token of candidateTokens) {
        try {
            decoded = jwt.verify(token, process.env.JWT_SECRET);
            if (decoded) break;
        } catch (err) {
            lastError = err;
        }
    }

    if (!decoded) {
        if (lastError?.name === 'TokenExpiredError') {
            return res.status(401).json({ success: false, message: "Unauthorized: Token expired", expired: true });
        }
        if (lastError?.name === 'JsonWebTokenError' || lastError?.name === 'NotBeforeError') {
            return res.status(401).json({ success: false, message: `Unauthorized: ${lastError.message}` });
        }
        // Routine token rejection - log as concise warning without dumping a stack trace
        console.warn(`[AUTH] Token rejected: ${lastError?.message || 'Invalid token'}`);
        return res.status(401).json({ success: false, message: "Unauthorized: Invalid or expired token" });
    }

    try {
        const targetUserId = decoded.id || decoded.user_id;
        if (!targetUserId) {
            return res.status(401).json({ success: false, message: "Unauthorized: Invalid token payload" });
        }
        const user = await db('iam_users').where({ id: targetUserId }).first();

        if (!user) {
            return res.status(401).json({ success: false, message: "Unauthorized: User account not found" });
        }

        // Standardize req.user
        req.user = {
            ...decoded,
            id: user.id,
            user_id: user.id, // compatibility alias
            // Use the current database value so tokens issued before id was
            // added (or with a stale org_id) still work for org-scoped routes.
            org_id: user.org_id,
            user_type: user.user_type ? user.user_type.toLowerCase() : 'employee',
            system_permissions: user.system_permissions
        };

        next();
    } catch (err) {
        console.error("Auth Middleware User Lookup Error:", err);
        return res.status(500).json({ success: false, message: "Internal server error during user lookup" });
    }
});

/**
 * Authenticates via JWT, or accepts x-test-user header when
 * NODE_ENV === 'test' AND ENABLE_TEST_AUTH === 'true'.
 */
export const authenticateWithTestBypass = (req, res, next) => {
    if (
        process.env.NODE_ENV === 'test' &&
        process.env.ENABLE_TEST_AUTH === 'true' &&
        req.headers['x-test-user']
    ) {
        try {
            req.user = JSON.parse(req.headers['x-test-user']);
            return next();
        } catch (_) {}
    }
    return authenticateJWT(req, res, next);
};

/**
 * Shared project-level authorization check for controllers.
 * Verifies org context, optional proj_projects org ownership, proj_members assignment,
 * and read-only restrictions from system_permissions / project_permissions.
 */
export async function assertProjectAccess(req, projectId, { requiredLevel = 'view', verifyProjectOrg = true } = {}) {
    const orgId = Number(req.user?.org_id);
    if (!orgId || Number.isNaN(orgId)) {
        const err = new Error('Unauthorized: Authenticated user has no organization context');
        err.statusCode = 401;
        err.code = 'UNAUTHORIZED';
        throw err;
    }

    if (verifyProjectOrg) {
        const project = await db('proj_projects').where({ id: projectId }).first();
        if (!project) {
            const err = new Error('Project not found');
            err.statusCode = 404;
            err.code = 'NOT_FOUND';
            throw err;
        }
        if (Number(project.org_id) !== orgId) {
            const err = new Error('Forbidden: Project does not belong to your organization.');
            err.statusCode = 403;
            err.code = 'FORBIDDEN';
            throw err;
        }
    }

    const parsePermObj = (raw) => {
        if (!raw) return null;
        if (typeof raw === 'string') {
            try { return JSON.parse(raw); } catch { return null; }
        }
        return typeof raw === 'object' ? raw : null;
    };

    const enforceMemberEditAccess = (memberPerms) => {
        if (requiredLevel !== 'edit' || isAdmin(req.user)) return;
        const sysPerms = parsePermObj(req.user?.system_permissions);
        if (sysPerms?.projects !== undefined && !hasAccess(sysPerms.projects, 'edit')) {
            const err = new Error('Forbidden: You only have read-only access to projects.');
            err.statusCode = 403;
            err.code = 'FORBIDDEN';
            throw err;
        }
        if (memberPerms && memberPerms.Projects !== undefined && !hasAccess(memberPerms.Projects, 'edit')) {
            const err = new Error('Forbidden: You only have read-only access in this project.');
            err.statusCode = 403;
            err.code = 'FORBIDDEN';
            throw err;
        }
    };

    if (process.env.NODE_ENV === 'test' && Array.isArray(req.user?.assigned_projects)) {
        if (!isAdmin(req.user) && !req.user.assigned_projects.map(Number).includes(Number(projectId))) {
            const err = new Error('Forbidden: You are not assigned to this project.');
            err.statusCode = 403;
            err.code = 'FORBIDDEN';
            throw err;
        }
        enforceMemberEditAccess(parsePermObj(req.user?.project_permissions));
        return true;
    }

    if (isAdmin(req.user)) return true;

    const userId = req.user?.id || req.user?.user_id;
    const member = await db('proj_members')
        .where({ project_id: projectId, user_id: userId, org_id: orgId })
        .first();

    if (!member) {
        const err = new Error('Forbidden: You are not assigned to this project.');
        err.statusCode = 403;
        err.code = 'FORBIDDEN';
        throw err;
    }

    enforceMemberEditAccess(parsePermObj(member.project_permissions));
    return true;
}

const hasAccess = (userRole, requiredLevel) => {
    if (userRole === null || userRole === undefined || userRole === 'none' || userRole === 0) return false;
    if (typeof userRole === 'number') {
        // Numeric levels: 1 = view, 2 = edit, 3 = admin/full
        if (requiredLevel === 'view') return userRole >= 1;
        if (requiredLevel === 'edit') return userRole >= 2;
    }
    const roleStr = String(userRole).toLowerCase().trim();
    if (roleStr === 'admin' || roleStr === 'full') return true;
    if (requiredLevel === 'view') {
        return roleStr === 'view' || roleStr === 'edit';
    }
    if (requiredLevel === 'edit') {
        return roleStr === 'edit';
    }
    return false;
};

export const requireSystemPermission = (module) => {
    const norm = String(module).toLowerCase().trim();
    const keys = norm === 'parties' ? ['parties', 'clients', 'vendors'] : [module];

    return (req, res, next) => {
        const { system_permissions } = req.user;
        const requiredLevel = req.method === 'GET' ? 'view' : 'edit';

        // Admin bypass via central userUtils
        if (isAdmin(req.user)) {
            return next();
        }

        let permissions = system_permissions;
        if (typeof system_permissions === 'string') {
            try {
                permissions = JSON.parse(system_permissions);
            } catch (e) {
                permissions = {};
            }
        }

        // Resolve permission across module keys (case-insensitive); default to 'none'
        const allowed = keys.some((key) => {
            const normKey = String(key).toLowerCase().trim();
            const userRole = permissions?.[key] ?? permissions?.[normKey] ?? 'none';
            return hasAccess(userRole, requiredLevel);
        });

        if (allowed) {
            return next();
        }

        return res.status(403).json({
            success: false,
            message: `Forbidden: You do not have '${requiredLevel}' access to ${module}.`
        });
    };
};

async function verifyProjectBelongsToOrg(projectId, orgId) {
    const project = await db('proj_projects').where({ id: projectId }).select('id', 'org_id').first();
    if (!project) {
        return { ok: false, status: 404, message: 'Project not found' };
    }
    if (Number(project.org_id) !== Number(orgId)) {
        return { ok: false, status: 403, message: 'Forbidden: Project does not belong to your organization.' };
    }
    return { ok: true };
}

export const requireProjectAssignment = async (req, res, next) => {
    const userId = req.user.id;
    const { user_type, org_id } = req.user;
    const projectId = req.params.projectId || req.params.id;

    if (!projectId) {
        return res.status(400).json({ success: false, message: "Project ID is required" });
    }

    try {
        const orgCheck = await verifyProjectBelongsToOrg(projectId, org_id);
        if (!orgCheck.ok) {
            return res.status(orgCheck.status).json({ success: false, message: orgCheck.message });
        }

        // Admin bypass via central userUtils (after org ownership check)
        if (isAdmin(req.user)) {
            return next();
        }

        const projectUser = await db('proj_members')
            .where({ project_id: projectId, user_id: userId, org_id })
            .first();

        if (!projectUser) {
            return res.status(403).json({
                success: false,
                message: "Forbidden: You are not assigned to this project."
            });
        }

        next();
    } catch (error) {
        console.error("Project Assignment Guard Error:", error);
        return res.status(500).json({ success: false, message: "Internal server error during project check." });
    }
};

export const requireProjectPermission = (module) => {
    return async (req, res, next) => {
        const userId = req.user.id;
        const { user_type, org_id } = req.user;
        const projectId = req.params.projectId || req.params.id;
        const requiredLevel = req.method === 'GET' ? 'view' : 'edit';

        if (!projectId) {
            return res.status(400).json({ success: false, message: "Project ID is required" });
        }

        try {
            const orgCheck = await verifyProjectBelongsToOrg(projectId, org_id);
            if (!orgCheck.ok) {
                return res.status(orgCheck.status).json({ success: false, message: orgCheck.message });
            }

            // Admin bypass via central userUtils (after org ownership check)
            if (isAdmin(req.user)) {
                return next();
            }

            const projectUser = await db('proj_members')
                .where({ project_id: projectId, user_id: userId, org_id })
                .first();

            if (!projectUser) {
                return res.status(403).json({
                    success: false,
                    message: "Forbidden: You are not assigned to this project."
                });
            }

            let projectPerms = projectUser.project_permissions;
            if (typeof projectPerms === 'string') {
                try {
                    projectPerms = JSON.parse(projectPerms);
                } catch (e) {
                    projectPerms = null;
                }
            }

            // Map General Documents sub-resources to the parent 'General Documents' page permission if not explicitly set
            const generalDocsMapping = {
                'directory': 'General Documents',
                'parties': 'General Documents',
                'summary': 'General Documents',
                'agenda': 'General Documents',
                'mom': 'General Documents',
                'org': 'General Documents',
                'instances': 'General Documents'
            };

            const mappedModule = generalDocsMapping[module] || module;
            // Resolve with case-insensitive key lookup; default to 'none' (deny by default)
            // Dashboard access is always granted at the frontend level; backend tabs use this guard
            const normModule = String(module).toLowerCase().trim();
            const normMapped = String(mappedModule).toLowerCase().trim();
            const userRole = projectPerms?.[module]
                ?? projectPerms?.[mappedModule]
                ?? projectPerms?.[normModule]
                ?? projectPerms?.[normMapped]
                ?? 'none';

            if (hasAccess(userRole, requiredLevel)) {
                return next();
            }

            return res.status(403).json({
                success: false,
                message: `Forbidden: You do not have '${requiredLevel}' access to ${module} in this project.`
            });
        } catch (error) {
            console.error("Project Permission Guard Error:", error);
            return res.status(500).json({ success: false, message: "Internal server error during authorization check." });
        }
    };
};

export const restrictTo = (...roles) => {
    return (req, res, next) => {
        if (isAdmin(req.user)) {
            return next();
        }
        const userRole = req.user?.user_type?.toLowerCase();
        const allowedRoles = roles.map(r => r.toLowerCase());

        if (!req.user || !allowedRoles.includes(userRole)) {
            console.warn(`[AUTH] Access Denied: Path ${req.originalUrl} - User role '${userRole}' not in allowed roles [${roles.join(', ')}]`);
            return res.status(403).json({ success: false, message: `Forbidden: role '${req.user?.user_type}' not in [${roles.join(',')}]` });
        }
        next();
    };
};

export const requireNonClientWrites = (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS' && isClient(req.user)) {
        return res.status(403).json({
            success: false,
            error: {
                code: 'FORBIDDEN',
                message: 'Forbidden: Client users have read-only access.',
            },
        });
    }
    next();
};
