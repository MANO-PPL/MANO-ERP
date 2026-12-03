import React from 'react';
import {
    Building2,
    Zap,
    Droplets,
    Flame,
    Paintbrush,
    LayoutGrid,
    Wrench,
    Trees,
    Briefcase,
    Tag,
    AlertTriangle,
    Receipt,
    Layers
} from 'lucide-react';
import { CATALOG_CATEGORY_OPTIONS, formatCategoryLabel } from './resourcesFormat';

export const CATEGORY_ICON_MAP = {
    civil_works: Building2,
    electrification: Zap,
    plumbing: Droplets,
    fire_fighting: Flame,
    civil_finishes: Paintbrush,
    facade_lobby: LayoutGrid,
    equipments: Wrench,
    landscape: Trees,
    consultancy: Briefcase,
    misc: Tag,
    contingency: AlertTriangle,
    indirect_cost: Receipt,
};

export function getCategoryIcon(category) {
    return CATEGORY_ICON_MAP[category] || Layers;
}

export default function CategoryBadge({ category, categories = CATALOG_CATEGORY_OPTIONS, emptyLabel = 'Uncategorized' }) {
    if (!category) {
        return <span className="text-gray-400 italic text-[11px]">{emptyLabel}</span>;
    }

    const Icon = getCategoryIcon(category);
    const label = formatCategoryLabel(category, categories);

    return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300 whitespace-nowrap">
            <Icon size={12} className="shrink-0" />
            <span>{label}</span>
        </span>
    );
}
