// email-validation.org for Koa: "this address can receive mail" as a Koa middleware, and as a helper that adds it to
// a @koa/router router for the routes that take a new address.
//
//   import Koa from 'koa'
//   import Router from '@koa/router'
//   import { bodyParser } from '@koa/bodyparser'
//   import { emailCheck, emailValidation } from '@email-validation/koa'
//
//   const app = new Koa()
//   app.use(bodyParser())                                     // the body parser first: the middleware reads its result
//   const router = new Router()
//   router.post('/signup', emailCheck(), async (ctx) => { … }) // on one route
//
//   // or on a router: every POST, PUT and PATCH of the paths given (added before those routes)
//   emailValidation(router, { paths: ['/signup', '/account/email'] })
//
// The middleware reads the address from the parsed body (`ctx.request.body.email` by default: JSON, form and multipart
// bodies alike, as @koa/bodyparser and koa-body leave them), sends one `POST /v1/validate` per address and, when the
// status is one you stop (only `invalid` by default), answers 422 with a JSON refusal (or your `onRefuse`) without
// calling `next()`, so your handler never runs. A check that cannot be made lets the request go on (fail open). The
// outcome is on `ctx.state.emailValidation`. Koa itself is never imported: the middleware works with the Koa you have.
import { addressOf, Checker, configure, isMissing, optionsObject, refusalFor, typeError, } from './core.js';
/** The body property the middleware reads by default. */
export const DEFAULT_FIELD = 'email';
/** The key of `ctx.state` that gets the outcome unless `stateKey` says otherwise. */
export const DEFAULT_STATE_KEY = 'emailValidation';
/** The HTTP status of a refusal by status (`invalid` by default) or of a value that is not an address. */
export const REFUSED_STATUS = 422;
/** The HTTP status of a refusal because no check could be made (only with `failOpen: false`). */
export const UNAVAILABLE_STATUS = 503;
/** The methods `emailValidation()` checks on a router unless `methods` says otherwise: those that carry a body. */
export const DEFAULT_METHODS = Object.freeze(['POST', 'PUT', 'PATCH']);
/** The JSON refusal: our error shape. */
export function refusalBody(refusal, field) {
    return {
        error: {
            code: refusal.code,
            message: refusal.message,
            field,
            status: refusal.status,
            reason: refusal.reason,
            did_you_mean: refusal.didYouMean,
            request_id: refusal.requestId,
        },
    };
}
/**
 * A Koa middleware that checks the address of a request: `router.post('/signup', emailCheck(options), handler)`, or
 * `app.use(emailCheck(options))` after your body parser.
 *
 * - Reads `ctx.request.body[field]` (`email` by default; `from: 'query'` for `ctx.query`, or `getEmail`, which may be
 *   async). No value passes with nothing sent (your own validation decides it). A value that is there but is not an
 *   address (an array, a form field sent twice, not shaped `x@y`) is refused with 422 `email_not_an_address`, nothing
 *   sent, unless `malformed: 'next'`.
 * - One check per address: every middleware of the package shares the answers of the last ten minutes (500 addresses
 *   at most) and the checks in flight. Make the middleware once (module load), not per request.
 * - Refuses the statuses in `stopStatuses` (only `invalid` by default) and, with `stopOnRemove: true`, every result
 *   whose action is `remove`, such as a known spam trap: 422 with `EmailRefusalBody`, or what `onRefuse`
 *   answers; `next()` is not called, so your handler does not run.
 * - Fails open: a check that cannot be made (our API slow, down, out of credits, rate limited, a wrong key) lets the
 *   request go on; with `failOpen: false` it is refused with 503 `email_unavailable`.
 * - `ctx.state[stateKey]` (`ctx.state.emailValidation`) holds the outcome: `{ checked, stopped, result, notChecked }`.
 */
export function emailCheck(options) {
    return makeMiddleware(optionsObject(options, 'emailCheck'), 'emailCheck');
}
/**
 * Adds `emailCheck(options)` to a @koa/router router, for the requests of `methods` (POST, PUT and PATCH by default)
 * to `paths` (every route of the router by default), and returns the router.
 *
 * @koa/router runs a router's middleware before a route only for the routes added after it, so call this before the
 * routes it checks (it throws a TypeError when such a route is already there), and parse the body before the router
 * (`app.use(bodyParser())`, or `router.use(bodyParser())` before this): a body parser on the route itself runs after
 * the check, which then finds no address.
 */
export function emailValidation(router, options) {
    const where = 'emailValidation';
    if (router === null ||
        (typeof router !== 'object' && typeof router !== 'function') ||
        typeof router.use !== 'function') {
        typeError(where, 'give it a @koa/router router: emailValidation(router, options)');
    }
    const o = optionsObject(options, where);
    // own properties only: an inherited `paths` or `methods` (a polluted Object.prototype) never narrows the check
    const givenPaths = Object.hasOwn(o, 'paths') ? o.paths : undefined;
    const givenMethods = Object.hasOwn(o, 'methods') ? o.methods : undefined;
    const rest = Object.fromEntries(Object.entries(o).filter(([key]) => key !== 'paths' && key !== 'methods'));
    let paths = null;
    if (givenPaths !== undefined) {
        const list = typeof givenPaths === 'string' ? [givenPaths] : givenPaths;
        if (!Array.isArray(list) || list.length === 0 || !list.every((p) => typeof p === 'string' && p !== '')) {
            typeError(where, 'paths must be a non-empty string or a non-empty array of them');
        }
        paths = [...list];
    }
    let methods = DEFAULT_METHODS;
    if (givenMethods !== undefined) {
        if (!Array.isArray(givenMethods) ||
            givenMethods.length === 0 ||
            !givenMethods.every((m) => typeof m === 'string' && /^[A-Za-z]+$/.test(m))) {
            typeError(where, 'methods must be a non-empty array of HTTP methods');
        }
        methods = Object.freeze(givenMethods.map((m) => m.toUpperCase()));
    }
    const checked = new Set(methods);
    const routed = routesAlreadyThere(router, paths, checked);
    if (routed !== null) {
        typeError(where, `add it before the routes it checks: ${routed} is already on the router and would run unchecked`);
    }
    const check = makeMiddleware(rest, where);
    const middleware = (ctx, next) => checked.has(String(ctx?.method ?? '').toUpperCase()) ? check(ctx, next) : next();
    if (paths === null)
        router.use(middleware);
    else
        router.use(paths, middleware);
    return router;
}
/**
 * The path of a route already on the router that the helper would cover (one of `methods`, on a path it checks, or
 * below one), or null. @koa/router's own `layer.match()` decides where the router has one (parameters, a RegExp route,
 * its case-insensitive matching); a path string compare covers the rest.
 */
function routesAlreadyThere(router, paths, methods) {
    const stack = Array.isArray(router.stack) ? router.stack : [];
    const prefix = typeof router.opts?.prefix === 'string' ? router.opts.prefix : '';
    const trim = (p) => (p.length > 1 ? p.replace(/\/+$/, '') : p);
    const wanted = paths === null ? null : paths.map((p) => trim(prefix + p));
    for (const layer of stack) {
        if (!Array.isArray(layer?.methods) || !layer.methods.some((m) => methods.has(String(m).toUpperCase())))
            continue;
        const routePath = layer.path;
        const name = typeof routePath === 'string' ? routePath : String(routePath);
        if (wanted === null)
            return name;
        for (const w of wanted) {
            if (typeof layer.match === 'function') {
                try {
                    if (layer.match(w) === true)
                        return name;
                }
                catch {
                    // a layer whose match throws is judged by its path below
                }
            }
            if (typeof routePath === 'string') {
                const route = trim(routePath).toLowerCase();
                const path = w.toLowerCase();
                if (route === path || (path !== '/' && route.startsWith(`${path}/`)))
                    return name;
            }
        }
    }
    return null;
}
function makeMiddleware(o, where) {
    const has = (key) => Object.hasOwn(o, key) && o[key] !== undefined;
    let field = DEFAULT_FIELD;
    let from = 'body';
    let getEmail = null;
    if (has('getEmail')) {
        if (typeof o.getEmail !== 'function')
            typeError(where, 'getEmail must be a function');
        if (has('field') || has('from'))
            typeError(where, 'give field (and from) or getEmail, not both');
        getEmail = o.getEmail;
        field = null;
    }
    else {
        if (has('field')) {
            if (typeof o.field !== 'string' || o.field.trim() === '')
                typeError(where, 'field must be a non-empty string');
            field = o.field;
        }
        if (has('from')) {
            if (o.from !== 'body' && o.from !== 'query')
                typeError(where, "from must be 'body' or 'query'");
            from = o.from;
        }
    }
    const malformed = has('malformed') ? o.malformed : 'refuse';
    if (malformed !== 'refuse' && malformed !== 'next')
        typeError(where, "malformed must be 'refuse' or 'next'");
    const stateKey = has('stateKey') ? o.stateKey : DEFAULT_STATE_KEY;
    if (typeof stateKey !== 'string' || stateKey === '')
        typeError(where, 'stateKey must be a non-empty string');
    const statusCode = has('statusCode') ? o.statusCode : REFUSED_STATUS;
    if (typeof statusCode !== 'number' || !Number.isInteger(statusCode) || statusCode < 400 || statusCode > 499) {
        typeError(where, 'statusCode must be 400 to 499');
    }
    let onRefuse = null;
    if (has('onRefuse')) {
        if (typeof o.onRefuse !== 'function')
            typeError(where, 'onRefuse must be a function');
        onRefuse = o.onRefuse;
    }
    const checker = new Checker(configure(o, where));
    const cfg = checker.config;
    let warnedUnparsed = false;
    /** The address as the options say; a getEmail that throws or rejects counts as none. */
    const read = async (ctx) => {
        if (getEmail !== null) {
            try {
                // awaited: getEmail may be async (a lookup); its rejection is handled here like a throw
                return await getEmail(ctx);
            }
            catch (err) {
                // only the error's name: its message may quote the request
                checker.warn(`email-validation: getEmail threw ${err instanceof Error ? err.name : typeof err}; no address was read.`);
                return undefined;
            }
        }
        if (from === 'query')
            return fieldOf(ctx?.query, field);
        const body = ctx?.request?.body;
        if (body === undefined && !warnedUnparsed && hasBody(ctx)) {
            // once per middleware: a body that no parser read means no address is ever checked here
            warnedUnparsed = true;
            checker.warn('email-validation: the request body was not parsed, so no address was read; put a body parser ' +
                '(@koa/bodyparser, koa-body) before this middleware, parsing this method too.');
        }
        return fieldOf(body, field);
    };
    const statusOf = (refusal) => refusal.code === 'email_unavailable' ? UNAVAILABLE_STATUS : statusCode;
    const refuse = async (ctx, refusal, outcome) => {
        ctx.status = statusOf(refusal);
        if (typeof ctx.set === 'function')
            ctx.set('Cache-Control', 'no-store');
        if (onRefuse) {
            const before = ctx.body;
            // a throw is your code's error: Koa's error handling takes it, and next() is still never called
            await onRefuse(ctx, refusal, outcome);
            if (ctx.respond === false || ctx.headerSent === true)
                return;
            // (Koa keeps a null body set after ctx.type = 'json' as the string 'null': empty too)
            const body = ctx.body;
            if (body !== before && body !== undefined && body !== null && body !== 'null')
                return;
            ctx.status = statusOf(refusal);
        }
        ctx.body = refusalBody(refusal, field);
    };
    const middleware = async (ctx, next) => {
        const value = await read(ctx);
        let outcome;
        let refusal;
        // There but not an address: an app that turns an array back into a string (a template literal, many database
        // drivers) would store an address that was never checked, so it is refused by default. Nothing is sent.
        if (malformed === 'refuse' && !isMissing(value) && addressOf(value) === null) {
            outcome = NOT_AN_ADDRESS;
            refusal = Object.freeze({
                code: 'email_not_an_address',
                message: cfg.messages.not_an_address,
                status: null,
                reason: null,
                didYouMean: null,
                requestId: null,
            });
        }
        else {
            outcome = await checker.outcome(value);
            refusal = refusalFor(cfg, outcome);
        }
        const state = ctx?.state;
        if (state !== null && typeof state === 'object')
            state[stateKey] = outcome;
        if (refusal === null) {
            await next();
            return;
        }
        await refuse(ctx, refusal, outcome);
    };
    const check = (value) => checker.outcome(value);
    return Object.freeze(Object.assign(middleware, { check }));
}
/** The outcome of a value refused by `malformed: 'refuse'`: not sent, refused. */
const NOT_AN_ADDRESS = Object.freeze({
    checked: false,
    stopped: true,
    result: null,
    notChecked: Object.freeze({
        why: 'not_an_address',
        code: null,
        httpStatus: null,
        requestId: null,
        retryAfterSeconds: null,
    }),
});
/** The value of a field: an own property of an object (never an inherited one, never of an array). */
function fieldOf(source, field) {
    if (source === null || typeof source !== 'object' || Array.isArray(source))
        return undefined;
    return Object.hasOwn(source, field) ? source[field] : undefined;
}
/** True when the request says it has a body (a Content-Length above 0, or Transfer-Encoding). */
function hasBody(ctx) {
    const request = ctx?.request;
    if (request === undefined || request === null)
        return false;
    if (typeof request.length === 'number' && request.length > 0)
        return true;
    try {
        return typeof request.get === 'function' && request.get('Transfer-Encoding') !== '';
    }
    catch {
        return false;
    }
}
