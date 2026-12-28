'use strict';
const $=id=>document.getElementById(id);
const all=selector=>Array.from(document.querySelectorAll(selector));
const clean=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const show=(id,visible)=>$(id).hidden=!visible;
const title=t=>clean(t.name.replace(/^TRIP(\d+)$/i,'Trip $1'));
const plural=(n,word)=>n+' '+word+(n===1?'':'s');
const measure=n=>Number.isFinite(n)?fixed(n)+' g':'—';
const disagrees=e=>!!e.aiGrade && e.measured!==e.aiGrade;
const dateOf=t=>tripDate(t.corrected||t.start)||'Start time unavailable';
const dateNote=t=>t.corrected?'Manually set':t.trusted&&tripDate(t.start)?'':'Clock unverified';
const dot=color=>'<i class="dot '+color+'"></i>';
const colors={Low:'teal',Medium:'blue',High:'orange'};
const tag=s=>s?'<span class="badge '+colors[s]+'">'+dot(colors[s])+clean(s)+'</span>':'—';
let trips=[demoTrip()], trip=trips[0], screenName, byAI=false, page=0;
let limits={peak:4,rms:null};
let clockTimer;
function modal(name,body) {
  clearInterval(clockTimer);
  $('dialogTitle').textContent=name;
  $('contents').innerHTML=body;
  if (!$('dialog').open) $('dialog').showModal();
}
function closeDialog(){ $('dialog').close() }
$('dialog').onclose=()=>clearInterval(clockTimer);
$('dismiss').onclick=closeDialog;
$('dialog').onclick=e=>{if(e.target===$('dialog')&&e.clientX<=$('dialog').getBoundingClientRect().left)closeDialog()};
function setTheme(theme) {
  document.documentElement.dataset.theme=theme;
  try {localStorage.setItem('ifm-theme',theme)} catch {}
  const dark=theme==='dark';
  $('theme').innerHTML=icon(dark?'sun':'moon',19);
  $('theme').title='Switch to '+(dark?'light':'dark')+' mode';
  $('theme').setAttribute('aria-label',$('theme').title);
  draw();
}
$('theme').onclick=()=>setTheme(document.documentElement.dataset.theme==='dark'?'light':'dark');

function status(t) {
  const reasons=[];
  if(t.peak>=limits.peak) reasons.push('Peak ≥ '+limits.peak+' g');
  if(limits.rms!==null && t.rms>=limits.rms) reasons.push('RMS ≥ '+limits.rms+' g');
  if(t.topples || t.summary?.presently_tipped) reasons.push('Package tipped');
  if(reasons.length) return ['Review needed',reasons.join(' · '),'orange','triangle-alert'];
  if(t.issues.length||!t.summary) return ['Incomplete','Check recording quality','blue','circle-alert'];
  return ['Within limits','No review trigger','teal','package-check'];
}

function head() {
  $('name').innerHTML=title(trip);
  show('demo',trip.demo);
  const note=dateNote(trip);
  $('meta').innerHTML='<button id="changeTime" title="Check or correct the trip start">'+icon('calendar-days',16)+dateOf(trip)+
    (note?'<b>'+note+'</b>':'')+'</button><span>'+icon('timer',16)+elapsed(trip.duration)+'</span>'+
    (trip.sensor?'<span>'+icon('cpu',16)+clean(trip.sensor)+' · '+trip.hz+' Hz</span>':'');
  $('changeTime').onclick=correctTime;
  $('warnings').innerHTML=trip.issues.length?'<details><summary>'+icon('circle-alert',16)+clean(trip.issues[0])+
    (trip.issues.length>1?' + '+(trip.issues.length-1)+' more':'')+icon('chevron-down',16)+'</summary>'+
    clean(trip.issues.slice(1).join(' · '))+'<p>Some readings may be missing. Import all files from one completed trip for a full review.</p></details>':'';
  const [state,reason,color,symbol]=status(trip);
  const metric=(label,value,unit,iconName)=>'<div><span>'+icon(iconName,17)+label+'</span><strong>'+value+' <small>'+unit+'</small></strong></div>';
  $('metrics').innerHTML='<button id="assessment" class="assessment '+color+'"><i class="warningIcon">'+icon(symbol,25)+'</i><span class="statusText"><span>Package status</span><strong>'+state+'</strong><small>'+reason+'</small></span>'+icon('chevron-right',16)+'</button>'+
    metric('Peak impact',trip.count?fixed(trip.peak):'—',trip.count?'g':'','activity')+
    metric('Total impacts',trip.count??'—','','zap')+
    metric('Vibration RMS',fixed(trip.rms),trip.rms===null?'':'g','waves')+
    metric('Topples',trip.topples??'—','','box');

  $('assessment').onclick=inspect;
  $('footer').innerHTML='<span>'+icon('cpu',16)+'IFM · STM32G0B1RE.v2</span><span>For inspection planning only. Verify product condition separately.</span>';
}

function inspect() {
  const s=trip.summary;
  const rows=[['Raw samples',trip.raw?.count?.toLocaleString()??'—'],['Recorded events',trip.events.length],
    ['Model grades',trip.hasAI?trip.scored.length:s?.ai_scored??'—'],['AI disagreements',trip.hasAI?trip.scored.filter(disagrees).length:s?.ai_disagreements??'—'],
    ['Time tipped',elapsed(s?.tipped_ms,true)],['Final position',s?.upright_reference_ready?(s.presently_tipped?'Tipped':'Upright'):'Unknown'],
    ['Clipped samples',s?.clipped_samples??'—'],['Interruptions',s?.discontinuities??'—']];
  modal('Package status','<h3>'+status(trip)[0]+'</h3><p>'+status(trip)[1]+'. Inspect the product separately to confirm its condition.</p>'+
    '<div class="detailGrid">'+rows.map(([k,v])=>'<span>'+k+'<b>'+v+'</b></span>').join('')+'</div>'+
    '<p>Files · '+trip.files.join(', ')+'</p><button id="editLimit">'+icon('sliders-horizontal')+'Review limits</button>');
  $('editLimit').onclick=showLimits;
}
function breakdown() {
  const t=trip, s=t.summary, list=byAI?t.scored:t.impacts;
  const useSummary=s&&!byAI;
  const total=useSummary?t.count:list.length;
  const groups=useSummary?{Low:s.low_impacts,High:s.high_impacts}:{Low:0,High:0};
  if(!useSummary) for(const e of list) {
    const key=byAI?e.aiGrade:e.measured;
    groups[key]=(groups[key]||0)+1;
  }
  $('ai').disabled=!t.scored.length;
  $('ai').title=t.scored.length?'Show scored events only':'No AI grades available';
  $('ai').setAttribute('aria-pressed',byAI);
  $('measured').setAttribute('aria-pressed',!byAI);
  let pct=0,segments=[],legend='';
  for(const [key,color] of Object.entries(colors)){
    const n=groups[key];
    if(n===undefined) continue;
    const p=total?100*n/total:0;
    if(n) segments.push('var(--'+color+') '+pct+'% '+(pct+p)+'%');
    pct+=p;
    legend+='<div>'+dot(color)+key+' impact <strong>'+n+'</strong><span>'+p.toFixed(1)+'%</span></div>';
  }
  $('donut').style.background=total?'conic-gradient('+segments.join(',')+')':'var(--line)';
  $('donut').innerHTML='<div><strong>'+(t.count===null?'—':total)+'</strong>'+(byAI?'Scored':'Impacts')+'</div>';
  $('distribution').innerHTML=legend;
  const mismatch=t.scored.filter(disagrees).length;
  $('details').innerHTML=(mismatch?icon('git-compare-arrows',17)+plural(mismatch,'AI disagreement'):icon('list',17)+'View event log')+icon('chevron-right',16);
  $('details').onclick=()=>{ $('source').value=trip.hasAI?'ai':'legacy'; $('filter').value=mismatch?'diff':'all'; navigate('events') };
}
$('ai').onclick=()=>{byAI=true;breakdown()};
$('measured').onclick=()=>{byAI=false;breakdown()};
$('about').onclick=()=>modal('How grades work','<p><b>Measured</b> uses the logger’s impact grades. The package detector marks peaks of 4 g or more as high. The original detector has three grades and can record different events.</p>'+
 '<p><b>Edge AI</b> shows only impacts scored by the STM32 model. The model classifies each motion window as low or high. A disagreement means its grade differs from the measured grade.</p>'+
 '<p>'+trip.scored.length+' events have AI grades in this view. Missing grades appear as a dash. Review limits never change these grades.</p>');

function showLimits() {
  modal('Review limits','<p>Choose when to inspect a package. The initial 4 g threshold matches the logger’s high impact grade. Use the limits specified for your product.</p>'+
   '<form id="limitForm"><label>Peak impact (g)<input required type="number" min="0.001" step="any" max="1000" id="maxPeak" value="'+limits.peak+'"></label>'+
   '<label>Vibration RMS (g), optional<input type="number" min="0.001" step="any" max="1000" id="maxRms" placeholder="No RMS limit" value="'+(limits.rms??'')+'"></label>'+
   '<p>Reaching either limit or tipping triggers a review. These settings apply to all trips in this tab. Sensor readings alone cannot confirm physical damage.</p>'+
   '<div class="buttons"><button type="button" id="defaults">Reset limits</button><button class="primary">Apply limits</button></div></form>');
  $('defaults').onclick=()=>{$('maxPeak').value=4;$('maxRms').value=''};
  $('limitForm').onsubmit=e=>{
    e.preventDefault(); limits={peak:+$('maxPeak').value,rms:+$('maxRms').value||null};
    closeDialog(); head(); compare(); draw();
  };
}
$('limits').onclick=showLimits;

function eventSource() {
  const pack=$('source').value==='ai';
  return pack?trip.ai:trip.legacy;
}
function eventList() {
  const list=eventSource(), f=$('filter').value;
  if(f.startsWith('road-')) return list.filter(e=>roadAt(trip,e.time)?.road===f.slice(5));
  if(f.startsWith('level-')) return list.filter(e=>roadAt(trip,e.time)?.level===+f.slice(6));
  return list.filter(e=>f==='all'||(f==='diff'?disagrees(e):e.measured===f||e.type===f));
}
function logTable() {
  const pack=$('source').value==='ai', list=eventList();
  const size=screenName==='events'?20:6;
  page=Math.max(0,Math.min(page,Math.ceil(list.length/size)-1));
  const start=page*size, visible=list.slice(start,start+size);
  $('count').textContent=list.length;
  $('logTitle').textContent=trip.summary&&!trip.hasAI?'Original event log':'Event log';
  $('columns').innerHTML='<tr><th>Elapsed time</th><th>Event</th><th>Peak (g)</th><th>Duration</th><th>RMS (g)</th><th>Measured</th><th>Edge AI</th>'+(trip.roads?'<th class="roadCell">Road at start</th>':'')+'<th></th></tr>';
  $('rows').innerHTML=visible.map((e,i)=>{
    const hit=e.type==='Impact';
    return '<tr data-event="'+i+'"><td><button class="time">'+elapsed(e.time,true)+'</button>'+(hit?'':'<small class="mobileType">'+e.type+'</small>')+'</td><td>'+e.type+
      (e.clipped||e.truncated?' ⚠':'')+'</td><td><div class="peak">'+(hit?fixed(e.peak):'—')+
      (hit?'<i><b class="'+colors[e.measured]+'" style="width:'+Math.min(100,e.peak/Math.max(1,trip.peak)*100)+'%"></b></i>':'')+'</div></td>'+
      '<td>'+(hit?+e.duration.toFixed(2)+' ms':'—')+'</td><td>'+(hit?fixed(e.rms):'—')+'</td><td>'+tag(e.measured)+'</td><td>'+tag(e.aiGrade)+
      (disagrees(e)?'<span title="Grade differs" class="diff">'+icon('git-compare-arrows',15)+'</span>':'')+'</td>'+
      (trip.roads?'<td class="roadCell">'+roadText(roadAt(trip,e.time),true)+'</td>':'')+'<td>'+icon('chevron-right',16)+'</td></tr>';
  }).join('')||'<tr><td colspan="'+(trip.roads?9:8)+'" class="empty">'+(eventSource().length?'No matching events':'No events available for this recording')+'</td></tr>';
  all('[data-event]').forEach(row=>row.onclick=()=>{
    const e=visible[+row.dataset.event];
    modal(e.type+' · '+elapsed(e.time,true),'<p>'+(pack?'Package detector':'Original detector')+
      (e.clipped?' · Clipped signal':'')+(e.truncated?' · Truncated window':'')+'</p>'+
      (e.type==='Impact'?'<div class="detailGrid"><span>Peak<b>'+measure(e.peak)+'</b></span><span>Duration<b>'+e.duration+' ms</b></span><span>Event RMS<b>'+measure(e.rms)+'</b></span><span>Measured<b>'+tag(e.measured)+'</b></span><span>Edge AI<b>'+tag(e.aiGrade)+'</b></span></div>':
      pack?'<p>Settled tilt '+e.tilt+'°</p>':'<p>Free fall recorded by the original detector.</p>')+
      (trip.roads?'<p>Road estimate at event start · '+roadText(roadAt(trip,e.time))+' ('+trip.roadSource+')</p>':'')+
      (disagrees(e)?'<p>The model and measured grade differ for this event.</p>':'')+
      (trip.raw||pack||!trip.hasAI?'<button id="locate" class="primary">'+icon('scan-search')+'View on chart</button>':''));
    if($('locate')) $('locate').onclick=()=>{
      closeDialog();navigate('overview');selectRoad(roadAt(trip,e.time));
      $('mode').value=trip.raw?'xyz':'shock';zoom(2000,e.time);$('signal').scrollIntoView({block:'center'});
    };
  });
  $('pagination').innerHTML=(list.length?(start+1)+'–'+(start+visible.length)+' of '+list.length:'')+
    (screenName==='overview'&&list.length>size?'<button id="viewAll">View all events '+icon('arrow-up-right',16)+'</button>':'')+
    (list.length>size?'<div class="actions"><button id="prev" aria-label="Previous page">'+icon('chevron-left',16)+'</button><button id="next" aria-label="Next page">'+icon('chevron-right',16)+'</button></div>':'');
  if($('prev')){
    $('prev').disabled=page===0; $('next').disabled=start+size>=list.length;
    $('prev').onclick=()=>{page--;logTable()};$('next').onclick=()=>{page++;logTable()};
    if($('viewAll')) $('viewAll').onclick=()=>navigate('events');
  }
}
function setSource(){
  const pack=$('source').value==='ai';
  const filter=pack?['all','Low','High','Toppled','Upright','diff']:['all','Low','Medium','High','Free fall'];
  $('filter').innerHTML=filter.map(k=>'<option value="'+k+'">'+({all:'All events',diff:'AI disagreements'}[k]||k)+'</option>').join('');
  if(trip.roads) $('filter').innerHTML+='<optgroup label="Road at event start">'+
    roadKeys(trip).map(k=>'<option value="road-'+k+'">'+roadLabels[k]+'</option>').join('')+
    '<option value="level-1">Level 1</option><option value="level-2">Level 2</option></optgroup>';
  page=0;logTable();
}
$('source').onchange=setSource;
$('filter').onchange=()=>{page=0;logTable()};

function compare() {
  const list=trips.filter(t=>!t.demo);
  $('comparison').innerHTML='<div class="surface"><div class="title"><h2>Trip comparison</h2><button id="addTrip">'+icon('folder-plus')+'Add trip</button></div>'+
    (list.length<2?'<div class="empty"><h3>Compare two or more recordings</h3>Import separate trip folders or select their parent folder. The example is excluded.</div>':'')+
    (list.length?'<div class="scroll"><table><thead><tr><th>Trip / Start</th><th>Duration</th><th>Peak</th><th>Impacts</th><th>RMS</th><th>Topples</th><th>Road estimate · Time share</th><th>Status</th></tr></thead><tbody>'+
    list.map((t,i)=>'<tr data-trip="'+i+'"><td><button class="time">'+title(t)+'</button><br>'+dateOf(t)+' '+dateNote(t)+'</td><td>'+elapsed(t.duration)+'</td><td>'+(t.count?measure(t.peak):'—')+'</td><td>'+(t.count??'—')+'</td><td>'+measure(t.rms)+'</td><td>'+(t.topples??'—')+'</td><td>'+roadComparison(t)+'</td><td>'+status(t)[0]+'</td></tr>').join('')+
    '</tbody></table></div>':'')+'</div>';
  $('addTrip').onclick=importDialog;
  all('[data-trip]').forEach(row=>row.onclick=()=>selectTrip(list[+row.dataset.trip]));
}
function navigate(to){
  screenName=['events','compare'].includes(to)?to:'overview';
  if(location.hash!=='#'+screenName) history.pushState(null,'','#'+screenName);
  all('nav a').forEach(a=>a.setAttribute('aria-current',a.hash==='#'+screenName?'page':'false'));
  show('overview',screenName==='overview');show('log',screenName!=='compare');show('comparison',screenName==='compare');
  show('export',screenName!=='compare');
  page=0;logTable();compare();draw();window.scrollTo(0,0);
}
all('nav a,.brand').forEach(a=>a.onclick=e=>{e.preventDefault();navigate(a.hash.slice(1))});
window.onhashchange=()=>navigate(location.hash.slice(1));

function selectTrip(t,view='overview') {
  trip=t;byAI=false;
  $('source').value=t.hasAI?'ai':'legacy';
  show('source',t.hasAI&&t.files.includes('EVT.CSV'));
  $('mode').value='shock';
  for(const opt of $('mode').options) opt.disabled=opt.value!=='shock'&&!t.raw;
  head();setSource();breakdown();renderRoads(t);zoom(0);navigate(view);
}
$('choose').onclick=()=>{
  modal('Select trip',trips.map((t,i)=>'<button class="choice" data-index="'+i+'"><span>'+title(t)+(t.demo?' · Demo data':'')+
    '<small>'+dateOf(t)+' · '+elapsed(t.duration)+'</small></span>'+icon(t===trip?'check':'chevron-right')+'</button>').join('')+
    '<div class="buttons"><button id="addMore" class="primary">'+icon('folder-open')+'Import trip</button></div>');
  all('[data-index]').forEach(b=>b.onclick=()=>{closeDialog();selectTrip(trips[+b.dataset.index])});
  $('addMore').onclick=importDialog;
};

function importDialog() {
  modal('Import trip','<p>Select a TRIP folder from the SD card, or its parent folder to load several trips. Files are read locally and cleared when you reload.</p>'+
    '<button class="choice" id="pickFolder">'+icon('folder-open',23)+'<span>Choose folder<small>Recommended for a complete recording</small></span>'+icon('chevron-right')+'</button>'+
    '<button class="choice" id="pickFiles">'+icon('file-up',23)+'<span>Choose files<small>Select files from one trip together</small></span>'+icon('chevron-right')+'</button>'+
    '<p>Select DAT.CSV, EVT.CSV, EVT.TXT, AI.CSV, SUMMARY.CSV and ROAD.CSV together. Older trips with compatible 400 Hz readings get a local road estimate.</p>');
  $('pickFolder').onclick=()=>$('folder').click();
  $('pickFiles').onclick=()=>$('files').click();
}
$('import').onclick=importDialog;
async function loadFiles(input) {
  const groups=new Map(), previous=screenName;
  for(const file of input.files) {
    const key=file.name.toUpperCase();
    if(!supported.includes(key)) continue;
    const path=file.webkitRelativePath.split('/').slice(0,-1).join('/');
    if(!groups.has(path)) groups.set(path,{});
    if(groups.get(path)[key]) {
      input.value=''; modal('Choose one folder','<p>Duplicate filenames found. Choose a folder to keep trips separate.</p>');return;
    }
    groups.get(path)[key]=file;
  }
  input.value='';
  if(!groups.size) {modal('No trip files found','<p>Select a TRIP folder or all the CSV files inside it.</p>');return}
  const loaded=[],failed=[];
  modal('Reading SD files','<p id="loading"></p><progress id="progress" max="'+groups.size+'" value="0"></progress>');
  for(const [path,files] of [...groups].sort(([a],[b])=>a.localeCompare(b,undefined,{numeric:true}))) {
    if(!$('loading')||!$('dialog').open)return;
    const name=path.split('/').at(-1);
    $('loading').textContent=name||'Reading selected trip';
    try {loaded.push(await readTrip(name,files))}
    catch(e) {failed.push(clean(name)+' · '+clean(e.message))}
    if(!$('loading')||!$('dialog').open)return;
    $('progress').value++;
  }
  if(loaded.length) {
    trips=trips.filter(t=>!t.demo).concat(loaded);
    selectTrip(loaded[0],previous==='compare'||loaded.length>1?'compare':'overview');
  }
  if(failed.length) modal('Check trip files','<p>'+loaded.length+' loaded. '+failed.length+' could not be read.</p><p>'+failed.join('<br>')+'</p><button class="primary" id="retry">Choose again</button>');
  else closeDialog();
  if($('retry')) $('retry').onclick=importDialog;
}
$('folder').onchange=$('files').onchange=e=>loadFiles(e.target);

function correctTime() {
  modal('Trip start','<p>Logger time · '+(tripDate(trip.start)||'Unavailable')+'<br>'+(trip.trusted?'The clock was set.':'The clock was unverified. Use a known start time if available.')+'</p>'+
    '<form id="correct"><label>Local date and time<input id="stamp" type="datetime-local" step="1" required></label>'+
    '<p>A correction applies only to this view and its report. Your SD files stay unchanged.</p>'+
    '<div class="buttons"><button id="original" type="button">Use recorded time</button><button class="primary">Apply time</button></div></form>'+
    '<button id="setup" class="detailLink">Set the clock for future trips '+icon('chevron-right')+'</button>');
  $('stamp').value=(trip.corrected||trip.start||'').slice(0,19).replace(' ','T');
  $('correct').onsubmit=e=>{
    e.preventDefault();let stamp=$('stamp').value;
    if(stamp.length===16) stamp+=':00';
    if(!tripDate(stamp)) return;
    trip.corrected=stamp;closeDialog();head();compare();
  };
  $('original').onclick=()=>{delete trip.corrected;closeDialog();head();compare()};
  $('setup').onclick=clockHelp;
}
function clockHelp() {
  modal('Set the logger clock','<p>Before starting a trip, connect the STM32 and open PuTTY at 115200 baud. Copy the command below, paste it into PuTTY and press Enter immediately.</p>'+
    '<button id="copyTime" class="choice"></button><p id="copied">This uses your computer’s local time. Check the clock again after a power loss.</p>'+
    '<h3>Using the SD card</h3><p>Place TIME.TXT at the root of the card before powering on the logger. It sets the clock once, then deletes the file. The saved time is fixed at download, so any delay before boot will affect accuracy.</p>'+
    '<button id="timeFile">'+icon('download')+'Download TIME.TXT</button>');
  function display(){ $('copyTime').innerHTML='<b>T '+localTime()+'</b>'+icon('clipboard-list') }
  display();clockTimer=setInterval(display,1000);
  $('copyTime').onclick=async()=>{
    const cmd='T '+localTime();
    try {await navigator.clipboard.writeText(cmd);$('copied').textContent='Copied '+cmd+'. Paste into PuTTY now and press Enter.'}
    catch { $('copied').textContent='Enter this command manually in PuTTY — '+cmd }
  };
  $('timeFile').onclick=()=>{
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([localTime()+'\r\n'],{type:'text/plain'}));
    a.download='TIME.TXT';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
  };
}
$('clock').onclick=clockHelp;
function preparePrint() {
  const t=trip;
  const grades=t.hasAI?t.scored.length:t.summary?.ai_scored;
  const diff=t.hasAI?t.scored.filter(disagrees).length:t.summary?.ai_disagreements;
  $('report').innerHTML='<h2>Inspection notes</h2><p>Review when peak impact reaches '+limits.peak+' g'+(limits.rms?' or RMS reaches '+limits.rms+' g':'')+' or the package tips. Confirm product condition separately.</p>'+
    '<p>'+clean(t.issues.join(' · '))+'</p><p>'+(grades??'—')+' AI grades · '+(diff??'—')+' differences · '+(t.raw?.count??'—')+' raw samples</p>'+
    roadPrint(t)+
    '<h2>Strongest recorded impacts · '+(t.hasAI?'Package detector':'Original detector')+'</h2><table><thead><tr><th>Elapsed</th><th>Peak</th><th>Duration</th><th>Measured</th><th>Edge AI</th>'+(t.roads?'<th>Road at start</th>':'')+'</tr></thead><tbody>'+
    t.impacts.slice().sort((a,b)=>b.peak-a.peak).slice(0,8).map(e=>'<tr><td>'+elapsed(e.time,true)+'</td><td>'+measure(e.peak)+'</td><td>'+e.duration+' ms</td><td>'+e.measured+'</td><td>'+(e.aiGrade||'—')+'</td>'+(t.roads?'<td>'+roadText(roadAt(t,e.time),true)+'</td>':'')+'</tr>').join('')+'</tbody></table>';
  draw();
}
window.onbeforeprint=preparePrint;
window.onafterprint=()=>requestAnimationFrame(draw);
$('export').onclick=()=>{
  navigate('overview');$('mode').value='shock';byAI=false;breakdown();zoom(0);preparePrint();window.print();
};
setTheme(document.documentElement.dataset.theme);
selectTrip(trip,location.hash.slice(1));

bindChart();
