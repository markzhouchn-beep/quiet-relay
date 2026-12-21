const UUID = 'de335e13-315c-42f4-ae1d-0854ae84f4a0';
const WS_PATH = '/65a3a316';
const uuidBytes = UUID.replace(/-/g, '').match(/../g).map(h => parseInt(h, 16));
function clashYaml(host) {
  return 'mixed-port: 7890\nallow-lan: false\nmode: rule\nlog-level: info\nipv6: false\nexternal-controller: 127.0.0.1:9090\ndns:\n  enable: true\n  listen: 127.0.0.1:1053\n  enhanced-mode: fake-ip\n  fake-ip-range: 198.18.0.1/16\n  nameserver: [223.5.5.5, 119.29.29.29]\n  fallback: [https://dns.google/dns-query, https://cloudflare-dns.com/dns-query]\nproxies:\n  - name: Free-Node\n    type: vless\n    server: ' + host + '\n    port: 443\n    uuid: ' + UUID + '\n    network: ws\n    tls: true\n    udp: false\n    servername: ' + host + '\n    ws-opts:\n      path: "' + WS_PATH + '?ed=2048"\n      headers: { Host: ' + host + ' }\nproxy-groups:\n  - name: PROXY\n    type: select\n    proxies: [Free-Node, DIRECT]\nrules:\n  - GEOSITE,category-ads-all,REJECT\n  - GEOSITE,cn,DIRECT\n  - GEOIP,CN,DIRECT,no-resolve\n  - GEOSITE,geolocation-!cn,PROXY\n  - MATCH,PROXY\n';
}
Deno.serve({ port: Number(Deno.env.get('PORT') ?? 7860) }, async (req) => {
  const url = new URL(req.url);
  if (url.pathname === '/sub-' + UUID) return new Response(clashYaml(url.hostname), { headers: { 'content-type': 'text/yaml; charset=utf-8' } });
  if (url.pathname !== WS_PATH) return new Response('ok');
  if (req.headers.get('upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
  const { socket: ws, response } = Deno.upgradeWebSocket(req);
  ws.binaryType = 'arraybuffer';
  let writer = null, headerDone = false, processing = Promise.resolve();
  const send = (d) => { try { ws.send(d); } catch {} };
  async function onChunk(chunk) {
    if (headerDone) { if (writer) await writer.write(chunk); return; }
    if (chunk.length < 24 || chunk[0] !== 0) throw new Error('bad header');
    for (let i = 0; i < 16; i++) if (chunk[1 + i] !== uuidBytes[i]) throw new Error('uuid');
    let off = 18 + chunk[17];
    const cmd = chunk[off]; off += 1;
    if (cmd !== 1) throw new Error('only tcp');
    const port = (chunk[off] << 8) | chunk[off + 1]; off += 2;
    const atyp = chunk[off]; off += 1;
    let host;
    if (atyp === 1) { host = [...chunk.slice(off, off + 4)].join('.'); off += 4; }
    else if (atyp === 2) { const l = chunk[off]; off += 1; host = new TextDecoder().decode(chunk.slice(off, off + l)); off += l; }
    else if (atyp === 3) { const parts = []; for (let i = 0; i < 8; i++) parts.push(((chunk[off + i * 2] << 8) | chunk[off + i * 2 + 1]).toString(16)); host = parts.join(':'); off += 16; }
    else throw new Error('atyp');
    const payload = chunk.slice(off);
    const conn = await Deno.connect({ hostname: host, port });
    writer = conn.writable.getWriter();
    headerDone = true;
    send(new Uint8Array([0, 0]));
    if (payload.length) await writer.write(payload);
    conn.readable.pipeTo(new WritableStream({ write(d) { send(d); }, close() { try { ws.close(); } catch {} }, abort() { try { ws.close(); } catch {} } })).catch(() => { try { ws.close(); } catch {} });
  }
  const enqueue = (c) => { processing = processing.then(() => onChunk(c)).catch(() => { try { ws.close(); } catch {} }); };
  ws.onmessage = (ev) => { if (ev.data instanceof ArrayBuffer) enqueue(new Uint8Array(ev.data)); };
  ws.onclose = () => { try { writer && writer.close(); } catch {} };
  ws.onerror = () => { try { writer && writer.close(); } catch {} };
  const early = req.headers.get('sec-websocket-protocol');
  if (early) { try { const s = early.replace(/-/g, '+').replace(/_/g, '/'); const bin = atob(s + '='.repeat((4 - s.length % 4) % 4)); enqueue(Uint8Array.from(bin, c => c.charCodeAt(0))); } catch {} }
  return response;
});
