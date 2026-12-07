// Servidor local de desarrollo: imita las rutas de Vercel. Uso: npm run dev
const http = require('http'), { URL } = require('url');
const routes = { '/api/dropi': require('./api/dropi'), '/api/login': require('./api/login'), '/api/page': require('./api/page'), '/api/adj': require('./api/adj'), '/api/mcp': require('./api/mcp') };
const rewrites = { '/': '/api/page?p=veltrix', '/pedidos-dropi': '/api/page?p=panel', '/subir-pedido': '/api/page?p=pedido', '/panel-golden': '/api/page?p=golden', '/trazabilidad': '/api/page?p=trazabilidad', '/theme.css': '/api/page?p=theme', '/mcp': '/api/mcp' };
http.createServer((req, res) => {
  let u = new URL(req.url, 'http://localhost');
  if (rewrites[u.pathname]) { const t = new URL(rewrites[u.pathname], 'http://localhost'); t.searchParams.forEach((v, k) => u.searchParams.set(k, v)); u = new URL(t.pathname + '?' + u.searchParams, 'http://localhost'); }
  const fp = require('path').join(__dirname, 'public', require('path').basename(u.pathname));
  if (u.pathname !== '/' && require('fs').existsSync(fp) && require('fs').statSync(fp).isFile()) {
    const t = { '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' }[require('path').extname(fp)] || 'application/octet-stream';
    res.setHeader('Content-Type', t); return res.end(require('fs').readFileSync(fp));
  }
  const h = routes[u.pathname]; if (!h) { res.statusCode = 404; return res.end('404'); }
  let raw = ''; req.on('data', (c) => (raw += c)); req.on('end', () => {
    req.query = Object.fromEntries(u.searchParams);
    const ct = req.headers['content-type'] || '';
    req.body = /json/.test(ct) && raw ? JSON.parse(raw) : raw;
    res.status = (c) => { res.statusCode = c; return res; };
    res.json = (o) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); };
    Promise.resolve(h(req, res)).catch((e) => { res.statusCode = 500; res.end(String(e)); });
  });
}).listen(process.env.PORT || 3000, () => console.log('VELTRIX en http://localhost:' + (process.env.PORT || 3000)));
