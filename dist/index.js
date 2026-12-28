// email-validation.org for Koa: a middleware (`emailCheck()`) that checks the request's address before your handler
// runs, and a helper (`emailValidation()`) that adds it to a @koa/router router.
export { DEFAULT_STOP_STATUSES, EU_BASE_URL, MEMO_ENTRIES, MEMO_TTL_S, MESSAGES, STATUSES, STOP_PAUSE_S, US_BASE_URL, USER_AGENT, } from './core.js';
export { DEFAULT_FIELD, DEFAULT_METHODS, DEFAULT_STATE_KEY, emailCheck, emailValidation, REFUSED_STATUS, refusalBody, UNAVAILABLE_STATUS, } from './koa.js';
export { VERSION } from './version.js';
