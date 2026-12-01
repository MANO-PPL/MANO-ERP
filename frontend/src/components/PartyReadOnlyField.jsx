import React from 'react';
import { Copy, Check, ExternalLink } from 'lucide-react';

/**
 * Read-only label/value cell for party detail views with optional copy button,
 * tel/mailto/website link rendering, monospace formatting (e.g. GST), and "Not specified" fallback.
 */
export default function PartyReadOnlyField({
    label,
    value,
    href,
    external = false,
    mono = false,
    copied = false,
    onCopy
}) {
    return (
        <div>
            <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                    {label}
                </span>
                {onCopy && value && (
                    <button
                        type="button"
                        onClick={onCopy}
                        className="text-gray-400 hover:text-blue-600 cursor-pointer"
                        title={`Copy ${label}`}
                    >
                        {copied ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
                    </button>
                )}
            </div>
            {href && value ? (
                <a
                    href={href}
                    target={external ? '_blank' : undefined}
                    rel={external ? 'noopener noreferrer' : undefined}
                    className="inline-flex items-center gap-1 text-sm font-semibold text-blue-600 dark:text-blue-400 hover:underline break-all mt-0.5"
                >
                    <span>{value}</span>
                    {external && <ExternalLink size={12} className="shrink-0" />}
                </a>
            ) : (
                <p
                    className={`text-sm mt-0.5 ${
                        value
                            ? `${mono ? 'font-mono font-bold' : 'font-semibold'} text-gray-900 dark:text-gray-100 whitespace-pre-wrap break-words`
                            : 'text-gray-400 italic font-normal'
                    }`}
                >
                    {value || 'Not specified'}
                </p>
            )}
        </div>
    );
}
