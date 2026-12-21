const id=location.pathname.split('/').pop(),P=new URLSearchParams(location.search),hour=P.get('hour')||23,q=P.get('q')||'';
const col=s=>s<30?'#FF6B8B':s<45?'#FFB84D':s<60?'#FFE08A':'#2EE6B0',pri=s=>s<30?'Critical':s<45?'High':'Medium';
const fmt=h=>{h=+h;const hh=Math.floor(h),m=Math.round((h-hh)*60);return `${hh%12||12}:${String(m).padStart(2,'0')} ${hh>=12?'pm':'am'}`};
fetch(`/api/ward?id=${id}&hour=${hour}&q=${encodeURIComponent(q)}`).then(r=>r.json()).then(d=>{
 if(d.error){document.getElementById('sub').textContent=d.error;return}
 document.getElementById('title').textContent='Street lighting and safety report'+(d.q?`: ${d.q}`:'');
 document.getElementById('sub').textContent=`Scored for walking at ${fmt(d.hour)} · generated ${new Date().toLocaleDateString('en-IN',{day:'numeric',month:'long',year:'numeric'})}`;
 document.getElementById('tiles').innerHTML=[[d.km+' km','of streets analysed'],[d.pct_low+'%','of street length scores below 40'],[d.reports,'community reports received'],[d.streets.length,'streets flagged']].map(([a,b])=>`<div class="tile"><b>${a}</b><span>${b}</span></div>`).join('');
 document.getElementById('rows').innerHTML=d.streets.map(r=>`<tr><td><b>${r.name}</b></td><td>${r.meters} m</td><td><span class="chip" style="background:${col(r.score)}">${r.score}</span></td><td>${r.worst}</td><td>${r.reports}${r.voters>=3?' <span class="ok">verified</span>':''}</td><td>${pri(r.score)}</td></tr>`).join('')||'<tr><td colspan="6">No named streets to list.</td></tr>'}).catch(()=>document.getElementById('sub').textContent='Could not load the report.');
