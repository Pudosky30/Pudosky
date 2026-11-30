// PUDOSKY: observador de mercado; NO envía órdenes ni usa tokens.
(() => {
  const status = document.getElementById('market-status');
  const price = document.getElementById('market-price');
  const signal = document.getElementById('market-signal');
  const sample = document.getElementById('market-count');
  const symbol = document.getElementById('market-symbol');
  const start = document.getElementById('market-start');
  const stop = document.getElementById('market-stop');
  const list = document.getElementById('market-log');
  let ws = null;
  let ticks = [];
  const setStatus = text => { status.textContent = text; };
  const close = () => {
    if (ws) { const old=ws; ws=null; old.close(); }
    setStatus('Desconectado. Sin órdenes.');
  };
  const mean = values => values.reduce((a,b)=>a+b,0)/values.length;
  function onTick(data) {
    if (ws === null) return;
    const q = Number(data?.tick?.quote);
    if (!Number.isFinite(q)) return;
    ticks.push(q);
    if(ticks.length > 100) ticks.shift();
    price.textContent = q.toString();
    sample.textContent = String(ticks.length);
    // Una señal educativa basada en medias simples; no es una predicción validada.
    if (ticks.length < 30) {
      signal.textContent = 'Recopilando 30 cotizaciones…';
      return;
    }
    const short = mean(ticks.slice(-10));
    const long = mean(ticks.slice(-30));
    const raw = short > long ? 'ALCISTA' : short < long ? 'BAJISTA' : 'NEUTRAL';
    signal.textContent = raw + ' (observación, no orden)';
    if(ticks.length === 30 || ticks.length % 10 === 0) {
      const li = document.createElement('li');
      li.textContent = new Date().toLocaleTimeString('es-CO') + ' · ' + raw + ' · ' + q;
      list.prepend(li);
      while(list.children.length > 12) list.lastElementChild.remove();
    }
  }
  start.addEventListener('click', () => {
    close(); ticks=[]; list.replaceChildren(); price.textContent='—'; sample.textContent='0';
    signal.textContent='Sin señal';
    setStatus('Conectando con cotizaciones públicas…');
    const socket = new WebSocket('wss://api.derivws.com/trading/v1/options/ws/public');
    ws=socket;
    socket.addEventListener('open', () => {
      if(ws!==socket) return;
      setStatus('Conectado a datos públicos de Deriv; sin operaciones');
      socket.send(JSON.stringify({ticks:symbol.value,subscribe:1,req_id:1}));
    });
    socket.addEventListener('message', ev => {
      if(ws!==socket) return;
      try {
        const data=JSON.parse(ev.data);
        if(data.error) { setStatus('Error Deriv: '+String(data.error.message||'consulta rechazada')); close(); return; }
        if(data.msg_type==='tick') onTick(data);
      } catch {setStatus('Respuesta de mercado no reconocida');}
    });
    socket.addEventListener('error', () => {if(ws===socket) setStatus('No se pudo abrir el canal de precios');});
    socket.addEventListener('close', () => {if(ws===socket) {ws=null;setStatus('Conexión cerrada; no se han enviado órdenes');}});
  });
  stop.addEventListener('click',close);
  window.addEventListener('pagehide',close);
})();