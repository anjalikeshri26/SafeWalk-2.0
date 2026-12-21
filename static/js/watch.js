const id=location.pathname.split('/').pop(),map=L.map('map').setView([22.55,88.35],16);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap contributors'}).addTo(map);
let mk=null,drawn=false;
async function poll(){try{const r=await fetch('/api/share/'+id).then(x=>x.json());
 if(r.error){t.textContent=r.error;return}
 if(!drawn&&r.coords.length){L.polyline(r.coords,{color:'#FFD27A',weight:6}).addTo(map);map.fitBounds(L.latLngBounds(r.coords).pad(.3));drawn=true}
 if(r.pos){if(!mk)mk=L.marker(r.pos,{icon:L.divIcon({className:'',html:'<div class="me"></div>',iconSize:[18,18]})}).addTo(map);mk.setLatLng(r.pos);map.panTo(r.pos)}
 t.textContent=r.done?'Arrived safely.':r.pos?'Walking now':'Waiting for the first location…';
 s.textContent=r.age!=null?`Updated ${r.age}s ago`:''}catch(e){t.textContent='Connection lost. Retrying…'}}
const t=document.getElementById('t'),s=document.getElementById('s');poll();setInterval(poll,3000);
