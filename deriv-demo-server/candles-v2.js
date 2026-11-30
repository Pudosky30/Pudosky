// PUDOSKY V2: estudio de velas cerradas. Solo datos publicos y paper trades.
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const K='pudosky_v2_candles_paper_1', MAX=500;
  let ws=null,asset='',lastTick=null,lastRequestedMinute=-1,lastEvaluatedCandle=-1,bootstrapped=false;
  let trades=[],pending=null,trade=null,tickNumber=0,previousCandle=null;
  const mean=a=>a.reduce((x,y)=>x+y,0)/a.length;
  const number=x=>Number(x);
  const status=text=>{$('v2-status').textContent=text};
  const precision=x=>Number(x).toFixed(3);
  function restore() {
    try {const v=JSON.parse(localStorage.getItem(K)||'[]');trades=Array.isArray(v)?v.filter(x=>x&&Number.isFinite(x.entry)&&Number.isFinite(x.exit)).slice(-MAX):[];}catch{trades=[];}
    render();
  }
  function save(){try{localStorage.setItem(K,JSON.stringify(trades))}catch{status('Almacenamiento local no disponible; exporta el historial')}}
  function render(){
    const wins=trades.filter(t=>t.result==='ACIERTO').length,losses=trades.filter(t=>t.result==='FALLO').length;
    const ties=trades.filter(t=>t.result==='EMPATE').length;
    $('v2-stats').textContent=trades.length+' cierres · '+wins+' aciertos · '+losses+' fallos · '+ties+' empates · tasa: '+(wins+losses?(100*wins/(wins+losses)).toFixed(1)+'%':'—');
    $('v2-trade').textContent=trade?'Prueba abierta: '+trade.direction+' · '+(tickNumber-trade.tick)+'/5 ticks':pending?'Señal confirmada. Esperando próximo tick…':'Sin prueba abierta';
    $('v2-trades').replaceChildren();
    for(const t of trades.slice(-20).reverse()){
      const li=document.createElement('li');
      li.textContent=t.time+' · '+t.symbol+' · '+t.direction+' · entrada '+t.entry+' · salida '+t.exit+' · '+t.result+' · 5 ticks';
      $('v2-trades').appendChild(li);
    }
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
    const quality=range>0 && body/range>=0.55 && atr>0 && range>=0.45*atr && range<=2.5*atr;
    const up=fast>slow && last.close>fast && bullish && (engulfUp||breakoutUp) && upper<=body*0.8 && quality;
    const down=fast<slow && last.close<fast && bearish && (engulfDown||breakoutDown) && lower<=body*0.8 && quality;
    const direction=up?'ALCISTA':down?'BAJISTA':'ESPERAR';
    const notes='EMA9 '+precision(fast)+' / EMA21 '+precision(slow)+' · ATR14 '+precision(atr)+' · cuerpo '+(range?(100*body/range).toFixed(0):0)+'% · mechas '+precision(upper)+' / '+precision(lower)+' · '+(engulfUp||engulfDown?'envolvente':breakoutUp||breakoutDown?'ruptura':'sin patron validado');
    return {state:direction,ema9:fast,ema21:slow,atr14:atr,reason:quality?'Filtros '+(direction==='ESPERAR'?'no coinciden':'confirmados'):'Vela sin calidad suficiente',notes,last};
  }
  function stop(){
    if(ws){const x=ws;ws=null;x.close()}
    // Cerrar sin cotizacion final no equivale a pérdida: cancelar.
    pending=null;trade=null;
    $('v2-start').disabled=false;$('v2-symbol').disabled=false;render();
    status('Detenido. No se enviaron órdenes.');
  }
  function finish(quote){
    if(!trade||tickNumber-trade.tick<5)return;
    const movement=quote-trade.entry,correct=trade.direction==='ALCISTA'?movement>0:movement<0;
    const result=movement===0?'EMPATE':correct?'ACIERTO':'FALLO';
    trades.push({time:trade.time,symbol:trade.symbol,direction:trade.direction,entry:trade.entry,exit:quote,
      result,candleEpoch:trade.candleEpoch,ema9:trade.ema9,ema21:trade.ema21,atr14:trade.atr14,pattern:trade.pattern});
    trades=trades.slice(-MAX);trade=null;save();render();
  }
  function tick(data){
    const q=number(data?.tick?.quote),t=number(data?.tick?.epoch);
    if(!Number.isFinite(q)||!Number.isFinite(t)||t<=0)return;
    if(lastTick!==null && t<lastTick)return;
    lastTick=t;tickNumber++;
    $('v2-price').textContent=String(q);
    $('v2-ticks').textContent=String(tickNumber);
    if(trade) finish(q);
    else if(pending&&t>pending.signalTime&&t-pending.signalTime<=15) {
      trade={...pending,entry:q,tick:tickNumber,time:new Date(t*1000).toISOString()};
      pending=null;render();
    } else if(pending&&t-pending.signalTime>15) {pending=null;render()}
    const minute=Math.floor(t/60);
    if(bootstrapped && minute>lastRequestedMinute){
      lastRequestedMinute=minute;
      ws?.send(JSON.stringify({ticks_history:asset,count:90,end:'latest',style:'candles',granularity:60,req_id:2}));
    }
  }
  $('v2-start').addEventListener('click',()=>{
    stop();asset=$('v2-symbol').value;
    lastTick=null;lastRequestedMinute=-1;lastEvaluatedCandle=-1;tickNumber=0;bootstrapped=false;pending=null;trade=null;
    $('v2-price').textContent='—';$('v2-ticks').textContent='0';$('v2-study').textContent='Descargando velas cerradas…';
    $('v2-symbol').disabled=true;$('v2-start').disabled=true;
    const socket=new WebSocket('wss://api.derivws.com/trading/v1/options/ws/public');ws=socket;
    status('Conectando a datos públicos de Deriv…');
    socket.addEventListener('open',()=>{
      if(ws!==socket)return;
      socket.send(JSON.stringify({ticks:asset,subscribe:1,req_id:1}));
      socket.send(JSON.stringify({ticks_history:asset,count:90,end:'latest',style:'candles',granularity:60,req_id:3}));
      status('Datos públicos conectados. Esperando cierres de velas de 1 minuto.');
    });
    socket.addEventListener('message',event=>{
      if(ws!==socket)return;
      try{
        const d=JSON.parse(event.data);
        if(d.error){status('Error Deriv: '+String(d.error.message||'consulta rechazada'));stop();return;}
        if(d.msg_type==='tick')tick(d);
        else if(d.msg_type==='candles'){
          const ts=Math.floor(Date.now()/1000);
          const assessment=inspect(d.candles,ts);
          if(!bootstrapped){
            bootstrapped=true;
            lastRequestedMinute=Math.floor(ts/60);
            $('v2-study').textContent='Historial cargado. V2 solo entra tras el próximo cierre de una vela nueva. '+(assessment.notes||'');
            return;
          }
          $('v2-study').textContent='Vela 1m: '+assessment.state+' · '+assessment.reason+' · '+(assessment.notes||'');
          if(assessment.state!=='ESPERAR' && !trade&&!pending && assessment.last && ts-assessment.last.epoch-60<=15){
            pending={direction:assessment.state,symbol:asset,candleEpoch:assessment.last.epoch,signalTime:ts,
              ema9:assessment.ema9,ema21:assessment.ema21,atr14:assessment.atr14,pattern:assessment.notes};
            render();
          }
        }
      }catch(e){status('Error de evaluación: '+e.message);}
    });
    socket.addEventListener('close',()=>{if(ws===socket)stop()});
    socket.addEventListener('error',()=>{if(ws===socket)status('Conexión de datos interrumpida')});
  });
  $('v2-stop').addEventListener('click',stop);
  $('v2-clear').addEventListener('click',()=>{if(confirm('¿Borrar solo el historial de V2 en este navegador?')){trades=[];save();render()}});
  $('v2-export').addEventListener('click',()=>{
    const keys=['time','symbol','direction','entry','exit','result','candleEpoch','ema9','ema21','atr14','pattern'];
    const lines=[keys.join(','),...trades.map(t=>keys.map(k=>JSON.stringify(String(t[k]??''))).join(','))];
    const u=URL.createObjectURL(new Blob(['\uFEFF'+lines.join('\r\n')],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');a.href=u;a.download='pudosky_v2_velas_simulaciones.csv';a.click();
    setTimeout(()=>URL.revokeObjectURL(u),1000);
  });
  window.addEventListener('pagehide',stop);
  restore();
})();