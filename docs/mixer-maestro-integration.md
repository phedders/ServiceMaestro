# Mixer Maestro integration notes

> Status: the Service Maestro assertion endpoint, grant derivation, per-user overrides and iframe/postMessage bootstrap are implemented. Mixer Maestro now verifies assertions, exchanges them for short-lived sessions and enforces per-app grants on pages, APIs and WebSockets. Reverse-proxy deployment remains a deployment task.

Recommendations from the Mixer Maestro work for connecting the two projects.
Mixer Maestro is a single-origin Bun app with five sub-apps:

| Path | App | Purpose |
| --- | --- | --- |
| `/` | Main | Stats, app launcher, configuration, users |
| `/flows` | Flows | Read-only X32 signal-flow explorer |
| `/mixer` | Mixer | X32 web mixing surface |
| `/proxy` | Proxy | X32/Xremote connection, clients, raw OSC |
| `/surfaces` | Surfaces | X-TOUCH / EXTENDER routing and admin |

## Current Service Maestro implementation

Service Maestro now provides:

- `POST /api/auth/mixer-maestro/assertion` for authenticated sessions.
- HS256 JWT assertions with `iss`, `aud`, `sub`, `username`, `iat`, `exp`, `jti` and `mixerMaestro` claims.
- `SM_MIXER_MAESTRO_SECRET` for the shared signing secret. Leave it empty to keep the endpoint disabled with `503`.
- `SM_MIXER_MAESTRO_TTL_SECONDS` for the assertion lifetime, defaulting to 60 seconds and clamped to 10–300 seconds.
- Role/module-permission grant derivation exposed as `mixerMaestro` on `PublicUser`.
- Optional per-user grant overrides in **Users and access**, stored with the user and ignored for administrators.
- `SM_MIXER_MAESTRO_URL` enables an embedded **Mixer Maestro** workspace and menu entry. The page refreshes the assertion and posts it to the iframe with an explicit target origin.

Mixer Maestro-side support: it verifies the HS256 assertion, accepts it through `X-Mixer-Maestro-Assertion` or `?token=`, exchanges it at `POST /proxy/api/session/assertion` for a short-lived session cookie, and enforces the `main`/`flows`/`mixer`/`proxy`/`surfaces` grants on pages, APIs and WebSockets. The embedded Main/Mixer pages handle both the `?token=` bootstrap and the `mixer-maestro:auth` postMessage.

Still outstanding: the same-origin reverse-proxy deployment and verification against the real Mixer Maestro build.

## Enable the embed

The embed needs configuration on **both** servers and a restart of each. The
short version is: set the same secret on both sides, tell Service Maestro where
Mixer Maestro lives, and allow the Service Maestro origin to frame Mixer
Maestro.

### 1. Choose the Mixer Maestro URL

Use a full origin, for example `https://mixer.example.org`. It can be the Mixer
Maestro Main app; the Mixer app is reachable from there. Do **not** use a
subpath such as `/mixer-maestro` unless your reverse proxy is specifically
built to rewrite the app's root-absolute assets and API paths.

For iframe cookies, the reliable deployment is to put both apps under the same
parent domain, for example:

```text
https://sm.example.org      Service Maestro
https://mixer.example.org   Mixer Maestro
```

They are still separate origins, but they are the same *site*, so the
`SameSite=Lax` session cookie works in the iframe. Different registered domains
may be blocked by third-party-cookie policies, in which case use a reverse
proxy on a dedicated hostname or a browser/profile that permits third-party
cookies.

### 2. Service Maestro

Set these in `.env` / Compose or `/etc/service-maestro/service-maestro.env`:

```bash
SM_MIXER_MAESTRO_URL=https://mixer.example.org
SM_MIXER_MAESTRO_SECRET=<one long random secret>
```

Or in `config.yaml`:

```yaml
server:
  mixerMaestroUrl: https://mixer.example.org
  mixerMaestroSecret: <the same long random secret>
```

Generate the secret once, for example:

```bash
openssl rand -hex 32
```

Restart Service Maestro. The **Mixer Maestro** menu entry appears when the URL
is set and at least one user grant is not `none`.

### 3. Mixer Maestro

Set the same secret and allow the Service Maestro origin:

```bash
SERVICE_MAESTRO_SECRET=<the same long random secret>
MIXER_MAESTRO_FRAME_ANCESTORS=https://sm.example.org
```

Or in `mixer-maestro.config.json`:

```json
{
  "serviceMaestroSecret": "<the same long random secret>",
  "frameAncestors": ["https://sm.example.org"]
}
```

`frameAncestors` must be the exact origin: scheme, host and port, with no path.
Restart Mixer Maestro.

If `serviceMaestroSecret` is empty, Mixer Maestro keeps local token login and
rejects assertions. If `frameAncestors` is empty, browser framing is
same-origin-only.

### 4. Check user grants

In Service Maestro open **Users and access** and check the Mixer Maestro grant
row for the user. Administrators always receive full grants. At least one of
`main`, `flows`, `mixer`, `proxy` or `surfaces` must be non-`none`, otherwise
the menu entry is hidden.

### 5. Open it

Open the **Mixer Maestro** entry from the Service Maestro menu. The page mints a
short-lived assertion, loads the iframe with `?embed=1`, and posts
`mixer-maestro:auth` to it. Mixer Maestro exchanges the assertion for a
short-lived session cookie.

### Troubleshooting

| Symptom | Likely fix |
| --- | --- |
| No Mixer Maestro menu entry | `SM_MIXER_MAESTRO_URL` is empty, or the user has all grants set to `none`. |
| Iframe shows the Mixer Maestro login page | Secrets do not match, or `SM_MIXER_MAESTRO_SECRET` / `serviceMaestroSecret` is empty. Check the Service Maestro log for a `503` from the assertion endpoint. |
| Iframe is blank or refused to connect | `frameAncestors` does not include the exact Service Maestro origin, or the URL is blocked as mixed content (HTTPS page embedding HTTP). |
| `401` after the iframe loads | The assertion expired before exchange, or the Mixer Maestro clock is more than a minute out. |
| Works in a normal tab but not embedded | Third-party cookies are blocked. Put both apps under the same parent domain, or use a reverse proxy. |

## Recommended integration

**Use service-maestro as the identity provider and embed Mixer Maestro through a
same-origin reverse proxy.** Do not duplicate passkeys/OAuth in Mixer Maestro for
embedded use.

```
browser
  └── service-maestro origin
        └── /mixer-maestro/*  ──reverse proxy──▶ Mixer Maestro :8091
              (authenticated user)                 (/ /flows /mixer /proxy /surfaces)
```

The reverse proxy injects a short-lived signed assertion after authenticating the
request. This avoids third-party iframe cookie problems and keeps WebAuthn /
OAuth2 entirely in service-maestro.

### 1. Assertion signing

Add a server-only endpoint:

```text
POST /api/auth/mixer-maestro/assertion
Cookie: sm_session=...
```

Returns a short-lived JWT (60 seconds is enough):

```json
{
  "token": "eyJ...",
  "expiresAt": "2026-12-03T22:00:00.000Z"
}
```

Claims:

```json
{
  "iss": "service-maestro",
  "aud": "mixer-maestro",
  "sub": "<user id>",
  "username": "alice",
  "iat": 1789999940,
  "exp": 1790000000,
  "jti": "<random id>",
  "mixerMaestro": {
    "main": "view",
    "flows": "view",
    "mixer": "control",
    "proxy": "none",
    "surfaces": "view"
  }
}
```

`mixerMaestro` grants are authoritative. Grant levels are `none`, `view`,
`control` and `admin`. Use Ed25519/JWKS if practical; HS256 with a shared secret
is acceptable for the first pass. Never put the secret in browser code, and use
the same `SM_MIXER_MAESTRO_SECRET` value in Service Maestro and Mixer Maestro.

### 2. Default grant mapping

Suggested mapping from existing service-maestro roles:

| service-maestro | Mixer Maestro grants |
| --- | --- |
| admin | main admin, flows admin, mixer admin, proxy admin, surfaces admin |
| editor | main view, flows view, mixer control, proxy view, surfaces control |
| operator | main view, flows view, mixer control, surfaces control |
| musician | main view, flows view, mixer view |
| viewer | main view, flows view, mixer view |

Explicit `mixerMaestro` claims override the mapping. In particular, a user with
service-maestro `live` permission should normally get `mixer: "control"`.

The main menu only shows apps whose grant is not `none`.

### 3. Reverse proxy requirements

For `/mixer-maestro/*`:

- require the service-maestro session;
- inject `X-Mixer-Maestro-Assertion: <jwt>` (or an equivalent signed header);
- preserve WebSocket upgrades (`/mixer-maestro/flows/ws`,
  `/mixer-maestro/proxy/ws`, `/mixer-maestro/proxy/api/...` as needed);
- strip any client-supplied assertion header;
- proxy to `http://127.0.0.1:8091` (or configured Mixer Maestro web port).

Mixer Maestro should trust that header only from configured proxy CIDRs, and
still verify the signature, `iss`, `aud`, `exp` and clock skew.

The assertion endpoint returns the JWT in both the JSON body and the
`X-Mixer-Maestro-Assertion` response header so an `auth_request` subrequest can
copy it without parsing JSON. It also returns `X-Mixer-Maestro-Expires`.

Example nginx configuration:

```nginx
location = /_mixer_maestro_assertion {
    internal;
    proxy_pass https://service-maestro/api/auth/mixer-maestro/assertion;
    proxy_method POST;
    proxy_pass_request_body off;
    proxy_set_header Content-Length "";
    proxy_set_header Cookie $http_cookie;
    proxy_set_header X-Forwarded-Proto $scheme;
}

location /mixer-maestro/ {
    auth_request /_mixer_maestro_assertion;
    auth_request_set $mixer_assertion $upstream_http_x_mixer_maestro_assertion;

    proxy_pass http://127.0.0.1:8091/;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header Cookie "";
    proxy_set_header X-Mixer-Maestro-Assertion $mixer_assertion;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
}
```

The proxy must overwrite any client-supplied `X-Mixer-Maestro-Assertion` header
and must not expose the Mixer Maestro web port directly. The location block above
also preserves WebSocket upgrades.

### 4. Cross-origin iframe fallback

If a reverse proxy is not possible:

- service-maestro mints the same assertion;
- the parent loads `https://mixer-maestro/mixer?embed=1`;
- after load, the parent sends the assertion with
  `postMessage({ type: 'mixer-maestro:auth', token })`;
- Mixer Maestro verifies it and uses it as an in-memory bearer token for REST
  and WebSocket calls;
- do not rely on a third-party `SameSite=Lax` cookie in the iframe;
- if a cookie is used, it must be `SameSite=None; Secure` and the browser must
  allow third-party cookies.

Mixer Maestro should also accept a short-lived `?token=` for bootstrap and strip
it from the URL. `?embed=1` should hide the global chrome.

### 5. Security

- Signature verification is mandatory even for proxy headers.
- Restrict assertions to audience `mixer-maestro`.
- Keep TTL short; refresh via the parent/proxy when it expires.
- Log assertion failures without logging the token.
- Set `frame-ancestors`/`X-Frame-Options` to allow only the service-maestro
  origin(s). Mixer Maestro uses `frameAncestors` or
  `MIXER_MAESTRO_FRAME_ANCESTORS` for this; when set it emits a CSP allow-list
  and omits `X-Frame-Options: SAMEORIGIN`.
- Use HTTPS; assertions and sessions must not travel over plain HTTP outside a
  loopback network.

### 6. OAuth2 / Kanidm / Authentik

Keep the assertion issuer stable as `service-maestro`. When service-maestro adds
OAuth2 with Kanidm/Authentik:

- OAuth2 authenticates into service-maestro;
- service-maestro maps the external identity to an internal user and grants;
- Mixer Maestro continues to consume the same `mixerMaestro` assertion.

Mixer Maestro does not need a separate OAuth2 client for the embedded case. A
standalone Mixer Maestro can add local OAuth2/passkeys later, but those should
not replace service-maestro in the embedded deployment.

### 7. Minimal first version

1. **Done** — `POST /api/auth/mixer-maestro/assertion` with HS256 and a configurable 60s default TTL.
2. **Done** — `mixerMaestro` grants on `PublicUser`, derived from role/module permissions,
   with optional per-user overrides.
3. **Done** — iframe/bootstrap flow; enable it with `SM_MIXER_MAESTRO_URL`; the page refreshes the assertion and posts it to the iframe.
4. **Mixer Maestro side done** — assertion verification, cookie exchange, per-app page/API/WebSocket checks and grant enforcement. Configure `serviceMaestroSecret` or `SERVICE_MAESTRO_SECRET` with the same secret.
5. **Deployment task** — reverse proxy `/mixer-maestro/*` with the header and WebSocket support, or use the cross-origin iframe flow.
6. Verify against a real Mixer Maestro build:
   - `/mixer` accepts the assertion and opens as the mapped user;
   - `/flows` is view-only;
   - `/proxy` and `/surfaces` are hidden for non-admin grants;
   - role changes take effect within the assertion TTL;
   - WebSockets work through the proxy.

A short integration note or endpoint contract is enough for the Mixer Maestro
side; no shared database access is recommended.
