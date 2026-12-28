'use strict';
// Times are offsets from the start of the selected recording, in milliseconds.
let from=0, to=0, hoverPlot, dragStart;
const activeAxes=[true,true,true];
const canvas=document.getElementById('graph');
const clamp=(x,min,max)=>Math.max(min,Math.min(x,max));
function zoom(span,anchor=(from+to)/2){
  const max=Math.max(1,trip.duration);
  span=span?Math.min(max,Math.max(50,span)):max;
  from=clamp(anchor-span/2,0,max-span);to=from+span;draw();
}
function indexAt(raw,time) {
  let a=0,b=raw.count;
  while(a<b){const mid=(a+b)>>>1; if(raw.at(mid)<time)a=mid+1;else b=mid}
  return a;
}
function magnitude(raw,i){
  const x=raw.at(i,1),y=raw.at(i,2),z=raw.at(i,3);
  return Math.sqrt(x*x+y*y+z*z)/1000;
}
// Recompute the package logger's gravity estimate from the SD readings for the trace.
// Markers always use the event CSV peaks. Missing samples can change the estimate.
function dynamicSignal(raw) {
  if(raw.motion) return raw.motion;
  const motion=new Uint16Array(raw.count);
  let x=raw.at(0,1)*256,y=raw.at(0,2)*256,z=raw.at(0,3)*256;
  for(let i=0;i<raw.count;i++){
    const a=raw.at(i,1),b=raw.at(i,2),c=raw.at(i,3);
    const dx=a-Math.trunc(x/256),dy=b-Math.trunc(y/256),dz=c-Math.trunc(z/256);
    motion[i]=Math.sqrt(dx*dx+dy*dy+dz*dz);
    x+=Math.trunc((a*256-x)/32);y+=Math.trunc((b*256-y)/32);z+=Math.trunc((c*256-z)/32);
  }
  return raw.motion=motion;
}

// One-sided amplitude of a mean-removed Hann-windowed magnitude trace.
function spectrum(raw,left,right,hz){
  const n=2**Math.floor(Math.log2(Math.min(4096,right-left)));
  if(n<32)return;
  const start=left+Math.floor((right-left-n)/2);
  const re=new Float64Array(n),im=new Float64Array(n);
  let mean=0,gain=0;
  for(let k=0;k<n;k++){
    if(k&&Math.abs(raw.at(start+k)-raw.at(start+k-1)-1000/hz)>1)return;
    mean+=(re[k]=magnitude(raw,start+k))/n;
  }
  for(let k=0;k<n;k++){
    const w=.5-.5*Math.cos(2*Math.PI*k/(n-1));
    gain+=w;re[k]=(re[k]-mean)*w;
  }
  for(let i=1,j=0;i<n;i++){
    let bit=n>>1;
    for(;j&bit;bit>>=1) j^=bit;
    j^=bit;
    if(i<j) [re[i],re[j]]=[re[j],re[i]];
  }
  for(let len=2;len<=n;len*=2){
    for(let j=0;j<len/2;j++){
      const s=Math.sin(-2*Math.PI*j/len),c=Math.cos(-2*Math.PI*j/len);
      for(let i=j;i<n;i+=len){
        const b=i+len/2,ar=c*re[b]-s*im[b],ai=c*im[b]+s*re[b];
        re[b]=re[i]-ar;im[b]=im[i]-ai;re[i]+=ar;im[i]+=ai;
      }
    }
  }
  const amps=Array.from({length:n/2+1},(_,k)=>Math.hypot(re[k],im[k])*(k===0||k===n/2?1:2)/gain);
  return {amps,step:hz/n,begin:raw.at(start),end:raw.at(start+n-1)};
}

function draw() {
  if(!canvas.clientWidth||!to)return;
  const mode=$('mode').value, xyz=mode==='xyz', fft=mode==='fft', shock=mode==='shock';
  const raw=trip.raw, span=to-from, max=trip.duration;
  const style=getComputedStyle(document.documentElement);
  const color=name=>style.getPropertyValue('--'+name).trim();
  const w=canvas.clientWidth, h=canvas.clientHeight, mobile=w<500;
  const dpr=Math.min(3,window.devicePixelRatio||1);
  canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
  const ctx=canvas.getContext('2d');
  ctx.scale(dpr,dpr);
  const margin=fft?57:40, width=w-margin-12, height=h-48;
  const left=raw?indexAt(raw,from):0, right=raw?indexAt(raw,to+0.001):0;
  const spec=fft&&raw?spectrum(raw,left,right,trip.hz):null;
  const events=shock&&(trip.hasAI||!trip.summary)?trip.impacts.filter(e=>e.time>=from&&e.time<=to):[];
  const motion=shock&&raw?dynamicSignal(raw):null;
  const series=xyz?['X','Y','Z']:[''];
  const inks=['teal','blue','orange'];
  const read=(i,j=0)=>xyz?raw.at(i,j+1)/1000:fft?spec.amps[i]:shock?motion[i]/1000:magnitude(raw,i);
  const xTime=time=>margin+width*(time-from)/span;
  const x=i=>fft?margin+width*i/(spec.amps.length-1):xTime(raw.at(i));
  const full=span>=max;
  $('zoomOut').disabled=full;
  $('pan').disabled=full;
  $('pan').value=full?0:1000*from/(max-span);
  for(const btn of all('[data-zoom]')){
    const v=+btn.dataset.zoom*1000;
    btn.disabled=!!v&&v>=max;
    btn.setAttribute('aria-pressed',v?span===v&&!full:full);
  }
  $('chartLegend').innerHTML=xyz?series.map((s,j)=>'<button data-axis="'+j+'" aria-pressed="'+activeAxes[j]+'">'+dot(inks[j])+s+' axis</button>').join(''):
    fft?(spec?'Magnitude · '+elapsed(spec.begin,true)+' – '+elapsed(spec.end,true):'Magnitude spectrum'):
    shock? (raw?'<span>'+dot('teal')+'Dynamic acceleration</span>':'<span>Recorded peaks</span>')+
      (trip.count!==null&&(!trip.summary||trip.hasAI)?'<span>'+dot('orange')+'At or above '+limits.peak+' g</span>':''):
      '<span>'+dot('teal')+'Resultant including gravity</span>';
  all('[data-axis]').forEach(btn=>btn.onclick=()=>{
    const j=+btn.dataset.axis;
    if(!activeAxes[j]||activeAxes.filter(Boolean).length>1)activeAxes[j]=!activeAxes[j];
    draw();
  });
  hoverPlot=null;
  for(const id of ['cross','tip','chartMessage'])show(id,false);
  if((fft&&!spec)||(!events.length&&right===left)){
    $('chartMessage').textContent=fft?'Select a continuous interval of at least 32 samples.':'No signal data in this interval';
    show('chartMessage',true);return;
  }
  let high=0,low=0,peakEvent;
  for(const e of events) if(!peakEvent||e.peak>peakEvent.peak)peakEvent=e;
  if(peakEvent)high=peakEvent.peak;
  // Keep each pixel's extrema in chronological order so short shocks survive zoom-out.
  const traces=series.map((s,j)=>{
    if(xyz&&!activeAxes[j])return [];
    const start=fft?0:left,end=fft?spec.amps.length:right;
    const stride=Math.max(1,Math.floor((end-start)/width)),points=[];
    for(let i=start;i<end;i+=stride){
      let a=i,b=i,lo=read(i,j),hi=lo;
      const stop=Math.min(i+stride,end);
      for(let k=i+1;k<stop;k++){
        const v=read(k,j);
        if(v<lo){lo=v;a=k} if(v>hi){hi=v;b=k}
      }
      if(lo<low)low=lo;if(hi>high)high=hi;
      if(a===b)points.push([x(a),lo]);else if(a<b)points.push([x(a),lo],[x(b),hi]);
      else points.push([x(b),hi],[x(a),lo]);
    }
    return points;
  });
  const approx=Math.max(.00001,(high-low)/5), scale=10**Math.floor(Math.log10(approx));
  const step=scale*([1,1.5,2,2.5,3,4,5,6,8,10].find(v=>v*scale>=approx)||10);
  const ymax=Math.max(step,Math.ceil(high/step)*step),ymin=Math.floor(low/step)*step;
  const y=v=>16+(ymax-v)*height/(ymax-ymin);
  ctx.font='12px "DM Sans", sans-serif';ctx.fillStyle=color('muted');
  function line(x1,y1,x2,y2,ink,dash=[]){
    ctx.beginPath();ctx.setLineDash(dash);ctx.strokeStyle=ink;ctx.lineWidth=1;
    ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();ctx.setLineDash([]);
  }
  ctx.textAlign='right';
  for(let tick=0;tick<=Math.round((ymax-ymin)/step);tick++){
    const v=ymin+step*tick;
    line(margin,y(v),w-12,y(v),color('grid'),v?[4,4]:[]);
    ctx.fillText(+v.toFixed(5)+' g',margin-9,y(v)+4);
  }
  const ticks=mobile?(to>=3600000?2:3):Math.min(8,Math.floor(width/90));
  for(let i=0;i<=ticks;i++){
    const pos=margin+width*i/ticks, ms=from+span*i/ticks;
    ctx.textAlign=i===0?'left':i===ticks?'right':'center';
    const label=fft?+(trip.hz/2*i/ticks).toFixed(1)+' Hz':span<10000?(ms/1000).toFixed(2)+' s':elapsed(ms).slice(to>=3600000?0:3);
    ctx.fillText(label,pos,h-5);
    if(i&&i<ticks)line(pos,16,pos,y(ymin),color('grid'),[3,5]);
  }

  traces.forEach((pts,j)=>{
    if(!pts.length)return;
    ctx.beginPath();
    for(const [u,v] of pts)ctx.lineTo(u,y(v));
    ctx.strokeStyle=color(inks[j]);ctx.lineJoin='round';ctx.lineWidth=xyz?1.2:1.6;
    ctx.stroke();
    if(!xyz){
      ctx.lineTo(pts.at(-1)[0],y(0));ctx.lineTo(pts[0][0],y(0));
      const fade=ctx.createLinearGradient(0,16,0,y(0));
      fade.addColorStop(0,color('teal')+'52');fade.addColorStop(1,color('teal')+'12');
      ctx.fillStyle=fade;ctx.fill();
    }
  });
  if(shock&&trip.count!==null&&(!trip.summary||trip.hasAI)&&limits.peak<ymax)line(margin,y(limits.peak),w-12,y(limits.peak),color('orange')+'a0',[6,5]);
  for(const e of events){
    const isHigh=e.peak>=limits.peak, shade=color(isHigh?'orange':'teal');
    const u=xTime(e.time),v=y(e.peak);
    if(!raw||span>30000)line(u,y(0),u,v,shade);
    if(isHigh||!raw||span<=30000||e===peakEvent){
      ctx.beginPath();ctx.arc(u,v,4.5,0,2*Math.PI);ctx.fillStyle=shade;ctx.fill();
      ctx.lineWidth=1.5;ctx.strokeStyle=color('surface');ctx.stroke();
    }
  }
  if(peakEvent){
    const u=xTime(peakEvent.time),v=y(peakEvent.peak), label=measure(peakEvent.peak);
    ctx.font='bold 12px "DM Sans",sans-serif';ctx.textAlign='center';
    const size=ctx.measureText(label).width+20;
    const l=u+size+12>w?u-size-9:u+9;
    ctx.fillStyle=color('ink');ctx.beginPath();ctx.roundRect(l,v-14,size,26,6);ctx.fill();
    ctx.fillStyle=color('surface');ctx.fillText(label,l+size/2,v+3);
  }
  hoverPlot={margin,width,fft,span,at(px){
    const p=clamp((px-margin)/width,0,1),time=from+span*p;
    if(fft){
      const i=Math.round(p*(spec.amps.length-1));
      return [x(i),fixed(spec.step*i)+' Hz',spec.amps[i].toFixed(5)+' g'];
    }
    let e;
    for(const a of events) if(!e||Math.abs(a.time-time)<Math.abs(e.time-time))e=a;
    if(e&&(!raw||Math.abs(xTime(e.time)-px)<6)) return [xTime(e.time),elapsed(e.time,true),'Impact · '+measure(e.peak)];
    if(!raw||right===left)return;
    let i=clamp(indexAt(raw,time),left,right-1);
    if(i>left&&Math.abs(raw.at(i-1)-time)<Math.abs(raw.at(i)-time))i--;
    return [x(i),elapsed(raw.at(i),true),...series.map((s,j)=>xyz&&!activeAxes[j]?'':s+' '+read(i,j).toFixed(3)+' g').filter(Boolean)];
  }};
}

function bindChart(){
  const position=e=>e.clientX-canvas.getBoundingClientRect().left;
  const hide=()=>{show('tip',false);show('cross',false)};
  canvas.onpointermove=e=>{
    if(!hoverPlot)return;
    const px=position(e),value=hoverPlot.at(px);
    if(!value)return;
    const [pos,time,...lines]=value;
    show('tip',true);show('cross',true);
    $('cross').style.left=pos+'px';
    $('tip').innerHTML='<b>'+time+'</b>'+lines.join('<br>');
    const w=$('tip').offsetWidth;
    $('tip').style.left=(pos+w+16>canvas.clientWidth?Math.max(0,pos-w-10):pos+10)+'px';
  };
  canvas.onpointerleave=hide;
  canvas.onpointercancel=()=>{dragStart=null;hide()};
  canvas.onpointerdown=e=>{
    if(!hoverPlot)return;
    dragStart=position(e);canvas.setPointerCapture(e.pointerId);canvas.onpointermove(e);
  };
  canvas.onpointerup=e=>{
    if(hoverPlot&&!hoverPlot.fft&&dragStart!=null){
      const {margin,width,span}=hoverPlot;
      const at=pos=>from+span*clamp((pos-margin)/width,0,1);
      const a=at(dragStart),b=at(position(e));
      if(Math.abs(dragStart-position(e))>10&&a!==b)zoom(Math.abs(b-a),(a+b)/2);
    }
    dragStart=null;
  };
  $('mode').onchange=draw;
  $('zoomOut').onclick=()=>zoom(0);
  all('[data-zoom]').forEach(btn=>btn.onclick=()=>zoom(+btn.dataset.zoom*1000));
  $('pan').oninput=()=>zoom(to-from, +$('pan').value/1000*(trip.duration-(to-from))+(to-from)/2);
  $('expand').onclick=()=>{
    const expanded=$('signal').classList.toggle('expanded');
    document.body.classList.toggle('locked',expanded);
    $('expand').innerHTML=icon(expanded?'minimize-2':'maximize-2');
    $('expand').title=expanded?'Restore chart':'Expand chart';
    $('expand').setAttribute('aria-label',$('expand').title);
    draw();
  };
  window.addEventListener('keydown',e=>{if(e.key==='Escape'&&$('signal').classList.contains('expanded'))$('expand').click()});
  new ResizeObserver(draw).observe(canvas);
  document.fonts.ready.then(draw);
}
