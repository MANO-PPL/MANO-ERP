import React from 'react';
import { Plus, Star, Trash2 } from 'lucide-react';
import PartySection from './PartySection';

export const buildInitialContactPersons = (initialData) => {
    if (Array.isArray(initialData?.contact_persons) && initialData.contact_persons.length > 0) {
        return initialData.contact_persons.map((cp) => ({
            id: cp.id,
            name: cp.name || '',
            designation: cp.designation || '',
            telephone_no: cp.telephone_no || '',
            mobile: cp.mobile || '',
            email: cp.email || '',
            is_primary: Boolean(cp.is_primary)
        }));
    }
    if (initialData && (initialData.contact_person || initialData.contact_no || initialData.telephone_no || initialData.mobile || initialData.email)) {
        return [{
            name: initialData.contact_person || initialData.name || '',
            designation: initialData.designation || '',
            telephone_no: initialData.contact_no || initialData.telephone_no || '',
            mobile: initialData.mobile || '',
            email: initialData.email || '',
            is_primary: true
        }];
    }
    return [{ name: '', designation: '', telephone_no: '', mobile: '', email: '', is_primary: true }];
};

const CONTACT_FIELDS = [
    { key: 'name', label: 'Contact Name', placeholder: 'Enter contact name', type: 'text' },
    { key: 'designation', label: 'Designation', placeholder: 'Enter designation', type: 'text' },
    { key: 'telephone_no', label: 'Phone Number', placeholder: 'Enter phone number', type: 'text' },
    { key: 'email', label: 'Email Address', placeholder: 'Enter email address', type: 'email' }
];

export default function PartyContactsRepeater({
    contacts = [],
    onChange,
    inputClasses,
    labelClasses = 'block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5',
    primaryLabel = 'Primary POC',
    sectionNumber = '02.',
    subtitle = '',
    singleRow = false,
    showPrimaryToggle = true
}) {
    const updateAt = (idx, field, value) => {
        onChange(contacts.map((c, i) => (i === idx ? { ...c, [field]: value } : c)));
    };

    const setPrimaryAt = (idx) => {
        onChange(contacts.map((c, i) => ({ ...c, is_primary: i === idx })));
    };

    const addRow = () => {
        onChange([
            ...contacts,
            { name: '', designation: '', telephone_no: '', mobile: '', email: '', is_primary: contacts.length === 0 }
        ]);
    };

    const removeAt = (idx) => {
        const next = contacts.filter((_, i) => i !== idx);
        if (next.length > 0 && !next.some((c) => c.is_primary)) {
            next[0] = { ...next[0], is_primary: true };
        }
        onChange(next.length > 0 ? next : [{ name: '', designation: '', telephone_no: '', mobile: '', email: '', is_primary: true }]);
    };

    return (
        <PartySection
            number={sectionNumber}
            title="Contact Persons"
            subtitle={subtitle}
            gridClass={null}
            action={
                <button
                    type="button"
                    onClick={addRow}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold text-blue-600 dark:text-blue-400 bg-blue-50/70 hover:bg-blue-100 dark:bg-blue-500/10 dark:hover:bg-blue-500/20 transition-colors cursor-pointer shrink-0"
                >
                    <Plus size={13} /> Add Contact Person
                </button>
            }
        >
            <div className="space-y-2.5">
                {contacts.map((cp, idx) => {
                    const primaryBtn = showPrimaryToggle ? (
                        <button
                            type="button"
                            onClick={() => setPrimaryAt(idx)}
                            title={cp.is_primary ? primaryLabel : 'Set Primary'}
                            aria-label={cp.is_primary ? primaryLabel : 'Set Primary'}
                            className={`inline-flex items-center gap-1 text-[11px] font-semibold border cursor-pointer transition-colors ${
                                singleRow ? 'h-[38px] px-2.5 rounded-lg' : 'px-2.5 py-0.5 rounded-full gap-1.5'
                            } ${
                                cp.is_primary
                                    ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-500/20'
                                    : `text-gray-500 border-gray-200 dark:border-white/10 hover:text-amber-600${
                                          singleRow ? ' bg-white dark:bg-white/5' : ''
                                      }`
                            }`}
                        >
                            <Star size={singleRow ? 12 : 11} className={cp.is_primary ? 'fill-current' : ''} />
                            {(!singleRow || cp.is_primary) && (
                                <span>{singleRow ? 'Primary' : cp.is_primary ? primaryLabel : 'Set Primary'}</span>
                            )}
                        </button>
                    ) : null;

                    const removeBtn = contacts.length > 1 && (
                        <button
                            type="button"
                            onClick={() => removeAt(idx)}
                            className={
                                singleRow
                                    ? 'h-[38px] px-2 rounded-lg border border-gray-200 dark:border-white/10 text-gray-400 hover:text-rose-500 hover:border-rose-200 dark:hover:border-rose-500/30 cursor-pointer transition-colors'
                                    : 'p-1 rounded text-gray-400 hover:text-rose-500 cursor-pointer'
                            }
                            title="Remove contact person"
                        >
                            <Trash2 size={13} />
                        </button>
                    );

                    const fieldsGrid = (
                        <div
                            className={`grid grid-cols-1 sm:grid-cols-2 ${
                                singleRow ? 'lg:grid-cols-4 gap-3 flex-1 min-w-0' : 'gap-3.5'
                            }`}
                        >
                            {CONTACT_FIELDS.map(({ key, label, placeholder, type }) => (
                                <div key={key}>
                                    <label className={labelClasses}>{label}</label>
                                    <input
                                        type={type}
                                        placeholder={placeholder}
                                        value={cp[key] || ''}
                                        onChange={(e) => updateAt(idx, key, e.target.value)}
                                        className={inputClasses}
                                    />
                                </div>
                            ))}
                        </div>
                    );

                    return singleRow ? (
                        <div
                            key={idx}
                            className={`flex flex-col lg:flex-row lg:items-end gap-3 ${
                                idx > 0 ? 'pt-3 border-t border-gray-100 dark:border-white/5' : ''
                            }`}
                        >
                            {fieldsGrid}
                            {(primaryBtn || removeBtn) && (
                                <div className="flex items-center gap-1.5 shrink-0">
                                    {primaryBtn}
                                    {removeBtn}
                                </div>
                            )}
                        </div>
                    ) : (
                        <div
                            key={idx}
                            className="p-3.5 rounded-xl border border-gray-200 dark:border-white/10 bg-gray-50/60 dark:bg-white/[0.02] space-y-3"
                        >
                            {(primaryBtn || removeBtn) && (
                                <div className="flex items-center justify-between">
                                    {primaryBtn || <span />}
                                    {removeBtn}
                                </div>
                            )}
                            {fieldsGrid}
                        </div>
                    );
                })}
            </div>
        </PartySection>
    );
}
