// Servidor local para ver/probar PokéPrecio en el PC: http://localhost:8765
// Sirve www/ y toma tesseract (lib/) de node_modules, que vive FUERA de OneDrive:
//   %LOCALAPPDATA%\PokePrecio\node_modules  (lo instala "Ver en PC.bat" la primera vez)
const http = require('http');
const fs = require('fs');
const path = require('path');

const PUERTO = +process.env.PUERTO || 8765;
const WWW = path.join(__dirname, '..', 'www');
const MODULOS = [
  process.env.POKEPRECIO_MODULES,
  path.join(__dirname, '..', 'node_modules'),
  path.join(process.env.LOCALAPPDATA || '', 'PokePrecio', 'node_modules'),
].find((p) => p && fs.existsSync(path.join(p, 'tesseract.js')));
if (!MODULOS) { console.error('Falta tesseract.js: ejecuta "Ver en PC.bat" para instalarlo.'); process.exit(1); }

const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2','.webmanifest': 'application/manifest+json' };

function resolver(url) {
  const p = decodeURIComponent(url.split('?')[0]);
  if (p === '/lib/tesseract.min.js' || p === '/lib/worker.min.js') return path.join(MODULOS, 'tesseract.js', 'dist', path.basename(p));
  if (p.startsWith('/lib/core/')) return path.join(MODULOS, 'tesseract.js-core', path.basename(p));
  const f = path.normalize(path.join(WWW, p === '/' ? 'index.html' : p));
  return f.startsWith(WWW) ? f : null;
}

/* ---------- sincronización con el celular (www/sync.js) ---------- */
const { unirTodo } = require(path.join(WWW, 'sync.js'));
const DATOS = path.join(process.env.LOCALAPPDATA || __dirname, 'PokePrecio');
const ARCHIVO = path.join(DATOS, 'coleccion-pc.json'), CONF = path.join(DATOS, 'sync.json');
fs.mkdirSync(DATOS, { recursive: true });
const huella = (txt) => require('crypto').createHash('sha1').update(txt).digest('hex').slice(0, 16);
const leerJSON =(f, def) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return def; } };
if (!fs.existsSync(CONF)) fs.writeFileSync(CONF, JSON.stringify({ codigo: String(require('crypto').randomInt(100000, 1000000)) }));
const CODIGO = leerJSON(CONF, {}).codigo;
const ipLocal = () => {
  const ips = Object.values(require('os').networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
  return ips.find((a) => a.startsWith('192.168.')) || ips[0] || '127.0.0.1'; // 192.168.* = WiFi de la casa, no adaptadores virtuales
};
const esLocal = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, X-Codigo', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS' };
const json = (res, code, d) => { res.writeHead(code, { ...CORS, 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };

function api(req, res) {
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
  if (req.url === '/api/hola') return json(res, 200, { app: 'CardCalc' }); // para que el celular encuentre el PC si cambió de dirección (no da datos)
  if (req.url === '/api/info') return esLocal(req) ? json(res, 200, { direccion: `${ipLocal()}:${PUERTO}`, codigo: CODIGO }) : json(res, 403, {});
  if (req.url !== '/api/sync' || req.method !== 'POST') return json(res, 404, {});
  if (!esLocal(req) && req.headers['x-codigo'] !== CODIGO) return json(res, 403, { error: 'código incorrecto' });
  let cuerpo = '';
  req.on('data', (d) => { cuerpo += d; if (cuerpo.length > 20e6) req.destroy(); });
  req.on('end', () => {
    let entrante;
    try { entrante = JSON.parse(cuerpo); if (!Array.isArray(entrante.coleccion) && typeof entrante.ver !== 'string') throw 0; } catch { return json(res, 400, { error: 'datos inválidos' }); }
    const antes = leerJSON(ARCHIVO, { coleccion: [], borradas: {} }), txtAntes = JSON.stringify(antes), ver = huella(txtAntes);
    // pedido ligero: el celular no cambió nada y solo pregunta si aquí cambió algo
    if (!Array.isArray(entrante.coleccion)) return json(res, 200, entrante.ver === ver ? { igual: true, _ver: ver } : { ...antes, _ver: ver });
    const u = unirTodo(antes, entrante), txt = JSON.stringify(u); // las apps viejas solo mandan la colección
    json(res, 200, { ...u, _ver: huella(txt) });
    if (txt === txtAntes) return; // sin cambios: ni escribir el disco ni llenar el registro cada 20 s
    fs.writeFileSync(`${ARCHIVO}.tmp`, txt); fs.renameSync(`${ARCHIVO}.tmp`, ARCHIVO); // atómico: un corte no deja el archivo a medias
    console.log(`${new Date().toLocaleTimeString()} ${esLocal(req) ? 'PC' : req.socket.remoteAddress.replace('::ffff:', '')}: trae ${entrante.coleccion.length}, quedan ${u.coleccion.length}`);
  });
}

http.createServer((req, res) => {
  if (req.url.startsWith('/api/')) return api(req, res);
  const f = resolver(req.url);
  if (!f || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('no existe'); }
  res.writeHead(200, { 'Content-Type': TIPOS[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(f).pipe(res);
}).listen(PUERTO, '0.0.0.0', () => console.log(`Celular (misma WiFi): direccion ${ipLocal()}:${PUERTO} - codigo ${CODIGO}\nPokéPrecio en http://localhost:${PUERTO}  (Ctrl+C para cerrar)`));
