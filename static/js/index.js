const $=s=>document.querySelector(s),J=(u,o)=>fetch(u,o).then(r=>r.json());
const map=L.map('map',{zoomControl:true,preferCanvas:true}).setView([22.5535,88.3525],15);
const baseMap=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,className:'dark-tiles',attribution:'© OpenStreetMap contributors'});
const ESRI='https://server.arcgisonline.com/ArcGIS/rest/services/';
const baseSat=L.layerGroup([L.tileLayer(ESRI+'World_Imagery/MapServer/tile/{z}/{y}/{x}',{maxZoom:19,attribution:'Imagery © Esri, Maxar, Earthstar Geographics'}),L.tileLayer(ESRI+'Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',{maxZoom:19,opacity:.85}),L.tileLayer(ESRI+'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',{maxZoom:19})]);
let view='map';try{view=localStorage.getItem('sw-view')||'map'}catch(e){}
function setView(v){view=v;try{localStorage.setItem('sw-view',v)}catch(e){}map.removeLayer(baseMap);map.removeLayer(baseSat);(v==='sat'?baseSat:baseMap).addTo(map);
  [['vmap','map'],['vsat','sat']].forEach(([id,k])=>{$('#'+id).classList.toggle('on',v===k);$('#'+id).setAttribute('aria-pressed',v===k)})}
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const canvas=L.canvas({padding:.5}),routeLayer=L.layerGroup().addTo(map),pinLayer=L.layerGroup().addTo(map),spotLayer=L.layerGroup().addTo(map);
let area=null,lines=[],pts=[],routes=null,hour=22,rep=false,dt,wt=.65,wd,RS=[],noteN=0,noteP=0,lastFix=null,pinMk=[],sosPos=null,sosPending=false;
const mix=(a,b,t)=>a.map((v,i)=>Math.round(v+(b[i]-v)*t)),R=[255,59,107],A=[255,184,77],G=[46,230,176];
const col=s=>{s=Math.max(0,Math.min(100,s));return `rgb(${s<50?mix(R,A,s/50):mix(A,G,(s-50)/50)})`};
const clockText=h=>{const hh=Math.floor(h),m=Math.round((h-hh)*60);return `${hh%12||12}:${String(m).padStart(2,'0')} ${hh>=12?'pm':'am'} · ${t(hh>=20||hh<5?'late':hh>=17?'dusk':hh<8?'early':'daylight')}`};
let tt;const toast=m=>{const t=$('#toast');t.textContent=m;t.classList.add('on');clearTimeout(tt);tt=setTimeout(()=>t.classList.remove('on'),2800)};

async function loadArea(src,keep){$('#load').style.display='grid';$('#load').textContent='Loading real streets… the first load of a new area can take up to a minute.';
  const a=await J(typeof src==='string'?'/api/area?q='+encodeURIComponent(src):`/api/area?lat=${src.lat}&lon=${src.lon}&r=${src.r}`);
  if(a.error){$('#load').style.display='none';toast(a.error);return false}
  area=a;lines.forEach(l=>l.remove());routeLayer.clearLayers();spotLayer.clearLayers();if(!keep){pinLayer.clearLayers();pinMk=[];pts=[];$('#from').value=$('#to').value=''}routes=null;card();
  lines=a.edges.map(e=>L.polyline([[e[0],e[1]],[e[2],e[3]]],{renderer:canvas,weight:3.5,opacity:.8,lineCap:'round'}).addTo(map));
  map.fitBounds(L.latLngBounds(a.edges.flatMap(e=>[[e[0],e[1]],[e[2],e[3]]])).pad(.05));
  noteN=a.edges.length.toLocaleString('en-IN');noteP=a.tagged;setNote();spotLayer.clearLayers();
  await scores();$('#load').style.display='none';return true}
async function scores(){if(!area)return;const s=await J(`/api/scores?id=${area.id}&q=${encodeURIComponent(area.q)}&hour=${hour}`);
  lines.forEach((l,i)=>l.setStyle({color:col(s[i]),opacity:.35+s[i]/170}))}
let chartTot=1,SP=null,Wk=null,wm=null,hm=null;
function chart(f,sr){const Wd=340,Ht=84,tot=Math.max(f.meters,sr.meters)||1;chartTot=tot;let x=0,bars='',fx=0,pts='';
  sr.profile.forEach(([l,v])=>{const w=l/tot*Wd;bars+=`<rect x="${x.toFixed(1)}" y="${(Ht-v*.8).toFixed(1)}" width="${Math.max(w,.8).toFixed(1)}" height="${(v*.8).toFixed(1)}" fill="${col(v)}" opacity=".9"/>`;x+=w});
  f.profile.forEach(([l,v])=>{const w=l/tot*Wd;pts+=`${(fx+w/2).toFixed(1)},${(Ht-v*.8).toFixed(1)} `;fx+=w});
  return `<div class="cap" style="margin-top:12px">${t('chartcap')}</div><svg id="chart" viewBox="0 0 ${Wd} ${Ht}" role="img" aria-label="${t('chartcap')}">${bars}<polyline points="${pts}" fill="none" stroke="#8FA6C7" stroke-width="1.6" stroke-dasharray="3 3"/></svg>`}
function card(){const el=$('#routes'),v=$('#verdict'),pk=$('#peek');
  if(!routes){el.innerHTML='';v.className='verdict plain';v.textContent=pk.textContent=t(pts.filter(Boolean).length===1?'hint2':'hint1');return}
  const f=routes.fast,s=routes.safe,same=f.coords.length===s.coords.length&&f.meters===s.meters;
  const c=(k,x,cls)=>`<div class="rc ${cls}"><h3><s></s>${k}</h3><div class="nums"><b>${x.minutes}<small>${t('min')} · ${x.meters} m</small></b><b style="color:${col(x.safety)}">${x.safety}<small>/100 ${t('safe')}</small></b></div><div class="bar"><span style="width:${x.safety}%;background:${col(x.safety)}"></span></div></div>`;
  el.innerHTML=c(t('fast'),f,'')+c(t('saferoute'),s,'safe')+chart(f,s)+`<div class="walkbtns"><button class="go" data-walk="gps">${t('live')}</button><button data-walk="sim">${t('sim')}</button></div><div class="cap">${t('follow')}</div><ol class="steps">${s.steps.map(q=>`<li>${q.name}<span>${q.m} m</span></li>`).join('')}</ol>`;
  v.className='verdict'+(same?' plain':'');
  v.innerHTML=same?t('same'):t('gain',Math.max(0,s.minutes-f.minutes),Math.max(0,s.safety-f.safety),f.exposed>s.exposed?f.exposed-s.exposed:0);
  pk.textContent=t('peek',s.minutes,s.safety)}
const hv=(a,b)=>{const p=Math.PI/180,x=Math.sin((b[0]-a[0])*p/2)**2+Math.cos(a[0]*p)*Math.cos(b[0]*p)*Math.sin((b[1]-a[1])*p/2)**2;return 12742000*Math.asin(Math.sqrt(x))};
function mkPath(r){const pts=r.coords,cum=[0];for(let i=1;i<pts.length;i++)cum.push(cum[i-1]+hv(pts[i-1],pts[i]));return{pts,cum,total:cum[cum.length-1]||1}}
function locate(P,m){m=Math.max(0,Math.min(P.total,m));if(P.pts.length<2)return{p:P.pts[0],seg:0};let i=1;while(i<P.cum.length-1&&P.cum[i]<m)i++;const k=(m-P.cum[i-1])/((P.cum[i]-P.cum[i-1])||1),a=P.pts[i-1],b=P.pts[i];return{p:[a[0]+(b[0]-a[0])*k,a[1]+(b[1]-a[1])*k],seg:i-1}}
function walk(sim){if(!routes)return;const r=routes.safe;SP=mkPath(r);const sum=r.steps.reduce((a,t)=>a+t.m,0)||1;let acc=0;
  Wk={r,ends:r.steps.map(t=>acc+=t.m/sum*SP.total),m:0,sim};document.body.classList.add('walking');$('#walk').classList.add('on');$('aside').classList.remove('open');
  wm=L.marker(SP.pts[0],{icon:L.divIcon({className:'',html:'<div class="me"></div>',iconSize:[18,18]}),interactive:false}).addTo(map);map.setView(SP.pts[0],18);tick(0);
  if(sim)Wk.t=setInterval(()=>tick(Wk.m+6),120);
  else if(navigator.geolocation)Wk.g=navigator.geolocation.watchPosition(p=>{const q=[p.coords.latitude,p.coords.longitude];let bi=0,bd=1e9;SP.pts.forEach((v,i)=>{const d=hv(q,v);if(d<bd){bd=d;bi=i}});tick(SP.cum[bi])},()=>{toast('Location is blocked. Try Simulate walk.');endWalk()},{enableHighAccuracy:true});
  else{toast('Location is not available. Try Simulate walk.');endWalk()}}
function showSpots(){spotLayer.clearLayers();RS=[];if(!area||!SP)return;const G={pharmacy:'Rx',hospital:'H',police:'P',fuel:'F',clinic:'+'};
  (area.spots||[]).forEach(([la,lo,ty,nm,hr])=>{let bi=0,bd=1e9;SP.pts.forEach((v,i)=>{const d=hv([la,lo],v);if(d<bd){bd=d;bi=i}});if(bd>90)return;RS.push({type:ty,m:SP.cum[bi]});
    L.marker([la,lo],{icon:L.divIcon({className:'',html:`<div class="spot">${G[ty]||'•'}</div>`,iconSize:[24,24]})}).bindTooltip(`${nm||t(ty)}${nm?' · '+t(ty):''}${hr?' · '+hr:''}`).addTo(spotLayer)});
  RS.sort((a,b)=>a.m-b.m)}
function tick(m){if(!Wk)return;m=Math.min(m,SP.total);Wk.m=m;const L_=locate(SP,m);wm.setLatLng(L_.p);map.getZoom()<17?map.setView(L_.p,18):map.panTo(L_.p,{animate:true,duration:.25,easeLinearity:1});
  const pr=Wk.r.profile,sc=pr[Math.min(L_.seg,pr.length-1)]?.[1]??70,pill=$('#wpill'),done=m>=SP.total-8;pill.style.background=col(sc);pill.textContent=t(sc>=70?'safehere':sc>=40?'fair':'dark',sc);
  if(Wk.sid&&(done||Date.now()-(Wk.last||0)>3000)){Wk.last=Date.now();J(`/api/share/${Wk.sid}/pos`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({lat:L_.p[0],lon:L_.p[1],done})})}
  if(done){$('#wnow').textContent=t('arrived');$('#wthen').textContent=t('arrivedsub');$('#wleft').textContent='';clearInterval(Wk.t);return}
  const j=Math.max(0,Wk.ends.findIndex(e=>e>m)),st=Wk.r.steps[j],nx=Wk.r.steps[j+1];
  $('#wnow').textContent=t('cont',st.name);let th=t('then',Math.round(Wk.ends[j]-m),nx?nx.name:t('arrive'));
  const sp=RS.find(x=>x.m>=m&&x.m-m<400);if(sp)th+=' · '+t('ahead',t(sp.type),Math.round(sp.m-m));
  $('#wthen').textContent=th;$('#wleft').textContent=t('left',Math.max(1,Math.round((SP.total-m)/80)))}
function endWalk(){if(!Wk)return;clearInterval(Wk.t);if(Wk.g!=null)navigator.geolocation.clearWatch(Wk.g);Wk=null;if(wm){wm.remove();wm=null}$('#walk').classList.remove('on');document.body.classList.remove('walking');if(routes)map.fitBounds(L.latLngBounds(routes.fast.coords.concat(routes.safe.coords)).pad(.2))}
async function plan(){if(!pts[0]||!pts[1]||!area)return;
  const r=await J(`/api/route?id=${area.id}&q=${encodeURIComponent(area.q)}&alat=${pts[0].lat}&alon=${pts[0].lng}&blat=${pts[1].lat}&blon=${pts[1].lng}&hour=${hour}&w=${wt}`);
  routeLayer.clearLayers();if(r.error){routes=null;card();return toast(r.error)}routes=r;SP=mkPath(r.safe);showSpots();
  L.polyline(r.fast.coords,{color:'#8FA6C7',weight:3,dashArray:'4 9',interactive:false}).addTo(routeLayer);
  L.polyline(r.safe.coords,{color:'#FFD27A',weight:6,className:'glow',interactive:false}).addTo(routeLayer);card()}
map.on('click',ev=>{if(!area||Wk)return;
  if(rep){L.popup().setLatLng(ev.latlng).setContent(`<div class="pop"><b>What is this street like?</b>${[['dark','Poorly lit'],['unsafe','Feels unsafe'],['safe','Well lit and busy']].map(([t,l])=>`<button data-t="${t}" data-lat="${ev.latlng.lat}" data-lon="${ev.latlng.lng}">${l}</button>`).join('')}<button data-detail="1" data-lat="${ev.latlng.lat}" data-lon="${ev.latlng.lng}">Write a detailed report…</button></div>`).openOn(map);return}
  if(pts[0]&&pts[1]){pts=[];pinMk=[];pinLayer.clearLayers();$('#from').value=$('#to').value='';routeLayer.clearLayers();spotLayer.clearLayers();routes=null}
  setPoint(pts[0]?1:0,ev.latlng)});
function pin(i,ll){if(pinMk[i])pinMk[i].remove();pinMk[i]=L.marker(ll,{icon:L.divIcon({className:'',html:`<div class="pinm ${i?'b':''}">${i?'B':'A'}</div>`,iconSize:[28,28],iconAnchor:[14,14]}),interactive:false}).addTo(pinLayer)}
function covered(ll){return area&&hv([ll.lat,ll.lng],area.center)<=area.radius*.93}
async function setPoint(i,ll,label){pts[i]=ll;pin(i,ll);const box=$(i?'#to':'#from');
  box.value=label||`${t('pin')} (${ll.lat.toFixed(4)}, ${ll.lng.toFixed(4)})`;
  if(!label)J(`/api/reverse?lat=${ll.lat}&lon=${ll.lng}`).then(r=>{if(r.name&&pts[i]===ll)box.value=r.name});
  await trip()}
async function trip(){routeLayer.clearLayers();spotLayer.clearLayers();routes=null;const[a,b]=pts;
  if(a&&b){const d=hv([a.lat,a.lng],[b.lat,b.lng]);if(d>4000){card();return toast(t('toofar'))}
    if(!(covered(a)&&covered(b))){toast(t('loadingarea'));if(!await loadArea({lat:(a.lat+b.lat)/2,lon:(a.lng+b.lng)/2,r:Math.max(1200,Math.min(2500,d/2+700))},true))return}
    await plan();map.fitBounds(L.latLngBounds([a,b]).pad(.4))}
  else{const p=a||b;if(!covered(p)){toast(t('loadingarea'));if(!await loadArea({lat:p.lat,lon:p.lng,r:1200},true))return}card();map.setView(p,16)}}
function wire(inp,ul,idx){let tm,items=[];const close=()=>{ul.innerHTML='';ul.classList.remove('on')};
  const search=q=>{const c=area?area.center:[22.55,88.35];return J(`/api/geocode?q=${encodeURIComponent(q)}&lat=${c[0]}&lon=${c[1]}`)};
  const choose=it=>{close();const nm=it.name.split(', ').slice(0,3).join(', ');inp.value=nm;setPoint(idx,L.latLng(it.lat,it.lon),nm)};
  inp.addEventListener('input',()=>{clearTimeout(tm);if(inp.value.trim().length<3){close();return}
    tm=setTimeout(async()=>{const r=await search(inp.value.trim());if(!Array.isArray(r))return toast(r.error||'');items=r;
      ul.innerHTML=r.length?r.map((x,i)=>`<li role="option" data-k="${i}">${esc(x.name)}</li>`).join(''):`<li class="none">${t('nofind')}</li>`;ul.classList.add('on')},500)});
  ul.addEventListener('mousedown',e=>{const li=e.target.closest('li[data-k]');if(li){e.preventDefault();choose(items[+li.dataset.k])}});
  inp.addEventListener('keydown',async e=>{if(e.key==='Escape')close();if(e.key!=='Enter')return;e.preventDefault();clearTimeout(tm);
    let r=ul.classList.contains('on')&&items.length?items:await search(inp.value.trim());if(Array.isArray(r)&&r[0])choose(r[0]);else toast(t('nofind'))});
  inp.addEventListener('blur',()=>setTimeout(close,150))}
wire($('#from'),$('#sugA'),0);wire($('#to'),$('#sugB'),1);
$('#loc').onclick=()=>{if(!navigator.geolocation)return toast(t('locblocked'));navigator.geolocation.getCurrentPosition(p=>{lastFix=L.latLng(p.coords.latitude,p.coords.longitude);setPoint(0,lastFix,t('myloc'))},()=>toast(t('locblocked')),{enableHighAccuracy:true,timeout:10000})};
$('#swap').onclick=()=>{[pts[0],pts[1]]=[pts[1],pts[0]];const a=$('#from').value;$('#from').value=$('#to').value;$('#to').value=a;pinLayer.clearLayers();pinMk=[];pts.forEach((p,i)=>p&&pin(i,p));if(pts[0]||pts[1])trip()};
$('#vmap').onclick=()=>setView('map');$('#vsat').onclick=()=>setView('sat');
document.addEventListener('click',async ev=>{const b=ev.target.closest('.pop button');if(!b||b.dataset.detail)return;
  const rr=await J('/api/report',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:area.id,lat:+b.dataset.lat,lon:+b.dataset.lon,type:b.dataset.t})});
  map.closePopup();toast(rr.error||t('thanks',rr.voters||1));await scores();plan()});
$('#rep').onclick=()=>{rep=!rep;$('#rep').classList.toggle('on',rep);$('#rep').textContent=t(rep?'reporting':'report')};
$('#hour').oninput=e=>{hour=+e.target.value;$('#clock').textContent=clockText(hour);sky(hour);clearTimeout(dt);dt=setTimeout(()=>{scores();plan()},120)};
$('#routes').addEventListener('click',e=>{const b=e.target.closest('[data-walk]');if(b)walk(b.dataset.walk==='sim')});
$('#routes').addEventListener('mousemove',e=>{const sv=e.target.closest('#chart');if(!sv||!SP)return;const r=sv.getBoundingClientRect(),m=(e.clientX-r.left)/r.width*chartTot;if(m>SP.total)return;const p=locate(SP,m).p;if(!hm)hm=L.circleMarker(p,{radius:8,color:'#fff',weight:3,fillColor:'#FFD27A',fillOpacity:1,interactive:false}).addTo(map);hm.setLatLng(p)});
$('#routes').addEventListener('mouseleave',()=>{if(hm){hm.remove();hm=null}});
$('#wend').onclick=endWalk;
const aside=$('aside'),grab=$('#grab');let ty=0;grab.onclick=()=>aside.classList.toggle('open');grab.onkeydown=e=>{if(e.key==='Enter'||e.key===' ')aside.classList.toggle('open')};
grab.addEventListener('touchstart',e=>ty=e.touches[0].clientY,{passive:true});grab.addEventListener('touchend',e=>{const d=e.changedTouches[0].clientY-ty;if(d<-30)aside.classList.add('open');if(d>30)aside.classList.remove('open')});
// sky that follows the clock
const SK=[[0,[7,10,31],[22,30,80]],[5,[16,20,60],[70,60,120]],[6.5,[60,60,120],[255,154,107]],[8,[93,170,255],[255,214,160]],[12,[70,150,240],[200,230,255]],[16,[93,170,255],[255,214,160]],[18,[90,70,150],[255,140,90]],[19.5,[28,26,80],[110,70,130]],[21,[10,14,40],[28,36,90]],[24,[7,10,31],[22,30,80]]];
const stars=[...Array(22)].map(()=>{const d=document.createElement('div');d.className='st';d.style.cssText=`left:${Math.random()*100}%;top:${Math.random()*60}%`;$('#sky').prepend(d);return d});
function sky(h){let k=0;while(SK[k+1][0]<h)k++;const[a,b]=[SK[k],SK[k+1]],t=(h-a[0])/(b[0]-a[0]);
  $('#sky').style.background=`linear-gradient(rgb(${mix(a[1],b[1],t)}),rgb(${mix(a[2],b[2],t)}))`;
  const day=h>=6&&h<18,u=day?(h-6)/12:((h+6)%24)/12,o=$('#orb');o.style.left=u*100+'%';o.style.top=(82-62*Math.sin(Math.PI*u))+'px';o.style.background=o.style.color=day?'#FFD27A':'#DCE6FF';
  const n=h>=17?Math.min(1,(h-17)/3):h<6?1:h<7.5?1-(h-6)/1.5:0;stars.forEach(s=>s.style.opacity=n)}
// animated intro
(function(){const cs=['#FF3B6B','#FFB84D','#2EE6B0'],el=(d,i)=>`<path class="ln" pathLength="1" d="${d}" style="--c:${cs[i%3]};--d:${(Math.random()*1.4).toFixed(2)}s"/>`;let h='';
  for(let i=0;i<9;i++){const y=60+i*66;let d=`M-20 ${y}`;for(let x=120;x<=1040;x+=130)d+=` L${x} ${y+(Math.random()-.5)*60}`;h+=el(d,i)}
  for(let i=0;i<9;i++){const x=40+i*115;let d=`M${x} -20`;for(let y=110;y<=640;y+=110)d+=` L${x+(Math.random()-.5)*60} ${y}`;h+=el(d,i+1)}
  $('#hs').innerHTML=h+'<path class="gold" pathLength="1" d="M120 520 L330 410 L520 340 L700 230 L880 120"/>';
  $('#enter').onclick=$('#skip').onclick=()=>{$('#hero').classList.add('gone');setTimeout(()=>map.invalidateSize(),50)}})();

const T={
en:{cadd:'Add contact',sosall:'Alert all contacts now',sosent:n=>`Alert sent to ${n} contact(s).`,sosdry:'Demo mode: SMS provider not set up, nothing was sent. Use the SMS or WhatsApp buttons.',guardon:x=>`Guardian on · your contacts are alerted if you haven’t arrived in ${x}`,imsafe:'I’m safe',plus10:'+10 min',guardalert:'Guardian alert triggered',guardsafe:'Guardian off. Glad you’re safe.',guardneed:'Add an emergency contact (tap SOS) to turn on Guardian.',contactsn:n=>`${n}/5 contacts saved`,ward:'Ward report for authorities',thanks:n=>`Thanks. ${n} ${n>1?'people have':'person has'} reported this street. It counts fully once 3 people confirm.`,ph_from:'Start: type a place or tap the map',ph_to:'Destination: type a place or tap the map',myloc:'My location',mapv:'Map',satv:'Satellite',pin:'Dropped pin',nofind:'No places found. Try a more specific name.',toofar:'These places are too far apart for one walk (limit about 4 km).',loadingarea:'Loading streets around that place…',locblocked:'Location is blocked or unavailable.',sostitle:'Emergency help',call112:'Call 112 (national emergency)',pol:'Police (100)',wom:'Women helpline (1091)',amb:'Ambulance (108)',alertc:'Alert my emergency contact',cname:'Contact name',cphone:'Phone number',sendsms:'Send SMS',sendwa:'WhatsApp',locfind:'Finding your location…',locok:'Your location is included.',locno:'Location unavailable. The message will go without it.',sosnote:'Your phone opens with the message ready. Press send. This app cannot send messages by itself.',close:'Close',needphone:'Add your contact’s phone number first.',h1:'The fastest way home isn’t always the safest.',lead:'Real streets, scored by lighting, activity and open shops at the hour you walk.',load:'Load area',time:'Time you’re walking',night:'Night',day:'Day',avoid:'Avoid',safe:'safe',prio:'Route priority',speed:'Speed first',bal:'Balanced',atany:'Safety at any cost',fast:'Fastest',safest:'Safest',report:'Report a street',reporting:'Click a street to report it',enter:'Start walking safer',skip:'Skip intro',saferoute:'SafeWalk route',min:'min',chartcap:'Safety along your walk · hover to see where',live:'Start live walk',sim:'Simulate walk',follow:'Follow the gold route',same:'The fastest route is already the safest option right now.',gain:(m,p,a)=>`<b>+${m} min</b> buys <b>${p} points</b> more safety${a?` and avoids <b>${a} m</b> of dark, empty street`:''}.`,peek:(m,s)=>`${m} min · ${s}/100 safe · swipe up for details`,hint1:'Tap a start point on the map, then a destination.',hint2:'Now tap your destination.',late:'Late night',dusk:'Dusk',early:'Early morning',daylight:'Daylight',cont:n=>`Continue on ${n}`,then:(d,n)=>`${d} m, then ${n}`,arrive:'arrive',arrived:'You’ve arrived safely.',arrivedsub:'Nice walk.',left:n=>`${n} min left`,safehere:n=>`Safe here · ${n}`,fair:n=>`Fair · ${n}`,dark:n=>`Dark stretch · ${n}`,pharmacy:'Pharmacy',hospital:'Hospital',police:'Police station',fuel:'Petrol pump',clinic:'Clinic',ahead:(n,d)=>`${n} ${d} m ahead`,share:'Share my walk',sos:'SOS',end:'End walk',copied:'Link copied. Send it to a friend.',sosmsg:'I need help. My live location:',note:(n,p)=>`Based on ${n} real street segments. ${p}% have lighting data in OpenStreetMap; the rest use street-type estimates. Scores are not a guarantee of safety. Trust your instincts and use official emergency numbers if you feel unsafe.`},
bn:{cadd:'যোগ করুন',sosall:'সব কন্টাক্টকে এখনই জানান',sosent:n=>`${n} জনকে জানানো হয়েছে।`,sosdry:'ডেমো মোড: SMS পরিষেবা চালু নেই, কিছু পাঠানো হয়নি। SMS বা WhatsApp বোতাম ব্যবহার করুন।',guardon:x=>`গার্ডিয়ান চালু · ${x}-এর মধ্যে না পৌঁছালে আপনার কন্টাক্টদের জানানো হবে`,imsafe:'আমি নিরাপদ',plus10:'+১০ মিনিট',guardalert:'গার্ডিয়ান সতর্কতা পাঠানো হয়েছে',guardsafe:'গার্ডিয়ান বন্ধ। আপনি নিরাপদ জেনে ভালো লাগল।',guardneed:'গার্ডিয়ান চালু করতে একজন জরুরি কন্টাক্ট যোগ করুন (SOS চাপুন)।',contactsn:n=>`${n}/৫ কন্টাক্ট সংরক্ষিত`,ward:'কর্তৃপক্ষের জন্য ওয়ার্ড রিপোর্ট',thanks:n=>`ধন্যবাদ। ${n} জন এই রাস্তার খবর দিয়েছেন। ৩ জন নিশ্চিত করলে পুরো গুরুত্ব পাবে।`,ph_from:'শুরু: জায়গার নাম লিখুন বা মানচিত্রে ট্যাপ করুন',ph_to:'গন্তব্য: জায়গার নাম লিখুন বা মানচিত্রে ট্যাপ করুন',myloc:'আমার অবস্থান',mapv:'মানচিত্র',satv:'স্যাটেলাইট',pin:'পিন করা জায়গা',nofind:'কোনো জায়গা পাওয়া যায়নি। আরও নির্দিষ্ট নাম লিখুন।',toofar:'জায়গা দুটি এক হাঁটার জন্য অনেক দূরে (সীমা প্রায় ৪ কিমি)।',loadingarea:'ওই জায়গার চারপাশের রাস্তা লোড হচ্ছে…',locblocked:'অবস্থান ব্লক বা অনুপলব্ধ।',sostitle:'জরুরি সাহায্য',call112:'112 নম্বরে কল করুন (জাতীয় জরুরি)',pol:'পুলিশ (100)',wom:'মহিলা হেল্পলাইন (1091)',amb:'অ্যাম্বুলেন্স (108)',alertc:'আমার জরুরি যোগাযোগকে জানান',cname:'যোগাযোগকারীর নাম',cphone:'ফোন নম্বর',sendsms:'এসএমএস পাঠান',sendwa:'WhatsApp',locfind:'আপনার অবস্থান খোঁজা হচ্ছে…',locok:'আপনার অবস্থান যুক্ত হয়েছে।',locno:'অবস্থান পাওয়া যায়নি। অবস্থান ছাড়াই বার্তা যাবে।',sosnote:'আপনার ফোনে বার্তা তৈরি অবস্থায় খুলবে। পাঠান চাপুন। এই অ্যাপ নিজে বার্তা পাঠাতে পারে না।',close:'বন্ধ করুন',needphone:'আগে আপনার যোগাযোগের ফোন নম্বর দিন।',h1:'বাড়ি ফেরার দ্রুততম পথ সবসময় নিরাপদ নয়।',lead:'আসল রাস্তা, আপনি যে সময়ে হাঁটছেন সেই সময়ের আলো, লোকজন ও খোলা দোকান দেখে নম্বর দেওয়া।',load:'এলাকা দেখুন',time:'কখন হাঁটছেন',night:'রাত',day:'দিন',avoid:'এড়িয়ে চলুন',safe:'নিরাপদ',prio:'রুটের অগ্রাধিকার',speed:'গতি আগে',bal:'মাঝামাঝি',atany:'যে কোনো মূল্যে নিরাপত্তা',fast:'দ্রুততম',safest:'সবচেয়ে নিরাপদ',report:'রাস্তার খবর দিন',reporting:'রিপোর্ট করতে রাস্তায় ক্লিক করুন',enter:'নিরাপদে হাঁটা শুরু করুন',skip:'ইন্ট্রো বাদ দিন',saferoute:'সেফওয়াক রুট',min:'মিনিট',chartcap:'পথ জুড়ে নিরাপত্তা · কোথায়, দেখতে মাউস নিন',live:'লাইভ হাঁটা শুরু',sim:'হাঁটার সিমুলেশন',follow:'সোনালি রুট ধরে চলুন',same:'এই মুহূর্তে দ্রুততম রুটটিই সবচেয়ে নিরাপদ।',gain:(m,p,a)=>`<b>+${m} মিনিটে</b> নিরাপত্তা <b>${p} পয়েন্ট</b> বাড়ে${a?` এবং <b>${a} মিটার</b> অন্ধকার, ফাঁকা রাস্তা এড়ানো যায়`:''}।`,peek:(m,s)=>`${m} মিনিট · ${s}/100 নিরাপদ · বিস্তারিত দেখতে ওপরে টানুন`,hint1:'মানচিত্রে শুরুর জায়গা, তারপর গন্তব্যে ট্যাপ করুন।',hint2:'এবার গন্তব্যে ট্যাপ করুন।',late:'গভীর রাত',dusk:'গোধূলি',early:'ভোর',daylight:'দিনের আলো',cont:n=>`${n} ধরে এগিয়ে যান`,then:(d,n)=>`${d} মিটার, তারপর ${n}`,arrive:'পৌঁছে যাবেন',arrived:'আপনি নিরাপদে পৌঁছেছেন।',arrivedsub:'ভালো হাঁটা হলো।',left:n=>`আর ${n} মিনিট`,safehere:n=>`এখানে নিরাপদ · ${n}`,fair:n=>`মোটামুটি · ${n}`,dark:n=>`অন্ধকার অংশ · ${n}`,pharmacy:'ওষুধের দোকান',hospital:'হাসপাতাল',police:'থানা',fuel:'পেট্রোল পাম্প',clinic:'ক্লিনিক',ahead:(n,d)=>`${n} ${d} মিটার সামনে`,share:'আমার হাঁটা শেয়ার করুন',sos:'SOS',end:'হাঁটা শেষ',copied:'লিংক কপি হয়েছে। বন্ধুকে পাঠান।',sosmsg:'আমার সাহায্য দরকার। আমার লাইভ লোকেশন:',note:(n,p)=>`${n}টি আসল রাস্তার অংশের ওপর ভিত্তি করে। এর ${p}% অংশের আলোর তথ্য OpenStreetMap-এ আছে, বাকিগুলো রাস্তার ধরন দেখে অনুমান করা। এই নম্বর নিরাপত্তার নিশ্চয়তা নয়। অনিরাপদ মনে হলে নিজের বিচারবুদ্ধি অনুসরণ করুন এবং জরুরি নম্বরে ফোন করুন।`},
hi:{cadd:'जोड़ें',sosall:'सभी संपर्कों को अभी सूचित करें',sosent:n=>`${n} संपर्कों को सूचना भेज दी गई।`,sosdry:'डेमो मोड: SMS सेवा चालू नहीं है, कुछ नहीं भेजा गया। SMS या WhatsApp बटन इस्तेमाल करें।',guardon:x=>`गार्डियन चालू · ${x} में न पहुँचने पर आपके संपर्कों को सूचित किया जाएगा`,imsafe:'मैं सुरक्षित हूँ',plus10:'+10 मिनट',guardalert:'गार्डियन अलर्ट भेजा गया',guardsafe:'गार्डियन बंद। आप सुरक्षित हैं, यह जानकर अच्छा लगा।',guardneed:'गार्डियन चालू करने के लिए एक आपातकालीन संपर्क जोड़ें (SOS दबाएँ)।',contactsn:n=>`${n}/5 संपर्क सहेजे गए`,ward:'प्रशासन के लिए वार्ड रिपोर्ट',thanks:n=>`धन्यवाद। ${n} व्यक्ति ने इस सड़क की रिपोर्ट की है। 3 लोगों के पुष्टि करने पर पूरा असर होगा।`,ph_from:'शुरुआत: जगह लिखें या मानचित्र पर टैप करें',ph_to:'मंज़िल: जगह लिखें या मानचित्र पर टैप करें',myloc:'मेरी लोकेशन',mapv:'नक्शा',satv:'सैटेलाइट',pin:'चुनी गई जगह',nofind:'कोई जगह नहीं मिली। ज़्यादा सटीक नाम लिखें।',toofar:'ये जगहें एक वॉक के लिए बहुत दूर हैं (सीमा लगभग 4 किमी)।',loadingarea:'उस जगह के आसपास की सड़कें लोड हो रही हैं…',locblocked:'लोकेशन ब्लॉक या उपलब्ध नहीं।',sostitle:'आपातकालीन मदद',call112:'112 पर कॉल करें (राष्ट्रीय आपातकाल)',pol:'पुलिस (100)',wom:'महिला हेल्पलाइन (1091)',amb:'एम्बुलेंस (108)',alertc:'मेरे आपातकालीन संपर्क को सूचित करें',cname:'संपर्क का नाम',cphone:'फ़ोन नंबर',sendsms:'एसएमएस भेजें',sendwa:'WhatsApp',locfind:'आपकी लोकेशन खोजी जा रही है…',locok:'आपकी लोकेशन शामिल है।',locno:'लोकेशन उपलब्ध नहीं। संदेश बिना लोकेशन के जाएगा।',sosnote:'आपके फ़ोन में संदेश तैयार खुलेगा। भेजें दबाएँ। यह ऐप खुद संदेश नहीं भेज सकता।',close:'बंद करें',needphone:'पहले अपने संपर्क का फ़ोन नंबर जोड़ें।',h1:'घर पहुँचने का सबसे तेज़ रास्ता हमेशा सबसे सुरक्षित नहीं होता।',lead:'असली सड़कें, जिन्हें आपके चलने के समय की रोशनी, आवाजाही और खुली दुकानों के आधार पर अंक दिए गए हैं।',load:'इलाका लोड करें',time:'आप कब चल रहे हैं',night:'रात',day:'दिन',avoid:'बचें',safe:'सुरक्षित',prio:'रास्ते की प्राथमिकता',speed:'गति पहले',bal:'संतुलित',atany:'हर कीमत पर सुरक्षा',fast:'सबसे तेज़',safest:'सबसे सुरक्षित',report:'सड़क की रिपोर्ट करें',reporting:'रिपोर्ट के लिए सड़क पर क्लिक करें',enter:'सुरक्षित चलना शुरू करें',skip:'इंट्रो छोड़ें',saferoute:'सेफवॉक रास्ता',min:'मिनट',chartcap:'पूरे रास्ते की सुरक्षा · कहाँ, यह देखने के लिए माउस ले जाएँ',live:'लाइव वॉक शुरू करें',sim:'वॉक सिमुलेट करें',follow:'सुनहरे रास्ते पर चलें',same:'अभी सबसे तेज़ रास्ता ही सबसे सुरक्षित है।',gain:(m,p,a)=>`<b>+${m} मिनट</b> में सुरक्षा <b>${p} अंक</b> बढ़ती है${a?` और <b>${a} मीटर</b> अँधेरी, सुनसान सड़क से बचाव होता है`:''}।`,peek:(m,s)=>`${m} मिनट · ${s}/100 सुरक्षित · विवरण के लिए ऊपर खींचें`,hint1:'मानचित्र पर शुरुआती जगह चुनें, फिर मंज़िल।',hint2:'अब अपनी मंज़िल चुनें।',late:'देर रात',dusk:'शाम',early:'सुबह-सवेरे',daylight:'दिन का उजाला',cont:n=>`${n} पर आगे बढ़ें`,then:(d,n)=>`${d} मीटर, फिर ${n}`,arrive:'पहुँच जाएँगे',arrived:'आप सुरक्षित पहुँच गए।',arrivedsub:'बढ़िया सफ़र रहा।',left:n=>`${n} मिनट बाकी`,safehere:n=>`यहाँ सुरक्षित · ${n}`,fair:n=>`ठीक-ठाक · ${n}`,dark:n=>`अँधेरा हिस्सा · ${n}`,pharmacy:'दवा की दुकान',hospital:'अस्पताल',police:'पुलिस थाना',fuel:'पेट्रोल पंप',clinic:'क्लिनिक',ahead:(n,d)=>`${n} ${d} मीटर आगे`,share:'मेरा सफ़र शेयर करें',sos:'SOS',end:'वॉक खत्म करें',copied:'लिंक कॉपी हो गया। किसी दोस्त को भेजें।',sosmsg:'मुझे मदद चाहिए। मेरी लाइव लोकेशन:',note:(n,p)=>`${n} असली सड़क खंडों पर आधारित। इनमें से ${p}% की रोशनी की जानकारी OpenStreetMap में है, बाकी सड़क के प्रकार से अनुमानित हैं। ये अंक सुरक्षा की गारंटी नहीं हैं। असुरक्षित लगे तो अपने विवेक पर भरोसा करें और आपातकालीन नंबर पर कॉल करें।`}};
let lang='en';try{lang=localStorage.getItem('sw-lang')||'en'}catch(e){}
function t(k,...a){const v=(T[lang]&&T[lang][k])??T.en[k];return typeof v==='function'?v(...a):v}
function wv(){$('#wv').textContent=t(wt<.25?'speed':wt>.85?'atany':'bal')}
function setNote(){if(noteN)$('#note').textContent=t('note',noteN,noteP)}
function applyLang(){document.documentElement.lang=lang;document.querySelectorAll('[data-i]').forEach(e=>e.textContent=t(e.dataset.i));document.querySelectorAll('[data-ip]').forEach(e=>e.placeholder=t(e.dataset.ip));document.querySelectorAll('.langsel').forEach(e=>e.value=lang);$('#rep').textContent=t(rep?'reporting':'report');wv();setNote();$('#clock').textContent=clockText(hour);card()}
document.querySelectorAll('.langsel').forEach(sel=>sel.onchange=()=>{lang=sel.value;try{localStorage.setItem('sw-lang',lang)}catch(e){}applyLang()});
$('#ward').onclick=()=>{if(area)window.open(`/report/${area.id}?hour=${hour}&q=${encodeURIComponent(area.q||'')}`,'_blank')};
$('#w').oninput=e=>{wt=+e.target.value;wv();clearTimeout(wd);wd=setTimeout(plan,120)};
async function ensureShare(){if(Wk.sid)return;const r=await J('/api/share',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({coords:SP.pts})});Wk.sid=r.id}
$('#wshare').onclick=async()=>{if(!Wk)return;await ensureShare();const url=location.origin+'/watch/'+Wk.sid;if(navigator.share)navigator.share({title:'SafeWalk',url}).catch(()=>{});else{try{await navigator.clipboard.writeText(url)}catch(e){}toast(t('copied'))}};
$('#wsos').onclick=$('#sosfab').onclick=openSOS;
function normPhone(v){let d=(v||'').replace(/[^\d+]/g,'');if(d.startsWith('+'))return d;d=d.replace(/^0+/,'');return d.length===10?'+91'+d:'+'+d}
let contacts=[],SMS_ON=false;const DEMO=/[?&]demo/.test(location.search);
function loadContacts(){try{contacts=JSON.parse(localStorage.getItem('sw-contacts')||'null')||[];if(!contacts.length){const o=JSON.parse(localStorage.getItem('sw-contact')||'{}');if(o.p)contacts=[{n:o.n||'',p:normPhone(o.p)}]}}catch(e){contacts=[]}}
function saveContacts(){try{localStorage.setItem('sw-contacts',JSON.stringify(contacts))}catch(e){}}
const esc2=v=>String(v).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function sosMsg(){return `${t('sosmsg')} ${sosPos?`https://maps.google.com/?q=${sosPos[0].toFixed(5)},${sosPos[1].toFixed(5)}`:''}${Wk&&Wk.sid?' '+location.origin+'/watch/'+Wk.sid:''}`.trim()}
function sosLinks(){const ok=contacts.length>0,msg=sosMsg(),nums=contacts.map(c=>c.p);
  $('#smsb').href=ok?`sms:${nums.join(',')}?&body=${encodeURIComponent(msg)}`:'#';$('#wab').href=ok?`https://wa.me/${nums[0].replace('+','')}?text=${encodeURIComponent(msg)}`:'#';
  ['#smsb','#wab'].forEach(k=>$(k).classList.toggle('off',!ok));$('#sosall').style.display=SMS_ON&&ok?'':'none';$('#locst').textContent=t(sosPos?'locok':sosPending?'locfind':'locno');
  $('#clist').innerHTML=contacts.map((c,i)=>`<div class="chipc"><span>${esc2(c.n||c.p)} · ${esc2(c.p)}</span><button data-rm="${i}" aria-label="Remove">×</button></div>`).join('')+`<p class="cap">${t('contactsn',contacts.length)}</p>`}
function openSOS(){loadContacts();$('#sosm').classList.add('on');$('#sosx').focus();
  sosPos=Wk&&Wk.sim?locate(SP,Wk.m).p:lastFix?[lastFix.lat,lastFix.lng]:null;sosPending=!(Wk&&Wk.sim)&&!!navigator.geolocation;sosLinks();
  if(sosPending)navigator.geolocation.getCurrentPosition(p=>{sosPos=[p.coords.latitude,p.coords.longitude];lastFix=L.latLng(sosPos);sosPending=false;sosLinks()},()=>{sosPending=false;if(!sosPos&&Wk&&SP)sosPos=locate(SP,Wk.m).p;sosLinks()},{enableHighAccuracy:true,timeout:8000,maximumAge:15000});
  if(Wk)ensureShare().then(sosLinks)}
$('#cadd').onclick=()=>{const p=normPhone($('#cphone').value);if(p.replace(/\D/g,'').length<10)return toast(t('needphone'));if(contacts.length>=5)return toast(t('contactsn',5));
  contacts.push({n:$('#cname').value.trim(),p});saveContacts();$('#cname').value=$('#cphone').value='';sosLinks()};
$('#clist').addEventListener('click',e=>{const b=e.target.closest('[data-rm]');if(b){contacts.splice(+b.dataset.rm,1);saveContacts();sosLinks()}});
['#smsb','#wab'].forEach(k=>$(k).addEventListener('click',e=>{if($(k).classList.contains('off')){e.preventDefault();toast(t('needphone'))}}));
const post=(u,b)=>J(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b||{})});
$('#sosall').onclick=async()=>{const p=sosPos||[null,null],r=await post('/api/sos',{phones:contacts.map(c=>c.p),lat:p[0],lon:p[1],sid:Wk&&Wk.sid});toast(r.error||(r.mode==='sent'?t('sosent',r.sent):t('sosdry')))};
// Guardian: server-side safe-arrival timer. If you don't mark arrival in time, the SERVER alerts your contacts, even if your phone dies.
const fmtRem=r=>r>=60?`${Math.ceil(r/60)} ${t('min')}`:`${r} s`;
async function startGuard(){if(!Wk||(Wk.sim&&!DEMO))return;loadContacts();if(!contacts.length){toast(t('guardneed'));return}
  await ensureShare();const secs=DEMO?12:Math.round((Wk.r.minutes*1.5+5)*60),r=await post('/api/guard',{phones:contacts.map(c=>c.p),sid:Wk.sid,seconds:secs});
  if(r.error)return toast(r.error);Wk.gid=r.id;$('#gbar').style.display='flex';$('#gtxt').textContent=t('guardon',fmtRem(r.seconds));
  Wk.gp=setInterval(async()=>{const g=await J('/api/guard/'+Wk.gid).catch(()=>null);if(!g||g.error||g.state==='safe')return;
    if(g.state==='alerted'){clearInterval(Wk.gp);$('#gtxt').textContent=t('guardalert');toast(g.mode==='sent'?t('guardalert'):t('sosdry'));$('#gext').style.display='none'}
    else $('#gtxt').textContent=t('guardon',fmtRem(g.remaining))},3000)}
async function guardSafe(){if(!Wk||!Wk.gid)return;const g=Wk.gid;Wk.gid=null;clearInterval(Wk.gp);$('#gbar').style.display='none';await post(`/api/guard/${g}/safe`);toast(t('guardsafe'))}
$('#gsafe').onclick=guardSafe;$('#gext').onclick=()=>{if(Wk&&Wk.gid)post(`/api/guard/${Wk.gid}/extend`,{seconds:600}).then(()=>toast('+10 min'))};
{const _w=walk;walk=function(sim){_w(sim);startGuard()};const _t=tick;tick=function(m){_t(m);if(Wk&&Wk.gid&&SP&&Wk.m>=SP.total-8&&!(DEMO&&Wk.sim))guardSafe()};const _e=endWalk;endWalk=function(){if(Wk&&Wk.gid)guardSafe();_e()}}
loadContacts();J('/api/capabilities').then(r=>{SMS_ON=!!r.sms;sosLinks()}).catch(()=>{});
$('#sosx').onclick=()=>$('#sosm').classList.remove('on');addEventListener('keydown',e=>{if(e.key==='Escape')$('#sosm').classList.remove('on')});
$('#sosm').addEventListener('click',e=>{if(e.target.id==='sosm')$('#sosm').classList.remove('on')});
applyLang();sky(hour);setView(view);loadArea('Park Street, Kolkata');
