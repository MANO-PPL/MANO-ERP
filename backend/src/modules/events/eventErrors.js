/**
 * Stable error codes defined by Module 3: Event Kernel Spec.
 */
export const EventErrorCodes = {
    EVT_NOT_FOUND: 'EVT_NOT_FOUND',
    EVT_INVALID_STATUS: 'EVT_INVALID_STATUS',
    EVT_INVALID_DATA: 'EVT_INVALID_DATA',
    EVT_LINE_TYPE_NOT_ALLOWED: 'EVT_LINE_TYPE_NOT_ALLOWED',
    EVT_FIELD_REQUIRED: 'EVT_FIELD_REQUIRED',
    EVT_FIELD_FORBIDDEN: 'EVT_FIELD_FORBIDDEN',
    EVT_KIND_MISMATCH: 'EVT_KIND_MISMATCH',
    EVT_SCOPE_MISMATCH: 'EVT_SCOPE_MISMATCH',
    EVT_PARTY_NOT_ALLOWED: 'EVT_PARTY_NOT_ALLOWED',
    EVT_ARCHIVED_REF: 'EVT_ARCHIVED_REF',
    EVT_REF_INVALID: 'EVT_REF_INVALID',
    EVT_UNIT_INCOMPATIBLE: 'EVT_UNIT_INCOMPATIBLE',
    EVT_NOT_ZERO_SUM: 'EVT_NOT_ZERO_SUM',
    EVT_SOURCE_NOT_SUPPLIER: 'EVT_SOURCE_NOT_SUPPLIER',
    EVT_SOURCE_IS_SUPPLIER: 'EVT_SOURCE_IS_SUPPLIER',
    EVT_INSUFFICIENT_STOCK: 'EVT_INSUFFICIENT_STOCK',
    EVT_OVER_DELIVERY: 'EVT_OVER_DELIVERY',
    EVT_NOT_REVERSIBLE: 'EVT_NOT_REVERSIBLE',
    EVT_ALREADY_REVERSED: 'EVT_ALREADY_REVERSED',
    EVT_HAS_DEPENDENTS: 'EVT_HAS_DEPENDENTS',
    EVT_DATE_IN_FUTURE: 'EVT_DATE_IN_FUTURE',
    EVT_TOO_MANY_LINES: 'EVT_TOO_MANY_LINES',
    EVT_CONCURRENT_EDIT: 'EVT_CONCURRENT_EDIT',
    EVT_CONFIG_IN_USE: 'EVT_CONFIG_IN_USE',
};

export function mapEventErrorCodeToHttpStatus(code) {
    switch (code) {
        case EventErrorCodes.EVT_NOT_FOUND:
            return 404;
        case EventErrorCodes.EVT_INVALID_STATUS:
        case EventErrorCodes.EVT_ARCHIVED_REF:
        case EventErrorCodes.EVT_INSUFFICIENT_STOCK:
        case EventErrorCodes.EVT_OVER_DELIVERY:
        case EventErrorCodes.EVT_NOT_REVERSIBLE:
        case EventErrorCodes.EVT_ALREADY_REVERSED:
        case EventErrorCodes.EVT_HAS_DEPENDENTS:
        case EventErrorCodes.EVT_CONCURRENT_EDIT:
        case EventErrorCodes.EVT_CONFIG_IN_USE:
            return 409;
        default:
            return 400;
    }
}

export class EventError extends Error {
    constructor(code, message, details = {}) {
        super(message || code);
        this.name = 'EventError';
        this.code = code;
        this.details = details;
        this.statusCode = mapEventErrorCodeToHttpStatus(code);
        this.isOperational = true;
    }
}
