# email-validation.org for Koa

Checks that the email address of a [Koa](https://koajs.com/) request can receive mail, with the
[email-validation.org](https://email-validation.org/) API: a **middleware** that answers the request itself when the
address is refused, and a **helper** that adds it to a [@koa/router](https://github.com/koajs/router) router.

```js
import Koa from 'koa';
import Router from '@koa/router';
import { bodyParser } from '@koa/bodyparser';
import { emailCheck } from '@email-validation/koa';

const app = new Koa();
app.use(bodyParser());
const router = new Router();
router.post('/signup', emailCheck({ stopOnRemove: true }), async (ctx) => {
  ctx.body = await createAccount(ctx.request.body);
});
app.use(router.routes());
```

- **Blocks only a definite `invalid` by default** (`stopStatuses` to refuse more, `[]` to refuse nothing;
  `stopOnRemove: true` also refuses known spam traps and complainers).
- **Fails open:** if our API is slow, down, out of credits or rate limited, or the key is wrong, the request goes on
  and one warning line (codes and request ids only) is logged. `failOpen: false` answers 503 instead.
- **One request per address:** every middleware of the package shares the answers of the last ten minutes (500
  addresses at most) and the checks in flight, so an app-wide middleware and a route's send one request for an
  address, and nothing is ever retried. Answers are kept per account (API key and host) and API `timeout`; a key
  function that returns a key per tenant never serves one tenant's answer to another.
- **Refuses what is not an address:** a value that is there but is not one (an array from `email[]=…` or
  `{"email":["…"]}`, a form field sent twice) is refused with 422 `email_not_an_address`, nothing sent
  (`malformed: 'next'` lets it go on).
- **The outcome on `ctx.state.emailValidation`** for your handler: `{ checked, stopped, result, notChecked }`.

ESM with TypeScript types. The only dependency is our JavaScript SDK (`@email-validation/sdk`, one attempt per check,
the key only to our two hosts, redirects never followed); `koa` (2.16.4 or later, or 3.3.1 or later) is a peer. Koa itself is never
imported. Node.js 24 (the SDK's `engines`).



**Have a Koa 2 older than 2.16.4, or a Koa 3 older than 3.3.1? Update it: `npm install koa@3` (or, to stay on 2,
`koa@2`).** Older versions have [published weaknesses](https://github.com/koajs/koa/security/advisories) of critical
(Koa 2) and high severity, in Koa itself and not in this package.

## Install

1. Create an API key in the dashboard (**API keys**; the default permission **Validate addresses** is enough; a daily
   credit cap is wise). Put it in your server's environment as `EV_API_KEY`.
2. Install it (npm takes our SDK, its one dependency, from npm):

   ```bash
   npm install @email-validation/koa
   ```

## The middleware

`emailCheck(options)` returns Koa's `async (ctx, next)` middleware, with `check(value)` to check an address yourself.
Make it once (module load), not per request.

- **Where it goes:** on the routes that take a new address (sign-up, change of address), after your body parser:
  `router.post('/signup', emailCheck(), handler)`, or `app.use(emailCheck())` after `app.use(bodyParser())` when
  every request of the app may carry one. Put it after your authentication middleware, so a request it refuses costs
  nothing.
- **What it reads:** `ctx.request.body.email` (what @koa/bodyparser or koa-body leave there: JSON, form and multipart
  fields alike); `field`, `from: 'query'` (`ctx.query`) or your own `getEmail(ctx)` read it elsewhere. `getEmail` may
  be async (a lookup): what it returns is awaited. One that throws or rejects counts as no address, and one warning
  line names the error (its name only, never its message). A body no parser read (Content-Length or Transfer-Encoding
  but no `ctx.request.body`) gives one warning line per middleware: put the body parser before it, and let it parse
  that method (@koa/bodyparser's `parsedMethods` is POST, PUT and PATCH unless you add others, such as DELETE).
- **Nothing to check:** a missing value (none, `null`, a blank string) goes on with nothing sent (your own validation
  decides it). A value that is there but is not an address (not a string: an array, a number, an object; over 254
  characters; not shaped `x@y`) is refused with `statusCode` (422) `email_not_an_address` and nothing sent, because an
  app that turns an array back into a string (a template literal, many database drivers) would otherwise store an
  address that was never checked.
- **A refusal:** `next()` is not called, so your handler does not run. The answer is `statusCode` (422 by default; 503
  for a check that could not be made with `failOpen: false`), `Cache-Control: no-store` and our error shape:

  ```json
  { "error": { "code": "email_invalid", "message": "This address cannot receive email. Please check it for typos.",
    "field": "email", "status": "invalid", "reason": "no_mailbox", "did_you_mean": null, "request_id": "req_…" } }
  ```

- **Your own answer:** `onRefuse(ctx, refusal, outcome)` (may be async) answers instead: set `ctx.body` (the middleware
  has set `ctx.status` to 422, or 503; set another if you like), call `ctx.redirect()`, or throw (`ctx.throw(400,
  refusal.message)`: Koa's error handling takes it). One that leaves the body empty (undefined, null, or the string
  `'null'` Koa keeps for a null body after `ctx.type = 'json'`) gets the JSON refusal: a refused address never reaches
  your handler. In TypeScript, annotate its `ctx` with Koa's `Context` for Koa's own methods:
  `onRefuse: (ctx: Context, refusal) => ctx.throw(400, refusal.message)`.
- **Otherwise** `ctx.state.emailValidation` (`stateKey` to rename it) holds the outcome, also on a refusal:
  `{ checked, stopped, result, notChecked }` (`result` is our API's result; `notChecked.why` says why there is none:
  `missing`, `not_an_address`, `no_api_key`, `timeout`, `network_error`, `rate_limited`, `paused`, `api_error`, …).
  Your error handler and your handler's own errors are never caught by the middleware.

## The router helper

`emailValidation(router, options)` adds the middleware to a @koa/router router for its `POST`, `PUT` and `PATCH`
requests (`methods` to change them) to `paths` (every route of the router by default), and returns the router:

```js
const account = new Router({ prefix: '/account' });
emailValidation(account, { paths: ['/signup', '/email'], stopOnRemove: true }); // before the routes it checks
account.post('/signup', signup);
account.patch('/email', changeEmail);
account.get('/signup', signupForm); // GET: not checked
app.use(bodyParser()).use(account.routes());
```

- @koa/router runs a router's middleware before a route only for the routes added after it, so call it **before the
  routes it checks**: it throws a `TypeError` when such a route (one of `methods`, on one of `paths` or below it, by the
  router's own matching: parameters, case, RegExp routes) is already on the router, as it would run unchecked. A route
  of another method (a `GET` form) may come first.
- `paths` are the router's own, under its prefix, as in `router.use(paths, …)`; a path also covers the paths below it.
- **Parse the body before the router** (`app.use(bodyParser())`, or `router.use(bodyParser())` before the helper): a
  body parser on the route itself runs after the router's middleware, which then finds no address (the warning line
  above says so).
- A request it does not check (another method) goes on with nothing on `ctx.state`.

## Options

The same for `emailCheck()` and `emailValidation()`; a mistake throws a `TypeError` when it is made, naming the option,
never its value.

| Option          | Default                     | Meaning                                                                        |
| --------------- | --------------------------- | ------------------------------------------------------------------------------ |
| `apiKey`        | `EV_API_KEY`                | Your secret key, or a function that returns it (read on each check).           |
| `baseUrl`       | `EV_BASE_URL`, else the US  | `US_BASE_URL` or `EU_BASE_URL` (EU data residency, the same key). `EV_BASE_URL` is read from `process.env` only: when the key comes from another place, pass `baseUrl: EU_BASE_URL` beside `apiKey` for the EU. An `EV_BASE_URL` that is set but empty or blank sends nothing (`base_url_empty`, and `failOpen` decides), never the US default. |
| `stopStatuses`  | `['invalid']`               | The statuses that refuse: `valid`, `invalid`, `catch_all`, `unknown`, `disposable`. |
| `stopOnRemove` | `false` | `true`, as in the example above, also refuses every result with the action `remove`, whatever its status and whatever `stopStatuses` says: a known spam trap or complainer is `valid` with `remove`. The answer has the code `email_refused`, and `status` and `reason` are null. An `unknown` result is never refused by it. |
| `failOpen`      | `true`                      | `false`: a check that cannot be made refuses (`email_unavailable`, 503).       |
| `timeout`       | `5`                         | Seconds our API may spend on the check, 5 to 15.                               |
| `clientTimeout` | `8` (or `timeout` + 3)      | Seconds to wait for our whole answer, 0.001 to 60 (whole milliseconds, 1 to 60000). |
| `messages`      | `MESSAGES`                  | Replaces the sentence of a refusal, by status, `unavailable` or `not_an_address`. |
| `logger`        | `console`                   | Where warning lines go (anything with `warn()`), or `false`.                   |
| `fetch`         | the global `fetch`          | A proxy, or a test's stub; used as it is.                                      |
| `field`         | `'email'`                   | The field that holds the address.                                              |
| `from`          | `'body'`                    | `'body'` (`ctx.request.body`) or `'query'` (`ctx.query`).                       |
| `getEmail`      | none                        | `(ctx) => address` (may be async); replaces `field` and `from`.                |
| `malformed`     | `'refuse'`                  | `'next'`: a value that is not an address goes on (never sent either way).      |
| `stateKey`      | `'emailValidation'`         | The key of `ctx.state` that gets the outcome.                                  |
| `statusCode`    | `422`                       | The status of a refusal, 400 to 499 (a check that could not be made: 503).     |
| `onRefuse`      | the JSON refusal            | `(ctx, refusal, outcome)`: your own answer.                                    |

`emailValidation()` only: `paths` (a path or an array of them; default every route) and `methods` (default
`['POST', 'PUT', 'PATCH']`).

An `unknown` our side could not finish (reason `timeout` or `internal_error`) never refuses, even with `unknown` in
`stopStatuses`, and is never remembered: a timeout or such an `unknown` never clears an answer kept from before. A 429
or 503 (not `key_daily_cap`) pauses the package's checks for that account for its `Retry-After` (30 s without one, 300 s
at most); a 401 (`unauthorized`) or 402 (`insufficient_credits`) pauses them for 60 s, as every other check would get
the same answer. Requests meanwhile go on (or are refused, with `failOpen: false`).

**Privacy:** our warning lines hold codes and request ids, never the address or the key. `did_you_mean` (in a refusal
and in `result`) is an address: do not log refusals or outcomes whole.

## Licence

MIT: see [LICENSE](LICENSE) (copyright Email Validation LLC).
