import http from 'node:http';
import { randomBytes, createHash } from 'node:crypto';

const CLIENT_ID = process.env.DERIV_CLIENT_ID || '';
const BASE = (process.env.PUBLIC_BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const PORT = Number(process.env.PORT || 3000);
const REDIRECT = BASE + '/callback';
const pending = new Map();
const sessions = new Map();
const random = () => randomBytes(32).toString('base64url');
const digest = value => createHash('sha256').update(value).digest('base64url');
const secure = BASE.startsWith('https:');
function cookie(value, erase=false) {
  return 'pudosky_demo_sid=' + (erase ? '' : value) + '; Path=/; HttpOnly; SameSite=Lax; ' +
    (secure ? 'Secure; ' : '') + 'Max-Age=' + (erase ? '0' : '3600');
}
function headers(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self' wss://api.derivws.com; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
}
function html(res, status, body) {
  headers(res);
  res.writeHead(status, {'Content-Type':'text/html; charset=utf-8'});
  res.end('<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="deriv-site-verification" content="46881978a87155ad690a78e08786129d64e953449832271fdb02447f72c39b9c"></head><meta name="viewport" content="width=device-width, initial-scale=1"><title>PUDOSKY DEMO</title><style>body{font:17px system-ui;background:#101827;color:#fff;max-width:600px;margin:40px auto;padding:22px}a,button{color:#8ee7cc}button{color:#111;padding:12px}p{line-height:1.6}</style><h1>PUDOSKY TRADING · DEMO</h1>' + body + '<p>Sin compras, ventas ni transferencias. No es un bot de operaciones en esta etapa.</p></html>');
}
function redirect(res, to, setCookie) {
  headers(res);
  if (setCookie) res.setHeader('Set-Cookie',setCookie);
  res.writeHead(303,{Location:to}); res.end();
}
function getSid(req) {
  const match = (req.headers.cookie || '').match(/(?:^|;\s*)pudosky_demo_sid=([^;]+)/);
  return match ? match[1] : '';
}
function demoAccounts(json) {
  const list = Array.isArray(json?.data) ? json.data : Array.isArray(json?.data?.accounts) ? json.data.accounts : [];
  return list.filter(a => ['demo','virtual','practice'].includes(String(a.account_type ?? a.type ?? '').toLowerCase()) || a.is_demo === true || a.is_virtual === true)
    .map(a=>({type:String(a.account_type ?? a.type ?? 'demo'),currency:String(a.currency ?? ''),id:String(a.id ?? a.account_id ?? '').slice(0,64)}));
}
async function listDemo(token) {
  const resp = await fetch('https://api.derivws.com/trading/v1/options/accounts', {
    headers:{Authorization:'Bearer '+token,Accept:'application/json'}, signal:AbortSignal.timeout(15000)
  });
  if (!resp.ok) throw Error('Consulta de cuentas falló: HTTP '+resp.status);
  return demoAccounts(await resp.json());
}
function clean() {
  for (const [k,v] of pending) if (v.exp < Date.now()) pending.delete(k);
  for (const [k,v] of sessions) if (v.exp < Date.now()) sessions.delete(k);
}
const server = http.createServer(async (req,res)=>{
  clean();
  const url = new URL(req.url || '/',BASE);
  try {
    if (req.method === 'GET' && url.pathname === '/api/economic-calendar') {
      const reply=(code,obj)=>{headers(res);res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});return res.end(JSON.stringify(obj));};
      const allowed={'frxEURUSD':['EUR','USD'],'frxGBPUSD':['GBP','USD'],'frxUSDJPY':['USD','JPY'],'frxAUDUSD':['AUD','USD']};
      const symbol=url.searchParams.get('symbol')||'';
      if(!Object.hasOwn(allowed,symbol))return reply(400,{ok:false,message:'Par de Forex no compatible'});
      const key=process.env.FMP_API_KEY||'';
      if(!key)return reply(503,{ok:false,message:'Calendario sin configurar en Render: falta FMP_API_KEY. Se bloquean señales Forex seleccionadas.'});
      const now=new Date();
      const from=new Date(now.getTime()-24*3600*1000).toISOString().slice(0,10);
      const to=new Date(now.getTime()+24*3600*1000).toISOString().slice(0,10);
      const endpoint=new URL('https://financialmodelingprep.com/stable/economic-calendar');
      endpoint.searchParams.set('from',from);
      endpoint.searchParams.set('to',to);
      endpoint.searchParams.set('apikey',key);
      try{
        const response=await fetch(endpoint,{signal:AbortSignal.timeout(10000),headers:{Accept:'application/json'}});
        if(!response.ok)return reply(503,{ok:false,message:'Fuente del calendario no disponible (HTTP '+response.status+')'});
        const raw=await response.json();
        if(!Array.isArray(raw))return reply(503,{ok:false,message:'La fuente no devolvió un calendario verificable'});
        // FMP publica marcas temporales del calendario en UTC.
        if(!raw.length)return reply(503,{ok:false,message:'El proveedor no entregó eventos; no puede validarse la ausencia de noticias de impacto'});
        const currencies=allowed[symbol];
        const events=raw.filter(e=>currencies.includes(String(e.currency||'').toUpperCase()))
          .map(e=>({date:String(e.date||'').replace(' ','T')+'Z',event:String(e.event||'').slice(0,160),
            impact:String(e.impact||''),currency:String(e.currency||'')}))
          .filter(e=>Number.isFinite(Date.parse(e.date)) && ['High','Medium','Low'].includes(e.impact));
        return reply(200,{ok:true,source:'Financial Modeling Prep',symbol,events,checked_at:now.toISOString()});
      }catch{return reply(503,{ok:false,message:'No se pudo verificar el calendario; señales Forex bloqueadas para selección'})}
    }
    if (req.method === 'GET' && url.pathname === '/v2-dashboard.js') {
      headers(res);
      res.writeHead(200, {'Content-Type':'text/javascript; charset=utf-8'});
      const {readFile} = await import('node:fs/promises');
      return res.end(await readFile(new URL('./v2-dashboard.js',import.meta.url),'utf8'));
    }
    if (req.method === 'GET' && url.pathname === '/candles-v2.js') {
      headers(res);
      res.writeHead(200, {'Content-Type':'text/javascript; charset=utf-8'});
      const {readFile} = await import('node:fs/promises');
      return res.end(await readFile(new URL('./candles-v2.js',import.meta.url),'utf8'));
    }
    if (req.method === 'GET' && url.pathname === '/velas-v2') {
      return html(res,200,`<p><a href="/mercados">Volver a estrategia V1</a></p>
      <h2>PUDOSKY V2 · estudio de velas cerradas</h2>
      <p>Estudia velas OHLC completas de 1 minuto, EMA 9/21, ATR14, mechas, cuerpo, envolventes y rupturas. No ejecuta contratos en Deriv. La V1 conserva su historial independiente.</p>
      <label>Mercado: <select id="v2-symbol"><option value="1HZ100V">Volatility 100 (1s)</option><option value="R_100">Volatility 100</option><option value="frxEURUSD">EUR/USD (Forex)</option><option value="frxGBPUSD">GBP/USD (Forex)</option><option value="frxUSDJPY">USD/JPY (Forex)</option><option value="frxAUDUSD">AUD/USD (Forex)</option></select></label>
      <p><button id="v2-start">Iniciar V2</button> <button id="v2-stop">Detener</button></p>
      <p id="v2-status" role="status">Desconectado.</p>
      <p><label><input type="checkbox" id="v2-video-filter"> Activar filtro experimental de soportes, resistencias y rechazo de velas</label></p>
      <p>Opcional, desactivado inicialmente: compara la última vela cerrada con máximos y mínimos de las 21 velas anteriores. Una señal solo pasa si coincide con un rebote/rechazo o ruptura de zona. No es una estrategia demostrada ni replica todas las reglas del video.</p>
      <p id="v2-market-info">En Forex, las noticias pueden afectar al precio. Esta versión aún NO consulta noticias ni calendario económico; solo estudia velas y datos de mercado disponibles.</p>
      <p>Precio: <strong id="v2-price">—</strong> · Ticks: <strong id="v2-ticks">0</strong></p>
      <h3>Gráfico de velas M1 en vivo</h3>
      <p>Velas anteriores cerradas y vela actual en formación. La línea amarilla representa la última cotización. El gráfico muestra datos públicos recibidos de Deriv.</p>
      <div style="background:#111d2e;border:1px solid #34536b;border-radius:10px;padding:8px;">
        <canvas id="v2-chart" width="600" height="330" style="display:block;width:100%;height:330px;"></canvas>
      </div>
      <p id="v2-chart-legend" style="font-size:13px;color:#b9c9d7">Esperando velas…</p>
      <p id="v2-study">Esperando datos de velas.</p>
      <h3>Actividad del bot: señales, entradas y cierres</h3>
      <p><strong>Solo simulaciones. Ninguna compra o venta ejecutada en Deriv.</strong></p>
      <p id="v2-action" role="status">Sin actividad</p>
      <ol id="v2-activity" style="font-size:13px;max-height:300px;overflow:auto;"></ol>
      <h3>Simulaciones V2 (5 ticks, sin dinero)</h3>
      <p id="v2-stats">Sin pruebas</p><p id="v2-trade">Sin prueba abierta</p>
      <p id="v2-daily">Sesión diaria: máximo 5 señales virtuales, objetivo de 3 aciertos y parada después de 1 fallo. No se garantizan ganancias.</p>
      <p id="v2-news">Calendario económico: pendiente de verificación (Forex pasa a evaluación en sombra si no hay datos fiables).</p>
      <p id="v2-learning">Filtro de resultados anteriores: esperando datos.</p>
      <p><button id="v2-export">Exportar historial CSV</button> <button id="v2-clear">Borrar historial V2</button></p>
      <ol id="v2-trades"></ol>
      <p>V2 permite hasta 5 pruebas seleccionadas al día (hora de Colombia), se detiene al llegar a 3 aciertos o después de 1 fallo; las señales adicionales pueden seguir estudiándose virtualmente en sombra. Este límite funciona en este navegador y no controla otras sesiones ni operaciones reales. V2 compara señales del mismo mercado, dirección y tipo de patrón contra resultados anteriores: con 20 pruebas de esa categoría y acierto inferior al 45%, omite la señal y sigue evaluándola en sombra sin ordenar contratos. Esta regla es experimental y no garantiza más aciertos. Solo se evalúa una prueba virtual por señal validada en vela cerrada; una señal puede terminar en ESPERAR. Las pruebas abiertas se cancelan al interrumpir datos. Se guardan hasta 500 pruebas en el navegador. La tasa de aciertos no mide rentabilidad ni considera pagos.</p>
      <script src="/v2-dashboard.js" defer></script>
      <script src="/candles-v2.js" defer></script>`);
    }
    if (req.method === 'GET' && url.pathname === '/market-client.js') {
      headers(res);
      res.writeHead(200, {'Content-Type':'text/javascript; charset=utf-8'});
      const {readFile} = await import('node:fs/promises');
      return res.end(await readFile(new URL('./market-client.js',import.meta.url),'utf8'));
    }
    if (req.method === 'GET' && url.pathname === '/mercados') {
      return html(res,200,`<p><a href="/">Volver a cuenta DEMO</a></p><h2>Observador de cotizaciones en tiempo real</h2>
      <p><a href="/velas-v2">Abrir la estrategia V2: análisis de velas cerradas</a></p><p>Datos públicos de Deriv. La señal compara medias de 10 y 30 ticks; la entrada virtual se toma en la siguiente cotización y la salida cinco ticks después. No son contratos de Deriv: no hay ejecución, pagos ni ganancias monetarias calculadas.</p>
      <label>Activo: <select id="market-symbol"><option value="1HZ100V">Volatility 100 (1s)</option><option value="R_100">Volatility 100</option></select></label>
      <p><button id="market-start">Iniciar observación</button> <button id="market-stop">Detener</button></p>
      <p id="market-status" role="status">Desconectado</p>
      <p>Último precio: <strong id="market-price">—</strong></p>
      <p>Cotizaciones: <strong id="market-count">0</strong></p>
      <p>Señal indicativa: <strong id="market-signal">Sin señal</strong></p>
      <h3>Resultados de simulaciones (sin dinero)</h3>
      <p id="sim-stats">Sin simulaciones.</p><p id="sim-pending">Sin pruebas abiertas</p>
      <p><button id="sim-export">Exportar CSV</button> <button id="sim-clear">Borrar historial local</button></p>
      <p>Solo se evalúa si la dirección fue correcta al quinto tick. Los empates se excluyen de la tasa. Una tasa de aciertos no implica rentabilidad; no se modelan contratos, payouts ni comisiones.</p>
      <ol id="sim-history"></ol><p>El historial se guarda en este navegador (máximo 500 pruebas). Se pierde al limpiar datos del sitio.</p>
      <h3>Historial de señales de esta sesión</h3><ul id="market-log"></ul>
      <script src="/market-client.js" defer></script>`);
    }
    if (req.method === 'GET' && url.pathname === '/health') {
      headers(res);res.writeHead(200,{'Content-Type':'application/json'});
      return res.end(JSON.stringify({ok:true,mode:'DEMO-identification-only',orders_enabled:false}));
    }
    if (req.method === 'GET' && url.pathname === '/') {
      const s=sessions.get(getSid(req));
      if (!s) return html(res,200,'<p>Este servidor permite identificar cuentas DEMO de Deriv. Para consultar cuentas, Deriv requiere el permiso trade, aunque aquí no existen órdenes.</p><p><a href="/login">Conectar cuenta de prueba</a></p><p><a href="/mercados">Ver estrategia V1</a> · <a href="/velas-v2">Estudiar velas con V2</a></p>');
      const items=s.accounts.map(a=>'<li>'+a.type.replace(/[^a-z0-9]/gi,'')+' · '+a.currency.replace(/[^a-z0-9]/gi,'')+' · ID '+a.id.replace(/[^a-z0-9-]/gi,'')+'</li>').join('');
      return html(res,200,'<p>Autenticación realizada. Cuentas DEMO identificadas: '+s.accounts.length+'.</p><ul>'+items+'</ul><p>No se muestra ninguna cuenta real, ni el saldo. Si no hay cuentas DEMO, no se habilita ninguna acción.</p><p><a href="/mercados">Ver cotizaciones públicas (sin órdenes)</a></p><form method="post" action="/logout"><button>Desconectar</button></form>');
    }
    if (req.method === 'GET' && url.pathname === '/login') {
      if (!CLIENT_ID || !secure) return html(res,503,'<p>Falta configurar DERIV_CLIENT_ID o una URL pública HTTPS.</p>');
      const sid=random(),state=random(),verifier=random()+random();
      pending.set(state,{sid,verifier,exp:Date.now()+600000});
      const q = new URLSearchParams({response_type:'code',client_id:CLIENT_ID,redirect_uri:REDIRECT,scope:'trade',state,code_challenge:digest(verifier),code_challenge_method:'S256'});
      return redirect(res,'https://auth.deriv.com/oauth2/auth?'+q,cookie(sid));
    }
    if (req.method === 'GET' && url.pathname === '/callback') {
      const state=url.searchParams.get('state');
      const p=state ? pending.get(state) : null;
      if(state) pending.delete(state);
      if (url.searchParams.has('error')) return html(res,400,'<p>Deriv rechazó o canceló la autorización.</p>');
      if (!p || p.exp<Date.now() || p.sid!==getSid(req) || !url.searchParams.get('code'))
        return html(res,400,'<p>Retorno no válido o vencido. Reintenta desde el inicio.</p>');
      const body = new URLSearchParams({grant_type:'authorization_code',client_id:CLIENT_ID,code:url.searchParams.get('code'),code_verifier:p.verifier,redirect_uri:REDIRECT});
      const r=await fetch('https://auth.deriv.com/oauth2/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body,signal:AbortSignal.timeout(15000)});
      if(!r.ok) return html(res,502,'<p>Deriv no aceptó el intercambio de autorización. HTTP '+r.status+'.</p>');
      const obj=await r.json();
      if(typeof obj.access_token!=='string' || !Number.isFinite(Number(obj.expires_in)) || Number(obj.expires_in)<=0)
        return html(res,502,'<p>La respuesta de Deriv no fue válida.</p>');
      const accounts=await listDemo(obj.access_token);
      sessions.set(p.sid,{accounts,exp:Date.now()+Math.min(Number(obj.expires_in)*1000,3600000)});
      return redirect(res,'/',cookie(p.sid));
    }
    if (req.method === 'POST' && url.pathname === '/logout') {
      sessions.delete(getSid(req));return redirect(res,'/',cookie('',true));
    }
    return html(res,404,'<p>Ruta no encontrada.</p>');
  } catch (err) {
    console.error('Error no sensible:',err.message);
    return html(res,502,'<p>Problema al verificar la conexión; no se han enviado órdenes.</p>');
  }
});
if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href) {
  server.listen(PORT,'0.0.0.0',()=>console.log('PUDOSKY DEMO servidor listo en puerto '+PORT));
}
export { server, demoAccounts };
