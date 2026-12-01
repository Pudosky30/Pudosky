// Read-only visual dashboard for V2. Receives only public quote/candle data and
// local simulation events. NEVER calls a trading endpoint.
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const canvas=$('v2-chart'), ctx=canvas?.getContext('2d');
  if(!ctx)return;
  const feed=$('v2-activity'),lastAction=$('v2-action'),legend=$('v2-chart-legend');
  let candles=[],current=null,market='',lastPrice=null,events=[],markers=[];
  const fmt=x=>Number(x).toLocaleString('es-CO',{maximumFractionDigits:5});
  const time=epoch=>new Date(epoch*1000).toLocaleTimeString('es-CO',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'America/Bogota'});
  function push(type,message){
    const entry={type,message,time:new Date().toLocaleTimeString('es-CO',{timeZone:'America/Bogota'})};
    events.unshift(entry);events=events.slice(0,25);
    feed.replaceChildren();
    for(const e of events){
      const li=document.createElement('li');
      li.textContent=e.time+' · '+e.type+' · '+e.message;
      feed.append(li);
    }
    lastAction.textContent=type+' · '+message;
  }
  const valid=x=>Number.isFinite(x.open)&&Number.isFinite(x.close)&&Number.isFinite(x.high)&&Number.isFinite(x.low);
  function paint(){
    const dpr=Math.min(window.devicePixelRatio||1,2);
    const width=Math.max(320,canvas.clientWidth||620),height=330;
    canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.fillStyle='#111d2e';ctx.fillRect(0,0,width,height);
    const base=candles.slice(-43),bars=current?[...base,current]:base;
    if(!bars.length){
      ctx.fillStyle='#a9bed0';ctx.font='15px system-ui';
      ctx.fillText('Esperando velas de Deriv…',18,45);return;
    }
    const padL=15,padR=78,top=16,bottom=33;
    const areaW=width-padL-padR,areaH=height-top-bottom;
    let min=Math.min(...bars.map(b=>b.low)),max=Math.max(...bars.map(b=>b.high));
    if(min===max){min-=0.0001;max+=0.0001;}
    const span=max-min,extra=span*0.1;
    min-=extra;max+=extra;
    const y=v=>top+(max-v)/(max-min)*areaH;
    ctx.strokeStyle='#284059';ctx.lineWidth=1;
    ctx.font='11px system-ui';ctx.fillStyle='#b9c9d7';
    for(let i=0;i<=4;i++){
      const v=min+(max-min)*i/4,py=y(v);
      ctx.beginPath();ctx.moveTo(padL,py);ctx.lineTo(width-padR+5,py);ctx.stroke();
      ctx.fillText(fmt(v),width-padR+11,py+4);
    }
    const step=areaW/bars.length,candleWidth=Math.max(3,Math.min(11,step*0.6));
    bars.forEach((b,i)=>{
      const x=padL+(i+0.5)*step,up=b.close>=b.open;
      ctx.strokeStyle=up?'#49d39b':'#fa7b80';ctx.fillStyle=ctx.strokeStyle;
      ctx.lineWidth=1.2;ctx.beginPath();ctx.moveTo(x,y(b.high));ctx.lineTo(x,y(b.low));ctx.stroke();
      const rectY=Math.min(y(b.open),y(b.close)),rectH=Math.max(2,Math.abs(y(b.open)-y(b.close)));
      ctx.fillRect(x-candleWidth/2,rectY,candleWidth,rectH);
      if(i%Math.max(1,Math.floor(bars.length/6))===0){
        ctx.fillStyle='#b9c9d7';ctx.fillText(time(b.epoch),Math.max(4,x-17),height-10);
      }
    });
    // Markers use the recorded quote and epoch of each actual simulation event.
    // They are not real Deriv contract fills.
    for(const marker of markers){
      const index=bars.findIndex(b=>b.epoch===Math.floor(marker.epoch/60)*60);
      if(index<0 || marker.price<min || marker.price>max)continue;
      const mx=padL+(index+0.5)*step,my=y(marker.price);
      const isEntry=marker.type==='entry';
      const colour=isEntry?(marker.direction==='ALCISTA'?'#42e8a0':'#ff8b8b'):(marker.result==='ACIERTO'?'#42e8a0':marker.result==='FALLO'?'#ff8b8b':'#f0c96a');
      ctx.fillStyle=colour;ctx.strokeStyle='#0d1420';ctx.lineWidth=1.5;
      ctx.beginPath();
      if(isEntry){
        const up=marker.direction==='ALCISTA',sign=up?-1:1;
        ctx.moveTo(mx,my);ctx.lineTo(mx-6,my+sign*11);ctx.lineTo(mx+6,my+sign*11);
      }else{
        ctx.arc(mx,my,5,0,Math.PI*2);
      }
      ctx.closePath();ctx.fill();ctx.stroke();
      ctx.fillStyle=colour;ctx.font='bold 10px system-ui';
      const lbl=isEntry?'E':marker.result==='ACIERTO'?'✓':marker.result==='FALLO'?'×':'=';
      ctx.fillText(lbl,Math.min(width-padR-13,mx+7),Math.max(12,Math.min(height-bottom-3,my-9)));
    }
    if(lastPrice!==null && lastPrice>=min && lastPrice<=max){
      ctx.strokeStyle='#f0c96a';ctx.setLineDash([4,3]);ctx.beginPath();
      ctx.moveTo(padL,y(lastPrice));ctx.lineTo(width-padR,y(lastPrice));ctx.stroke();ctx.setLineDash([]);
      ctx.fillStyle='#f0c96a';ctx.fillText(fmt(lastPrice),width-padR+11,y(lastPrice)-5);
    }
    legend.textContent='Mercado '+market+' · '+candles.length+' velas cerradas · '+markers.length+' marcas de simulación · E = entrada virtual; ✓ = acierto; × = fallo; = = empate. Triángulo verde alcista y rojo bajista. Datos Deriv; ninguna orden ejecutada.';
  }
  function replaceCandles(payload){
    const epochNow=Math.floor(Date.now()/1000);
    const seen=new Map();
    for(const row of payload||[]){
      const c={epoch:Number(row.epoch),open:Number(row.open),high:Number(row.high),low:Number(row.low),close:Number(row.close)};
      if(Number.isFinite(c.epoch)&&c.epoch>0&&valid(c)&&c.epoch+60<=epochNow)seen.set(c.epoch,c);
    }
    candles=[...seen.values()].sort((a,b)=>a.epoch-b.epoch).slice(-90);
    if(current && candles.some(c=>c.epoch===current.epoch))current=null;
    paint();
  }
  function onQuote(quote,epoch){
    if(!Number.isFinite(quote)||!Number.isFinite(epoch))return;
    lastPrice=quote;
    const bucket=Math.floor(epoch/60)*60;
    if(!current || current.epoch!==bucket){
      // Visual live candle is separate from historical closed-candle strategy inputs.
      current={epoch:bucket,open:quote,high:quote,low:quote,close:quote};
    }else{
      current.high=Math.max(current.high,quote);
      current.low=Math.min(current.low,quote);
      current.close=quote;
    }
    paint();
  }
  window.addEventListener('pudosky-v2',e=>{
    const d=e.detail||{};
    if(d.kind==='reset'){market=d.market||'';candles=[];current=null;lastPrice=null;events=[];markers=[];feed.replaceChildren();push('SESIÓN','Conectando datos; operaciones reales deshabilitadas');paint();}
    if(d.kind==='candles')replaceCandles(d.candles);
    if(d.kind==='tick')onQuote(d.quote,d.epoch);
    if(d.kind==='analysis')push('VELA M1',d.message||'Evaluación recibida');
    if(d.kind==='signal')push(d.blocked?'DESCARTADA':'SEÑAL',d.message||'Señal calculada');
    if(d.kind==='entry'){
      if(Number.isFinite(d.price)&&Number.isFinite(d.epoch)){
        markers.push({type:'entry',price:d.price,epoch:d.epoch,direction:d.direction,blocked:!!d.blocked});
        markers=markers.slice(-100);paint();
      }
      push(d.blocked?'ENTRADA SOMBRA':'ENTRADA SIMULADA',d.message||'Entrada virtual');
    }
    if(d.kind==='exit'){
      if(Number.isFinite(d.price)&&Number.isFinite(d.epoch)){
        markers.push({type:'exit',price:d.price,epoch:d.epoch,result:d.result,blocked:!!d.blocked});
        markers=markers.slice(-100);paint();
      }
      push(d.blocked?'CIERRE SOMBRA':'CIERRE SIMULADO',d.message||'Salida virtual');
    }
    if(d.kind==='stop')push('DETENIDO','No se ejecutaron compras ni ventas en Deriv');
  });
  window.addEventListener('resize',paint);paint();
})();