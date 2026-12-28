'use strict';

const rate = 400;
const supported = ['DAT.CSV','EVT.CSV','AI.CSV','SUMMARY.CSV','EVT.TXT','ROAD.CSV'];
const pad = n => String(n).padStart(2,'0');
const grades=new Map(Object.entries({LOW_IMPACT:'Low', HIGH_IMPACT:'High', LOW:'Low', MEDIUM:'Medium', HIGH:'High'}));
const grade = value => grades.get(value)||'';
const fixed = value => Number.isFinite(value) ? value.toFixed(2) : '—';

function elapsed(ms, precision = false) {
  if (!Number.isFinite(ms)) return '—';
  const seconds = Math.floor(ms / 1000);
  const clock = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(pad).join(':');
  return precision ? clock + '.' + String(Math.floor(ms % 1000)).padStart(3, '0') : clock;
}

function tripDate(text) {
  const parts = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d):(\d\d)/.exec(text);
  if (!parts) return null;
  // Treat the logger's calendar as local wall time even on PCs in another timezone.
  const [,y,m,d,h,min,s] = parts.map(Number);
  const date = new Date(Date.UTC(y,m-1,d,h,min,s));
  if (date.toISOString().slice(0,19) !== text.slice(0,19).replace(' ','T')) return null;
  return date.toLocaleDateString('en-GB',{timeZone:'UTC',weekday:'long',day:'numeric',month:'long',year:'numeric'})
    + ' · ' + [h,min,s].map(pad).join(':');
}

function localTime() {
  const d = new Date();
  return [d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join('-') + ' ' +
    [d.getHours(),d.getMinutes(),d.getSeconds()].map(pad).join(':');
}

// Read large SD logs incrementally. A chunk may end inside any field.
async function eachLine(file, read) {
  const reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
  let tail = '';
  try {
    for (;;) {
      const {value,done} = await reader.read();
      if (done) break;
      const lines = (tail + value).split('\n');
      tail = lines.pop();
      if (tail.length > 8192) throw Error('Unexpected line length in '+file.name);
      for (const line of lines) if (line.trim()) read(line.trim());
    }
    if (tail.trim()) read(tail.trim());
  } finally { reader.releaseLock(); }
}

function numeric(value) {
  if (value == null || value.trim() === '' || !Number.isFinite(+value)) throw Error('Missing or invalid reading');
  return +value;
}

async function readTable(file, required, accept, metadata) {
  let names;
  let line = 0;
  try {
    await eachLine(file, text => {
      line++;
      const fields = text.split(',').map(s => s.trim());
      if (text.startsWith('#')) {
        if (metadata) metadata(fields);
        return;
      }
      if (!names) {
        names = fields;
        if (required.some(name => !names.includes(name))) throw Error('Unexpected column names');
        return;
      }
      if (fields.length !== names.length) throw Error('Incomplete row');
      const row = Object.create(null);
      names.forEach((key,index) => row[key] = fields[index]);
      accept(row);
    });
    if (!names) throw Error('Empty file');
  } catch (e) { throw Error(file.name+' line '+line+' · '+e.message); }
}

function eventRow(row, packageEvent) {
  const type = packageEvent ? +row.toppled ? 'Toppled' : +row.upright ? 'Upright' : 'Impact'
    : row.kind === 'FREEFALL' ? 'Free fall' : 'Impact';
  const time = packageEvent ? numeric(row.time_us)/1000 : numeric(row.t_ms);
  const measured = grade(row.severity);
  const aiGrade = grade(row.ai_grade);
  if (time < 0 || +row.peak_mg<0 || +row.rms_mg<0 || (type === 'Impact' && !measured) ||
      (packageEvent && (![row.impact,row.toppled,row.upright].every(f=>f==='0'||f==='1')||
        +row.impact + +row.toppled + +row.upright !== 1 || measured==='Medium' ||
        (row.ai_grade && (!aiGrade||aiGrade==='Medium'||type!=='Impact')))))
    throw Error('Unknown grade or time');
  return {time, type, measured, aiGrade, peak:numeric(row.peak_mg)/1000,
    rms:numeric(row.rms_mg)/1000, duration:packageEvent ? numeric(row.duration_ms) : numeric(row.dur_us)/1000,
    tilt:+row.settled_tilt_deg || 0, clipped:!!(+row.clipped || +row.sat), truncated:!!+row.truncated};
}

async function readRaw(file, trip) {
  const size = 65536;
  const pages = [];
  let header = false, count = 0, previous = -1, gaps = 0;
  await eachLine(file, text => {
    if (!header) {
      if (text.replaceAll(' ','') !== 't_ms,label,x_mg,y_mg,z_mg') throw Error('Unexpected DAT.CSV header');
      header = true;
      return;
    }
    const fields = text.split(',');
    if (fields.length !== 5) throw Error('Incomplete DAT.CSV row '+(count+2));
    const time = numeric(fields[0]);
    if (!Number.isInteger(time)||time<0||time>2147483647||time<previous) throw Error('Invalid DAT.CSV timestamps');
    if (previous >= 0 && time - previous > 5) gaps++;
    previous = time;
    if (count % size === 0) pages.push(new Int32Array(size*4));
    const page = pages[pages.length-1], pos = count % size * 4;
    page[pos] = time;
    for (let j=1;j<=3;j++) {
      const value=numeric(fields[j+1]);
      if (!Number.isInteger(value)||Math.abs(value)>32768) throw Error('Invalid acceleration in DAT.CSV');
      page[pos+j]=value;
    }
    count++;
  });
  if (!count) throw Error('DAT.CSV has no readings');
  if (gaps) trip.issues.push('Gaps in the raw timeline');
  trip.raw = {count, at(i,j=0) {return pages[Math.floor(i/size)][(i%size)*4+j]}};
  trip.duration = Math.max(trip.duration,previous);
}

async function readTrip(name, files) {
  const t = {name, files:Object.keys(files), ai:[],legacy:[],duration:0,issues:[],hz:rate};
  if (files['EVT.CSV']) await readTable(files['EVT.CSV'],['kind','severity','peak_mg','t_ms','dur_us','rms_mg'],
    row => t.legacy.push(eventRow(row,false)), fields => {
      if (fields[0] === '#trip_start') {
        t.start = fields[1];
        t.trusted = fields[2]==='SET';
        t.hz = numeric(fields[3]);
        if(t.hz<=0||t.hz>100000)throw Error('Invalid sample rate');
        if (!name && +fields[4]) t.name = 'TRIP'+fields[4].padStart(4,'0');
      }
      if (fields[0] === '#sensor') {t.sensor = fields[1]; t.range = +fields[3]}
      if (fields[0] === '#trip_end') {
        t.ended = true;
        t.duration = +fields[2]*1000 || 0;
        t.verdict = fields.at(-1);
      }
      if (fields[0] === '#capture_errors') {
        t.errors = fields.slice(1).map(numeric);
        if (t.errors.some(Boolean)) t.issues.push('Sensor capture errors recorded');
      }
    });
  if (files['AI.CSV']) await readTable(files['AI.CSV'],['time_us','impact','toppled','upright','severity','ai_grade','peak_mg','rms_mg','duration_ms'],
    row => t.ai.push(eventRow(row,true)));
  if (files['SUMMARY.CSV']) {
    await readTable(files['SUMMARY.CSV'],['elapsed_ms','samples','discontinuities','low_impacts','high_impacts','topples','tipped_ms','clipped_samples','ai_scored','ai_disagreements','strongest_mg','vibration_rms_mg','upright_reference_ready','presently_tipped'],
      row => {
        if (t.summary) throw Error('Choose one summary per trip');
        const summary = {};
        for (const [k,v] of Object.entries(row)) {
          summary[k]=numeric(v);
          if(!Number.isSafeInteger(summary[k])||summary[k]<0)throw Error('Invalid summary value');
        }
        t.summary=summary;
        t.duration=summary.elapsed_ms;
        if (summary.discontinuities) t.issues.push('Sensor stream interrupted');
        if (summary.clipped_samples) t.issues.push('Clipped samples limit the peak measurement');
      });
    if (!t.summary) throw Error('Empty SUMMARY.CSV');
  }
  if (files['DAT.CSV']) await readRaw(files['DAT.CSV'],t);
  if (files['ROAD.CSV']) {
    try { await readRoads(files['ROAD.CSV'],t) }
    catch(e) {
      if (!t.raw && !t.summary && !files['AI.CSV'] && !files['EVT.CSV']) throw e;
      t.issues.push('Road estimates unavailable · '+e.message);
    }
  }
  if (files['EVT.TXT']) {
    await eachLine(files['EVT.TXT'], line => {
      if (!t.start && line.startsWith('# TRIP START')) {
        t.start=line.match(/\[(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)/)?.[1];
        t.trusted=line.includes('clock=SET');
      }
      if (line.startsWith('=== TRIP SUMMARY')) t.verdict ||= line.match(/VERDICT=(\w+)/)?.[1];
    });
  }
  if (!t.raw && !t.roads && !t.summary && !files['EVT.CSV'] && !files['AI.CSV']) throw Error('Select the whole trip folder or the CSV files inside it.');
  t.name ||= 'Imported trip';
  t.hasAI = !!files['AI.CSV'];
  if (!t.summary) t.issues.push(t.hasAI ? 'Trip summary missing' : 'Legacy or partial recording');
  if (!t.raw) t.issues.push('Raw readings unavailable');
  if (!t.hasAI && t.summary) t.issues.push('AI event file missing');
  if (t.summary && t.raw && t.summary.samples!==t.raw.count) t.issues.push('Raw sample count differs from summary');
  if (files['EVT.CSV'] && (!t.ended || t.errors?.length!==4)) t.issues.push('Missing end-of-trip diagnostics');
  if (!files['EVT.CSV']) t.issues.push('Original event log missing');
  return finishTrip(t);
}

function finishTrip(t) {
  attachRoads(t);
  t.ai.sort((a,b)=>a.time-b.time);
  t.legacy.sort((a,b)=>a.time-b.time);
  t.events = t.hasAI ? t.ai : t.legacy;
  t.impacts = t.events.filter(e => e.type === 'Impact');
  t.duration = Math.max(t.duration,t.events.at(-1)?.time||0,t.legacy.at(-1)?.time||0);
  const s=t.summary;
  t.count=s ? s.low_impacts+s.high_impacts : t.files.includes('EVT.CSV')||t.hasAI ? t.impacts.length : null;
  t.peak=s ? s.strongest_mg/1000 : t.impacts.reduce((m,e)=>Math.max(m,e.peak),0);
  t.topples=s?.topples ?? (t.hasAI ? t.ai.filter(e=>e.type==='Toppled').length : null);
  t.rms=s ? s.vibration_rms_mg/1000 : null;
  t.scored=t.impacts.filter(e=>e.aiGrade);
  if (s && t.hasAI && (t.count!==t.impacts.length || t.scored.length!==s.ai_scored ||
      t.ai.filter(e=>e.type==='Toppled').length!==s.topples ||
      t.impacts.filter(e=>e.measured==='High').length!==s.high_impacts ||
      t.scored.filter(e=>e.measured!==e.aiGrade).length!==s.ai_disagreements ||
      Math.round(t.impacts.reduce((max,e)=>Math.max(max,e.peak),0)*1000)!==s.strongest_mg)) t.issues.push('Package events differ from summary');
  if (s && !s.samples) t.issues.push('Empty recording');
  if(t.events.some(e=>e.truncated))t.issues.push('Truncated event window');
  if(t.events.some(e=>e.clipped)&&!s?.clipped_samples)t.issues.push('Clipped event');
  if(s&&t.raw&&Math.abs(s.elapsed_ms-t.raw.at(t.raw.count-1))>5)t.issues.push('Summary duration differs from readings');
  if (s && !s.upright_reference_ready) t.issues.push('Tilt reference unavailable');
  return t;
}

// The example contains generated signals only. Imported files stay in memory.
function demoTrip() {
  let seed=137;
  const random=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
  const duration=360000;
  const count=duration/2.5+1;
  const values=new Int16Array(count*3);
  let energy=0;
  for(let i=0;i<count;i++) {
    const road=Math.sin(i/8600)**2;
    const amplitude=35+(90+115*road)*(0.4+0.6*Math.sin(i/2450)**2) + (i%781<24?random()*275:0);
    for(let j=0;j<3;j++) values[3*i+j]=(random()-.5)*amplitude*2 + (j===2?1000:0);
  }
  const times=[8,17,29,43,47,55,66,71,76,89,98,110,121,134,137,155,167,174,185,201,212,216,223,229,236,242,253,268,281,292,299,310,321,336,343,350];
  const peaks=[1.4,2.1,1.3,4.8,1.4,2.3,2.8,1.7,1.2,3.2,1.8,6.1,2.2,1.1,1.8,3.2,1.4,1.6,2.8,1.2,2.1,2.9,8.42,1.9,3.7,1.2,2.6,2.9,5.34,1.2,2.2,3.1,1.4,2.8,4.2,1.5];
  const events=times.map((s,n)=>{
    const peak=peaks[n], anchor=s*rate;
    let sum=0;
    for(let k=1;k<330;k++){
      const ripple=370*Math.cos(k*.25)*Math.exp(-k/190);
      values[(anchor-k)*3+2]+=ripple;
      values[(anchor+80+k)*3+2]-=ripple;
    }
    for(let i=0;i<80;i++) {
      const force=peak*1000*Math.exp(-i/16)*Math.cos(i*.48);
      const k=(anchor+i)*3;
      values[k]=force*.36;
      values[k+1]=force*-.48;
      values[k+2]=1000+force*.8;
      sum+=force*force;
    }
    return {time:s*1000,peak,type:'Impact',rms:Math.sqrt(sum/80)/1000,duration:200,measured:peak>=4?'High':'Low',aiGrade:peak>=4||n===24?'High':'Low'};
  });
  for (let i=0;i<values.length;i+=3) energy+=values[i]**2+values[i+1]**2+(values[i+2]-1000)**2;
  const summary={samples:count,elapsed_ms:duration,low_impacts:31,high_impacts:5,topples:0,tipped_ms:0,
    ai_scored:36,ai_disagreements:1,strongest_mg:8420,vibration_rms_mg:Math.round(Math.sqrt(energy/count)),
    discontinuities:0,clipped_samples:0,upright_reference_ready:1,presently_tipped:0};
  return finishTrip({demo:true,name:'TRIP0001',start:'2026-12-15 09:42:18',trusted:true, files:supported.filter(k=>k!=='ROAD.CSV'),summary,
    raw:{count,at:(i,j=0)=>j?values[i*3+j-1]:Math.floor(i*2.5)},hz:rate, duration,
    sensor:'LIS2DW12',issues:[],ai:events,hasAI:true,legacy:events.map(e=>({...e,aiGrade:'',measured:e.peak>=8?'High':e.peak>=4?'Medium':'Low'}))});
}
