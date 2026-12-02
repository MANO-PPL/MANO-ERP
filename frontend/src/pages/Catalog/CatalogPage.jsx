import React, { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Package, Layers, Scale } from 'lucide-react';
import catalogApi from '../../services/catalogApi';
import { useBreadcrumbs } from '../../context/BreadcrumbContext';
import { CATALOG_TAB_ITEMS } from '../../config/breadcrumbRoutes';
import { showCatalogErrorToast } from './catalogErrors';
import ResourcesTab from './ResourcesTab';
import ActivitiesTab from './ActivitiesTab';
import UnitsTab from './UnitsTab';

/**
 * Master Catalog (Organization / Company Level)
 * Simplified, fast, zero redundant header banners.
 */
export default function CatalogPage() {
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

    const activeTabMeta = CATALOG_TAB_ITEMS.find((t) => t.id === activeTab) || CATALOG_TAB_ITEMS[0];
    const detailParam = resParam || actParam;

    useBreadcrumbs(
        () => {
            const items = [
                {
                    label: 'Catalog',
                    to: '/catalog',
                    children: CATALOG_TAB_ITEMS.map(({ label, to }) => ({ label, to }))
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

    return (
        <div className="flex-1 min-h-0 h-full flex flex-col bg-gray-50/50 dark:bg-gh-bg text-gray-900 dark:text-gh-text overflow-hidden">
            {/* ─── Navigation Tabs: Resources | Activities | Units (Pinned Header, hidden in detail page) ─── */}
            {!resParam && (
                <div className="px-4 sm:px-6 pt-3.5 pb-0 bg-white dark:bg-[#161b22] border-b border-gray-200 dark:border-gh-border shrink-0 select-none">
                    <div className="flex border-b-0 gap-6">
                        <button
                            type="button"
                            onClick={() => handleSelectTab('resources')}
                            className={`pb-2.5 text-xs font-bold uppercase tracking-wider flex items-center gap-2 border-b-2 transition-colors cursor-pointer ${
                                activeTab === 'resources'
                                    ? 'border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
                                    : 'border-transparent text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'
                            }`}
                        >
                            <Package size={16} />
                            Master Resources
                        </button>
                        <button
                            type="button"
                            onClick={() => handleSelectTab('activities')}
                            className={`pb-2.5 text-xs font-bold uppercase tracking-wider flex items-center gap-2 border-b-2 transition-colors cursor-pointer ${
                                activeTab === 'activities'
                                    ? 'border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
                                    : 'border-transparent text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'
                            }`}
                        >
                            <Layers size={16} />
                            Master Activities &amp; Norms
                        </button>
                        <button
                            type="button"
                            onClick={() => handleSelectTab('units')}
                            className={`pb-2.5 text-xs font-bold uppercase tracking-wider flex items-center gap-2 border-b-2 transition-colors cursor-pointer ${
                                activeTab === 'units'
                                    ? 'border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
                                    : 'border-transparent text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'
                            }`}
                        >
                            <Scale size={16} />
                            Units &amp; Conversions
                        </button>
                    </div>
                </div>
            )}

            {/* ─── Scrollable Tab Content Container (Scrolls smoothly to the bottom) ─── */}
            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-4 pb-16">
                <div style={{ display: activeTab === 'resources' ? 'block' : 'none' }}>
                    <ResourcesTab
                        scope="master"
                        units={units}
                        setExtraBreadcrumbs={setExtraBreadcrumbs}
                    />
                </div>

                <div style={{ display: activeTab === 'activities' ? 'block' : 'none' }}>
                    <ActivitiesTab
                        scope="master"
                        units={units}
                        setExtraBreadcrumbs={setExtraBreadcrumbs}
                    />
                </div>

                <div style={{ display: activeTab === 'units' ? 'block' : 'none' }}>
                    <UnitsTab
                        units={units}
                        onUnitsUpdated={loadUnits}
                    />
                </div>
            </div>
        </div>
    );
}
