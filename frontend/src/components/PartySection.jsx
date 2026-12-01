import React from 'react';

/**
 * Shared numbered section with uppercase heading, bottom border, and optional responsive grid wrapper
 * used across party detail and add/edit pages.
 */
export default function PartySection({
    number,
    title,
    subtitle,
    action,
    gridClass = 'md:grid-cols-2',
    compact = false,
    children
}) {
    return (
        <section className={compact ? 'space-y-2' : 'space-y-3.5'}>
            <div
                className={`flex items-center justify-between gap-2 ${
                    compact ? 'pb-1.5' : 'pb-2'
                } border-b border-gray-200 dark:border-white/10`}
            >
                <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-400 shrink-0">
                        {number}
                    </span>
                    <div className="min-w-0">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-gray-800 dark:text-gray-200">
                            {title}
                        </h3>
                        {subtitle && (
                            <p className="text-[11px] text-gray-500 dark:text-gray-400">{subtitle}</p>
                        )}
                    </div>
                </div>
                {action}
            </div>
            {gridClass ? (
                <div className={`grid grid-cols-1 ${gridClass} gap-x-6 ${compact ? 'gap-y-2' : 'gap-y-3.5'}`}>
                    {children}
                </div>
            ) : (
                children
            )}
        </section>
    );
}
