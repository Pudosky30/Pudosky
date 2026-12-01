// PUDOSKY V2: estudio de velas cerradas. Solo datos publicos y paper trades.
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const K='pudosky_v2_candles_paper_1', MAX=500;
  const DAILY_KEY='pudosky_v2_daily_limits_v1', DAILY_MAX=5, DAILY_LOSS_STOP=1, DAILY_WIN_GOAL=3;
  const dayKey=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Bogota',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  function daily(){
    const day=dayKey();let value=null;
    try{value=JSON.parse(localStorage.getItem(DAILY_KEY)||'null')}catch{}
    if(!value||value.day!==day)value={day,entries:0,losses:0,wins:0};
    if(!Number.isFinite(value.wins))value.wins=0;
    return value;
  }
  function saveDaily(d){try{localStorage.setItem(DAILY_KEY,JSON.stringify(d))}catch{status('Aviso: no se pudo guardar el límite diario; no utilices esta sesión para tomar decisiones con dinero')}}
  function dailyAllowed(){const d=daily();return d.entries<DAILY_MAX&&d.losses<DAILY_LOSS_STOP&&d.wins<DAILY_WIN_GOAL;}
  function newsAllowed(){return !asset.startsWith('frx')||(news.valid && !news.blocked && Date.now()-news.updated<20*60*1000);}
  async function refreshNews(){
    if(!asset.startsWith('frx')){
      news={updated:Date.now(),valid:true,blocked:false,reason:'Índice sintético: no se aplica calendario macroeconómico',events:[]};
      $('v2-news').textContent=news.reason;return;
    }
    if(newsRequest)return newsRequest;
    const market=asset;
    newsRequest=(async()=>{
      try{
        const resp=await fetch('/api/economic-calendar?symbol='+encodeURIComponent(market),{cache:'no-store'});
        const data=await resp.json();
        if(market!==asset)return;
        if(!resp.ok||!data.ok)throw Error(data.message||'Fuente no disponible');
        const now=Date.now(),events=Array.isArray(data.events)?data.events:[];
        const high=events.filter(e=>e.impact==='High' && Math.abs(Date.parse(e.date)-now)<30*60*1000);
        news={updated:now,valid:true,blocked:high.length>0,reason:high.length?'Noticia de alto impacto cercana: '+high[0].event:'Calendario consultado: sin eventos de alto impacto en la ventana de ±30 minutos',events};
      }catch(err){
        if(market!==asset)return;
        news={updated:Date.now(),valid:false,blocked:true,reason:'Sin verificación de noticias: '+err.message,events:[]};
      }
      $('v2-news').textContent='Filtro económico: '+news.reason+'. Cuando no hay datos fiables, las señales Forex se evalúan solo en sombra.';
    })();
    try{await newsRequest}finally{newsRequest=null}
  }
  // Reglas fijas, evaluadas solo con resultados terminados antes de cada nueva señal.
  const MIN_GROUP=20, BLOCK_BELOW=0.45;
  let ws=null,asset='',lastTick=null,lastRequestedMinute=-1,lastEvaluatedCandle=-1,bootstrapped=false;
  let requestedStop=true,retryCount=0,retryTimer=null,lastReceivedAt=0,watchdog=null;
  const MAX_RETRIES=5;
  let trades=[],pending=null,trade=null,tickNumber=0,previousCandle=null;
  let news={updated:0,valid:false,blocked:true,reason:'Calendario sin consultar',events:[]},newsRequest=null;
  const mean=a=>a.reduce((x,y)=>x+y,0)/a.length;
  const number=x=>Number(x);
  const status=text=>{$('v2-status').textContent=text};
  const emit=(kind,details={})=>window.dispatchEvent(new CustomEvent('pudosky-v2',{detail:{kind,...details}}));
  const precision=x=>Number(x).toFixed(3);
  // Experimental visual idea: historical support/resistance, confirmed only with CLOSED candles.
  // These zones do not represent a proven trading edge.
  function structureStudy(bars,atr){
    const last=bars.at(-1),previous=bars.slice(-22,-1);
    const support=Math.min(...previous.map(b=>b.low));
    const resistance=Math.max(...previous.map(b=>b.high));
    const tolerance=Math.max(atr*0.3,Number.EPSILON);
    const body=Math.abs(last.close-last.open);
    const lowerWick=Math.min(last.open,last.close)-last.low;
    const upperWick=last.high-Math.max(last.open,last.close);
    const bounce=last.low<=support+tolerance&&last.close>last.open&&lowerWick>=body*0.45;
    const rejection=last.high>=resistance-tolerance&&last.close<last.open&&upperWick>=body*0.45;
    const brokeUp=last.close>resistance+tolerance&&last.close>last.open;
    const brokeDown=last.close<support-tolerance&&last.close<last.open;
    const up=bounce||brokeUp,down=rejection||brokeDown;
    return {support,resistance,up,down,pattern: bounce?'REBOTE SOPORTE':rejection?'RECHAZO RESISTENCIA':brokeUp?'RUPTURA RESISTENCIA':brokeDown?'RUPTURA SOPORTE':'SIN CONFIRMACIÓN'};
  }
  const groupKey=t=>t.symbol+'|'+t.direction+'|'+(t.patternType||'OTRO');
  function historyDecision(candidate){
    const group=trades.filter(t=>groupKey(t)===groupKey(candidate) && (t.result==='ACIERTO'||t.result==='FALLO'));
    const wins=group.filter(t=>t.result==='ACIERTO').length;
    const ratio=group.length?wins/group.length:0;
    return {allowed:group.length<MIN_GROUP||ratio>=BLOCK_BELOW,count:group.length,rate:ratio};
  }
  function restore() {
    try {const v=JSON.parse(localStorage.getItem(K)||'[]');trades=Array.isArray(v)?v.filter(x=>x&&Number.isFinite(x.entry)&&Number.isFinite(x.exit)).slice(-MAX):[];}catch{trades=[];}
    render();
  }
  function save(){try{localStorage.setItem(K,JSON.stringify(trades))}catch{status('Almacenamiento local no disponible; exporta el historial')}}
  function render(){
    const accepted=trades.filter(t=>!t.blocked),blocked=trades.filter(t=>t.blocked);
    const wins=accepted.filter(t=>t.result==='ACIERTO').length,losses=accepted.filter(t=>t.result==='FALLO').length;
    const ties=accepted.filter(t=>t.result==='EMPATE').length;
    $('v2-stats').textContent=accepted.length+' pruebas V2 · '+wins+' aciertos · '+losses+' fallos · '+ties+' empates · tasa: '+(wins+losses?(100*wins/(wins+losses)).toFixed(1)+'%':'—')+
      ' · '+blocked.length+' señales omitidas y comprobadas en sombra';
    const shadowWins=blocked.filter(t=>t.result==='ACIERTO').length,shadowLosses=blocked.filter(t=>t.result==='FALLO').length;
    $('v2-learning').textContent='Filtro de errores: se revisan resultados previos de cada dirección y patrón. Con al menos '+MIN_GROUP+' resultados comparables, se omiten señales si su tasa anterior es menor al '+(100*BLOCK_BELOW).toFixed(0)+'%. Comprobaciones en sombra: '+shadowWins+' aciertos y '+shadowLosses+' fallos. Esto no demuestra rentabilidad.';
    $('v2-trade').textContent=trade?(trade.blocked?'Señal omitida; validación en sombra: ':'Prueba simulada: ')+trade.direction+' · '+(tickNumber-trade.tick)+'/5 ticks':pending?'Señal pendiente de siguiente cotización…':'Sin prueba abierta';
    $('v2-trades').replaceChildren();
    for(const t of trades.slice(-20).reverse()){
      const li=document.createElement('li');
      li.textContent=t.time+' · '+(t.blocked?'OMITIDA (sombra)':'V2')+' · '+t.symbol+' · '+t.direction+' · '+(t.patternType||'sin etiqueta')+' · entrada '+t.entry+' · salida '+t.exit+' · '+t.result+' · 5 ticks';
      $('v2-trades').appendChild(li);
    }
    const d=daily();
    $('v2-daily').textContent='Sesión diaria (Colombia): '+d.entries+'/'+DAILY_MAX+' señales utilizadas · '+d.wins+'/'+DAILY_WIN_GOAL+' aciertos · '+d.losses+'/'+DAILY_LOSS_STOP+' fallos · '+(dailyAllowed()?'Se admiten nuevas pruebas':'Sesión finalizada para señales seleccionadas; continúa solo análisis en sombra.');
    $('v2-export').disabled=trades.length===0;
  }
  function ema(arr,period){
    if(arr.length<period)return NaN;
    let v=mean(arr.slice(0,period)),k=2/(period+1);
    for(let i=period;i<arr.length;i++)v=(arr[i]-v)*k+v;
    return v;
  }
  function inspect(source,now){
    const bars=(source||[]).map(c=>({epoch:number(c.epoch),open:number(c.open),high:number(c.high),low:number(c.low),close:number(c.close)}))
      .filter(c=>Object.values(c).every(Number.isFinite)&&c.epoch>0&&c.high>=Math.max(c.open,c.close)&&c.low<=Math.min(c.open,c.close)&&c.high>=c.low)
      .filter(c=>c.epoch+60<=now).sort((a,b)=>a.epoch-b.epoch);
    if(bars.length<55)return {state:'ESPERAR',reason:'Historial insuficiente: '+bars.length+'/55 velas cerradas'};
    const last=bars.at(-1),prev=bars.at(-2);
    if(bars.slice(-55).some((b,i,a)=>i>0&&b.epoch-a[i-1].epoch!==60))return {state:'ESPERAR',reason:'Huecos en las 55 velas; no evaluar'};
    if(now-last.epoch-60>15)return {state:'ESPERAR',reason:'La ultima vela cerrada es antigua'};
    if(last.epoch===lastEvaluatedCandle)return {state:'ESPERAR',reason:'Vela ya evaluada'};
    lastEvaluatedCandle=last.epoch;
    const closes=bars.map(b=>b.close),fast=ema(closes,9),slow=ema(closes,21);
    const tr=bars.map((b,i)=>Math.max(b.high-b.low,Math.abs(b.high-(bars[i-1]?.close??b.open)),Math.abs(b.low-(bars[i-1]?.close??b.open))));
    const atr=mean(tr.slice(-14));
    const body=Math.abs(last.close-last.open),range=last.high-last.low;
    const upper=last.high-Math.max(last.open,last.close),lower=Math.min(last.open,last.close)-last.low;
    const bullish=last.close>last.open,bearish=last.close<last.open;
    const engulfUp=prev.close<prev.open && bullish && last.open<=prev.close && last.close>=prev.open;
    const engulfDown=prev.close>prev.open && bearish && last.open>=prev.close && last.close<=prev.open;
    const breakoutUp=last.close>prev.high,breakoutDown=last.close<prev.low;
    // V2 trajectory filter: use only closed candles and a volatility-scaled
    // 3-candle momentum check. This is experimental, not a profit guarantee.
    const recent=bars.slice(-4,-1);
    const recentUp=recent.filter(b=>b.close>b.open).length;
    const recentDown=recent.filter(b=>b.close<b.open).length;
    const momentum=atr>0?(last.close-bars.at(-4).close)/atr:0;
    const trajectoryUp=recentUp>=2 && momentum>=0.5;
    const trajectoryDown=recentDown>=2 && momentum<=-0.5;
    const quality=range>0 && body/range>=0.6 && atr>0 && range>=0.45*atr && range<=2.5*atr;
    const up=fast>slow && last.close>fast && bullish && (engulfUp||breakoutUp) && upper<=body*0.8 && trajectoryUp && quality;
    const down=fast<slow && last.close<fast && bearish && (engulfDown||breakoutDown) && lower<=body*0.8 && trajectoryDown && quality;
    const structure=structureStudy(bars,atr);
    const videoFilter=$('v2-video-filter')?.checked===true;
    const structureOkUp=structure.up;
    const structureOkDown=structure.down;
    const technicalDirection=up?'ALCISTA':down?'BAJISTA':'ESPERAR';
    const direction=videoFilter && ((up&&!structureOkUp)||(down&&!structureOkDown))?'ESPERAR':technicalDirection;
    const notes='EMA9 '+precision(fast)+' / EMA21 '+precision(slow)+' · ATR14 '+precision(atr)+' · cuerpo '+(range?(100*body/range).toFixed(0):0)+'% · mechas '+precision(upper)+' / '+precision(lower)+' · trayecto 3 velas '+(momentum>=0?'+':'')+momentum.toFixed(2)+' ATR · '+(engulfUp||engulfDown?'envolvente':breakoutUp||breakoutDown?'ruptura':'sin patron validado');
    const patternType=engulfUp||engulfDown?'ENVOLVENTE':breakoutUp||breakoutDown?'RUPTURA':'OTRO';
    const detail=' · soporte '+precision(structure.support)+' · resistencia '+precision(structure.resistance)+' · '+structure.pattern+
      (videoFilter?' · filtro de zonas experimental ACTIVO':' · filtro de zonas experimental INACTIVO');
    return {state:direction,patternType,ema9:fast,ema21:slow,atr14:atr,reason:quality?'Filtros '+(direction==='ESPERAR'?'no coinciden':'confirmados'):'Vela sin calidad suficiente',notes:notes+detail,last};
  }
  function stop(){
    requestedStop=true;
    if(retryTimer){clearTimeout(retryTimer);retryTimer=null}
    if(watchdog){clearInterval(watchdog);watchdog=null}
    if(ws){const x=ws;ws=null;x.close()}
    // Cerrar sin cotizacion final no equivale a pérdida: cancelar.
    pending=null;trade=null;
    $('v2-start').disabled=false;$('v2-symbol').disabled=false;render();
    status('Detenido. No se enviaron órdenes.');
    emit('stop');
  }
  function finish(quote){
    if(!trade||tickNumber-trade.tick<5)return;
    const movement=quote-trade.entry,correct=trade.direction==='ALCISTA'?movement>0:movement<0;
    const result=movement===0?'EMPATE':correct?'ACIERTO':'FALLO';
    trades.push({time:trade.time,symbol:trade.symbol,direction:trade.direction,entry:trade.entry,exit:quote,
      result,blocked:!!trade.blocked,patternType:trade.patternType,candleEpoch:trade.candleEpoch,ema9:trade.ema9,ema21:trade.ema21,atr14:trade.atr14,pattern:trade.pattern});
    trades=trades.slice(-MAX);
    if(!trade.blocked && (result==='FALLO'||result==='ACIERTO')){const d=daily();if(result==='FALLO')d.losses++;if(result==='ACIERTO')d.wins++;saveDaily(d)}
    emit('exit',{blocked:!!trade.blocked,price:quote,epoch:lastTick,direction:trade.direction,result,message:trade.direction+' · '+trade.symbol+' · salida '+quote+' · '+result+' · 5 ticks'});
    trade=null;save();render();
  }
  function tick(data){
    const q=number(data?.tick?.quote),t=number(data?.tick?.epoch);
    if(!Number.isFinite(q)||!Number.isFinite(t)||t<=0)return;
    if(lastTick!==null && t<lastTick)return;
    lastTick=t;tickNumber++;
    // A verified fresh price proves the recovered connection is healthy.
    if(retryCount>0){retryCount=0;status('Conexión recuperada; recibiendo cotizaciones nuevas. Las pruebas incompletas anteriores se descartaron.');}
    emit('tick',{quote:q,epoch:t});
    $('v2-price').textContent=String(q);
    $('v2-ticks').textContent=String(tickNumber);
    if(trade) finish(q);
    else if(pending&&t>pending.signalTime&&t-pending.signalTime<=15) {
      if(!pending.blocked&&!dailyAllowed()){
        pending=null;render();return;
      }
      trade={...pending,entry:q,tick:tickNumber,time:new Date(t*1000).toISOString()};
      emit('entry',{blocked:!!trade.blocked,price:q,epoch:t,direction:trade.direction,message:trade.direction+' · '+trade.symbol+' · precio '+q+' · tick '+tickNumber});
      if(!trade.blocked){const d=daily();d.entries++;saveDaily(d)}
      pending=null;render();
    } else if(pending&&t-pending.signalTime>15) {pending=null;render()}
    const minute=Math.floor(t/60);
    if(asset.startsWith('frx') && Date.now()-news.updated>10*60*1000)refreshNews();
    if(bootstrapped && minute>lastRequestedMinute){
      lastRequestedMinute=minute;
      ws?.send(JSON.stringify({ticks_history:asset,count:90,end:'latest',style:'candles',granularity:60,req_id:2}));
    }
  }
  function connect(recover=false){
    if(!recover){stop();retryCount=0;asset=$('v2-symbol').value;}
    else{
      if(ws){const prior=ws;ws=null;prior.close();}
      pending=null;trade=null;render();
    }
    requestedStop=false;
    if(recover)status('Recuperando datos públicos de '+asset+'; canceladas las pruebas incompletas.');
    emit('reset',{market:asset});
    news={updated:0,valid:false,blocked:true,reason:'Comprobando calendario…',events:[]};
    $('v2-news').textContent=news.reason;
    refreshNews();
    lastTick=null;lastRequestedMinute=-1;lastEvaluatedCandle=-1;tickNumber=0;bootstrapped=false;pending=null;trade=null;
    $('v2-price').textContent='—';$('v2-ticks').textContent='0';$('v2-study').textContent='Descargando velas cerradas…';
    $('v2-symbol').disabled=true;$('v2-start').disabled=true;
    const socket=new WebSocket('wss://api.derivws.com/trading/v1/options/ws/public');ws=socket;
    lastReceivedAt=Date.now();
    if(watchdog)clearInterval(watchdog);
    watchdog=setInterval(()=>{
      if(ws!==socket || requestedStop)return;
      if(Date.now()-lastReceivedAt>45000){
        status('Sin cotizaciones durante 45 segundos: reiniciando canal de mercado.');
        socket.close();
      }
    },10000);
    if(!recover)status('Conectando a datos públicos de Deriv…');
    socket.addEventListener('open',()=>{
      if(ws!==socket)return;
      // No asumir que todos los pares existen o están abiertos en Deriv.
      socket.send(JSON.stringify({active_symbols:'brief',req_id:10}));
      status('Verificando si Deriv ofrece el mercado seleccionado…');
    });
    socket.addEventListener('message',event=>{
      if(ws!==socket)return;
      lastReceivedAt=Date.now();
      try{
        const d=JSON.parse(event.data);
        if(d.error){const reason='Deriv respondió: '+String(d.error.message||'consulta rechazada');status(reason);socket.close();return;}
        if(d.msg_type==='active_symbols'){
          const symbols=Array.isArray(d.active_symbols)?d.active_symbols:[];
          // The current Deriv API uses underlying_symbol, not symbol.
          const market=symbols.find(item=>item.underlying_symbol===asset || item.symbol===asset);
          if(!market){
            status('Deriv no incluyó '+asset+' en la lista de mercados disponibles para esta conexión. Prueba otro instrumento.');
            const old=ws;ws=null;old.close();$('v2-symbol').disabled=false;$('v2-start').disabled=false;requestedStop=true;if(watchdog){clearInterval(watchdog);watchdog=null}
            return;
          }
          if(Number(market.exchange_is_open)===0 || Number(market.is_trading_suspended)===1){
            status('El mercado '+asset+' aparece cerrado o suspendido en Deriv. Intenta de nuevo cuando esté abierto.');
            const old=ws;ws=null;old.close();$('v2-symbol').disabled=false;$('v2-start').disabled=false;requestedStop=true;if(watchdog){clearInterval(watchdog);watchdog=null}
            return;
          }
          socket.send(JSON.stringify({ticks:asset,subscribe:1,req_id:1}));
          socket.send(JSON.stringify({ticks_history:asset,count:90,end:'latest',style:'candles',granularity:60,req_id:3}));
          $('v2-market-info').textContent=asset.startsWith('frx')?
            'Forex: mercado sensible a noticias. El análisis técnico NO incluye todavía un calendario económico automatizado.':
            'Índice sintético: las noticias macroeconómicas no se usan como señal.';
          status('Mercado confirmado por Deriv. Esperando velas cerradas de 1 minuto.');
        }
        if(d.msg_type==='tick')tick(d);
        else if(d.msg_type==='candles'){
          const ts=Math.floor(Date.now()/1000);
          emit('candles',{candles:d.candles});
          const assessment=inspect(d.candles,ts);
          if(!bootstrapped){
            bootstrapped=true;
            lastRequestedMinute=Math.floor(ts/60);
            $('v2-study').textContent='Historial cargado. V2 solo entra tras el próximo cierre de una vela nueva. '+(assessment.notes||'');
            return;
          }
          $('v2-study').textContent='Vela 1m: '+assessment.state+' · '+assessment.reason+' · '+(assessment.notes||'');
          if(assessment.last && assessment.last.epoch===lastEvaluatedCandle)
            emit('analysis',{message:assessment.state+' · '+assessment.reason+' · '+(assessment.notes||'')});
          if(assessment.state!=='ESPERAR' && !trade&&!pending && assessment.last && ts-assessment.last.epoch-60<=15){
            const candidate={direction:assessment.state,symbol:asset,patternType:assessment.patternType};
            const decision=historyDecision(candidate);
            const allowedToday=dailyAllowed();
            const economicOk=newsAllowed();
            pending={...candidate,blocked:!decision.allowed||!allowedToday||!economicOk,candleEpoch:assessment.last.epoch,signalTime:ts,
              ema9:assessment.ema9,ema21:assessment.ema21,atr14:assessment.atr14,pattern:assessment.notes};
            $('v2-study').textContent+=' · Histórico comparable: '+decision.count+' pruebas'+
              (decision.count>=MIN_GROUP?' · aciertos '+(decision.rate*100).toFixed(1)+'%':' · muestra insuficiente')+
              (!economicOk?' · NOTICIAS sin verificar o alto impacto: solo sombra':!allowedToday?' · LÍMITE DIARIO: solo evaluación en sombra':decision.allowed?' · señal V2 virtual':' · OMITIDA; evaluación en sombra');
            emit('signal',{blocked:pending.blocked,message:pending.direction+' · '+pending.patternType+' · '+(pending.blocked?'Solo evaluación en sombra':'Prueba virtual autorizada por filtros')});
            render();
          }
        }
      }catch(e){status('Error de evaluación: '+e.message);}
    });
    socket.addEventListener('close',event=>{
      if(ws!==socket)return;
      ws=null;pending=null;trade=null;render();
      if(watchdog){clearInterval(watchdog);watchdog=null}
      if(requestedStop)return;
      if(retryCount>=MAX_RETRIES){
        requestedStop=true;$('v2-start').disabled=false;$('v2-symbol').disabled=false;
        status('Conexión cerrada (código '+event.code+'). Sin señal nueva. Recuperación automática agotada; pulsa Iniciar V2 para reintentar.');
        emit('stop');return;
      }
      retryCount++;
      const delay=Math.min(30000,2000*Math.pow(2,retryCount-1));
      status('Conexión interrumpida (código '+event.code+'). Reconectando '+retryCount+'/'+MAX_RETRIES+'; no se contarán pruebas incompletas.');
      emit('analysis',{message:'Datos interrumpidos. Se cancela la prueba incompleta; reintento '+retryCount+'/'+MAX_RETRIES});
      retryTimer=setTimeout(()=>{retryTimer=null;if(!requestedStop)connect(true)},delay);
    });
    socket.addEventListener('error',()=>{if(ws===socket)status('Error de conexión a Deriv; esperando reconexión segura.')});
  }
  $('v2-start').addEventListener('click',()=>connect(false));
  $('v2-stop').addEventListener('click',stop);
  $('v2-clear').addEventListener('click',()=>{if(confirm('¿Borrar solo el historial de V2 en este navegador?')){trades=[];save();render()}});
  $('v2-export').addEventListener('click',()=>{
    const keys=['time','symbol','direction','entry','exit','result','blocked','patternType','candleEpoch','ema9','ema21','atr14','pattern'];
    const lines=[keys.join(','),...trades.map(t=>keys.map(k=>JSON.stringify(String(t[k]??''))).join(','))];
    const u=URL.createObjectURL(new Blob(['\uFEFF'+lines.join('\r\n')],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');a.href=u;a.download='pudosky_v2_velas_simulaciones.csv';a.click();
    setTimeout(()=>URL.revokeObjectURL(u),1000);
  });
  window.addEventListener('pagehide',stop);
  restore();
})();