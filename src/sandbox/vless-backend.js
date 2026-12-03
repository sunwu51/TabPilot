// Compiled from unkernel-linux-react 0.2.0 src/worker/vless-backend.ts. Must stay ONE self-contained function: its source text is appended to unkernel's kernel worker at build time.
export function vlessBackend(spec, ctx) {
    const log = ctx?.log ?? (() => { });
    const OPEN_TIMEOUT_MS = 10000;
    const DRAIN_POLL_MS = 20;
    const UDP_QUEUE_MAX = 64;
    const UDP_WS_HIGH = 1 << 20;
    const FAKE_BASE = 0xc6120000;
    const FAKE_SIZE = 1 << 17;
    const CMD_TCP = 1;
    const CMD_UDP = 2;
    const DNS_TIMEOUT_MS = 2000;
    const DNS_IDLE_MS = 30000;
    const DNS_TTL_MIN_S = 10;
    const DNS_TTL_MAX_S = 600;
    const DNS_NEG_TTL_S = 30;
    const DNS_CACHE_MAX = 2048;
    const enc = new TextEncoder();
    const url = String(spec?.url ?? "").trim();
    if (!/^wss?:\/\//i.test(url))
        throw new Error(`vless: url must be ws:// or wss://, got "${url}"`);
    const hex = String(spec?.uuid ?? "").replace(/-/g, "");
    if (!/^[0-9a-f]{32}$/i.test(hex))
        throw new Error("vless: uuid must be a standard UUID (8-4-4-4-12 hex)");
    const uuid = new Uint8Array(16);
    for (let i = 0; i < 16; i++)
        uuid[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    const dnsMode = spec?.dns ?? "fake";
    if (dnsMode !== "fake" && dnsMode !== "tunnel")
        throw new Error(`vless: dns must be "fake" or "tunnel", got "${dnsMode}"`);
    const dnsServers = (spec?.dnsServers?.length ? spec.dnsServers : ["8.8.8.8", "1.1.1.1"]).map((s) => {
        const m = /^\[?([^\]]+?)\]?(?::(\d+))?$/.exec(String(s).trim());
        const port = m?.[2] ? Number(m[2]) : 53;
        if (!m || !m[1] || port < 1 || port > 65535)
            throw new Error(`vless: bad dns server "${s}"`);
        return { host: m[1], port, label: `${m[1]}${port === 53 ? "" : ":" + port}` };
    });
    const isIPv4 = (s) => /^\d{1,3}(\.\d{1,3}){3}$/.test(s);
    const ip4 = (s) => s.split(".").reduce((a, b) => ((a << 8) | Number(b)) >>> 0, 0);
    const ip4str = (n) => `${n >>> 24}.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}`;
    const nameToIp = new Map();
    const ipToName = new Map();
    let nextFake = 1;
    const touch = (name, ip) => { nameToIp.delete(name); nameToIp.set(name, ip); };
    const nameFor = (host) => {
        if (!isIPv4(host))
            return host;
        const ip = ip4(host);
        const name = ipToName.get(ip);
        if (name === undefined)
            return host;
        touch(name, ip);
        return name;
    };
    function requestHeader(cmd, host, port) {
        let atyp;
        let addr;
        if (isIPv4(host)) {
            atyp = 1;
            addr = Uint8Array.from(host.split(".").map(Number));
        }
        else {
            const name = enc.encode(host);
            if (name.length > 255)
                throw new Error(`vless: host name too long: ${host}`);
            atyp = 2;
            addr = new Uint8Array(1 + name.length);
            addr[0] = name.length;
            addr.set(name, 1);
        }
        const h = new Uint8Array(1 + 16 + 1 + 1 + 2 + 1 + addr.length);
        let o = 0;
        h[o++] = 0;
        h.set(uuid, o);
        o += 16;
        h[o++] = 0;
        h[o++] = cmd;
        h[o++] = port >> 8;
        h[o++] = port & 255;
        h[o++] = atyp;
        h.set(addr, o);
        return h;
    }
    function concat(parts, total) {
        if (parts.length === 1)
            return parts[0];
        const out = new Uint8Array(total);
        let o = 0;
        for (const p of parts) {
            out.set(p, o);
            o += p.length;
        }
        return out;
    }
    const sockets = new Set();
    let everConnected = false;
    let warnedDown = false;
    function openTunnel(cmd, host, port, h) {
        const header = requestHeader(cmd, host, port);
        const target = `${host}:${port}${cmd === CMD_UDP ? "/udp" : ""}`;
        let ws = null;
        let open = false;
        let done = false;
        let headerSent = false;
        let pending = [];
        let pendingBytes = 0;
        let scheduled = false;
        let drainTimer = null;
        let lastBuffered = 0;
        let resp = new Uint8Array(0);
        const t0 = Date.now();
        const finish = (err) => {
            if (done)
                return;
            done = true;
            cleanup();
            h.onClose(err);
        };
        const cleanup = () => {
            if (openTimer)
                clearTimeout(openTimer);
            if (drainTimer)
                clearTimeout(drainTimer);
            drainTimer = null;
            if (ws) {
                sockets.delete(ws);
                ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
                try {
                    ws.close();
                }
                catch { }
            }
        };
        const flush = () => {
            scheduled = false;
            if (done || !open || !ws)
                return;
            const parts = pending;
            let total = pendingBytes;
            pending = [];
            pendingBytes = 0;
            if (!headerSent) {
                headerSent = true;
                parts.unshift(header);
                total += header.length;
            }
            if (!total)
                return;
            ws.send(concat(parts, total));
            watchDrain();
        };
        const watchDrain = () => {
            if (drainTimer || !ws)
                return;
            lastBuffered = ws.bufferedAmount;
            if (!lastBuffered) {
                h.onDrain();
                return;
            }
            const tick = () => {
                drainTimer = null;
                if (done || !ws)
                    return;
                const now = ws.bufferedAmount;
                if (now < lastBuffered)
                    h.onDrain();
                lastBuffered = now;
                if (now)
                    drainTimer = setTimeout(tick, DRAIN_POLL_MS);
            };
            drainTimer = setTimeout(tick, DRAIN_POLL_MS);
        };
        const openTimer = setTimeout(() => {
            if (!open)
                finish(new Error(`vless: ${target}: server did not answer within ${OPEN_TIMEOUT_MS / 1000}s`));
        }, OPEN_TIMEOUT_MS);
        try {
            ws = new WebSocket(url);
        }
        catch (e) {
            queueMicrotask(() => finish(new Error(`vless: cannot open ${url}: ${e?.message ?? e}`)));
            ws = null;
        }
        if (ws) {
            const s = ws;
            sockets.add(s);
            s.binaryType = "arraybuffer";
            s.onopen = () => {
                if (done)
                    return;
                if (openTimer)
                    clearTimeout(openTimer);
                open = true;
                if (!everConnected || warnedDown)
                    log(`[net] vless connected: ${url} (handshake ${Date.now() - t0} ms)`);
                everConnected = true;
                warnedDown = false;
                flush();
                h.onOpen();
            };
            s.onmessage = (ev) => {
                if (done)
                    return;
                let m = new Uint8Array(ev.data);
                if (resp) {
                    if (resp.length) {
                        const j = new Uint8Array(resp.length + m.length);
                        j.set(resp);
                        j.set(m, resp.length);
                        m = j;
                    }
                    if (m.length < 2 || m.length < 2 + m[1]) {
                        resp = m;
                        return;
                    }
                    if (m[0] !== 0)
                        return finish(new Error(`vless: ${target}: unexpected response version ${m[0]}`));
                    m = m.subarray(2 + m[1]);
                    resp = null;
                }
                if (m.length)
                    h.onPayload(m);
            };
            s.onerror = () => { };
            s.onclose = (ev) => {
                if (done)
                    return;
                if (!open) {
                    if (!warnedDown)
                        log(`[net] vless server ${url} unreachable (WebSocket closed, code ${ev.code}); check url, TLS certificate and path`);
                    warnedDown = true;
                    return finish(new Error(`vless: cannot connect to ${url}`));
                }
                if (resp) {
                    const e = new Error(`vless: ${target}: connection closed by server before response (code ${ev.code})`);
                    e.code = "ECONNREFUSED";
                    return finish(e);
                }
                finish(null);
            };
        }
        return {
            ws,
            send(data) {
                if (done)
                    return;
                pending.push(data.slice());
                pendingBytes += data.length;
                if (!scheduled && open) {
                    scheduled = true;
                    queueMicrotask(flush);
                }
            },
            buffered: () => pendingBytes + (ws && open ? ws.bufferedAmount : 0),
            isOpen: () => open && !done,
            drop() {
                if (done)
                    return;
                done = true;
                cleanup();
            },
        };
    }
    function openUdp(host, port, ev) {
        let acc = new Uint8Array(0);
        const frame = (d) => {
            const f = new Uint8Array(2 + d.length);
            f[0] = d.length >> 8;
            f[1] = d.length & 255;
            f.set(d, 2);
            return f;
        };
        let early = 0;
        const t = openTunnel(CMD_UDP, host, port, {
            onOpen: () => { },
            onPayload: (d) => {
                if (acc.length) {
                    const j = new Uint8Array(acc.length + d.length);
                    j.set(acc);
                    j.set(d, acc.length);
                    d = j;
                }
                let o = 0;
                while (d.length - o >= 2) {
                    const n = (d[o] << 8) | d[o + 1];
                    if (d.length - o - 2 < n)
                        break;
                    ev.onMessage(d.slice(o + 2, o + 2 + n));
                    o += 2 + n;
                }
                acc = d.slice(o);
            },
            onDrain: () => { },
            onClose: (err) => ev.onClose(err),
        });
        return {
            send(data) {
                if (data.length > 65535)
                    return;
                if (!t.isOpen()) {
                    if (early++ < UDP_QUEUE_MAX)
                        t.send(frame(data));
                    return;
                }
                if (t.buffered() < UDP_WS_HIGH)
                    t.send(frame(data));
            },
            close() { t.drop(); },
        };
    }
    function fakeLookup(name) {
        let ip = nameToIp.get(name);
        if (ip !== undefined)
            touch(name, ip);
        else {
            if (nextFake < FAKE_SIZE)
                ip = (FAKE_BASE + nextFake++) >>> 0;
            else {
                const [old, oldIp] = nameToIp.entries().next().value;
                nameToIp.delete(old);
                ip = oldIp;
            }
            nameToIp.set(name, ip);
            ipToName.set(ip, name);
        }
        return [ip4str(ip)];
    }
    const channels = new Map();
    const dnsCache = new Map();
    const dnsInflight = new Map();
    let dnsWarned = false;
    function dropChannel(label, c) {
        if (channels.get(label) === c)
            channels.delete(label);
        if (c.idle)
            clearTimeout(c.idle);
        c.flow.close();
        for (const cb of c.pending.values())
            cb(null);
        c.pending.clear();
    }
    function dnsChannel(srv) {
        const existing = channels.get(srv.label);
        if (existing)
            return existing;
        const pending = new Map();
        const c = {
            pending,
            idle: null,
            flow: openUdp(srv.host, srv.port, {
                onMessage(m) {
                    if (m.length < 12)
                        return;
                    const id = (m[0] << 8) | m[1];
                    const cb = pending.get(id);
                    if (cb) {
                        pending.delete(id);
                        cb(m);
                    }
                },
                onClose() { dropChannel(srv.label, c); },
            }),
        };
        channels.set(srv.label, c);
        return c;
    }
    function dnsQuery(id, name) {
        const labels = name.split(".").filter(Boolean).map((l) => enc.encode(l));
        if (!labels.length || labels.some((l) => l.length > 63))
            throw new Error(`bad name: ${name}`);
        const q = new Uint8Array(12 + labels.reduce((n, l) => n + 1 + l.length, 0) + 5);
        q[0] = id >> 8;
        q[1] = id & 255;
        q[2] = 0x01;
        q[5] = 1;
        let o = 12;
        for (const l of labels) {
            q[o++] = l.length;
            q.set(l, o);
            o += l.length;
        }
        q[o++] = 0;
        q[o + 1] = 1;
        q[o + 3] = 1;
        return q;
    }
    function parseDnsReply(m) {
        if (m.length < 12 || !(m[2] & 0x80))
            return { kind: "fail" };
        const rcode = m[3] & 15;
        if (rcode === 3)
            return { kind: "nx" };
        if (rcode !== 0)
            return { kind: "fail" };
        const skipName = (o) => {
            while (o < m.length) {
                const l = m[o];
                if (l === 0)
                    return o + 1;
                if ((l & 0xc0) === 0xc0)
                    return o + 2;
                o += 1 + l;
            }
            return -1;
        };
        const qd = (m[4] << 8) | m[5];
        const an = (m[6] << 8) | m[7];
        let o = 12;
        for (let i = 0; i < qd; i++) {
            o = skipName(o);
            if (o < 0)
                return { kind: "fail" };
            o += 4;
        }
        const addrs = [];
        let ttl = DNS_TTL_MAX_S;
        for (let i = 0; i < an; i++) {
            o = skipName(o);
            if (o < 0 || o + 10 > m.length)
                return { kind: "fail" };
            const type = (m[o] << 8) | m[o + 1];
            const cls = (m[o + 2] << 8) | m[o + 3];
            const t = ((m[o + 4] << 24) | (m[o + 5] << 16) | (m[o + 6] << 8) | m[o + 7]) >>> 0;
            const len = (m[o + 8] << 8) | m[o + 9];
            o += 10;
            if (o + len > m.length)
                return { kind: "fail" };
            if (type === 1 && cls === 1 && len === 4) {
                addrs.push(`${m[o]}.${m[o + 1]}.${m[o + 2]}.${m[o + 3]}`);
                ttl = Math.min(ttl, t);
            }
            o += len;
        }
        if (!addrs.length)
            return { kind: "nx" };
        return { kind: "ok", addrs, ttl: Math.max(DNS_TTL_MIN_S, ttl) };
    }
    function askServer(srv, name) {
        const ch = dnsChannel(srv);
        if (ch.idle)
            clearTimeout(ch.idle);
        ch.idle = setTimeout(() => { if (!ch.pending.size)
            dropChannel(srv.label, ch); }, DNS_IDLE_MS);
        let id;
        do
            id = (Math.random() * 65536) | 0;
        while (ch.pending.has(id));
        return new Promise((resolve) => {
            const timer = setTimeout(() => {
                ch.pending.delete(id);
                dropChannel(srv.label, ch);
                resolve(null);
            }, DNS_TIMEOUT_MS);
            ch.pending.set(id, (reply) => { clearTimeout(timer); resolve(reply); });
            try {
                ch.flow.send(dnsQuery(id, name));
            }
            catch {
                clearTimeout(timer);
                ch.pending.delete(id);
                resolve(null);
            }
        });
    }
    function cachePut(name, addrs, ttlS) {
        if (dnsCache.size >= DNS_CACHE_MAX)
            dnsCache.delete(dnsCache.keys().next().value);
        dnsCache.set(name, { addrs, expires: Date.now() + ttlS * 1000 });
    }
    const notFound = (name) => Object.assign(new Error(`${name}: not found`), { code: "ENOTFOUND" });
    function tunnelLookup(name) {
        const key = name.toLowerCase();
        const hit = dnsCache.get(key);
        if (hit && hit.expires > Date.now())
            return hit.addrs ? Promise.resolve(hit.addrs) : Promise.reject(notFound(name));
        let p = dnsInflight.get(key);
        if (p)
            return p;
        p = (async () => {
            for (const srv of dnsServers) {
                const reply = await askServer(srv, key);
                if (!reply)
                    continue;
                const r = parseDnsReply(reply);
                if (r.kind === "ok") {
                    cachePut(key, r.addrs, r.ttl);
                    dnsWarned = false;
                    return r.addrs;
                }
                if (r.kind === "nx") {
                    cachePut(key, null, DNS_NEG_TTL_S);
                    throw notFound(name);
                }
            }
            if (!dnsWarned)
                log(`[net] vless dns: no answer from ${dnsServers.map((s) => s.label).join(", ")} through ${url}; does the server allow UDP?`);
            dnsWarned = true;
            throw new Error(`vless dns: no answer for ${name}`);
        })();
        dnsInflight.set(key, p);
        const done = () => { dnsInflight.delete(key); };
        p.then(done, done);
        return p;
    }
    return {
        connect({ host, port }, ev) {
            const t = openTunnel(CMD_TCP, nameFor(host), port, {
                onOpen: () => ev.onConnect(),
                onPayload: (d) => ev.onData(d),
                onDrain: () => ev.onDrain(),
                onClose: (err) => ev.onClose(err),
            });
            return {
                write(data) { t.send(data); },
                end() { },
                destroy() { t.drop(); },
                pause() { },
                resume() { },
                get buffered() { return t.buffered(); },
            };
        },
        udp({ host, port }, ev) {
            return openUdp(nameFor(host), port, ev);
        },
        lookup(name) {
            if (isIPv4(name))
                return Promise.resolve([name]);
            if (dnsMode === "tunnel")
                return tunnelLookup(name);
            return Promise.resolve(fakeLookup(name));
        },
        close() {
            for (const [label, c] of [...channels])
                dropChannel(label, c);
            for (const s of [...sockets]) {
                s.onopen = s.onmessage = s.onclose = s.onerror = null;
                try {
                    s.close();
                }
                catch { }
            }
            sockets.clear();
        },
    };
}
