import catalogApi from '../../services/resourcesApi';

/**
 * In-memory client cache for Catalog data (resources, rates, conversions, activities, categories).
 * Eliminates redundant HTTP roundtrips on tab switches, filtering, and detail opens.
 */

const ratesCache = new Map(); // key: `${resourceId}_${date}` -> rateData
const ratesListCache = new Map(); // key: resourceId -> Array<rate>
const conversionsCache = new Map(); // key: resourceId -> Array<conversion>
const resourcesCache = new Map(); // key: `${scope}_${projectId}` -> Array<resource>
const activitiesCache = new Map(); // key: `${scope}_${projectId}` -> Array<activity>
const inFlightRates = new Map(); // key: resourceId -> Promise<Array<rate>>
const inFlightConversions = new Map(); // key: resourceId -> Promise<Array<conversion>>
let categoriesCache = null;

export const catalogCache = {
    // Categories
    getCategories() {
        return categoriesCache;
    },
    setCategories(data) {
        categoriesCache = data;
    },

    // Single-date Rates
    getRate(resourceId, date) {
        return ratesCache.get(`${resourceId}_${date}`);
    },
    setRate(resourceId, date, data) {
        ratesCache.set(`${resourceId}_${date}`, data);
    },

    // Full Rate History per Resource
    getRatesList(resourceId) {
        return resourceId ? ratesListCache.get(resourceId) : undefined;
    },
    setRatesList(resourceId, data) {
        if (!resourceId) return;
        ratesListCache.set(resourceId, data);
    },
    fetchRatesList(resourceId, { force = false } = {}) {
        if (!resourceId) return Promise.resolve([]);
        if (!force && inFlightRates.has(resourceId)) {
            return inFlightRates.get(resourceId);
        }
        const req = catalogApi.listRates(resourceId).then((data) => {
            const list = data || [];
            ratesListCache.set(resourceId, list);
            return list;
        }).finally(() => {
            if (inFlightRates.get(resourceId) === req) inFlightRates.delete(resourceId);
        });
        inFlightRates.set(resourceId, req);
        return req;
    },

    invalidateRate(resourceId) {
        ratesListCache.delete(resourceId);
        inFlightRates.delete(resourceId);
        for (const key of ratesCache.keys()) {
            if (key.startsWith(`${resourceId}_`)) {
                ratesCache.delete(key);
            }
        }
    },
    clearRates() {
        ratesCache.clear();
        ratesListCache.clear();
        inFlightRates.clear();
    },

    // Packaging Conversions per Resource
    getConversions(resourceId) {
        return resourceId ? conversionsCache.get(resourceId) : undefined;
    },
    setConversions(resourceId, data) {
        if (!resourceId) return;
        conversionsCache.set(resourceId, data);
    },
    fetchConversions(resourceId, { force = false } = {}) {
        if (!resourceId) return Promise.resolve([]);
        if (!force && inFlightConversions.has(resourceId)) {
            return inFlightConversions.get(resourceId);
        }
        const req = catalogApi.listConversions(resourceId).then((data) => {
            const list = data || [];
            conversionsCache.set(resourceId, list);
            return list;
        }).finally(() => {
            if (inFlightConversions.get(resourceId) === req) inFlightConversions.delete(resourceId);
        });
        inFlightConversions.set(resourceId, req);
        return req;
    },
    invalidateConversions(resourceId) {
        conversionsCache.delete(resourceId);
        inFlightConversions.delete(resourceId);
    },

    prefetchResourceDetails(resourceId) {
        if (!resourceId) return;
        if (!ratesListCache.has(resourceId)) {
            this.fetchRatesList(resourceId).catch(() => {});
        }
        if (!conversionsCache.has(resourceId)) {
            this.fetchConversions(resourceId).catch(() => {});
        }
    },

    // Resources
    getResources(scope, projectId) {
        return resourcesCache.get(`${scope}_${projectId || 'null'}`);
    },
    setResources(scope, projectId, data) {
        resourcesCache.set(`${scope}_${projectId || 'null'}`, data);
    },
    invalidateResources(scope, projectId) {
        resourcesCache.delete(`${scope}_${projectId || 'null'}`);
    },

    // Activities
    getActivities(scope, projectId) {
        return activitiesCache.get(`${scope}_${projectId || 'null'}`);
    },
    setActivities(scope, projectId, data) {
        activitiesCache.set(`${scope}_${projectId || 'null'}`, data);
    },
    invalidateActivities(scope, projectId) {
        activitiesCache.delete(`${scope}_${projectId || 'null'}`);
    },

    // Clear all
    clearAll() {
        ratesCache.clear();
        ratesListCache.clear();
        conversionsCache.clear();
        inFlightRates.clear();
        inFlightConversions.clear();
        resourcesCache.clear();
        activitiesCache.clear();
        categoriesCache = null;
    }
};

export default catalogCache;
