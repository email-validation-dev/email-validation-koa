import { type EmailRefusal, type EmailRuleOptions, type EmailValidationOutcome, type Status } from './core.ts';
/** The body property the middleware reads by default. */
export declare const DEFAULT_FIELD = "email";
/** The key of `ctx.state` that gets the outcome unless `stateKey` says otherwise. */
export declare const DEFAULT_STATE_KEY = "emailValidation";
/** The HTTP status of a refusal by status (`invalid` by default) or of a value that is not an address. */
export declare const REFUSED_STATUS = 422;
/** The HTTP status of a refusal because no check could be made (only with `failOpen: false`). */
export declare const UNAVAILABLE_STATUS = 503;
/** The methods `emailValidation()` checks on a router unless `methods` says otherwise: those that carry a body. */
export declare const DEFAULT_METHODS: readonly string[];
/** The part of Koa's context the middleware reads and sets (Koa passes its whole context). */
export interface KoaContextLike {
    /** Koa's request: `body` is what a body parser (@koa/bodyparser, koa-body) put there; undefined without one. */
    readonly request?: {
        readonly body?: unknown;
        /** The Content-Length as a number, when the request has one. */
        readonly length?: number | undefined;
        get?(field: string): string;
    };
    /** The parsed query string. */
    readonly query?: unknown;
    /** The request's method. */
    readonly method?: string;
    /** Koa's per-request state: the outcome goes to `state[stateKey]`. */
    readonly state?: object;
    status?: number;
    body?: unknown;
    /** False when your code answers the raw response itself. */
    respond?: boolean;
    readonly headerSent?: boolean;
    set?(field: string, value: string): void;
}
/** Koa's `next`. */
export type KoaNext = () => Promise<unknown>;
/** The JSON body of a refusal. `did_you_mean` is an address, so personal data: do not log refusals whole. */
export interface EmailRefusalBody {
    readonly error: {
        /**
         * `email_<status>`, `email_refused` (a `valid` address refused only for its action), `email_unavailable` (a check
         * that could not be made, with `failOpen: false`) or `email_not_an_address`.
         */
        readonly code: string;
        /** One of `MESSAGES` (or yours): never the address, the key or our API's own error text. */
        readonly message: string;
        /** The field that was read, or null when `getEmail` picked the value. */
        readonly field: string | null;
        /** Our status, or null when there is no result or the code is `email_refused`. */
        readonly status: Status | null;
        /** Our reason (e.g. `no_mailbox`), or null; null too when the code is `email_refused`. */
        readonly reason: string | null;
        /** The API's suggested correction of a likely typo, or null. */
        readonly did_you_mean: string | null;
        /** Our API's request id, or null. */
        readonly request_id: string | null;
    };
}
/** The options of `emailCheck()`. */
export interface EmailCheckOptions<Ctx extends KoaContextLike = KoaContextLike> extends EmailRuleOptions {
    /** The field that holds the address. Default `'email'`. */
    field?: string;
    /** Where that field is: the parsed body (`'body'`, default) or the query string (`'query'`). */
    from?: 'body' | 'query';
    /**
     * Reads the address yourself instead (replaces `field` and `from`). It may be async (a lookup): what it returns is
     * awaited. One that throws or rejects counts as no address (one warning line with the error's name only).
     */
    getEmail?: (ctx: Ctx) => unknown;
    /**
     * A value that is there but is not an address (not a string, as an array from `email[]=…` or a form field sent twice;
     * over 254 characters; not shaped `x@y`): `'refuse'` (default) answers 422 `email_not_an_address`, `'next'` lets the
     * request go on. Never sent either way (no credit).
     */
    malformed?: 'refuse' | 'next';
    /** The key of `ctx.state` that gets the outcome. Default `'emailValidation'`. */
    stateKey?: string;
    /** The HTTP status of a refusal, 400 to 499. Default 422. A check that could not be made (fail closed) is 503. */
    statusCode?: number;
    /**
     * Answers a refusal yourself: set `ctx.body` (and `ctx.status`, which the middleware has set to 422, or 503 for
     * `email_unavailable`), `ctx.redirect()`, or throw (`ctx.throw()`; Koa's error handling takes it). It may be async.
     * One that leaves the body empty gets the JSON refusal: a refused address never reaches your handler, as `next()` is
     * never called.
     */
    onRefuse?: (ctx: Ctx, refusal: EmailRefusal, outcome: EmailValidationOutcome) => unknown;
}
/** The middleware: Koa's `async (ctx, next)`, with `check()` to check an address yourself. */
export interface EmailCheckMiddleware<Ctx extends KoaContextLike = KoaContextLike> {
    (ctx: Ctx, next: KoaNext): Promise<void>;
    /** Checks an address with the middleware's settings and the package's memo and pause; never rejects. */
    check(value: unknown): Promise<EmailValidationOutcome>;
}
/** The part of a @koa/router router `emailValidation()` uses. */
export interface KoaRouterLike {
    use(...args: any[]): unknown;
    readonly stack?: readonly {
        readonly path?: unknown;
        readonly methods?: readonly string[];
        match?(path: string): boolean;
    }[];
    readonly opts?: {
        readonly prefix?: unknown;
    };
}
/** The options of `emailValidation()`: the middleware's, and which of the router's requests it checks. */
export interface EmailValidationOptions<Ctx extends KoaContextLike = KoaContextLike> extends EmailCheckOptions<Ctx> {
    /** The router paths to check (as in `router.use(paths, …)`, under the router's prefix). Default: every route. */
    paths?: string | readonly string[];
    /** The methods to check. Default `['POST', 'PUT', 'PATCH']`; other requests go on unchecked. */
    methods?: readonly string[];
}
/** The JSON refusal: our error shape. */
export declare function refusalBody(refusal: EmailRefusal, field: string | null): EmailRefusalBody;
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
export declare function emailCheck<Ctx extends KoaContextLike = KoaContextLike>(options?: EmailCheckOptions<Ctx>): EmailCheckMiddleware<Ctx>;
/**
 * Adds `emailCheck(options)` to a @koa/router router, for the requests of `methods` (POST, PUT and PATCH by default)
 * to `paths` (every route of the router by default), and returns the router.
 *
 * @koa/router runs a router's middleware before a route only for the routes added after it, so call this before the
 * routes it checks (it throws a TypeError when such a route is already there), and parse the body before the router
 * (`app.use(bodyParser())`, or `router.use(bodyParser())` before this): a body parser on the route itself runs after
 * the check, which then finds no address.
 */
export declare function emailValidation<R extends KoaRouterLike, Ctx extends KoaContextLike = KoaContextLike>(router: R, options?: EmailValidationOptions<Ctx>): R;
