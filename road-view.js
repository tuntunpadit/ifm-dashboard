'use strict';

const roadColors={PLAIN_ROAD:'teal',SPEED_BREAKER:'blue',SMOOTH:'teal',HIGHWAY:'blue',POTHOLE:'orange',UNKNOWN:'unrated'};

function roadOverview(t) {
  if(!t.roads) return '—';
  return roadKeys(t).map(k=>{
    const s=t.roadStats[k];
    return roadLabels[k]+' '+s.share+' ('+roadDuration(s.samples)+')';
  }).join(' · ');
}

function roadPrint(t) {
  if(!t.roads) return '';
  const columns=roadKeys(t).map(k=>{
    const s=t.roadStats[k];
    return '<div>'+roadLabels[k]+'<br><b>'+clean(s.share)+'</b> · '+clean(roadDuration(s.samples))+'</div>';
  });
  return '<div class="roadPrint"><b>Road estimates · Share of recorded time · '+t.roadSource+
    ' · Road v'+t.roadVersion+'</b><div>'+columns.join('')+'</div></div>';
}

function roadComparison(t) {
  if(!t.roads) return '—';
  const bars=roadKeys(t).map(k=>'<i class="'+roadColors[k]+'" style="flex:'+t.roadStats[k].samples+'"></i>');
  const top=roadKeys(t).reduce((a,b)=>t.roadStats[a].samples>=t.roadStats[b].samples?a:b);
  const overview=clean(roadOverview(t));
  const level2=t.roads.filter(r=>r.level===2).length;
  return '<div class="roadComparison" title="'+overview+'">'+roadLabels[top]+' '+clean(t.roadStats[top].share)+
    '<div aria-label="'+overview+'">'+bars.join('')+'</div>Level 2 · '+level2+' s</div>';
}

function roadHelp(){
  const shares='<p>Percentages show the share of recorded time, including Unknown. Each sample counts equally, even in a short final interval. Stops count toward recorded time. Distance and vehicle speed are unavailable.</p>';
  if(trip.roadVersion===2) {
    modal('Reading road estimates',shares+
      '<p>Road v2 estimates a pattern from acceleration. Shaking the logger by hand can produce the same signal as a road impact.</p>'+
      '<p><b>Plain road</b> includes quiet periods and light movement under 1 g after gravity removal. A stationary logger also appears here.</p>'+
      '<p><b>Speed breaker</b> suggests an isolated bump or pair of bumps. Each reaches 1 g. At least 100 ms below 1 g separates bumps.</p>'+
      '<p><b>Pothole</b> suggests three bumps or two shocks of at least 4 g within two seconds, or 300 ms of strong motion at or above 1 g in the last second. A shock of 4 g or more can also qualify with support from the vibration model.</p>'+
      '<p><b>Level 2</b> means a peak of 4 g or at least 100 consecutive ms at 1 g within a second. Lighter motion is Level 1. Quiet intervals have no level. Missing, clipped and incomplete intervals are Unknown.</p>'+
      '<p>Each row represents time, so one bump may cover two rows. The event table uses the road estimate at the start of the event. Package grades and LEDs operate separately.</p>');
    return;
  }
  modal('Reading road estimates',shares+
    '<p>This pilot compares one second of vibration with five recorded trips. Smooth road, highway and pothole describe similar movement patterns. A vehicle, speed or mounting change can produce a different result.</p>'+
    '<p><b>Level 2</b> means a dynamic peak of at least 4 g or 100 ms continuously at or above 1 g in the same second. Lighter movement is <b>Level 1</b>. These starting limits are independent of package grades and alert LEDs.</p>'+
    '<p><b>Votes</b> count trees that chose the leading class. Even unanimous votes can be wrong. The model needs at least 14 of 24 votes and extra evidence of a shock for a pothole estimate.</p>'+
    '<p><b>Unknown</b> covers a weak match, little movement, clipping, a gap or a short interval. Only a weak match can still have a measured level. A single bump can span multiple seconds.</p>'+
    '<p>This trip preserves the original Road v1 results. Import only DAT.CSV to estimate the same trip with Road v2 in your browser.</p>');
}

// Coalesce adjacent seconds with the same class. The last partial interval
// occupies only its measured fraction of the strip.
function roadStrip(t) {
  const parts=[];
  let prev=null, start=0;
  function segment(end) {
    if(prev) parts.push('<rect x="'+start+'" width="'+(end-start)+'" height="1" class="'+roadColors[prev]+'"/>');
  }
  for(const r of t.roads){
    if(prev!==r.road){segment(r.t_ms); start=r.t_ms; prev=r.road}
  }
  segment(t.roadEnd);
  return '<svg aria-hidden="true" viewBox="0 0 '+t.roadEnd+' 1" preserveAspectRatio="none">'+parts.join('')+'</svg>';
}

function selectRoad(r) {
  if(!r) return;
  const mid=r.t_ms+r.samples*1.25;
  const range=$('roadRange');
  range.value=Math.floor(mid);
  const reason=r.pattern && r.quality==='QUIET'?'Quiet sensor':
    r.quality==='OK'?(roadPatterns[r.pattern]||''):roadReasons[r.quality];
  range.setAttribute('aria-valuetext',[elapsed(r.t_ms),roadText(r),reason].filter(Boolean).join(', '));
  $('roadPointer').style.left=mid/trip.roadEnd*100+'%';
  $('roadDetail').innerHTML='<span class="roadChoice">'+dot(roadColors[r.road])+'<b>'+roadText(r)+'</b> · '+elapsed(r.t_ms)+'</span>'+
    (reason?'<span>'+reason+'</span>':'')+
    '<span>Peak <b>'+measure(r.peak_mg/1000)+'</b></span><span>Longest ≥ 1 g <b>'+r.longest_1g_us/1000+' ms</b></span>'+
    (r.pattern==='MODEL_SHOCK'?'<span>Pothole votes <b>'+r.votes+'/'+r.trees+'</b></span>':
      !r.pattern&&r.votes?'<span>Votes <b>'+r.votes+'/'+r.trees+'</b></span>':'');
  $('roadChart').onclick=()=>{
    $('mode').value='xyz';
    zoom(2000,mid);
    $('signal').scrollIntoView({block:'center'});
  };
}

function renderRoads(t){
  show('roadPanel',!!t.roads);
  if(!t.roads) return;
  $('roadOrigin').textContent='Share of recorded time · '+t.roadSource+' · Road v'+t.roadVersion;
  $('roadLegend').innerHTML=roadKeys(t).map(k=>{
    const s=t.roadStats[k];
    return '<button data-road="'+k+'" '+(s.samples?'title="Jump to strongest '+roadLabels[k].toLowerCase()+' interval"':'disabled')+'>'+
      '<span>'+dot(roadColors[k])+roadLabels[k]+'</span><span><strong>'+clean(s.share)+
      '</strong> '+clean(roadDuration(s.samples))+'</span></button>';
  }).join('');
  all('[data-road]').forEach(b=>b.onclick=()=>selectRoad(t.roadStats[b.dataset.road].strongest));
  $('roadRibbon').innerHTML=roadStrip(t);
  $('roadEnd').textContent=elapsed(t.roadEnd,t.roadEnd%1000!==0);
  $('roadAbout').onclick=roadHelp;
  show('roadChart',!!t.raw);
  const range=$('roadRange');
  range.max=Math.ceil(t.roadEnd)-1;
  range.oninput=()=>selectRoad(roadAt(t,+range.value));
  range.onkeydown=e=>{
    const delta={ArrowLeft:-1,ArrowDown:-1,ArrowUp:1,ArrowRight:1,PageUp:10,PageDown:-10}[e.key];
    if(!delta) return;
    e.preventDefault();
    selectRoad(t.roads[Math.min(t.roads.length-1,Math.max(0,Math.floor(+range.value/1000)+delta))]);
  };
  const strongest=t.roads.reduce((a,b)=> (b.level>0 && (!a.level||b.peak_mg>a.peak_mg)) ? b : a);
  selectRoad(strongest);
}
