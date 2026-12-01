# Local sandbox preview

Deployed by `.github/workflows/deploy-preview.yml` at
https://sunwu51.github.io/TabPilot/preview/ . Open links from the extension's
Webshell port list after reloading the updated extension.

The launcher registers a Service Worker, authenticates a narrowly scoped external
extension Port, and navigates this same tab to `preview/vm/<session>-<port>/path`.
The worker proxies HTTP responses (including binary assets and streaming bodies)
through that Port. A blocking injected bridge reconnects each guest document and
provides a WebSocket implementation over the guest's raw TCP connection. There
is no iframe in this path. HTTP request paths/query strings reaching the guest
exclude the preview route prefix. Loopback URLs and root-relative assets route
to the guest. External hosts continue using normal browser networking.

GitHub serves static code only; guest HTTP/WS traffic stays in the browser.
This is not an Internet tunnel. Links contain private capabilities in the hash;
they expire after 24 hours or browser restart. New sessions use an 11-character
Base64URL public ID (64 random bits) and a 22-character private token (128 random
bits), generated with crypto.getRandomValues. Generating the first short link
replaces any stored legacy UUID credentials; reopen old previews from Webshell. Session credentials are moved to
tab sessionStorage before navigation. The external interface cannot execute
commands or access file/tool APIs. An open connection keeps the sandbox awake.
Manual shutdown closes active requests. The extension's local iframe preview
remains available under `sandbox-preview.html?local=1#/8080/`.

Limits: HTTP headers must arrive within 30 seconds after VM boot; streams may
continue afterward, with a 60 second consumer-ack deadline. Requests and WebSocket
messages are limited to 4 MiB; HTML injection buffers at most 8 MiB. Cookie-based
sessions and guest CSP are not preserved. Guest HTML runs under the GitHub Pages
origin (shared with other projects on this account), so use this origin only for
trusted sandbox apps; this provides no origin isolation between guest ports.
WebSocket support uses a JavaScript shim, not native SW interception. Guest
Service Workers, arbitrary absolute navigation, and all browser API compatibility
are not guaranteed. Reload a fresh link from the extension if a tab loses its
session or Service Worker. A first load requires access to GitHub Pages.
