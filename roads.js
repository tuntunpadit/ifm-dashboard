'use strict';

// Road rows use sample time. Event timestamps point at the start of an impact.
// Keep classification independent from both package grades and review limits.
const roadLabels = {PLAIN_ROAD:'Plain road', SPEED_BREAKER:'Speed breaker', POTHOLE:'Pothole',
  UNKNOWN:'Unknown', SMOOTH:'Smooth road', HIGHWAY:'Highway'};
const roadPatterns = {STEADY:'Light movement', BUMP:'Isolated bump', REPEATED:'Repeated impacts',
  SUSTAINED:'Sustained vibration', MODEL_SHOCK:'Strong shock with model support', INVALID:''};
const patternClass = {STEADY:'PLAIN_ROAD', BUMP:'SPEED_BREAKER', REPEATED:'POTHOLE',
  SUSTAINED:'POTHOLE', MODEL_SHOCK:'POTHOLE', INVALID:'UNKNOWN'};
const roadKeys = t => t.roadVersion===2 ? ['PLAIN_ROAD','SPEED_BREAKER','POTHOLE','UNKNOWN']
                                      : ['SMOOTH','HIGHWAY','POTHOLE','UNKNOWN'];
const roadReasons = {
  OK:'', QUIET:'Too little movement', PARTIAL:'Short final interval',
  GAP:'Missing samples', CLIPPED:'Sensor limit reached', UNCERTAIN:'Weak match'
};
const roadFields = ['t_ms','samples','road','level','peak_mg','rms_mg','longest_1g_us','votes','trees','quality'];

function validRoadRow(r) {
  const {samples:n,road,quality,level,votes,pattern}=r;
  if (pattern===undefined) {
    const eligible = quality==='OK'||quality==='UNCERTAIN';
    return ['SMOOTH','HIGHWAY','POTHOLE','UNKNOWN'].includes(road) &&
      (road==='UNKNOWN')===(quality!=='OK') &&
      (eligible ? n===400&&votes>0&&[1,2].includes(level) : level===0&&votes===0);
  }
  if (!Object.hasOwn(patternClass,pattern)||patternClass[pattern]!==road) return false;
  if (quality==='QUIET') return n===400&&pattern==='STEADY'&&!level&&!votes;
  if (quality==='OK') return n===400&&pattern!=='INVALID'&&[1,2].includes(level);
  return ['GAP','CLIPPED','PARTIAL'].includes(quality)&&pattern==='INVALID'&&!level&&!votes;
}

async function readRoads(file,t) {
  const rows=[];
  let samples=0;
  await readTable(file, roadFields, row => {
    for (const key of roadFields) {
      if (key==='road'||key==='quality') continue;
      row[key]=numeric(row[key]);
      if (!Number.isSafeInteger(row[key])||row[key]<0) throw Error('Invalid road measurement');
    }
    const {t_ms,samples:n,road,quality,peak_mg,rms_mg,longest_1g_us,votes,trees}=row;
    if (!Object.hasOwn(roadLabels,road)||!Object.hasOwn(roadReasons,quality)||
        t_ms!==rows.length*1000||samples!==rows.length*400||n<1||n>400||
        !trees||votes>trees||rms_mg>peak_mg||peak_mg>60000||longest_1g_us>n*2500||
        !validRoadRow(row)||
        (quality==='PARTIAL'&&n===400)) throw Error('Inconsistent road interval');
    samples+=n;
    rows.push(row);
  });
  if (!rows.length) throw Error('No road intervals');
  if ((t.summary && t.summary.samples!==samples)||(t.raw && t.raw.count!==samples))
    t.issues.push('ROAD.CSV length differs from the recording');
  if (rows.some(r=>r.quality==='GAP'||r.quality==='CLIPPED'))
    t.issues.push('Road intervals with missing or clipped samples');
  t.roads=rows;
  t.roadSource='On device';
}

// Match the firmware's three-bump / two-hard-bump history across seconds.
// Use absolute sample indices here instead of the STM32's saturating ages.
function bumpHistory() {
  return {load:0,loaded:new Uint8Array(400),last:-Infinity,older:-Infinity,
    lastHard:-Infinity,lastAbove:-Infinity,hard:false,repeated:false};
}

function trackBump(h,j,mag) {
  const i=j%400;
  h.load-=h.loaded[i];
  h.loaded[i]=mag>=1000?1:0;
  h.load+=h.loaded[i];
  if(mag<1000) return;
  if(j-h.lastAbove>40){
    h.repeated=j-h.older<800;
    h.older=h.last;
    h.last=j;
    h.hard=false;
  }
  h.lastAbove=j;
  if(mag>=4000&&!h.hard){
    h.hard=true;
    if(j-h.lastHard<800) h.repeated=true;
    h.lastHard=j;
  }
}

// Road v2 replay mirrors Core/Src/road_model.c using integer truncation.
// Data stays in the browser. A gap between samples invalidates replay because
// old logs do not say which gravity state to use after a missing block.
function replayRoads(raw) {
  const model=roadForest, rows=[], gravity=[0,0,0], lags=[1,4,16,64];
  const history=new Int32Array(64*3);
  let bumps=bumpHistory(),initial=true;
  for(let start=0;start<raw.count;start+=400) {
    let repeated=false,sustained=false;
    const n=Math.min(400,raw.count-start), lag=[0,0,0,0];
    let peak=0,sum=0,squares=0,active=0,above=0,longest=0,run=0,block=0,largest=0,clip=false;
    for(let i=0;i<n;i++) {
      const j=start+i;
      if (raw.at(j)!==Math.floor(j*2.5)) return null;
      const pos=(i&63)*3;
      let mag2=0;
      const x=raw.at(j,1),y=raw.at(j,2),z=raw.at(j,3);
      for(let k=0;k<4 && i>=lags[k];k++){
        const p=((i-lags[k])&63)*3;
        lag[k]+=Math.floor(Math.sqrt((x-history[p])**2+(y-history[p+1])**2+(z-history[p+2])**2));
      }
      history[pos]=x; history[pos+1]=y; history[pos+2]=z;
      for(let axis=0;axis<3;axis++){
        const v=history[pos+axis];
        if(Math.abs(v)>16050) return null;
        if(v>=15988||v<=-15989) clip=true;
        if(initial) gravity[axis]=v*256;
        mag2+=(v-Math.trunc(gravity[axis]/256))**2;
        gravity[axis]+=Math.trunc((v*256-gravity[axis])/32);
      }
      initial=false;
      const mag=Math.floor(Math.sqrt(mag2));
      trackBump(bumps,j,mag);
      if(mag>=1000) {
        repeated ||= bumps.repeated;
        sustained ||= bumps.load>=120;
      }
      squares+=mag*mag; peak=Math.max(peak,mag); sum+=mag;
      if(mag>=500) active++;
      if(mag>=1000){ above++; longest=Math.max(longest,++run) } else run=0;
      block+=mag;
      if((i+1)%40===0){largest=Math.max(largest,block);block=0}
    }
    const rms=Math.floor(Math.sqrt(Math.floor(squares/n)));
    const row={t_ms:start*2.5,samples:n,road:'UNKNOWN',level:0,peak_mg:peak,rms_mg:rms,
      longest_1g_us:longest*2500,votes:0,trees:model.trees,
      quality:clip?'CLIPPED':n<400?'PARTIAL':rms<model.quiet?'QUIET':'OK',pattern:'INVALID'};
    if(clip||n<400) {
      bumps=bumpHistory();
      initial=true;
    } else if(row.quality==='QUIET') {
      row.pattern='STEADY';
    } else {
      row.level=peak>=4000||longest>=40?2:1;
      const v=lag.map((s,i)=>Math.floor(s/(400-lags[i])));
      const f=[peak,rms,Math.floor(sum/400),Math.floor(100*peak/rms),active,above,longest,
        Math.floor(100*largest/sum),...v,...v.slice(0,3).map(u=>Math.floor(100*u/Math.max(1,v[3])))];
      for(let p of model.roots){
        let node=model.nodes[p];
        while(node[0]>=0){
          p=f[node[0]]<=node[1]?p+1:node[2];
          node=model.nodes[p];
        }
        if(node[1]===2) row.votes++;
      }
      const shock=peak>=4000&&active>=model.active&&row.votes>=model.minVotes;
      row.pattern=repeated?'REPEATED':sustained?'SUSTAINED':shock?'MODEL_SHOCK':above?'BUMP':'STEADY';
    }
    row.road=patternClass[row.pattern];
    rows.push(row);
  }
  return rows;
}

function attachRoads(t) {
  if(!t.roads && t.raw && !t.files.includes('ROAD.CSV') && t.hz===400 &&
      (!t.sensor||t.sensor==='LIS2DW12') && (!t.range||t.range===16)){
    t.roads=replayRoads(t.raw);
    if(t.roads) t.roadSource=t.demo?'Demo replay':'Browser replay';
  }
  if(!t.roads) return;
  t.roadVersion=t.roads[0].pattern===undefined?1:2;
  const stats={};
  for(const key of roadKeys(t)) stats[key]={samples:0,strongest:null};
  for(const r of t.roads){
    const s=stats[r.road];
    s.samples+=r.samples;
    if(!s.strongest || r.peak_mg>s.strongest.peak_mg) s.strongest=r;
  }
  const last=t.roads.at(-1);
  // Count actual samples, including Unknown and any short final interval.
  // Allocate the leftover tenths to the largest remainders so rounded
  // percentages add up to 100% even for a three-way split.
  const groups=Object.values(stats);
  const total=groups.reduce((sum,g)=>sum+g.samples,0);
  const tenths=g=>Math.floor(g.samples*1000/total);
  const remainder=g=>g.samples*1000%total;
  const extra=1000-groups.reduce((sum,g)=>sum+tenths(g),0);
  groups.sort((a,b)=>remainder(b)-remainder(a)).forEach((g,i)=>{
    const units=tenths(g)+(i<extra?1:0);
    g.share=!g.samples?'0%':g.samples===total?'100%':
      units===0?'<0.1%':units===1000?'>99.9%':(units/10).toFixed(1)+'%';
  });
  t.roadStats=stats;
  t.roadEnd=last.t_ms+last.samples*2.5;
  t.duration=Math.max(t.duration,Math.floor(t.roadEnd));
}

function roadAt(t,ms) {
  if(!t.roads||ms<0||ms>=t.roadEnd) return null;
  return t.roads[Math.floor(ms/1000)];
}

function roadText(r,compact=false) {
  if(!r) return '—';
  return roadLabels[r.road]+(r.level?(compact?' · L':' · Level ')+r.level:'');
}

function roadDuration(samples) {
  if(!samples) return '0 s';
  if(samples<4) return '<0.01 s';
  return +(samples/400).toFixed(2)+' s';
}
