# Changelog

All notable changes to `@email-validation/koa`. Semantic Versioning.

## [1.2.3] - 2026-12-31

- Built with the types of our JavaScript SDK 1.3.2. No change in the code.

## [1.2.2] - 2026-12-31

- Security fixes. Please update to 1.2.2.

## [1.2.1] - 2026-12-31

- Built with the types of our JavaScript SDK 1.3.1. No change in the code.

## [1.2.0] - 2026-12-29

### Added

- `stopOnRemove`: also refuses every address whose result has the action `remove`, whatever its status and whatever
  `stopStatuses` says. A known spam trap or complainer is `valid` with the action `remove`; the person gets the code
  `email_refused` and a neutral sentence. An `unknown` result is never refused by it. It is off unless you set it, so
  an update alone refuses nobody else. To turn it on: `emailCheck({ stopOnRemove: true })`, as the example now does.

## [1.1.4] - 2026-12-28

- Built with the types of our JavaScript SDK 1.3.0. No change in the code.

## [1.1.3] - 2026-12-23

### Security

- Security fixes. Please update to 1.1.3.

## [1.1.2] - 2026-12-22

### Security

- Security fixes. Please update to 1.1.2.

## [1.1.1] - 2026-12-22

### Security

- Security fixes. Please update to 1.1.1.

### Changed

- Needs Koa 2.16.4 or later, or 3.3.1 or later: the peer range is `^2.16.4 || ^3.3.1` (was `^2.13.0 || ^3.0.0`). On an
  older one, run `npm install koa@3` (or, to stay on 2, `koa@2`). This package's code is unchanged.

## [1.1.0] - 2026-12-19

### Security

- Security fixes. Please update to 1.1.0. With an `EV_BASE_URL` that is set but empty or blank no check is made, and
  `failOpen` decides: unset it or give an endpoint. New `notChecked.why` value: `base_url_empty`.

## [1.0.0] - 2026-12-06

First version.

- `emailCheck()`: a Koa middleware (`async (ctx, next)`) that checks `ctx.request.body.email` (or `field`, the query,
  `getEmail`, awaited) after your body parser; a refusal is answered without calling `next()` (422, our error shape
  `{ error: { code, message, field, status, reason, did_you_mean, request_id } }`, `Cache-Control: no-store`, or your
  `onRefuse`); the outcome is on `ctx.state.emailValidation`; a value that is there but is not an address (an array, a
  field sent twice) is refused with `email_not_an_address` unless `malformed: 'next'`; one warning line when the body
  was not parsed.
- `emailValidation(router, options)`: adds the middleware to a @koa/router router for its POST, PUT and PATCH requests
  (`methods`) to `paths`, and refuses to be added after a route it would check.
- All: only a definite `invalid` refused by default; fail open (never retried) with one warning line of codes and
  request ids; one request per address across the package's middlewares (one ten-minute memo of 500 and shared
  in-flight checks, per account and timeout); a pause after a 429 or 503 (its Retry-After) and after a 401 or 402
  (60 s), per account; `clientTimeout` in whole milliseconds, 1 to 60000; our API through `@email-validation/sdk` (one
  attempt, the key only to our two hosts, no redirects).
