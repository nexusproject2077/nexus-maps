/* ============================================================
   Nexus Maps — Application (MapLibre GL 3D)
   ============================================================ */
(async function () {
  const $=(s)=>document.querySelector(s), $$=(s)=>document.querySelectorAll(s);
  // Raccourci i18n (repli sur la clé si le module n'est pas chargé)
  const T=(k,v)=>(window.NexusI18n?NexusI18n.t(k,v):k);
  // Rendu des stats perso, branché plus bas (évite un accès avant init)
  let statsRender=null;

  // ---- Données bus ----
  let data;
  try {
    const res=await fetch('nexus_data.json'); if(!res.ok) throw 0; data=await res.json();
  } catch(e){ $('#loaderText').textContent='Échec : nexus_data.json introuvable.'; return; }
  NexusBus.load(data);

  // ---- Styles de fond ----
  const STYLES = {
    plan: 'https://tiles.openfreemap.org/styles/liberty',
    planDark: 'https://tiles.openfreemap.org/styles/dark',
    satellite: {
      version:8, glyphs:'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
      sources:{ sat:{type:'raster',tiles:['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],tileSize:256,attribution:'Esri World Imagery'} },
      layers:[{id:'sat',type:'raster',source:'sat'}]
    },
    relief: {
      version:8, glyphs:'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
      sources:{ topo:{type:'raster',tiles:['https://a.tile.opentopomap.org/{z}/{x}/{y}.png','https://b.tile.opentopomap.org/{z}/{x}/{y}.png'],tileSize:256,attribution:'OpenTopoMap (CC-BY-SA)'} },
      layers:[{id:'topo',type:'raster',source:'topo'}]
    }
  };

  // ---- Carte ----
  const map = new maplibregl.Map({
    container:'map',
    style: STYLES.planDark,
    center: NEXUS_CONFIG.CENTER,
    zoom: NEXUS_CONFIG.ZOOM,
    pitch: NEXUS_CONFIG.PITCH,
    bearing: -15,
    maxZoom: 19, attributionControl:{compact:true},
  });
  map.addControl(new maplibregl.NavigationControl({visualizePitch:true}),'bottom-right');
  // Certaines versions du style OpenFreeMap référencent ce motif sans sprite.
  // On fournit un pixel transparent pour garder une console propre et un rendu stable.
  map.on('styleimagemissing',event=>{
    if(event.id==='wood-pattern'&&!map.hasImage(event.id)){
      map.addImage(event.id,{width:1,height:1,data:new Uint8Array([0,0,0,0])});
    }
  });

  let currentBase='plan';
  const state = { stops:true, lines:false, buses:false, poi:true, cycle:false, b3d:true };
  let activeRoutes = new Set(Object.keys(NexusBus.routes));
  function mapPalette(){
    const dark=document.documentElement.dataset.theme==='dark';
    return dark
      ? {accent:'#2bd9f5',route:'#46ddf4',buildingLow:'#152b3b',buildingMid:'#24465a',buildingHigh:'#35647a',edge:'#07111f'}
      : {accent:'#007f98',route:'#007f98',buildingLow:'#d8e4e8',buildingMid:'#b8cdd4',buildingHigh:'#8fb1bd',edge:'#ffffff'};
  }

  // ===== Projection globe 3D + atmosphère (ciel transparent pour voir l'espace) =====
  function applyGlobe(){
    try{ if(map.setProjection) map.setProjection({type:'globe'}); }catch(e){}
    try{ if(map.setSky) map.setSky({
      // espace transparent -> la scène spatiale (étoiles/planètes) apparaît autour du globe
      'sky-color':'rgba(0,0,0,0)','horizon-color':'rgba(0,0,0,0)','fog-color':'rgba(0,0,0,0)',
      'sky-horizon-blend':0,'horizon-fog-blend':0,'fog-ground-blend':0,
      // fin liseré d'atmosphère sur le bord du globe, qui s'estompe en zoomant
      'atmosphere-blend':['interpolate',['linear'],['zoom'],0,0.85,5,0.4,9,0]
    }); }catch(e){}
  }

  // ===== Ajout des couches data après chargement du style =====
  function addDataLayers(){
    applyGlobe();
    const palette=mapPalette();
    // --- Bâtiments 3D (sur fond vectoriel uniquement) ---
    if((currentBase==='plan') && state.b3d && !map.getLayer('nexus-3d-buildings')){
      const layers=map.getStyle().layers;
      let firstSymbol; for(const l of layers) if(l.type==='symbol'){firstSymbol=l.id;break;}
      if(map.getSource('openmaptiles')){
        map.addLayer({
          id:'nexus-3d-buildings', source:'openmaptiles', 'source-layer':'building',
          type:'fill-extrusion', minzoom:13,
          paint:{
            'fill-extrusion-color': ['interpolate',['linear'],['get','render_height'],0,palette.buildingLow,50,palette.buildingMid,200,palette.buildingHigh],
            'fill-extrusion-height':['interpolate',['linear'],['zoom'],13,0,15.5,['get','render_height']],
            'fill-extrusion-base':['get','render_min_height'],
            'fill-extrusion-opacity':0.85
          }
        }, firstSymbol);
      }
    }

    // --- Source GeoJSON des tracés de lignes ---
    if(!map.getSource('bus-lines')){
      const features=[];
      const shapeToRoute={}; for(const t of data.trips) shapeToRoute[t.sh]=t.r;
      for(const [sid,pts] of Object.entries(NexusBus.shapes)){
        const rid=shapeToRoute[sid]; const rt=NexusBus.routes[rid]; if(!rt)continue;
        features.push({type:'Feature',properties:{route:rid,color:rt.color},
          geometry:{type:'LineString',coordinates:pts.map(p=>[p[1],p[0]])}});
      }
      map.addSource('bus-lines',{type:'geojson',data:{type:'FeatureCollection',features}});
      map.addLayer({id:'bus-lines',type:'line',source:'bus-lines',
        layout:{'line-cap':'round','line-join':'round','visibility':'none'},
        paint:{'line-color':['get','color'],'line-width':2.2,'line-opacity':0.75}});
    }

    // --- Source arrêts ---
    if(!map.getSource('bus-stops')){
      map.addSource('bus-stops',{type:'geojson',data:{type:'FeatureCollection',
        features:NexusBus.stops.map(s=>({type:'Feature',properties:{name:s.name,id:s.id},geometry:{type:'Point',coordinates:[s.lon,s.lat]}}))}});
      map.addLayer({id:'bus-stops',type:'circle',source:'bus-stops',
        layout:{visibility:'none'},
        paint:{'circle-radius':['interpolate',['linear'],['zoom'],11,2,16,5],
          'circle-color':palette.accent,'circle-stroke-color':palette.edge,'circle-stroke-width':1.5,'circle-opacity':0.95}});
    }

    // --- Points d'intérêt OpenStreetMap (chargés par emprise visible) ---
    if(!map.getSource('nexus-pois')){
      map.addSource('nexus-pois',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
      map.addLayer({id:'poi-points',type:'circle',source:'nexus-pois',minzoom:11.5,
        layout:{visibility:state.poi?'visible':'none'},paint:{
          'circle-radius':['interpolate',['linear'],['zoom'],11.5,3,15,5,18,7],
          'circle-color':['match',['get','kind'],
            'food','#f07858','shop','#e2a93b','transport','#4f9cf5','health','#e45d8e',
            'leisure','#49bd88','tourism','#a878e8','service','#7b8fa8','#6f8296'],
          'circle-stroke-color':palette.edge,'circle-stroke-width':1.2,'circle-opacity':.92}});
      map.addLayer({id:'poi-labels',type:'symbol',source:'nexus-pois',minzoom:14,
        layout:{visibility:state.poi?'visible':'none','text-field':['get','name'],'text-size':11,'text-offset':[0,1.1],'text-anchor':'top','text-max-width':10},
        paint:{'text-color':palette.edge==='#fff'?'#173247':'#e6f3f7','text-halo-color':palette.edge==='#fff'?'#fff':'#07111f','text-halo-width':1.2}});
    }

    // --- Pistes cyclables (CyclOSM raster overlay) ---
    if(!map.getSource('cycle')){
      map.addSource('cycle',{type:'raster',
        tiles:['https://a.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png','https://b.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png'],
        tileSize:256, attribution:'CyclOSM'});
      map.addLayer({id:'cycle',type:'raster',source:'cycle',layout:{visibility:'none'},paint:{'raster-opacity':0.7}});
    }

    // --- Source bus animés ---
    if(!map.getSource('buses')){
      map.addSource('buses',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
      map.addLayer({id:'buses',type:'circle',source:'buses',layout:{visibility:'none'},
        paint:{'circle-radius':6,'circle-color':['get','color'],'circle-stroke-color':'#fff','circle-stroke-width':2}});
    }

    // --- Source itinéraire ---
    if(!map.getSource('route')){
      map.addSource('route',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
      map.addLayer({id:'route-line',type:'line',source:'route',
        layout:{'line-cap':'round','line-join':'round'},
        paint:{'line-color':palette.route,'line-width':6,'line-opacity':0.92}});
      map.addSource('route-pts',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
      map.addLayer({id:'route-pts',type:'circle',source:'route-pts',
        paint:{'circle-radius':7,'circle-color':['get','color'],'circle-stroke-color':'#fff','circle-stroke-width':2}});
    }
    applyVisibility();
  }

  function applyVisibility(){
    const set=(id,on)=>{ if(map.getLayer(id)) map.setLayoutProperty(id,'visibility',on?'visible':'none'); };
    set('bus-stops',state.stops);
    set('bus-lines',state.lines);
    set('buses',state.buses);
    set('poi-points',state.poi);
    set('poi-labels',state.poi);
    set('cycle',state.cycle);
    if(map.getLayer('nexus-3d-buildings')) map.setLayoutProperty('nexus-3d-buildings','visibility',(currentBase==='plan'&&state.b3d)?'visible':'none');
    // filtre lignes actives
    if(map.getLayer('bus-lines')) map.setFilter('bus-lines',['in',['get','route'],['literal',[...activeRoutes]]]);
  }

  map.on('load', addDataLayers);

  // ===== POI OpenStreetMap : tous les points utiles de la zone visible =====
  const POI_ENDPOINTS=[
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://overpass.private.coffee/api/interpreter'
  ];
  let poiTimer=null, poiController=null, poiRequest=0, poiLastLoad=0;
  function poiBounds(){
    const b=map.getBounds(), c=map.getCenter(), z=map.getZoom();
    if(z<11.5) return null;
    const maxSpan=Math.min(.34,Math.max(.12,.75/(z-9)));
    const half=maxSpan/2;
    return {s:Math.max(-85,Math.max(b.getSouth(),c.lat-half)),w:Math.max(-180,Math.max(b.getWest(),c.lng-half)),
      n:Math.min(85,Math.min(b.getNorth(),c.lat+half)),e:Math.min(180,Math.min(b.getEast(),c.lng+half))};
  }
  function poiKind(tags){
    if(tags.public_transport||tags.highway==='bus_stop'||tags.railway) return 'transport';
    if(tags.amenity==='restaurant'||tags.amenity==='cafe'||tags.amenity==='fast_food'||tags.amenity==='bar'||tags.amenity==='pub'||tags.cuisine) return 'food';
    if(tags.shop||tags.craft) return 'shop';
    if(tags.healthcare||tags.amenity==='hospital'||tags.amenity==='clinic'||tags.amenity==='pharmacy'||tags.amenity==='doctors'||tags.amenity==='dentist') return 'health';
    if(tags.tourism||tags.historic) return 'tourism';
    if(tags.leisure||tags.sport||tags.natural) return 'leisure';
    return 'service';
  }
  function poiQuery(box){
    const q=`[out:json][timeout:25];(nwr["amenity"](${box.s},${box.w},${box.n},${box.e});nwr["shop"](${box.s},${box.w},${box.n},${box.e});nwr["tourism"](${box.s},${box.w},${box.n},${box.e});nwr["leisure"](${box.s},${box.w},${box.n},${box.e});nwr["public_transport"](${box.s},${box.w},${box.n},${box.e});nwr["healthcare"](${box.s},${box.w},${box.n},${box.e});nwr["historic"](${box.s},${box.w},${box.n},${box.e});nwr["craft"](${box.s},${box.w},${box.n},${box.e});nwr["sport"](${box.s},${box.w},${box.n},${box.e}););out center tags;`;
    return q;
  }
  async function loadPOIs(){
    const box=poiBounds(), src=map.getSource('nexus-pois');
    if(!src) return;
    if(!box){src.setData({type:'FeatureCollection',features:[]});return;}
    if(poiController) poiController.abort();
    poiController=new AbortController(); const request=++poiRequest; const query=poiQuery(box);
    let payload=null;
    for(const endpoint of POI_ENDPOINTS){
      try{
        const res=await fetch(endpoint+'?data='+encodeURIComponent(query),{signal:poiController.signal,headers:{Accept:'application/json'}});
        if(!res.ok) throw new Error('HTTP '+res.status);
        payload=await res.json(); break;
      }catch(error){ if(error.name==='AbortError') return; }
    }
    if(!payload||request!==poiRequest||!map.getSource('nexus-pois')) return;
    const seen=new Set(), features=[];
    for(const el of (payload.elements||[])){
      const tags=el.tags||{}, name=tags.name||tags.brand||tags.operator||'';
      const lat=el.lat??el.center?.lat, lon=el.lon??el.center?.lon;
      if(!Number.isFinite(lat)||!Number.isFinite(lon)) continue;
      const key=el.type+':'+el.id; if(seen.has(key)) continue; seen.add(key);
      features.push({type:'Feature',id:key,properties:{name:String(name).slice(0,80),kind:poiKind(tags),category:String(tags.amenity||tags.shop||tags.tourism||tags.leisure||tags.public_transport||tags.healthcare||tags.historic||tags.craft||tags.sport||'POI')},geometry:{type:'Point',coordinates:[lon,lat]}});
    }
    map.getSource('nexus-pois').setData({type:'FeatureCollection',features}); poiLastLoad=Date.now();
  }
  function schedulePOIs(){clearTimeout(poiTimer);if(!state.poi)return;poiTimer=setTimeout(loadPOIs,650);}
  map.on('moveend',schedulePOIs);
  map.on('load',schedulePOIs);
  setInterval(()=>{if(state.poi && Date.now()-poiLastLoad>240000) loadPOIs();},60000);
  map.on('click','poi-points',e=>{
    const p=e.features?.[0]?.properties; if(!p) return;
    const c=e.lngLat; openPlaceCard({name:p.name||'Point d\'intérêt',sub:p.category||'OpenStreetMap',lat:c.lat,lon:c.lng});
  });
  map.on('mouseenter','poi-points',()=>{map.getCanvas().style.cursor='pointer';});
  map.on('mouseleave','poi-points',()=>{map.getCanvas().style.cursor=reportMode?'crosshair':'';});

  // ===== Scène spatiale au dézoom =====
  const spaceEl=document.getElementById('space');
  function updateSpace(){
    const z=map.getZoom();
    let o=(5-z)/(5-2.5); o=Math.max(0,Math.min(1,o)); // 1 quand z<=2.5, 0 quand z>=5
    if(spaceEl) spaceEl.style.opacity=o;
    if(window.NexusSpace) NexusSpace.setVisible(o>0.01);
  }
  map.on('zoom',updateSpace);
  map.on('load',updateSpace);
  updateSpace();

  // ===== Changement de fond =====
  function switchBase(base){
    currentBase=base;
    const dark=document.documentElement.getAttribute('data-theme')==='dark';
    let style;
    if(base==='plan') style = dark?STYLES.planDark:STYLES.plan;
    else style = STYLES[base];
    map.setStyle(style);
    map.once('styledata', ()=>{ // ré-ajoute nos couches après changement de style
      addDataLayers();
      schedulePOIs();
    });
  }

  function refreshMapPalette(){
    const palette=mapPalette();
    try{
      if(map.getLayer('bus-stops')){
        map.setPaintProperty('bus-stops','circle-color',palette.accent);
        map.setPaintProperty('bus-stops','circle-stroke-color',palette.edge);
      }
      if(map.getLayer('route-line')) map.setPaintProperty('route-line','line-color',palette.route);
      if(map.getLayer('nexus-3d-buildings')) map.setPaintProperty('nexus-3d-buildings','fill-extrusion-color',
        ['interpolate',['linear'],['get','render_height'],0,palette.buildingLow,50,palette.buildingMid,200,palette.buildingHigh]);
    }catch(e){}
  }

  // ===== Animation des bus (positions GPS réelles si dispo, sinon estimées) =====
  let simTime=new Date(), lastFrame=performance.now();
  function liveBuses(){ return NexusRT.vehicleIsFresh(); }
  function renderRealVehicles(){
    if(!state.buses) return; const src=map.getSource('buses'); if(!src) return;
    const veh=NexusRT.vehicles().filter(v=>!v.routeId || activeRoutes.has(v.routeId));
    src.setData({type:'FeatureCollection',features:veh.map(v=>({type:'Feature',
      properties:{id:v.id||v.tripId||'',label:v.label||'',routeId:v.routeId||'',bearing:v.bearing||0,speed:v.speed||0,timestamp:v.timestamp||0,live:true,color:(NexusBus.routes[v.routeId]||{}).color||'#2bd9f5'},
      geometry:{type:'Point',coordinates:[v.lon,v.lat]}}))});
  }
  function animate(now){
    if(state.buses && !liveBuses()){
      const dt=(now-lastFrame)/1000; simTime=new Date(simTime.getTime()+dt*1000); // temps réel ×1
      const buses=NexusBus.activeBuses(simTime, activeRoutes);
      const src=map.getSource('buses');
      if(src) src.setData({type:'FeatureCollection',
        features:buses.map((b,i)=>({type:'Feature',properties:{id:'estimated-'+i,label:'',routeId:b.route||'',estimated:true,color:b.color},geometry:{type:'Point',coordinates:[b.lon,b.lat]}}))});
    }
    lastFrame=now; requestAnimationFrame(animate);
  }
  requestAnimationFrame((t)=>{lastFrame=t; animate(t);});

  // ===== Liste des lignes (filtre) =====
  const lineList=$('#lineList');
  Object.values(NexusBus.routes).sort((a,b)=>{const na=parseInt(a.short,10),nb=parseInt(b.short,10);
    return(!isNaN(na)&&!isNaN(nb))?na-nb:a.short.localeCompare(b.short);}).forEach(r=>{
    const it=document.createElement('div'); it.className='line-item'; it.dataset.route=r.id;
    it.innerHTML=`<span class="line-badge" style="background:${r.color};color:${r.text}">${r.short}</span><span class="line-name">${r.long}</span>`;
    it.onclick=()=>{ if(activeRoutes.has(r.id)){activeRoutes.delete(r.id);it.classList.add('off');}
      else{activeRoutes.add(r.id);it.classList.remove('off');} applyVisibility(); };
    lineList.appendChild(it);
  });
  $('#allLines').onclick=()=>{activeRoutes=new Set(Object.keys(NexusBus.routes));$$('.line-item').forEach(i=>i.classList.remove('off'));applyVisibility();};
  $('#noLines').onclick=()=>{activeRoutes=new Set();$$('.line-item').forEach(i=>i.classList.add('off'));applyVisibility();};

  // ===== Toggles =====
  $('#tog3d').onchange=e=>{state.b3d=e.target.checked; applyVisibility();};
  $('#togStops').onchange=e=>{state.stops=e.target.checked; applyVisibility();};
  $('#togLines').onchange=e=>{state.lines=e.target.checked; $('#busLineFilter').style.display=e.target.checked?'block':'none'; applyVisibility();};
  $('#togBuses').onchange=e=>{
    state.buses=e.target.checked;
    applyVisibility();
    if(state.buses){ NexusRT.refresh(); if(liveBuses()) renderRealVehicles(); }
    if(!state.buses && activeVehiclePopup?.popup) activeVehiclePopup.popup.remove();
  };
  $('#togPoi').onchange=e=>{state.poi=e.target.checked; applyVisibility(); if(state.poi) schedulePOIs();};
  $('#togCycle').onchange=e=>{state.cycle=e.target.checked; applyVisibility();};
  $$('.base-btn').forEach(b=>b.onclick=()=>{$$('.base-btn').forEach(x=>x.classList.remove('active'));b.classList.add('active');switchBase(b.dataset.base);});

  // ===== Nav liquid glass =====
  const pill=$('#activePill');
  function movePill(btn){if(!btn)return;pill.style.width=btn.offsetWidth+'px';pill.style.transform=`translateX(${btn.offsetLeft}px)`;}
  const panels={explore:$('#panelExplore'),route:$('#panelRoute'),layers:$('#panelLayers'),saved:$('#panelSaved')};
  function setPanelState(panel,open){
    panel.classList.toggle('open',open);
    panel.setAttribute('aria-hidden',String(!open));
    panel.inert=!open;
  }
  function closePanels(){
    Object.values(panels).forEach(panel=>setPanelState(panel,false));
    $$('.nav-btn').forEach(btn=>{btn.classList.remove('active');btn.setAttribute('aria-selected','false');});
    document.body.classList.remove('panel-open');
  }
  function openTab(tab){
    $$('.nav-btn').forEach(b=>{const active=b.dataset.tab===tab;b.classList.toggle('active',active);b.setAttribute('aria-selected',String(active));});
    const btn=document.querySelector(`.nav-btn[data-tab="${tab}"]`); if(btn)movePill(btn);
    Object.entries(panels).forEach(([k,p])=>setPanelState(p,k===tab));
    document.body.classList.add('panel-open');
    if(typeof closePlaceCard==='function') closePlaceCard();
  }
  $$('.nav-btn').forEach(b=>b.onclick=()=>openTab(b.dataset.tab));
  $$('.panel-dismiss').forEach(button=>button.onclick=()=>closePanels());
  requestAnimationFrame(()=>movePill(document.querySelector('.nav-btn.active')));
  window.addEventListener('resize',()=>movePill(document.querySelector('.nav-btn.active')));
  const nav=$('#nav'),glare=$('#glare');
  nav.addEventListener('mousemove',e=>{const r=nav.getBoundingClientRect();glare.style.setProperty('--x',(e.clientX-r.left)+'px');glare.style.setProperty('--y',(e.clientY-r.top)+'px');});

  // ===== Thème (système par défaut, choix mémorisé) =====
  function syncThemeButton(){
    const dark=document.documentElement.dataset.theme==='dark';
    const label=T(dark?'theme.toLight':'theme.toDark');
    $('#themeBtn').setAttribute('aria-label',label);
    $('#themeBtn').setAttribute('title',label);
    $('#themeBtn').setAttribute('aria-pressed',String(dark));
  }
  $('#themeBtn').onclick=()=>window.NexusTheme?.toggle();
  window.addEventListener('nexusthemechange',()=>{
    syncThemeButton();
    if(currentBase==='plan') switchBase('plan'); else refreshMapPalette();
  });
  syncThemeButton();

  // ===== Routage =====
  let fromPt=null,toPt=null,currentMode='walk';
  $$('.mode-btn').forEach(b=>b.onclick=()=>{$$('.mode-btn').forEach(x=>x.classList.remove('active'));b.classList.add('active');currentMode=b.dataset.mode;});

  function makeKeyboardOption(element,onSelect){
    element.setAttribute('role','option');
    element.tabIndex=0;
    element.onclick=onSelect;
    element.onkeydown=event=>{
      if(event.key==='Enter'||event.key===' '){event.preventDefault();onSelect();}
    };
  }

  function setupGeo(inputId,resultsId,assign){
    const input=$(inputId),box=$(resultsId);let timer=null;
    input.addEventListener('input',()=>{clearTimeout(timer);const q=input.value.trim();
      if(q.length<3){box.classList.remove('show');return;}
      timer=setTimeout(async()=>{try{const places=await NexusRouting.geocode(q);box.innerHTML='';
        if(!places.length){box.classList.remove('show');return;}
        places.forEach(p=>{const d=document.createElement('div');d.className='geo-item';d.textContent=p.label;
          makeKeyboardOption(d,()=>{input.value=p.label;assign({lat:p.lat,lon:p.lon});box.classList.remove('show');});box.appendChild(d);});
        box.classList.add('show');}catch(err){box.innerHTML=`<div class="geo-item">${err.message}</div>`;box.classList.add('show');}},350);});
  }
  setupGeo('#fromInput','#fromResults',p=>fromPt=p);
  setupGeo('#toInput','#toResults',p=>toPt=p);

  const fmtD=m=>m>=1000?(m/1000).toFixed(1)+' km':Math.round(m)+' m';
  const fmtT=s=>{const m=Math.round(s/60);return m>=60?Math.floor(m/60)+' h '+(m%60)+' min':m+' min';};

  function drawRoute(coords,pts){
    map.getSource('route').setData({type:'FeatureCollection',features:[{type:'Feature',geometry:{type:'LineString',coordinates:coords.map(c=>[c[1],c[0]])}}]});
    map.getSource('route-pts').setData({type:'FeatureCollection',features:pts});
    const lons=coords.map(c=>c[1]),lats=coords.map(c=>c[0]);
    map.fitBounds([[Math.min(...lons),Math.min(...lats)],[Math.max(...lons),Math.max(...lats)]],{padding:80,pitch:NEXUS_CONFIG.PITCH});
  }

  $('#routeGo').onclick=async()=>{
    const out=$('#routeResult');
    if(!fromPt||!toPt){out.innerHTML=`<div class="route-err">${T('route.err.points')}</div>`;return;}
    out.innerHTML=`<div class="route-err" style="color:var(--text-dim)">${T('route.calc')}</div>`;
    try{
      if(currentMode==='bus'){
        const r=NexusBus.busRoute(fromPt,toPt);
        if(!r){out.innerHTML=`<div class="route-err">Aucun trajet bus trouvé (essaie des points plus proches du réseau).</div>`;return;}
        const lineInfo=r.lines.map(id=>{const rt=NexusBus.routes[id];return `<span class="bi-line" style="background:${rt.color};color:${rt.text}">${rt.short}</span>`;}).join(`<span class="bi-sep">${NEXUS_ICONS.arrow()}</span>`);
        // tracé : on dessine les shapes des lignes empruntées
        let coords=[];
        r.lines.forEach(id=>{const sh=NexusBus.shapeForRoute(id); if(sh)coords=coords.concat(sh.map(c=>[c[1],c[0]]));});
        const pts=[
          {type:'Feature',properties:{color:'#00e5ff'},geometry:{type:'Point',coordinates:[fromPt.lon,fromPt.lat]}},
          {type:'Feature',properties:{color:'#ffb627'},geometry:{type:'Point',coordinates:[toPt.lon,toPt.lat]}},
          {type:'Feature',properties:{color:'#fff'},geometry:{type:'Point',coordinates:[r.board.lon,r.board.lat]}},
          {type:'Feature',properties:{color:'#fff'},geometry:{type:'Point',coordinates:[r.alight.lon,r.alight.lat]}},
        ];
        if(coords.length) drawRoute(coords.map(c=>[c[1],c[0]]),pts);
        $('#routeSteps').innerHTML='';
        const via = r.type==='correspondance'?`<div class="bi-row"><span>Correspondance</span><b>${r.via.name}</b></div>`:'';
        out.innerHTML=`<div style="margin:8px 0">${lineInfo}</div>
          <div class="bi-row"><span>Monter à</span><b>${r.board.name}</b></div>${via}
          <div class="bi-row"><span>Descendre à</span><b>${r.alight.name}</b></div>
          <div class="bi-row"><span>Marche</span><b>${fmtD(r.walk1+r.walk2)}</b></div>
          <div class="bi-est">${NEXUS_ICONS.warning()}<span>Trajet bus indicatif (lignes desservant ces arrêts), horaires théoriques.</span></div>`;
      } else {
        const r=await NexusRouting.route(fromPt,toPt,currentMode);
        const pts=[
          {type:'Feature',properties:{color:'#00e5ff'},geometry:{type:'Point',coordinates:[fromPt.lon,fromPt.lat]}},
          {type:'Feature',properties:{color:'#ffb627'},geometry:{type:'Point',coordinates:[toPt.lon,toPt.lat]}}];
        drawRoute(r.coords,pts);
        const lbl={walk:'à pied',bike:'à vélo',car:'en voiture'}[currentMode];
        r.mode=currentMode;
        out.innerHTML=`<div class="route-stat"><div class="rs"><b>${fmtD(r.distance)}</b><span>distance</span></div><div class="rs"><b>${fmtT(r.duration)}</b><span>durée ${lbl}</span></div></div>
          <button class="nav-start" id="navStart">${NEXUS_ICONS.directions()}<span>${T('route.nav.start')}</span></button>`;
        $('#navStart').onclick=()=>startNav(r);
        const stepsBox=$('#routeSteps');
        if(r.steps && r.steps.length){
          stepsBox.innerHTML=`<h3 class="steps-title">${T('route.steps')}</h3>`+r.steps.map(s=>
            `<div class="step-item"><span class="step-main"><span class="step-ico">${NEXUS_ICONS.maneuver(s.type)}</span><span class="step-txt">${s.instruction}</span></span><span class="step-dist">${fmtD(s.distance)}</span></div>`).join('');
        } else stepsBox.innerHTML='';
      }
    }catch(err){out.innerHTML=`<div class="route-err">${err.message}</div>`;}
  };

  // ===== Favoris & Signalements =====
  let favMarkers=[], reportMarkers=[], reportMode=false;

  function renderFavMarkers(){
    favMarkers.forEach(m=>m.remove()); favMarkers=[];
    NexusStore.getFavorites().forEach(f=>{
      const el=document.createElement('div'); el.className='fav-marker';
      el.innerHTML=NEXUS_ICONS.favPin('#00e5ff');
      const m=new maplibregl.Marker({element:el,anchor:'bottom'}).setLngLat([f.lon,f.lat])
        .setPopup(new maplibregl.Popup({offset:24}).setText(f.name)).addTo(map);
      favMarkers.push(m);
    });
  }
  function renderReportMarkers(){
    reportMarkers.forEach(m=>m.remove()); reportMarkers=[];
    NexusStore.getReports().forEach(r=>{
      const el=document.createElement('div'); el.className='report-marker';
      el.innerHTML=NEXUS_ICONS.reportPin('#ffb627');
      const m=new maplibregl.Marker({element:el,anchor:'bottom'}).setLngLat([r.lon,r.lat])
        .setPopup(new maplibregl.Popup({offset:24}).setText(r.comment||'Problème signalé')).addTo(map);
      reportMarkers.push(m);
    });
  }
  function renderFavList(){
    const box=$('#favList'), favs=NexusStore.getFavorites();
    box.innerHTML = favs.length ? '' : `<p class="hint">${T('fav.empty')}</p>`;
    if(statsRender) statsRender();
    favs.forEach(f=>{
      const d=document.createElement('div'); d.className='fav-row';
      d.innerHTML=`<span class="fav-name">${f.name}</span><button class="fav-del" title="Supprimer" aria-label="Supprimer">${NEXUS_ICONS.close()}</button>`;
      d.querySelector('.fav-name').onclick=()=>map.flyTo({center:[f.lon,f.lat],zoom:16,pitch:NEXUS_CONFIG.PITCH});
      d.querySelector('.fav-del').onclick=()=>{NexusStore.removeFavorite(f.id);renderFavList();renderFavMarkers();};
      box.appendChild(d);
    });
  }
  function renderReportList(){
    const box=$('#reportList'), reps=NexusStore.getReports();
    box.innerHTML = reps.length ? '' : '';
    reps.forEach(r=>{
      const d=document.createElement('div'); d.className='fav-row';
      d.innerHTML=`<span class="fav-name report-name">${NEXUS_ICONS.warning('i-warn-sm')}<span>${r.comment||'Problème'}</span></span><button class="fav-del" title="Supprimer" aria-label="Supprimer">${NEXUS_ICONS.close()}</button>`;
      d.querySelector('.fav-name').onclick=()=>map.flyTo({center:[r.lon,r.lat],zoom:16});
      d.querySelector('.fav-del').onclick=()=>{NexusStore.removeReport(r.id);renderReportList();renderReportMarkers();};
      box.appendChild(d);
    });
  }

  // recherche pour enregistrer un favori
  setupGeo('#favInput','#favResults',(p)=>{
    const name = $('#favInput').value;
    NexusStore.addFavorite({name, lat:p.lat, lon:p.lon});
    $('#favInput').value='';
    renderFavList(); renderFavMarkers();
    map.flyTo({center:[p.lon,p.lat],zoom:15});
  });

  // mode signalement : clic sur la carte
  $('#reportToggle').onclick=()=>{
    reportMode=!reportMode;
    $('#reportToggle').textContent = T(reportMode ? 'fav.reports.active' : 'fav.reports.toggle');
    $('#reportToggle').classList.toggle('active-report', reportMode);
    map.getCanvas().style.cursor = reportMode ? 'crosshair' : '';
  };
  map.on('click',(e)=>{
    if(!reportMode) return;
    const comment = prompt("Décris le problème (ex : arrêt déplacé, rue fermée) :");
    if(comment===null) return;
    NexusStore.addReport({lat:e.lngLat.lat, lon:e.lngLat.lng, comment, date:Date.now()});
    renderReportList(); renderReportMarkers();
  });

  renderFavList(); renderFavMarkers(); renderReportList(); renderReportMarkers();

  // ============================================================
  //  Recherche, fiche lieu, position, navigation, partage
  // ============================================================

  // ---- Icônes statiques d'UI ----
  $('#searchIco').innerHTML=NEXUS_ICONS.search();
  $('#searchClear').innerHTML=NEXUS_ICONS.close();
  $('#placeClose').innerHTML=NEXUS_ICONS.close();
  $('#paDirIco').innerHTML=NEXUS_ICONS.directions();
  $('#paFromIco').innerHTML=NEXUS_ICONS.pin();
  $('#paSaveIco').innerHTML=NEXUS_ICONS.bookmark();
  $('#paShareIco').innerHTML=NEXUS_ICONS.share();
  $('#paStreetIco').innerHTML=NEXUS_ICONS.camera();
  $('#locateBtn').innerHTML=NEXUS_ICONS.locate();

  // ---- Utilitaires géo ----
  const R=6371000, rad=Math.PI/180;
  function hav(a,b){const dLat=(b.lat-a.lat)*rad,dLon=(b.lon-a.lon)*rad;
    const x=Math.sin(dLat/2)**2+Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin(dLon/2)**2;
    return 2*R*Math.asin(Math.sqrt(x));}
  function bearing(a,b){const φ1=a.lat*rad,φ2=b.lat*rad,Δλ=(b.lon-a.lon)*rad;
    const y=Math.sin(Δλ)*Math.cos(φ2),x=Math.cos(φ1)*Math.sin(φ2)-Math.sin(φ1)*Math.cos(φ2)*Math.cos(Δλ);
    return (Math.atan2(y,x)*180/Math.PI+360)%360;}

  // ---- Toast ----
  let toastEl=null,toastTimer=null;
  function flash(msg){
    if(!toastEl){toastEl=document.createElement('div');toastEl.className='toast';toastEl.setAttribute('role','status');toastEl.setAttribute('aria-live','polite');document.body.appendChild(toastEl);}
    toastEl.textContent=msg; toastEl.classList.add('show');
    clearTimeout(toastTimer); toastTimer=setTimeout(()=>toastEl.classList.remove('show'),2600);
  }

  // ---- État navigation (déclaré tôt pour le clic carte) ----
  let navActive=false, navWatch=null, navRoute=null, navLastPt=null;

  // ---- Marqueur position utilisateur ----
  let userMarker=null;
  function ensureUserMarker(lat,lon){
    if(!userMarker){const el=document.createElement('div');el.className='user-dot';
      userMarker=new maplibregl.Marker({element:el}).setLngLat([lon,lat]).addTo(map);}
    else userMarker.setLngLat([lon,lat]);
  }

  // ---- Fiche lieu ----
  let searchMarker=null, currentPlace=null;
  function setSearchMarker(lat,lon){
    if(searchMarker) searchMarker.remove();
    const el=document.createElement('div'); el.className='fav-marker'; el.innerHTML=NEXUS_ICONS.dropPin('#ff5a5f');
    searchMarker=new maplibregl.Marker({element:el,anchor:'bottom'}).setLngLat([lon,lat]).addTo(map);
  }
  function fillPlace(p){
    $('#placeName').textContent=p.name||'Lieu';
    $('#placeSub').textContent=p.sub||''; $('#placeSub').style.display=p.sub?'block':'none';
    $('#placeCoords').textContent=p.lat.toFixed(5)+', '+p.lon.toFixed(5);
    const saved=NexusStore.getFavorites().some(f=>Math.abs(f.lat-p.lat)<1e-5&&Math.abs(f.lon-p.lon)<1e-5);
    $('#paSave').classList.toggle('saved',saved);
    $('#paSave').querySelector('span:last-child').textContent=T(saved?'place.saved':'place.save');
  }
  function openPlaceCard(p){
    currentPlace=p; fillPlace(p); setSearchMarker(p.lat,p.lon);
    if(typeof showNearbyStops==='function') showNearbyStops(p);
    document.body.classList.add('place-open');
    $('#placeCard').classList.add('open'); $('#placeCard').setAttribute('aria-hidden','false'); $('#placeCard').inert=false;
  }
  function closePlaceCard(){
    document.body.classList.remove('place-open');
    $('#placeCard').classList.remove('open'); $('#placeCard').setAttribute('aria-hidden','true'); $('#placeCard').inert=true;
    if(searchMarker){searchMarker.remove();searchMarker=null;} currentPlace=null;
  }
  $('#placeClose').onclick=closePlaceCard;
  $('#paDir').onclick=()=>{if(!currentPlace)return;toPt={lat:currentPlace.lat,lon:currentPlace.lon};
    $('#toInput').value=currentPlace.name; openTab('route'); closePlaceCard();};
  $('#paFrom').onclick=()=>{if(!currentPlace)return;fromPt={lat:currentPlace.lat,lon:currentPlace.lon};
    $('#fromInput').value=currentPlace.name; openTab('route'); closePlaceCard();};
  $('#paSave').onclick=()=>{if(!currentPlace)return;
    NexusStore.addFavorite({name:currentPlace.name,lat:currentPlace.lat,lon:currentPlace.lon});
    renderFavList(); renderFavMarkers(); fillPlace(currentPlace); flash(T('toast.saved'));};
  $('#paShare').onclick=()=>shareLocation(currentPlace);
  $('#paStreet').onclick=()=>{if(!currentPlace)return;
    window.open(`https://www.mapillary.com/app/?lat=${currentPlace.lat}&lng=${currentPlace.lon}&z=17`,'_blank','noopener');};

  async function shareLocation(p){
    if(!p)return;
    const url=location.origin+location.pathname+`?mlat=${p.lat.toFixed(6)}&mlon=${p.lon.toFixed(6)}`;
    try{ if(navigator.share){ await navigator.share({title:p.name||'Nexus Maps',text:p.name||'Position partagée',url}); return; } }
    catch(e){ if(e&&e.name==='AbortError') return; }
    try{ await navigator.clipboard.writeText(url); flash(T('toast.shareCopied')); }
    catch{ prompt('Copie ce lien :',url); }
  }

  // ---- Recherche ----
  const sInput=$('#searchInput'), sBox=$('#searchResults'), sClear=$('#searchClear');
  let sTimer=null;
  function kindIcon(kind){
    if(kind==='address'||kind==='street') return NEXUS_ICONS.pin();
    if(kind==='venue') return NEXUS_ICONS.directions();
    return NEXUS_ICONS.search();
  }
  async function runSearch(q){
    sBox.innerHTML='<div class="geo-item">Recherche…</div>';
    try{
      const places=await NexusRouting.geocode(q);
      if(!places.length){sBox.innerHTML='<div class="geo-item">Aucun résultat.</div>';return;}
      sBox.innerHTML='';
      places.forEach(p=>{
        const d=document.createElement('div'); d.className='geo-item';
        d.innerHTML=`<span class="gi-ico">${kindIcon(p.kind)}</span><span class="gi-txt"><span class="gi-name">${p.name}</span>${p.sub?`<span class="gi-sub">${p.sub}</span>`:''}</span>`;
        makeKeyboardOption(d,()=>{addRecent(p);map.flyTo({center:[p.lon,p.lat],zoom:16,pitch:NEXUS_CONFIG.PITCH});openPlaceCard(p);});
        sBox.appendChild(d);
      });
    }catch(err){sBox.innerHTML=`<div class="geo-item">${err.message}</div>`;}
  }
  sInput.addEventListener('input',()=>{clearTimeout(sTimer);const q=sInput.value.trim();
    sClear.classList.toggle('show',!!q);
    if(q.length<3){sBox.innerHTML='';return;}
    sTimer=setTimeout(()=>runSearch(q),350);});
  sInput.addEventListener('keydown',e=>{if(e.key==='Enter'){clearTimeout(sTimer);const q=sInput.value.trim();if(q.length>=2)runSearch(q);}});
  sClear.onclick=()=>{sInput.value='';sBox.innerHTML='';sClear.classList.remove('show');sInput.focus();};
  $$('.cat-btn').forEach(b=>b.onclick=()=>{sInput.value=b.dataset.q;sClear.classList.add('show');runSearch(b.dataset.q);});

  // ---- Recherches récentes ----
  const REC_KEY='nexus_recent_v1';
  function getRecents(){try{return JSON.parse(localStorage.getItem(REC_KEY)||'[]');}catch{return[];}}
  function addRecent(p){let l=getRecents().filter(r=>!(Math.abs(r.lat-p.lat)<1e-5&&Math.abs(r.lon-p.lon)<1e-5));
    l.unshift({name:p.name,sub:p.sub||'',lat:p.lat,lon:p.lon}); l=l.slice(0,6);
    try{localStorage.setItem(REC_KEY,JSON.stringify(l));}catch{} renderRecents();}
  function renderRecents(){const l=getRecents(),box=$('#recentList');
    $('#recentSection').style.display=l.length?'block':'none'; box.innerHTML='';
    l.forEach(p=>{const d=document.createElement('div');d.className='fav-row';
      d.innerHTML=`<span class="fav-name">${p.name}</span>`;
      d.querySelector('.fav-name').onclick=()=>{map.flyTo({center:[p.lon,p.lat],zoom:16,pitch:NEXUS_CONFIG.PITCH});openPlaceCard(p);};
      box.appendChild(d);});}
  renderRecents();

  // ---- Ma position ----
  $('#locateBtn').onclick=()=>{
    if(!navigator.geolocation){flash(T('toast.geo.off'));return;}
    const btn=$('#locateBtn'); btn.classList.add('locating');
    navigator.geolocation.getCurrentPosition(pos=>{
      btn.classList.remove('locating'); btn.classList.add('active');
      const lat=pos.coords.latitude,lon=pos.coords.longitude;
      ensureUserMarker(lat,lon);
      map.flyTo({center:[lon,lat],zoom:16,pitch:NEXUS_CONFIG.PITCH});
    },err=>{btn.classList.remove('locating');flash('Position indisponible : '+err.message);},
    {enableHighAccuracy:true,timeout:10000});
  };

  // ---- Clic carte -> fiche lieu (géocodage inverse) ----
  map.on('click',(e)=>{
    if(reportMode||navActive) return;
    // ne pas ouvrir la fiche si on a cliqué un arrêt ou un bus
    const rtLayers=['bus-stops','buses','poi-points'].filter(l=>map.getLayer(l));
    if(rtLayers.length && map.queryRenderedFeatures(e.point,{layers:rtLayers}).length) return;
    const lat=e.lngLat.lat, lon=e.lngLat.lng;
    openPlaceCard({name:'Chargement…',sub:'',lat,lon});
    NexusRouting.reverse(lat,lon).then(p=>{
      if(currentPlace&&Math.abs(currentPlace.lat-lat)<1e-9){currentPlace=p;fillPlace(p);}
    }).catch(()=>{if(currentPlace)$('#placeName').textContent='Lieu sélectionné';});
  });

  // ---- Navigation turn-by-turn ----
  function startNav(r){
    if(!r||!r.coords||r.coords.length<2){flash('Itinéraire indisponible pour la navigation');return;}
    if(!navigator.geolocation){flash('Géolocalisation requise pour la navigation');return;}
    navRoute=r;
    const cum=[0];
    for(let i=1;i<r.coords.length;i++)
      cum[i]=cum[i-1]+hav({lat:r.coords[i-1][0],lon:r.coords[i-1][1]},{lat:r.coords[i][0],lon:r.coords[i][1]});
    r.cum=cum; r.total=cum[cum.length-1]||r.distance;
    r.speed=r.duration>0?r.distance/r.duration:1.4;
    navActive=true; navLastPt=null;
    closePanels();
    closePlaceCard();
    $('#navGuide').classList.add('open'); $('#navGuide').setAttribute('aria-hidden','false'); $('#navGuide').inert=false;
    navWatch=navigator.geolocation.watchPosition(onNavPos,
      err=>flash('GPS : '+err.message),{enableHighAccuracy:true,maximumAge:1000,timeout:20000});
  }
  function nearestIdx(p){let best=0,bd=Infinity;
    for(let i=0;i<navRoute.coords.length;i++){const d=hav(p,{lat:navRoute.coords[i][0],lon:navRoute.coords[i][1]});
      if(d<bd){bd=d;best=i;}} return best;}
  function onNavPos(pos){
    if(!navActive||!navRoute) return;
    const p={lat:pos.coords.latitude,lon:pos.coords.longitude};
    ensureUserMarker(p.lat,p.lon);
    // Stats perso : distance réellement parcourue (ignore les sauts GPS)
    if(navLastPt && typeof addDistance==='function') addDistance(hav(navLastPt,p));
    navLastPt=p;
    const k=nearestIdx(p), cum=navRoute.cum;
    const remain=Math.max(0,navRoute.total-cum[k]);
    const step=navRoute.steps.find(s=>s.wp&&s.wp[0]>k)||navRoute.steps[navRoute.steps.length-1];
    const mIdx=step&&step.wp?Math.min(step.wp[0],cum.length-1):cum.length-1;
    const distToManeuver=Math.max(0,cum[mIdx]-cum[k]);
    const etaSec=remain/(navRoute.speed||1.4), eta=new Date(Date.now()+etaSec*1000);
    $('#ngIco').innerHTML=NEXUS_ICONS.maneuver(step?step.type:10);
    $('#ngDist').textContent=fmtD(distToManeuver);
    $('#ngInstr').textContent=step?step.instruction:'Arrivée à destination';
    $('#ngEta').textContent=eta.getHours()+':'+String(eta.getMinutes()).padStart(2,'0');
    $('#ngRemain').textContent=fmtD(remain);
    $('#ngNext').textContent=fmtT(etaSec);
    const ahead=navRoute.coords[Math.min(k+2,navRoute.coords.length-1)];
    map.easeTo({center:[p.lon,p.lat],zoom:17,pitch:60,bearing:bearing(p,{lat:ahead[0],lon:ahead[1]}),duration:900});
    if(remain<25){flash(T('toast.arrived'));stopNav();}
  }
  function stopNav(){
    navActive=false; $('#navGuide').classList.remove('open'); $('#navGuide').setAttribute('aria-hidden','true'); $('#navGuide').inert=true;
    if(navWatch!=null){navigator.geolocation.clearWatch(navWatch);navWatch=null;}
    map.easeTo({pitch:NEXUS_CONFIG.PITCH,bearing:-15,duration:600});
  }
  $('#ngExit').onclick=stopNav;

  // ---- Liens profonds (partage de vue / position) ----
  function applyHash(){
    const m=location.hash.match(/^#(\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)/);
    if(m) map.jumpTo({center:[parseFloat(m[3]),parseFloat(m[2])],zoom:parseFloat(m[1])});
  }
  applyHash();
  let hashTimer=null;
  map.on('moveend',()=>{clearTimeout(hashTimer);hashTimer=setTimeout(()=>{const c=map.getCenter();
    history.replaceState(null,'',`#${map.getZoom().toFixed(1)}/${c.lat.toFixed(5)}/${c.lng.toFixed(5)}`);},400);});
  const params=new URLSearchParams(location.search);
  let hasSharedPosition=false;
  if(params.has('mlat')&&params.has('mlon')){
    const lat=parseFloat(params.get('mlat')),lon=parseFloat(params.get('mlon'));
    if(isFinite(lat)&&isFinite(lon)){
      hasSharedPosition=true;
      map.jumpTo({center:[lon,lat],zoom:16});
      openPlaceCard({name:'Chargement…',sub:'',lat,lon});
      NexusRouting.reverse(lat,lon).then(p=>{if(currentPlace){currentPlace=p;fillPlace(p);}}).catch(()=>{});
    }
  }

  // ============================================================
  //  Temps réel TCAT (prochains passages + positions GPS)
  // ============================================================
  let activeStopPopup=null; // {popup, stopId, name}
  let activeVehiclePopup=null; // {popup, vehicle}
  let followedVehicleId=null;

  function escapeHTML(value){
    return String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  }

  function fmtCountdown(t){
    const s=Math.round(t-Date.now()/1000);
    if(s<=30) return 'à quai';
    const m=Math.round(s/60);
    return m>=60 ? Math.floor(m/60)+' h '+(m%60)+' min' : m+' min';
  }
  function delayBadge(d){
    if(d==null) return '';
    if(d>=60) return `<span class="rt-late">+${Math.round(d/60)} min</span>`;
    if(d<=-60) return `<span class="rt-early">${Math.round(d/60)} min</span>`;
    return `<span class="rt-ontime">à l'heure</span>`;
  }
  function arrivalsHTML(stopId,name){
    let body;
    if(!NexusRT.enabled()) body='<div class="rt-empty">Temps réel non configuré.</div>';
    else{
      const now=Date.now();
      const list=NexusRT.arrivals(stopId).filter(a=>a.time*1000>now-30000).slice(0,6);
      if(!list.length){
        const unavailable=!NexusRT.isFresh();
        body=`<div class="rt-empty">${unavailable?'Temps réel indisponible, nouvelle tentative automatique.':'Aucun passage temps réel à venir pour cet arrêt.'}</div>`+
          (unavailable?'<button class="rt-retry" type="button">Réessayer maintenant</button>':'');
      }
      else body=list.map(a=>{const rt=NexusBus.routes[a.route]||{};
        return `<div class="rt-row"><span class="rt-badge" style="background:${rt.color||'#888'};color:${rt.text||'#fff'}">${rt.short||a.route||'?'}</span>`+
          `<span class="rt-when">${fmtCountdown(a.time)}</span>${delayBadge(a.delay)}</div>`;}).join('');
    }
    return `<div class="rt-pop"><div class="rt-head">${name||'Arrêt'}</div><div class="rt-list">${body}</div>`+
      `<div class="rt-foot">Prochains passages · ${NexusRT.tripIsFresh()?'temps réel TCAT officiel':'flux TCAT en attente'} · CA Troyes Champagne Métropole / TCAT (ODbL)</div></div>`;
  }
  function showStopArrivals(stopId,name,lngLat){
    if(typeof addVisitedStop==='function') addVisitedStop(stopId);
    if(activeStopPopup&&activeStopPopup.popup) activeStopPopup.popup.remove();
    const popup=new maplibregl.Popup({offset:14,maxWidth:'300px',className:'rt-popup'})
      .setLngLat(lngLat).setHTML(arrivalsHTML(stopId,name)).addTo(map);
    const wireRetry=()=>{const btn=popup.getElement()?.querySelector('.rt-retry');if(btn)btn.onclick=async()=>{btn.disabled=true;await NexusRT.refresh();if(activeStopPopup?.popup===popup&&popup.isOpen()){popup.setHTML(arrivalsHTML(stopId,name));wireRetry();}};};
    wireRetry();
    popup.on('close',()=>{ if(activeStopPopup&&activeStopPopup.popup===popup) activeStopPopup=null; });
    activeStopPopup={popup,stopId,name,wireRetry};
    if(NexusRT.enabled()&&!NexusRT.isFresh()) NexusRT.refresh();
  }
  map.on('click','bus-stops',(e)=>{
    const f=e.features&&e.features[0]; if(!f) return;
    showStopArrivals(f.properties.id, f.properties.name, e.lngLat);
  });
  map.on('mouseenter','bus-stops',()=>{map.getCanvas().style.cursor='pointer';});
  map.on('mouseleave','bus-stops',()=>{map.getCanvas().style.cursor= reportMode?'crosshair':'';});

  function vehicleHTML(v){
    const rt=NexusBus.routes[v.routeId]||{};
    const id=escapeHTML(v.id||v.tripId||'');
    const label=escapeHTML(v.label||((rt.short||v.routeId)?'Ligne '+(rt.short||v.routeId):'Bus TCAT'));
    const line=rt.short||v.routeId||'—';
    const age=v.timestamp?Math.max(0,Math.round(Date.now()/1000-v.timestamp)):null;
    const speed=v.speed?` · ${Math.round(v.speed*3.6)} km/h`:'';
    const mode=v.live?`Position GPS TCAT${age!=null?' · il y a '+age+' s':''}${speed}`:'Position estimée depuis les horaires, pas un GPS';
    const follow=v.live?`<button class="rt-follow" type="button" data-vehicle-id="${id}">${followedVehicleId===String(v.id||v.tripId||'')?'Arrêter le suivi':'Suivre ce bus'}</button>`:'';
    return `<div class="rt-pop"><div class="rt-head">${label}</div><div class="rt-list"><div class="rt-row"><span class="rt-badge" style="background:${escapeHTML(rt.color||v.color||'#2bd9f5')};color:${escapeHTML(rt.text||'#fff')}">${escapeHTML(line)}</span><span class="rt-when">${escapeHTML(mode)}</span></div></div>${follow}<div class="rt-foot">Actualisation automatique · données TCAT ODbL</div></div>`;
  }
  function wireVehiclePopup(popup,vehicle){
    const btn=popup.getElement()?.querySelector('.rt-follow');
    if(!btn) return;
    btn.onclick=()=>{
      const id=String(btn.dataset.vehicleId||'');
      if(followedVehicleId===id){ followedVehicleId=null; refreshVehiclePopup(); }
      else { followedVehicleId=id; followVehicle(id); }
    };
  }
  function refreshVehiclePopup(){
    if(!activeVehiclePopup?.popup?.isOpen()) return;
    activeVehiclePopup.popup.setHTML(vehicleHTML(activeVehiclePopup.vehicle));
    wireVehiclePopup(activeVehiclePopup.popup,activeVehiclePopup.vehicle);
  }
  function followVehicle(id){
    const vehicle=NexusRT.vehicles().find(v=>String(v.id||v.tripId||'')===String(id));
    if(!vehicle) return;
    if(!state.buses){state.buses=true;const tog=$('#togBuses');if(tog)tog.checked=true;applyVisibility();}
    map.easeTo({center:[vehicle.lon,vehicle.lat],zoom:Math.max(16,map.getZoom()),duration:650});
    if(activeVehiclePopup){activeVehiclePopup.vehicle=vehicle;activeVehiclePopup.popup.setLngLat([vehicle.lon,vehicle.lat]);refreshVehiclePopup();}
  }
  function showVehiclePopup(vehicle,lngLat){
    if(activeVehiclePopup?.popup) activeVehiclePopup.popup.remove();
    const popup=new maplibregl.Popup({offset:14,maxWidth:'300px',className:'rt-popup'})
      .setLngLat(lngLat).setHTML(vehicleHTML(vehicle)).addTo(map);
    popup.on('open',()=>wireVehiclePopup(popup,vehicle));
    popup.on('close',()=>{if(activeVehiclePopup?.popup===popup){activeVehiclePopup=null;followedVehicleId=null;}});
    activeVehiclePopup={popup,vehicle};
    wireVehiclePopup(popup,vehicle);
  }
  map.on('click','buses',(e)=>{
    const p=e.features?.[0]?.properties; if(!p) return;
    const vehicle={...p,id:p.id||'',tripId:p.tripId||'',routeId:p.routeId||'',label:p.label||'',bearing:Number(p.bearing)||0,speed:Number(p.speed)||0,timestamp:Number(p.timestamp)||0,lat:e.lngLat.lat,lon:e.lngLat.lng,live:p.live===true||p.live==='true',estimated:p.estimated===true||p.estimated==='true',color:p.color};
    showVehiclePopup(vehicle,e.lngLat);
  });
  map.on('mouseenter','buses',()=>{map.getCanvas().style.cursor='pointer';});
  map.on('mouseleave','buses',()=>{map.getCanvas().style.cursor=reportMode?'crosshair':'';});

  function updateBusesLabel(){
    const el=$('#busesLabel'); if(!el) return;
    el.textContent = T(liveBuses() ? 'layers.buses.live' : 'layers.buses.est');
  }

  // Démarrage du flux temps réel + réactions aux mises à jour
  function fmtAge(ms){
    if(ms==null) return 'jamais';
    const s=Math.max(0,Math.round(ms/1000));
    return s<60 ? 'il y a '+s+' s' : 'il y a '+Math.round(s/60)+' min';
  }
  function updateRealtimeStatus(){
    const st=NexusRT.status();
    const el=$('#rtStatus');
    if(el){
      const offline=!st.vehicleFresh&&!st.tripFresh;
      el.textContent=st.vehicleFresh
        ? 'TCAT en direct · '+st.vehicleCount+' bus'
        : (st.tripFresh ? 'Passages TCAT en direct' : T('status.offline'));
      el.classList.toggle('offline',offline);
      el.closest('.map-status')?.classList.toggle('offline',offline);
    }
    const live=$('#liveStatus');
    if(live){
      live.textContent=st.vehicleFresh
        ? st.vehicleCount+' bus GPS en direct, mis à jour '+fmtAge(st.vehicleAgeMs)+'. Clique un bus pour le suivre.'
        : 'GPS TCAT indisponible pour le moment'+(st.error?' ('+st.error+')':'')+'. Les bus affichés sont estimés depuis les horaires.';
      live.classList.toggle('offline',!st.vehicleFresh);
    }
  }
  $('#liveRefresh')?.addEventListener('click',async e=>{
    e.currentTarget.disabled=true;
    await NexusRT.refresh();
    e.currentTarget.disabled=false;
  });
  NexusRT.onUpdate(()=>{
    if(state.buses && liveBuses()) renderRealVehicles();
    if(activeStopPopup&&activeStopPopup.popup&&activeStopPopup.popup.isOpen()){
      activeStopPopup.popup.setHTML(arrivalsHTML(activeStopPopup.stopId,activeStopPopup.name));
      activeStopPopup.wireRetry?.();
    }
    if(followedVehicleId){
      const v=NexusRT.vehicles().find(x=>String(x.id||x.tripId||'')===String(followedVehicleId));
      if(v){
        if(activeVehiclePopup?.popup?.isOpen()){activeVehiclePopup.vehicle=v;activeVehiclePopup.popup.setLngLat([v.lon,v.lat]);refreshVehiclePopup();}
        map.easeTo({center:[v.lon,v.lat],duration:500});
      } else { followedVehicleId=null; refreshVehiclePopup(); }
    }
    updateBusesLabel();
    updateRealtimeStatus();
  });
  NexusRT.start();
  updateRealtimeStatus();


  // ============================================================
  //  Fonctionnalités gratuites (offline-first, tout côté client)
  // ============================================================

  // ---- Stats perso (distance parcourue, arrêts vus) ----
  const STATS_KEY='nexus_stats_v1';
  function readStats(){try{return JSON.parse(localStorage.getItem(STATS_KEY)||'{}');}catch{return{};}}
  const stats=readStats(); stats.dist=stats.dist||0; stats.stops=stats.stops||{};
  function saveStats(){try{localStorage.setItem(STATS_KEY,JSON.stringify(stats));}catch{}}
  function renderStats(){
    const d=stats.dist;
    if($('#statDist')) $('#statDist').textContent = d>=1000?(d/1000).toFixed(1)+' km':Math.round(d)+' m';
    if($('#statStops')) $('#statStops').textContent = Object.keys(stats.stops).length;
    if($('#statFav')) $('#statFav').textContent = NexusStore.getFavorites().length;
  }
  function addDistance(m){ if(m>1 && m<2000){ stats.dist+=m; saveStats(); renderStats(); } }
  function addVisitedStop(id){ if(id!=null && !stats.stops[id]){ stats.stops[id]=1; saveStats(); renderStats(); } }
  statsRender=renderStats; renderStats();

  // ---- Arrêts à proximité (fiche lieu) ----
  function stopLinesBadges(stopId){
    const ids=(data.stopRoutes&&data.stopRoutes[stopId])||[];
    return ids.slice(0,4).map(id=>{const rt=NexusBus.routes[id]||{};
      return `<span class="pn-badge" style="background:${rt.color||'#888'};color:${rt.text||'#fff'}">${rt.short||id}</span>`;}).join('');
  }
  function showNearbyStops(p){
    const sec=$('#placeNearby'), box=$('#placeNearbyList');
    if(!sec||!box||!NexusBus.stops.length){ if(sec)sec.style.display='none'; return; }
    const near=NexusBus.stops.map(s=>({s,d:hav({lat:p.lat,lon:p.lon},{lat:s.lat,lon:s.lon})}))
      .filter(o=>o.d<500).sort((a,b)=>a.d-b.d).slice(0,5);
    box.innerHTML='';
    if(!near.length){ sec.style.display='none'; return; }
    sec.style.display='block';
    near.forEach(({s,d})=>{
      const row=document.createElement('div'); row.className='pn-row';
      const dist=d<1000?Math.round(d)+' m':(d/1000).toFixed(1)+' km';
      row.innerHTML=`<span class="pn-name">${s.name}</span><span class="pn-lines">${stopLinesBadges(s.id)}</span><span class="pn-dist">${dist}</span>`;
      row.onclick=()=>{ if(!state.stops){state.stops=true;$('#togStops').checked=true;applyVisibility();}
        map.flyTo({center:[s.lon,s.lat],zoom:16,pitch:NEXUS_CONFIG.PITCH});
        showStopArrivals(s.id,s.name,[s.lon,s.lat]); };
      box.appendChild(row);
    });
  }

  // ---- Sélecteur de langue FR/EN ----
  function refreshDynamicLabels(){
    updateBusesLabel();
    syncThemeButton();
    $('#reportToggle').textContent = T(reportMode ? 'fav.reports.active' : 'fav.reports.toggle');
    if(!NexusStore.getFavorites().length) renderFavList();
    if(currentPlace) fillPlace(currentPlace);
    const ab=document.querySelector('.nav-btn.active'); if(ab) movePill(ab);
  }
  if(window.NexusI18n){
    $('#langBtn').onclick=()=>{ NexusI18n.toggle(); flash('Langue : '+NexusI18n.lang.toUpperCase()); };
    NexusI18n.onChange(refreshDynamicLabels);
    $('#langBtn').textContent = NexusI18n.lang.toUpperCase();
  }

  // ---- Export / Import des favoris (JSON) ----
  $('#favExport').onclick=()=>{
    const favs=NexusStore.getFavorites();
    const blob=new Blob([JSON.stringify({app:'nexus-maps',type:'favorites',version:1,exportedAt:new Date().toISOString(),favorites:favs},null,2)],{type:'application/json'});
    const a=document.createElement('a'); a.href=URL.createObjectURL(blob);
    a.download='nexus-favoris-'+new Date().toISOString().slice(0,10)+'.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
    flash(T('toast.exported'));
  };
  $('#favImport').onclick=()=>$('#favFile').click();
  $('#favFile').onchange=(e)=>{
    const file=e.target.files&&e.target.files[0]; if(!file) return;
    const reader=new FileReader();
    reader.onload=()=>{
      try{
        const parsed=JSON.parse(reader.result);
        const list=Array.isArray(parsed)?parsed:(parsed.favorites||[]);
        let n=0;
        list.forEach(f=>{ if(f&&isFinite(f.lat)&&isFinite(f.lon)){ NexusStore.addFavorite({name:f.name||'Lieu',lat:+f.lat,lon:+f.lon}); n++; } });
        renderFavList(); renderFavMarkers();
        flash(T('toast.imported')+(n?' ('+n+')':''));
      }catch(err){ flash(T('toast.import.err')); }
      $('#favFile').value='';
    };
    reader.readAsText(file);
  };

  // ---- Mode économie d'énergie (manuel + auto batterie faible) ----
  const ECO_KEY='nexus_eco_v1';
  function setEco(on,auto){
    document.body.classList.toggle('power-save',on);
    if($('#togEco')) $('#togEco').checked=on;
    try{ localStorage.setItem(ECO_KEY,on?'1':'0'); }catch{}
    if(window.NexusSpace) NexusSpace.setVisible(on?false:(spaceEl&&parseFloat(spaceEl.style.opacity)>0.01));
    flash(T(auto?'toast.eco.auto':(on?'toast.eco.on':'toast.eco.off')));
  }
  if($('#togEco')){
    let ecoInit=false; try{ ecoInit=localStorage.getItem(ECO_KEY)==='1'; }catch{}
    if(ecoInit) document.body.classList.add('power-save');
    $('#togEco').checked=ecoInit;
    $('#togEco').onchange=e=>setEco(e.target.checked,false);
  }
  if(navigator.getBattery){
    navigator.getBattery().then(bat=>{
      const check=()=>{ if(!bat.charging && bat.level<=0.2 && !document.body.classList.contains('power-save')) setEco(true,true); };
      bat.addEventListener('levelchange',check); bat.addEventListener('chargingchange',check); check();
    }).catch(()=>{});
  }

  // ---- Raccourcis clavier ----
  document.addEventListener('keydown',(e)=>{
    if(e.metaKey||e.ctrlKey||e.altKey) return;
    const tag=(e.target.tagName||'').toLowerCase(), typing=tag==='input'||tag==='textarea';
    if(e.key==='Escape'){
      if(typing){e.target.blur();return;}
      if($('#navGuide').classList.contains('open')){stopNav();return;}
      if($('#placeCard').classList.contains('open')){closePlaceCard();return;}
      return;
    }
    if(typing) return;
    switch(e.key){
      case '/': e.preventDefault(); openTab('explore'); $('#searchInput').focus(); break;
      case 'm': case 'M': $('#locateBtn').click(); break;
      case 'r': case 'R': openTab('route'); break;
      case 'l': case 'L': openTab('layers'); break;
      case 'f': case 'F': openTab('saved'); break;
      case '?': flash(T('kbd.hint')); break;
    }
  });

  // ---- Swipe vers le bas pour fermer les feuilles (mobile) ----
  Object.values(panels).forEach(panel=>{
    const head=panel.querySelector('.panel-head'); if(!head) return;
    let startY=0, dy=0, dragging=false;
    const onStart=(y)=>{ if(window.innerWidth>760) return; startY=y; dy=0; dragging=true; panel.classList.add('dragging'); };
    const onMove=(y)=>{ if(!dragging) return; dy=Math.max(0,y-startY); panel.style.transform='translateY('+dy+'px)'; };
    const onEnd=()=>{ if(!dragging) return; dragging=false; panel.classList.remove('dragging'); panel.style.transform='';
      if(dy>90) closePanels(); };
    head.addEventListener('touchstart',e=>onStart(e.touches[0].clientY),{passive:true});
    head.addEventListener('touchmove',e=>onMove(e.touches[0].clientY),{passive:true});
    head.addEventListener('touchend',onEnd);
  });

  // ---- Lancement ----
  if(hasSharedPosition) closePanels(); else openTab('explore');
  $('#loader').classList.add('gone');
})();
