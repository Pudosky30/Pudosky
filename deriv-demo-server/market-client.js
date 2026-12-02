// PUDOSKY — Simulación local sobre cotizaciones públicas de Deriv.
// No se conecta a endpoints de compra/venta ni emplea el token OAuth.
(() => {
  const el = id => document.getElementById(id);
  const status=el('market-status'), price=el('market-price'), signal=el('market-signal');
  const count=el('market-count'), symbol=el('market-symbol');
  const start=el('market-start'), stop=el('market-stop'), list=el('market-log');
  const history=el('sim-history'), stats=el('sim-stats'), pendingText=el('sim-pending');
  const exportButton=el('sim-export'), clearButton=el('sim-clear');
  const STORE='pudosky_simulator_v1', MAX_ROWS=500;
  let ws=null, ticks=[], totalTicks=0, pending=null, openTrade=null, rows=[];
  let previousSignal=null;
  const mean=a=>a.reduce((x,y)=>x+y,0)/a.length;
  const fixed=n=>Number(n).toFixed(4);
  const setStatus=s=>{status.textContent=s;};
  function load() {
    try {
      const data=JSON.parse(localStorage.getItem(STORE)||'[]');
      rows=Array.isArray(data)?data.filter(x=>x&&typeof x==='object'&&Number.isFinite(x.entryPrice)&&Number.isFinite(x.exitPrice)).slice(-MAX_ROWS):[];
    } catch { rows=[]; }
    draw();
  }
  function persist() {
    try {localStorage.setItem(STORE,JSON.stringify(rows));}
    catch {setStatus('Advertencia: el navegador no permite guardar el historial; se conserva durante esta sesión.');}
  }
  function draw() {
    const wins=rows.filter(x=>x.result==='ACIERTO').length;
    const losses=rows.filter(x=>x.result==='FALLO').length;
    const draws=rows.filter(x=>x.result==='EMPATE').length;
    const decided=wins+losses;
    stats.textContent=rows.length+' pruebas cerradas · '+wins+' aciertos · '+losses+' fallos · '+draws+' empates · tasa (sin empates): '+(decided?(100*wins/decided).toFixed(1)+'%':'—');
    history.replaceChildren();
    rows.slice(-30).reverse().forEach(x=>{
      const li=document.createElement('li');
      li.textContent=[x.time,x.symbol,x.direction,'entrada '+x.entryPrice,'salida '+x.exitPrice,x.result,'5 ticks'].join(' · ');
      history.appendChild(li);
    });
    pendingText.textContent=openTrade?'Prueba activa: '+openTrade.direction+' · '+(totalTicks-openTrade.entryTick)+'/5 ticks':
      pending?'Entrada virtual pendiente para la siguiente cotización':'Sin pruebas abiertas';
    exportButton.disabled=rows.length===0;
  }
  function closeConnection() {
    if(ws) {const old=ws;ws=null;old.close();}
    // Una operación incompleta se descarta: no se calcula un resultado artificial.
    openTrade=null;pending=null;
    draw();setStatus('Detenido; no se han enviado órdenes a Deriv.');
  }
  function onTick(data) {
    if(!ws) return;
    const quote=Number(data?.tick?.quote);
    if(!Number.isFinite(quote)) return;
    totalTicks++;ticks.push(quote);if(ticks.length>100)ticks.shift();
    price.textContent=String(quote);count.textContent=String(totalTicks);
    // La entrada solo ocurre en el tick posterior a la señal.
    if(pending && !openTrade) {
      openTrade={...pending,entryPrice:quote,entryTick:totalTicks,time:new Date().toISOString()};
      pending=null;
    } else if(openTrade && totalTicks-openTrade.entryTick>=5) {
      const direction=openTrade.direction;
      const diff=quote-openTrade.entryPrice;
      const outcome=diff===0?'EMPATE':(direction==='ALCISTA'?diff>0:diff<0)?'ACIERTO':'FALLO';
      rows.push({time:openTrade.time,symbol:openTrade.symbol,direction,
        entryPrice:openTrade.entryPrice,exitPrice:quote,result:outcome});
      if(rows.length>MAX_ROWS)rows=rows.slice(-MAX_ROWS);
      openTrade=null;persist();
    }
    if(ticks.length<30) {signal.textContent='Recopilando 30 cotizaciones…';draw();return;}
    const short=mean(ticks.slice(-10)),long=mean(ticks.slice(-30));
    const direction=short>long?'ALCISTA':short<long?'BAJISTA':'NEUTRAL';
    signal.textContent=direction+' (solo observación)';
    if(totalTicks===30||totalTicks%10===0) {
      const li=document.createElement('li');
      li.textContent=new Date().toLocaleTimeString('es-CO')+' · '+direction+' · '+quote;
      list.prepend(li);while(list.children.length>12)list.lastElementChild.remove();
    }
    // Se registra como máximo una prueba a la vez, solo al cambiar dirección.
    // La señal utiliza únicamente precios observados hasta este instante.
    if(!openTrade&&!pending&&direction!=='NEUTRAL'&&direction!==previousSignal) {
      pending={direction,symbol:symbol.value};
    }
    previousSignal=direction;
    draw();
  }
  start.addEventListener('click',()=>{
    closeConnection();ticks=[];totalTicks=0;previousSignal=null;
    list.replaceChildren();price.textContent='—';count.textContent='0';
    signal.textContent='Sin señal';symbol.disabled=true;
    setStatus('Conectando a cotizaciones públicas…');
    const socket=new WebSocket('wss://api.derivws.com/trading/v1/options/ws/public');
    ws=socket;
    socket.addEventListener('open',()=>{
      if(ws!==socket)return;
      setStatus('Recibiendo cotizaciones públicas; simulación local activa (sin órdenes).');
      socket.send(JSON.stringify({ticks:symbol.value,subscribe:1,req_id:1}));
    });
    socket.addEventListener('message',event=>{
      if(ws!==socket)return;
      try {
        const data=JSON.parse(event.data);
        if(data.error) {
          setStatus('Deriv rechazó la cotización: '+String(data.error.message||'error'));
          const old=ws;ws=null;old.close();symbol.disabled=false;return;
        }
        if(data.msg_type==='tick')onTick(data);
      } catch {setStatus('Respuesta de precios no reconocida.');}
    });
    socket.addEventListener('error',()=>{if(ws===socket)setStatus('Error al recibir cotizaciones públicas.');});
    socket.addEventListener('close',()=>{
      if(ws!==socket)return;
      ws=null;symbol.disabled=false;openTrade=null;pending=null;
      draw();setStatus('Canal de precios cerrado; ninguna orden enviada.');
    });
  });
  stop.addEventListener('click',()=>{closeConnection();symbol.disabled=false;});
  clearButton.addEventListener('click',()=>{
    if(!confirm('¿Borrar el historial simulado guardado en este navegador?'))return;
    rows=[];persist();draw();
  });
  exportButton.addEventListener('click',()=>{
    const cols=['time','symbol','direction','entryPrice','exitPrice','result'];
    const csv=[cols.join(','),...rows.map(r=>cols.map(k=>JSON.stringify(String(r[k]??''))).join(','))].join('\r\n');
    const url=URL.createObjectURL(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download='pudosky_simulaciones.csv';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
  window.addEventListener('pagehide',closeConnection);
  load();
})();