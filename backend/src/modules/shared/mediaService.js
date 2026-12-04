import path from 'path';
import fs from 'fs';
import { promises as fsPromises } from 'fs';
import crypto from 'crypto';
import multer from 'multer';
import s3Service from './s3Service.js';
import { processImageToWebp } from './imageProcessor.js';
import AppError from '../../utils/AppError.js';

const ALLOWED_SPREADSHEET_EXTENSIONS = new Set(['.xlsx', '.xls', '.csv']);
const ALLOWED_SPREADSHEET_MIMES = new Set([
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
    'text/csv',
    'application/csv',
    'text/plain',
]);

export const singleSpreadsheetUpload = (fieldName = 'file', { maxFileSizeMb = 5 } = {}) => {
    const maxBytes = maxFileSizeMb * 1024 * 1024;
    const upload = multer({
        storage: multer.memoryStorage(),
        limits: { fileSize: maxBytes, files: 1 },
        fileFilter: (req, file, cb) => {
            const ext = path.extname(file.originalname || '').toLowerCase();
            const mime = (file.mimetype || '').toLowerCase();
            if (ALLOWED_SPREADSHEET_EXTENSIONS.has(ext) && (!mime || ALLOWED_SPREADSHEET_MIMES.has(mime) || mime === 'application/octet-stream')) {
                return cb(null, true);
            }
            return cb(new AppError('Invalid bulk upload file type. Only .xlsx, .xls, and .csv files are allowed.', 400));
        },
    }).single(fieldName);

    return (req, res, next) => {
        upload(req, res, (err) => {
            if (err) {
                if (err instanceof multer.MulterError) {
                    if (err.code === 'LIMIT_FILE_SIZE') {
                        return next(new AppError(`File size exceeds ${maxFileSizeMb}MB limit.`, 400));
                    }
                    return next(new AppError(`Upload error: ${err.message}`, 400));
                }
                return next(err);
            }
            next();
        });
    };
};

// Cache presigned URLs in memory so identical URLs are returned across requests,
// allowing browsers to utilize HTTP disk/memory cache without re-fetching on tab switches.
const presignedUrlCache = new Map();
const CACHE_TTL_MS = 6 * 24 * 60 * 60 * 1000; // 6 days (AWS SigV4 max is 7 days)

class MediaService {
    /**
     * Check if S3 credentials and bucket are configured in environment
     */
    getConfiguredBucketName() {
        return process.env.S3_BUCKET;
    }

    isS3Configured() {
        return Boolean(
            this.getConfiguredBucketName() &&
            (process.env.S3_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID) &&
            (process.env.S3_SECRET_ACCESS_KEY || process.env.AWS_SECRET_ACCESS_KEY)
        );
    }

    /**
     * Build standard multi-tenant folder path
     */
    buildFolderPath({ orgId, module = 'catalog', subfolder = 'resources', projectId = null }) {
        if (!orgId) throw new AppError('orgId is required for storage path', 500);

        if (projectId) {
            return `org_${orgId}/projects/proj_${projectId}/${module}/${subfolder}`;
        }
        return `org_${orgId}/${module}/${subfolder}`;
    }

    /**
     * Upload and optimize an image file buffer
     * - Auto-converts to WebP
     * - Resizes to max bounding box (1200x1200)
     * - Saves to S3 or local uploads/ directory
     *
     * @returns {Promise<{ url: string, key: string, sizeBytes: number }>}
     */
    async uploadImage({
        fileBuffer,
        orgId,
        module = 'catalog',
        subfolder = 'resources',
        entityId = 'item',
        projectId = null,
        maxWidth = 1200,
        maxHeight = 1200,
        quality = 80
    }) {
        if (!fileBuffer) {
            throw new AppError('No file buffer provided for upload', 400);
        }

        // 1. Process and convert to WebP
        const processed = await processImageToWebp(fileBuffer, { maxWidth, maxHeight, quality });

        // 2. Build multi-tenant directory path & unique file name
        const folder = this.buildFolderPath({ orgId, module, subfolder, projectId });
        const hash = crypto.randomBytes(4).toString('hex');
        const fileName = `${entityId}_${Date.now()}_${hash}.webp`;
        const key = `${folder}/${fileName}`;

        // 3. Storage dispatch: S3 if configured, else local /uploads/ fallback
        if (this.isS3Configured()) {
            const s3Url = await s3Service.uploadFile(processed.buffer, fileName, folder, processed.contentType);
            return {
                url: s3Url,
                key,
                sizeBytes: processed.sizeBytes
            };
        } else {
            // Local filesystem storage
            const targetDir = path.join(process.cwd(), 'uploads', folder);
            await fsPromises.mkdir(targetDir, { recursive: true });
            const filePath = path.join(targetDir, fileName);
            await fsPromises.writeFile(filePath, processed.buffer);

            // Normalized public URL accessible via express static
            const normalizedUrl = `/uploads/${folder}/${fileName}`.replace(/\\/g, '/');
            return {
                url: normalizedUrl,
                key,
                sizeBytes: processed.sizeBytes
            };
        }
    }

    /**
     * Resolve a local /uploads/... URL safely inside process.cwd()/uploads.
     * Rejects path traversal (..), null bytes, and optional cross-org paths.
     */
    resolveSafeLocalUploadPath(fileUrl, expectedOrgId = null) {
        if (!fileUrl || typeof fileUrl !== 'string') return null;
        if (!fileUrl.startsWith('/uploads/') && !fileUrl.startsWith('uploads/')) return null;
        if (fileUrl.includes('\0') || fileUrl.includes('\\')) return null;

        const relativePath = fileUrl.replace(/^\/?uploads\//, '');
        if (!relativePath || relativePath.split('/').some(seg => seg === '..' || seg === '.')) {
            return null;
        }
        if (expectedOrgId !== null && expectedOrgId !== undefined) {
            if (!relativePath.startsWith(`org_${expectedOrgId}/`)) {
                return null;
            }
        }

        const uploadsRoot = path.resolve(process.cwd(), 'uploads');
        const fullPath = path.resolve(uploadsRoot, relativePath);
        if (!fullPath.startsWith(uploadsRoot + path.sep)) {
            return null;
        }
        return fullPath;
    }

    /**
     * Extract an S3 key ONLY if the URL host belongs to the configured S3 bucket
     * and (when expectedOrgId is given) the key is scoped to org_<id>/.
     */
    extractOwnedS3Key(fileUrl, expectedOrgId = null) {
        if (!fileUrl || typeof fileUrl !== 'string') return null;
        const bucket = this.getConfiguredBucketName();
        if (!bucket) return null;

        let parsed;
        try {
            parsed = new URL(fileUrl);
        } catch (_) {
            return null;
        }
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;

        const host = parsed.hostname.toLowerCase();
        const bucketLower = bucket.toLowerCase();
        const isBucketVirtualHost =
            host === `${bucketLower}.s3.amazonaws.com` ||
            (host.startsWith(`${bucketLower}.s3.`) && host.endsWith('.amazonaws.com'));
        if (!isBucketVirtualHost) return null;

        let key;
        try {
            key = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
        } catch (_) {
            return null;
        }
        if (!key || key.includes('\0') || key.split('/').some(seg => seg === '..')) {
            return null;
        }
        if (expectedOrgId !== null && expectedOrgId !== undefined) {
            if (!key.startsWith(`org_${expectedOrgId}/`)) {
                return null;
            }
        }
        return key;
    }

    isValidManagedMediaUrl(fileUrl, orgId = null) {
        return Boolean(
            this.resolveSafeLocalUploadPath(fileUrl, orgId) ||
            this.extractOwnedS3Key(fileUrl, orgId)
        );
    }

    /**
     * Delete an existing media file from S3 or local storage
     * Safe operation: refuses traversal/foreign URLs and does not crash if file was already deleted.
     */
    async deleteMedia(fileUrl, { expectedOrgId = null } = {}) {
        if (!fileUrl || typeof fileUrl !== 'string') return;

        try {
            // Local upload path
            if (fileUrl.startsWith('/uploads/') || fileUrl.startsWith('uploads/')) {
                const fullPath = this.resolveSafeLocalUploadPath(fileUrl, expectedOrgId);
                if (!fullPath) {
                    console.warn(`[mediaService] Blocked unsafe local deleteMedia path: ${fileUrl}`);
                    return;
                }
                if (fs.existsSync(fullPath)) {
                    await fsPromises.unlink(fullPath);
                }
                return;
            }

            // S3 storage URL
            if (fileUrl.includes('.amazonaws.com/')) {
                const key = this.extractOwnedS3Key(fileUrl, expectedOrgId);
                if (!key) {
                    console.warn(`[mediaService] Blocked unauthorized S3 deleteMedia URL: ${fileUrl}`);
                    return;
                }
                presignedUrlCache.delete(key);
                if (this.isS3Configured()) {
                    await s3Service.deleteFile(key);
                }
            }
        } catch (err) {
            console.warn(`[mediaService] Non-fatal deleteMedia warning for ${fileUrl}:`, err.message);
        }
    }

    /**
     * Extract S3 object key from a full S3 URL or relative key
     */
    extractS3Key(url) {
        if (!url || typeof url !== 'string') return null;
        const cleanUrl = url.split('?')[0];
        const marker = '.amazonaws.com/';
        const index = cleanUrl.indexOf(marker);
        if (index !== -1) {
            try {
                return decodeURIComponent(cleanUrl.substring(index + marker.length));
            } catch (_) {
                return null;
            }
        }
        if (!cleanUrl.startsWith('http://') && !cleanUrl.startsWith('https://') && !cleanUrl.startsWith('/uploads/')) {
            return cleanUrl.startsWith('/') ? cleanUrl.substring(1) : cleanUrl;
        }
        return null;
    }

    /**
     * Presign an S3 URL so private bucket assets load cleanly in the browser
     * Uses memory cache so the browser sees an identical URL across queries and tab switches.
     * Default expiresIn: 7 days (604,800 seconds)
     */
    async presignUrl(url, expiresIn = 604800, { expectedOrgId = null } = {}) {
        if (!url || typeof url !== 'string') return url;
        if (url.startsWith('/uploads/') || url.startsWith('uploads/')) return url;

        if (!this.isS3Configured()) return url;

        const key = (url.startsWith('http://') || url.startsWith('https://'))
            ? this.extractOwnedS3Key(url, expectedOrgId)
            : this.extractS3Key(url);
        if (!key) return url;
        if (expectedOrgId !== null && expectedOrgId !== undefined && !key.startsWith(`org_${expectedOrgId}/`)) {
            return url;
        }

        const cached = presignedUrlCache.get(key);
        if (cached && cached.expiresAt > Date.now()) {
            return cached.url;
        }

        try {
            const signed = await s3Service.getFileSignedUrl(key, expiresIn);
            presignedUrlCache.set(key, {
                url: signed,
                expiresAt: Date.now() + CACHE_TTL_MS
            });
            return signed;
        } catch (err) {
            console.warn(`[mediaService] Presign URL failed for key ${key}:`, err.message);
            return url;
        }
    }

    /**
     * Presign image URL on a single entity object
     */
    async presignEntity(item, field = 'image_url') {
        if (!item) return item;
        if (item[field]) {
            item[field] = await this.presignUrl(item[field]);
        }
        return item;
    }

    /**
     * Presign image URLs on an array of entity objects
     */
    async presignEntities(items, field = 'image_url') {
        if (!Array.isArray(items) || items.length === 0) return items;
        return Promise.all(items.map(item => this.presignEntity(item, field)));
    }
}

export default new MediaService();
