import React, { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import catalogApi from '../../services/resourcesApi';
import { useAuth } from '../../context/AuthContext';
import { useBreadcrumbs } from '../../context/BreadcrumbContext';
import { RESOURCES_TAB_ITEMS } from '../../config/breadcrumbRoutes';
import { showCatalogErrorToast } from './resourcesErrors';
import CatalogToolbar, { CatalogViewToggle } from './ResourcesToolbar';
import ResourcesTab from './ResourcesTab';
import ActivitiesTab from './ActivitiesTab';
import UnitsTab from './UnitsTab';

/**
 * Master Catalog (Organization / Company Level)
 * Simplified, fast, zero redundant header banners.
 */
export default function CatalogPage() {
    const { isAdmin, hasPermission } = useAuth();
    const canWrite = isAdmin || hasPermission('resources', 2);
    const [searchParams, setSearchParams] = useSearchParams();
    const resParam = searchParams.get('res');
    const actParam = searchParams.get('act');
    const tabParam = searchParams.get('tab');

    const activeTab = ['resources', 'activities', 'units'].includes(tabParam)
        ? tabParam
        : actParam
          ? 'activities'
          : 'resources';

    const [units, setUnits] = useState([]);
    const [extraBreadcrumbs, setExtraBreadcrumbs] = useState([]);

    const loadUnits = async () => {
        try {
            const data = await catalogApi.listUnits();
            setUnits(data || []);
        } catch (err) {
            showCatalogErrorToast(err, 'Failed to load catalog units');
        }
    };

    useEffect(() => {
        loadUnits();
    }, []);

    const handleSelectTab = useCallback(
        (nextTab) => {
            setExtraBreadcrumbs([]);
            const nextParams = new URLSearchParams(searchParams);
            nextParams.set('tab', nextTab);
            nextParams.delete('res');
            nextParams.delete('act');
            setSearchParams(nextParams);
        },
        [searchParams, setSearchParams]
    );

    const handleClearDetail = useCallback(() => {
        setExtraBreadcrumbs([]);
        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete('res');
        nextParams.delete('act');
        setSearchParams(nextParams);
    }, [searchParams, setSearchParams]);

    const activeTabMeta = RESOURCES_TAB_ITEMS.find((t) => t.id === activeTab) || RESOURCES_TAB_ITEMS[0];
    const detailParam = resParam || actParam;

    useBreadcrumbs(
        () => {
            const items = [
                {
                    label: 'Resources',
                    to: '/resources',
                    children: RESOURCES_TAB_ITEMS.map(({ label, to }) => ({ label, to }))
                },
                {
                    label: activeTabMeta.label,
                    to: activeTabMeta.to,
                    onClick: detailParam || extraBreadcrumbs.length > 0 ? handleClearDetail : undefined
                }
            ];

            if (detailParam) {
                items.push({ label: detailParam });
            } else if (Array.isArray(extraBreadcrumbs) && extraBreadcrumbs.length > 0) {
                extraBreadcrumbs.forEach((bc) => {
                    if (bc?.label) items.push(bc);
                });
            }
            return items;
        },
        [activeTabMeta.label, activeTabMeta.to, detailParam, extraBreadcrumbs, handleClearDetail]
    );

    const viewToggle = (
        <CatalogViewToggle
            activeTab={activeTab}
            onSelectTab={handleSelectTab}
        />
    );

    return (
        <div className="flex-1 min-h-0 h-full flex flex-col bg-gray-50/50 dark:bg-gh-bg text-gray-900 dark:text-gh-text overflow-hidden">
            <div
                className="flex-1 min-h-0 flex flex-col"
                style={{ display: activeTab === 'resources' ? 'flex' : 'none' }}
            >
                <ResourcesTab
                    scope="master"
                    units={units}
                    canWrite={canWrite}
                    setExtraBreadcrumbs={setExtraBreadcrumbs}
                    viewToggle={viewToggle}
                />
            </div>

            <div
                className="flex-1 min-h-0 flex flex-col"
                style={{ display: activeTab === 'activities' ? 'flex' : 'none' }}
            >
                <ActivitiesTab
                    scope="master"
                    units={units}
                    canWrite={canWrite}
                    setExtraBreadcrumbs={setExtraBreadcrumbs}
                    viewToggle={viewToggle}
                />
            </div>

            <div
                className="flex-1 min-h-0 flex flex-col"
                style={{ display: activeTab === 'units' ? 'flex' : 'none' }}
            >
                <CatalogToolbar viewToggle={viewToggle} />
                <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-4 pb-16">
                    <UnitsTab
                        units={units}
                        canWrite={canWrite}
                        onUnitsUpdated={loadUnits}
                    />
                </div>
            </div>
        </div>
    );
}
