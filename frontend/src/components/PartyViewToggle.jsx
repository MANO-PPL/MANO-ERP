import React from 'react';
import { useNavigate } from 'react-router-dom';

/**
 * Shared segmented toggle switch for switching across Clients, Vendors, and Interactions.
 */
export default function PartyViewToggle({
    activeTab,
    onSelectMode,
    canReadClients = true,
    canReadVendors = true
}) {
    const navigate = useNavigate();

    const tabs = [
        { key: 'client', label: 'Clients', disabled: !canReadClients },
        { key: 'vendor', label: 'Vendors', disabled: !canReadVendors },
        { key: 'interactions', label: 'Interactions', disabled: !canReadClients && !canReadVendors }
    ];

    const handleClick = (key) => {
        if (key === activeTab) return;
        if (key === 'interactions') {
            navigate('/interactions');
            return;
        }
        if (onSelectMode) {
            onSelectMode(key);
        } else {
            navigate(`/vendor-client-list?tab=${key}`);
        }
    };

    return (
        <div className="inline-flex items-center bg-gray-100 dark:bg-white/5 p-0.5 rounded-lg border border-gray-200 dark:border-white/10 text-xs font-semibold shrink-0">
            {tabs.map((tab) => {
                const isActive = activeTab === tab.key;
                return (
                    <button
                        key={tab.key}
                        type="button"
                        onClick={() => handleClick(tab.key)}
                        disabled={tab.disabled}
                        className={`px-2.5 py-1 rounded-md transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                            isActive
                                ? 'bg-white dark:bg-[#161b22] text-blue-600 dark:text-blue-400 shadow-xs font-bold'
                                : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
                        }`}
                    >
                        {tab.label}
                    </button>
                );
            })}
        </div>
    );
}
