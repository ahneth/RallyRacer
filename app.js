(function(){
"use strict";
var errBox=document.getElementById('errBox');
function showErr(t){ if(errBox){ errBox.style.display='block'; errBox.textContent=t; } }
window.onerror=function(m,s,l){ showErr('Error: '+m+' (line '+l+')'); };
window.addEventListener('unhandledrejection',function(e){ showErr('Error: '+(e.reason&&e.reason.message||e.reason)); });
/* Wire a control only if it exists. A stale cached page/script pair once
   paired new HTML with old JS that looked for the removed left/right
   buttons, got null, and died before START RACE was ever wired. */
function wire(id,ev,fn){ var el=document.getElementById(id); if(el) el.addEventListener(ev,function(e){ return fn.call(el,e); }); return el; }
function elOr(id){ return document.getElementById(id)||document.createElement('div'); }

/* ================= helpers ================= */
function clamp(v,a,b){ return v<a?a:(v>b?b:v); }
function lerp(a,b,t){ return a+(b-a)*t; }
function fmt(t){ if(t==null||!isFinite(t)) return '—'; var m=Math.floor(t/60), s=t-m*60; return m+':'+(s<10?'0':'')+s.toFixed(1); }
function angLerp(a,b,t){ var d=(b-a)%(Math.PI*2); if(d>Math.PI)d-=Math.PI*2; if(d<-Math.PI)d+=Math.PI*2; return a+d*t; }

/* ================= renderer / scene ================= */
var container=document.getElementById('game');
var renderer=new THREE.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.75));
renderer.setSize(window.innerWidth,window.innerHeight);
renderer.shadowMap.enabled=true;
renderer.shadowMap.type=THREE.PCFShadowMap;
renderer.outputEncoding=THREE.sRGBEncoding;
renderer.toneMapping=THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure=1.12;
container.appendChild(renderer.domElement);

var scene=new THREE.Scene();
scene.background=new THREE.Color(0x87b5d9);
scene.fog=new THREE.Fog(0xa8c4dc,90,340);

var camera=new THREE.PerspectiveCamera(64,window.innerWidth/window.innerHeight,0.1,900);
camera.position.set(0,4,-12);

/* environment reflections: cheap procedural cube render target is skipped —
   paint/metal materials are tuned to read well under the sun + hemisphere rig alone. */

/* lights — late-afternoon sun */
var sun=new THREE.DirectionalLight(0xffe3b3,2.5);
sun.position.set(90,120,50);
sun.castShadow=true;
sun.shadow.mapSize.set(1024,1024);
sun.shadow.camera.left=-70; sun.shadow.camera.right=70;
sun.shadow.camera.top=70; sun.shadow.camera.bottom=-70;
sun.shadow.camera.near=10; sun.shadow.camera.far=400;
sun.shadow.bias=-0.0004;
scene.add(sun); scene.add(sun.target);
var hemi=new THREE.HemisphereLight(0xbfd9ff,0x6d5a3a,0.85);
scene.add(hemi);
var fill=new THREE.DirectionalLight(0x9db8e8,0.5);
fill.position.set(-60,40,-80); scene.add(fill);

/* ================= day / night from the player's real clock =================
   Sunrise, daytime, sunset and night in the game follow the player's own
   local time: the sun crosses the sky during the day, drops orange at
   sunset, and at night the moon, stars, street lamps, lit windows and the
   car's headlights take over. Checked every 20 s, so a race that runs
   through dusk actually gets dark. */
var skyCanvas=document.createElement('canvas'); skyCanvas.width=64; skyCanvas.height=512;
var skyTex=new THREE.CanvasTexture(skyCanvas);
var skyDome=new THREE.Mesh(new THREE.SphereGeometry(700,24,16),
  new THREE.MeshBasicMaterial({map:skyTex,side:THREE.BackSide,fog:false,depthWrite:false}));
scene.add(skyDome);
var sunDisc=new THREE.Mesh(new THREE.SphereGeometry(30,16,12),
  new THREE.MeshBasicMaterial({color:0xfff3c4,fog:false,depthWrite:false,transparent:true}));
scene.add(sunDisc);
var moonDisc=new THREE.Mesh(new THREE.SphereGeometry(17,16,12),
  new THREE.MeshBasicMaterial({color:0xe8eef7,fog:false,depthWrite:false,transparent:true,opacity:0}));
scene.add(moonDisc);
var starMat=new THREE.PointsMaterial({color:0xdfe9ff,size:2.1,sizeAttenuation:false,
  transparent:true,opacity:0,depthWrite:false,fog:false});
(function(){
  var n=650, pos=new Float32Array(n*3);
  for(var i=0;i<n;i++){
    var a=Math.random()*Math.PI*2, e=Math.asin(Math.random()*0.98);
    pos[i*3]=Math.cos(a)*Math.cos(e)*660;
    pos[i*3+1]=Math.sin(e)*660+8;
    pos[i*3+2]=Math.sin(a)*Math.cos(e)*660;
  }
  var g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.BufferAttribute(pos,3));
  var stars=new THREE.Points(g,starMat); stars.frustumCulled=false; scene.add(stars);
})();
/* materials other systems register so night can light them up */
var lampMats=[], facadeMats=[], shopMats=[], headMats=[], tailMats=[], seaMats=[], boardMats=[];
var seaTex=null;
var cloudMat=null, headSpot=null;
var nightFactor=0, lightDir=new THREE.Vector3(0.55,0.75,0.3).normalize();
var lastFacadeNight=null;
var DAY_STOPS=[
  /* hour, skyTop, skyMid, horizon, fog, sunColour, sunI, hemiI, exposure, night */
  [0.0, 0x050914,0x0c1526,0x182238,0x0e1624,0xa9c2e8,0.55,0.34,1.00,1],
  [4.8, 0x060b18,0x0e1830,0x24304c,0x111a2a,0xa9c2e8,0.55,0.36,1.00,1],
  [6.3, 0x35507e,0x7d7fa8,0xf2a65e,0xc9a184,0xffb066,1.65,0.58,1.08,0.42],
  [7.9, 0x2f6db3,0x7db1dd,0xdcebf2,0xa8c4dc,0xfff1d6,2.60,0.90,1.12,0],
  [16.7,0x2e68ad,0x79aed8,0xe9e2c6,0xaec6d4,0xffe9bd,2.45,0.86,1.12,0],
  [18.4,0x2c3a6e,0x8a5f83,0xf4844a,0xc08a72,0xff8a4a,1.55,0.52,1.07,0.48],
  [19.8,0x0a1020,0x16203a,0x33304e,0x141c2c,0xa9c2e8,0.60,0.36,1.01,0.95],
  [24.0,0x050914,0x0c1526,0x182238,0x0e1624,0xa9c2e8,0.55,0.34,1.00,1]
];
/* ================= real weather at the player's location =================
   Beside the time of day, the race copies the player's actual weather
   (Open-Meteo, no key needed): sunny, cloudy, foggy, raining, windy or
   snowing. Location is only asked for when the player taps MY WEATHER
   or builds My Streets (same permission), or silently when location
   permission was already granted — never a surprise prompt on load.
   Weather changes the sky, fog distance, clouds, lamps/headlights,
   road grip, wind gusts on the car, particles and ambient sound. */
var weather={kind:'unknown',temp:null,windKmh:0,windDir:0,cloud:null,code:null,
  lat:null,lon:null,at:0,thunder:false,preview:false};
var baseFogNear=90, baseFogFar=340;   /* per-track clear-weather fog, set in buildWorld */
var groundMat=null, roadMat=null, shoulderMat=null;
var baseFillI=0.5, weatherNoiseGain=null, weatherNoiseFilter=null;
var WEATHER_INFO={
  sunny:  {icon:'☀️', name:'Sunny'},
  cloudy: {icon:'☁️', name:'Cloudy'},
  foggy:  {icon:'🌫️', name:'Foggy'},
  raining:{icon:'🌧️', name:'Raining'},
  windy:  {icon:'💨', name:'Windy'},
  snowing:{icon:'🌨️', name:'Snowing'}
};
function weatherParams(){
  /* grey: sky desaturation · sun/hemi: light scales · lamp: daytime
     lamps+headlights · grip: tyre grip scale · clouds: visible count */
  switch(weather.kind){
    case 'sunny':   return {grey:0,   sun:1.00,hemi:1.00,expo:1.00,stars:1.00,clouds:3, cloudOp:0.55,cloudGrey:0.00,lamp:0.00,grip:1.00};
    case 'cloudy':  return {grey:0.58,sun:0.42,hemi:1.06,expo:0.99,stars:0.08,clouds:10,cloudOp:0.96,cloudGrey:0.45,lamp:0.22,grip:1.00};
    case 'foggy':   return {grey:0.72,sun:0.30,hemi:1.12,expo:0.98,stars:0.00,clouds:6, cloudOp:0.90,cloudGrey:0.55,lamp:0.85,grip:0.96};
    case 'raining': return {grey:0.78,sun:0.26,hemi:1.03,expo:0.96,stars:0.00,clouds:10,cloudOp:0.98,cloudGrey:0.72,lamp:0.60,grip:0.76};
    case 'windy':   return {grey:0.18,sun:0.88,hemi:1.00,expo:1.00,stars:0.75,clouds:7, cloudOp:0.80,cloudGrey:0.15,lamp:0.00,grip:1.00};
    case 'snowing': return {grey:0.62,sun:0.48,hemi:1.14,expo:1.00,stars:0.05,clouds:9, cloudOp:0.95,cloudGrey:0.35,lamp:0.45,grip:0.60};
    default:        return {grey:0,   sun:1.00,hemi:1.00,expo:1.00,stars:1.00,clouds:10,cloudOp:0.85,cloudGrey:0.00,lamp:0.00,grip:1.00};
  }
}
function classifyWeather(code,cloud,windKmh){
  /* WMO weather codes from Open-Meteo */
  if([71,73,75,77,85,86].indexOf(code)>=0) return 'snowing';
  if([51,53,55,56,57,61,63,65,66,67,80,81,82,95,96,99].indexOf(code)>=0) return 'raining';
  if(code===45||code===48) return 'foggy';
  if(windKmh>=34) return 'windy';
  if(code===3||(cloud!=null&&cloud>=58)) return 'cloudy';
  if(code===2||(cloud!=null&&cloud>=35)) return windKmh>=26?'windy':'cloudy';
  return 'sunny';
}
function weatherWindVec(){
  /* wind_direction is where the wind comes FROM (compass degrees);
     this is where it blows TO, in world axes (north = -z, east = +x) */
  var toward=(weather.windDir+180)*Math.PI/180;
  return {x:Math.sin(toward), z:-Math.cos(toward)};
}
function applyNightMaterials(){
  var lf=Math.max(nightFactor,weatherParams().lamp);  /* fog/rain/snow light the lamps too */
  lampMats.forEach(function(m){ m.emissiveIntensity=0.25+lf*2.6; });
  headMats.forEach(function(m){ m.emissiveIntensity=1.1+lf*2.6; });
  tailMats.forEach(function(m){ m.emissiveIntensity=1.1+lf*1.6; });
  shopMats.forEach(function(m){ m.emissiveIntensity=lf*0.6; });
  seaMats.forEach(function(m){ m.color.setHex(0xffffff).lerp(new THREE.Color(0x46586e),nightFactor); });
  boardMats.forEach(function(m){ m.emissiveIntensity=0.30+lf*0.65; });
  if(headSpot) headSpot.intensity=lf>0.22?(lf-0.22)*190:0;
  var wantNight=nightFactor>0.45;
  if(facadeMats.length&&wantNight!==lastFacadeNight){
    lastFacadeNight=wantNight;
    facadeMats.forEach(function(f){
      var old=f.mat.map;
      f.mat.map=facadeTexture(f.kind,wantNight?1:0);
      f.mat.needsUpdate=true;
      if(old&&old.dispose) old.dispose();
    });
  }
}
function updateDayNight(){
  var now=new Date();
  var hour=now.getHours()+now.getMinutes()/60+now.getSeconds()/3600;
  var a=DAY_STOPS[0], b=DAY_STOPS[DAY_STOPS.length-1];
  for(var i=0;i<DAY_STOPS.length-1;i++){
    if(hour>=DAY_STOPS[i][0]&&hour<=DAY_STOPS[i+1][0]){ a=DAY_STOPS[i]; b=DAY_STOPS[i+1]; break; }
  }
  var t=(hour-a[0])/Math.max(b[0]-a[0],0.001);
  t=t*t*(3-2*t);
  function mixC(idx){ return new THREE.Color(a[idx]).lerp(new THREE.Color(b[idx]),t); }
  function mixN(idx){ return a[idx]+(b[idx]-a[idx])*t; }
  var top=mixC(1), mid=mixC(2), hor=mixC(3), fogC=mixC(4), sunC=mixC(5);
  nightFactor=mixN(9);
  var wp=weatherParams();
  if(wp.grey>0){
    var greyC=new THREE.Color(0x8d99a6).lerp(new THREE.Color(0x272f3e),nightFactor);
    top.lerp(greyC,wp.grey*0.85); mid.lerp(greyC,wp.grey);
    hor.lerp(greyC.clone().lerp(new THREE.Color(0xffffff),0.20),wp.grey*0.90);
    fogC.lerp(greyC,wp.grey*0.95); sunC.lerp(greyC,wp.grey*0.60);
  }
  /* sky gradient */
  var g=skyCanvas.getContext('2d');
  var gr=g.createLinearGradient(0,0,0,512);
  gr.addColorStop(0,'#'+top.getHexString());
  gr.addColorStop(0.45,'#'+mid.getHexString());
  gr.addColorStop(0.76,'#'+hor.getHexString());
  gr.addColorStop(1,'#'+hor.clone().multiplyScalar(0.82).getHexString());
  g.fillStyle=gr; g.fillRect(0,0,64,512);
  skyTex.needsUpdate=true;
  scene.background=fogC.clone();
  scene.fog.color.copy(fogC);
  if(weather.kind==='foggy'){ scene.fog.near=7; scene.fog.far=115; }
  else if(weather.kind==='raining'){ scene.fog.near=baseFogNear*0.45; scene.fog.far=Math.min(baseFogFar,250); }
  else if(weather.kind==='snowing'){ scene.fog.near=baseFogNear*0.50; scene.fog.far=Math.min(baseFogFar,215); }
  else if(weather.kind==='cloudy'){ scene.fog.near=baseFogNear*0.80; scene.fog.far=baseFogFar*0.84; }
  else { scene.fog.near=baseFogNear; scene.fog.far=baseFogFar; }
  sun.color.copy(sunC);
  sun.intensity=mixN(6)*wp.sun;
  hemi.intensity=mixN(7)*wp.hemi;
  hemi.color.copy(mid).lerp(new THREE.Color(0xffffff),0.35);
  hemi.groundColor.setHex(0x6d5a3a).lerp(new THREE.Color(0x1c1a24),nightFactor);
  fill.intensity=0.5*(1-nightFactor*0.72)*(0.55+wp.sun*0.45);
  baseFillI=fill.intensity;
  fill.color.copy(fogC);
  renderer.toneMappingExposure=mixN(8)*wp.expo;
  starMat.opacity=nightFactor*0.95*wp.stars;
  if(cloudMat){
    cloudMat.color.setHex(0xffffff).lerp(hor,0.35)
      .lerp(new THREE.Color(0x59636f),wp.cloudGrey)
      .lerp(new THREE.Color(0x232b40),nightFactor*0.85);
    cloudMat.opacity=clamp(wp.cloudOp-nightFactor*0.35,0.15,1);
  }
  if(typeof clouds!=='undefined'&&clouds)
    for(var cvi=0;cvi<clouds.length;cvi++) clouds[cvi].visible=cvi<wp.clouds;
  /* sun path: rises in the east ~06:00, sets in the west ~18:00 */
  var elev=Math.sin((hour-6)/12*Math.PI)*0.95;
  var sunDir=new THREE.Vector3(
    -Math.sin((hour-12)/12*Math.PI)*Math.cos(elev),
    Math.sin(elev),
    0.42*Math.cos(elev)).normalize();
  sunDisc.position.copy(sunDir).multiplyScalar(630);
  sunDisc.material.color.copy(sunC).lerp(new THREE.Color(0xffffff),0.35);
  sunDisc.material.opacity=clamp((sunDir.y+0.06)*6,0,1)*(1-wp.grey*0.94);
  sunDisc.visible=sunDisc.material.opacity>0.01;
  /* moon takes the opposite shift */
  var mHour=(hour+12)%24;
  var mElev=Math.sin((mHour-6)/12*Math.PI)*0.8;
  var moonDir=new THREE.Vector3(
    -Math.sin((mHour-12)/12*Math.PI)*Math.cos(mElev),
    Math.max(Math.sin(mElev),0.18),
    -0.35*Math.cos(mElev)).normalize();
  moonDisc.position.copy(moonDir).multiplyScalar(630);
  moonDisc.material.opacity=nightFactor*0.95*(1-wp.grey*0.90);
  moonDisc.visible=nightFactor>0.08;
  lightDir.copy(sunDir.y>-0.03?sunDir:moonDir);
  applyNightMaterials();
  var label=document.getElementById('dayNightLabel');
  if(label){
    var phase,icon;
    if(hour<4.8||hour>=19.8){ phase='Night'; icon='🌙'; }
    else if(hour<7.9){ phase='Sunrise'; icon='🌅'; }
    else if(hour<16.7){ phase='Daytime'; icon='☀️'; }
    else { phase='Sunset'; icon='🌇'; }
    var hh=now.getHours(), mm2=now.getMinutes();
    label.textContent=icon+' '+phase+' where you are ('+(hh<10?'0':'')+hh+':'+(mm2<10?'0':'')+mm2+') — the race light follows your real clock.';
  }
  if(typeof updateWeatherLabel==='function') updateWeatherLabel();
}
updateDayNight();
setInterval(updateDayNight,20000);

/* ================= track definition ================= */
var RANDOM_CTRL=[[0,-150],[62,-138],[112,-84],[96,-18],[132,42],[82,98],[22,82],[-30,124],[-92,102],[-124,42],[-82,-22],[-114,-84],[-62,-116]];
var CTRL=RANDOM_CTRL.map(function(p){return p.slice();});
var SAMPLES=600, ROAD_HALF=7.5;
var curve=null, centerPts=[], tangents=[];
var START_IDX=0;   /* sample index of the start/finish line */
var trackMode='random';
var streetReady=false, streetEnv=null, streetPlaceName='';
var worldGroup=new THREE.Group(); scene.add(worldGroup);
var streetSegGrid=null;   /* spatial hash of every real street segment (street mode) */
function computeSamples(){
  /* Street circuits use centripetal Catmull-Rom: it passes through every real
     corner without the overshoot that used to cut across city blocks. */
  curve=new THREE.CatmullRomCurve3(CTRL.map(function(p){return new THREE.Vector3(p[0],0,p[1]);}),true,
    trackMode==='street'?'centripetal':'catmullrom',0.6);
  centerPts=[]; tangents=[];
  for(var i=0;i<SAMPLES;i++){
    var u=i/SAMPLES;
    centerPts.push(curve.getPointAt(u));
    tangents.push(curve.getTangentAt(u).setY(0).normalize());
  }
  /* The start/finish line goes on the straightest stretch near the
     circuit's first point (nearest the player on My Streets) — never on
     a corner, where the car used to launch across the road and the
     gantry sat at an angle to the track. Car, gantry, chequered line
     and the lap trigger all use this one index, so the line you see is
     exactly the line that counts. */
  var bestI=0, bestScore=1e18;
  for(var si=0;si<SAMPLES;si+=2){
    var ta=tangents[(si-28+SAMPLES)%SAMPLES], tb=tangents[(si+28)%SAMPLES], tc=tangents[(si+64)%SAMPLES];
    var curv=(1-(ta.x*tb.x+ta.z*tb.z))+(1-(tangents[si].x*tc.x+tangents[si].z*tc.z))*0.7;
    var circ=Math.min(si,SAMPLES-si);
    var score=curv+circ*0.0016;
    if(score<bestScore){ bestScore=score; bestI=si; }
  }
  START_IDX=bestI;
}
computeSamples();
function nearestOnTrack(p){
  var best=1e9, bi=0;
  for(var i=0;i<SAMPLES;i++){
    var dx=centerPts[i].x-p.x, dz=centerPts[i].z-p.z, d=dx*dx+dz*dz;
    if(d<best){best=d;bi=i;}
  }
  return {index:bi, dist:Math.sqrt(best)};
}
function nearestOnTrackWindow(p,centerIdx,win){
  var best=1e18, bi=centerIdx;
  for(var o=-win;o<=win;o++){
    var i=((centerIdx+o)%SAMPLES+SAMPLES)%SAMPLES;
    var dx=centerPts[i].x-p.x, dz=centerPts[i].z-p.z, d=dx*dx+dz*dz;
    if(d<best){ best=d; bi=i; }
  }
  return {index:bi, dist:Math.sqrt(best)};
}
function dirtTexture(base,speck){
  var c=document.createElement('canvas'); c.width=128; c.height=256;
  var g=c.getContext('2d');
  g.fillStyle=base; g.fillRect(0,0,128,256);
  for(var k=0;k<2600;k++){ g.fillStyle=speck[(Math.random()*speck.length)|0]; g.globalAlpha=0.25+Math.random()*0.5; g.fillRect(Math.random()*128,Math.random()*256,2,2); }
  g.globalAlpha=0.16; g.fillStyle='#3d2c17';
  g.fillRect(22,0,7,256); g.fillRect(99,0,7,256);
  g.globalAlpha=1;
  var tt=new THREE.CanvasTexture(c);
  tt.wrapS=tt.wrapT=THREE.RepeatWrapping; tt.encoding=THREE.sRGBEncoding;
  return tt;
}
function asphaltTexture(withCentreLine){
  /* One tile = one dash + one gap along the road, edge lines across it.
     u runs across the carriageway (0..1), v along it. */
  var c=document.createElement('canvas'); c.width=256; c.height=256;
  var g=c.getContext('2d');
  g.fillStyle='#33363c'; g.fillRect(0,0,256,256);
  for(var k=0;k<4200;k++){ var s=['#2c2f35','#3a3e45','#26292f','#42464e'][(Math.random()*4)|0]; g.fillStyle=s; g.globalAlpha=0.3+Math.random()*0.4; g.fillRect(Math.random()*256,Math.random()*256,2,2); }
  g.globalAlpha=0.10; g.fillStyle='#15171b';           /* tyre-polished wheel tracks */
  g.fillRect(52,0,34,256); g.fillRect(170,0,34,256);
  g.globalAlpha=0.95; g.fillStyle='#f2efe2';           /* solid edge lines */
  g.fillRect(9,0,6,256); g.fillRect(241,0,6,256);
  if(withCentreLine){ g.fillStyle='#f7f3df'; g.fillRect(124,8,8,104); }  /* centre dash */
  g.globalAlpha=1;
  var tt=new THREE.CanvasTexture(c);
  tt.wrapS=tt.wrapT=THREE.RepeatWrapping; tt.encoding=THREE.sRGBEncoding;
  tt.anisotropy=4;
  return tt;
}
/* Building facades: one tile = 3 window bays x 4 floors. Walls are UV-mapped
   in metres (u = length/9.6, v = height/12) so windows stay true to scale. */
var FACADE_KINDS=[
  {base:'#d9cfbc',trim:'#b7ab93',win:'#33465c',balcony:true},   /* warm residential */
  {base:'#c3c9cf',trim:'#9aa3ab',win:'#2c3e50',balcony:false},  /* concrete */
  {base:'#b3805f',trim:'#8f6248',win:'#2f3d4a',balcony:true},   /* brick */
  {base:'#7f97a8',trim:'#5d7688',win:'#1d2f42',balcony:false},  /* glass curtain */
  {base:'#e4ddcd',trim:'#c2b9a4',win:'#38506a',balcony:true},   /* cream */
  {base:'#a9b3a2',trim:'#87937f',win:'#2e4250',balcony:false}   /* sage */
];
function facadeTexture(kind,night){
  var f=FACADE_KINDS[kind%FACADE_KINDS.length];
  var c=document.createElement('canvas'); c.width=256; c.height=256;
  var g=c.getContext('2d');
  g.fillStyle=f.base; g.fillRect(0,0,256,256);
  for(var k=0;k<900;k++){ g.fillStyle=f.trim; g.globalAlpha=0.08+Math.random()*0.10; g.fillRect(Math.random()*256,Math.random()*256,3,3); }
  g.globalAlpha=1;
  var cols=3, rows=4, cw=256/cols, rh=256/rows;
  for(var r=0;r<rows;r++) for(var col=0;col<cols;col++){
    var x=col*cw+cw*0.22, y=r*rh+rh*0.18, w=cw*0.56, h=rh*0.58;
    g.fillStyle=f.trim; g.fillRect(x-3,y-3,w+6,h+6);
    var litHash=((r*7+col*13+kind*5)%12); var lit=night?(litHash<7):(litHash===0);
    g.fillStyle=lit?(night?'#ffd98f':'#e8c98a'):f.win; g.fillRect(x,y,w,h);
    g.fillStyle='rgba(255,255,255,.28)'; g.fillRect(x,y,w,h*0.32);       /* sky reflection */
    g.fillStyle='rgba(0,0,0,.35)'; g.fillRect(x+w/2-1,y,2,h);
    if(f.balcony){ g.fillStyle=f.trim; g.fillRect(col*cw+6,(r+1)*rh-7,cw-12,5); }
    else { g.fillStyle='rgba(0,0,0,.18)'; g.fillRect(col*cw,(r+1)*rh-2,cw,2); }
  }
  var tt=new THREE.CanvasTexture(c);
  tt.wrapS=tt.wrapT=THREE.RepeatWrapping; tt.encoding=THREE.sRGBEncoding; tt.anisotropy=4;
  return tt;
}
function shopfrontTexture(){
  /* Ground-floor band: shop glass, mullions and an awning stripe. */
  var c=document.createElement('canvas'); c.width=256; c.height=128;
  var g=c.getContext('2d');
  g.fillStyle='#4a4238'; g.fillRect(0,0,256,128);
  g.fillStyle='#b8452e'; g.fillRect(0,0,256,20);
  g.fillStyle='rgba(255,255,255,.85)'; g.fillRect(0,20,256,4);
  for(var i=0;i<4;i++){
    var x=i*64+7;
    g.fillStyle='#22384c'; g.fillRect(x,32,50,88);
    g.fillStyle='rgba(190,220,240,.35)'; g.fillRect(x,32,50,30);
    g.fillStyle='rgba(255,214,140,.55)'; g.fillRect(x+6,86,38,26);
  }
  var tt=new THREE.CanvasTexture(c);
  tt.wrapS=THREE.RepeatWrapping; tt.encoding=THREE.sRGBEncoding; tt.anisotropy=4;
  return tt;
}
/* --- merged-geometry accumulators (one draw call per material) --- */
function geoAcc(){ return {pos:[],nor:[],uv:[],col:[],idx:[]}; }
function accMesh(acc,mat,shadow){
  if(!acc.idx.length) return null;
  var geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(acc.pos,3));
  geo.setAttribute('normal',new THREE.Float32BufferAttribute(acc.nor,3));
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(acc.uv,2));
  if(acc.col.length) geo.setAttribute('color',new THREE.Float32BufferAttribute(acc.col,3));
  geo.setIndex(acc.idx);
  var m=new THREE.Mesh(geo,mat);
  m.receiveShadow=true; if(shadow) m.castShadow=true;
  return m;
}
/* Flat ribbon along a polyline (a real street, its pavement, …). */
function addRibbon(acc,pts,halfW,y,vScale){
  if(pts.length<2) return;
  var base=acc.pos.length/3, dist=0;
  for(var i=0;i<pts.length;i++){
    var p=pts[i], q=pts[Math.min(i+1,pts.length-1)], o=pts[Math.max(i-1,0)];
    var dx=q[0]-o[0], dz=q[1]-o[1], L=Math.hypot(dx,dz)||1; dx/=L; dz/=L;
    if(i>0) dist+=Math.hypot(p[0]-pts[i-1][0],p[1]-pts[i-1][1]);
    acc.pos.push(p[0]-dz*halfW,y,p[1]+dx*halfW, p[0]+dz*halfW,y,p[1]-dx*halfW);
    acc.nor.push(0,1,0, 0,1,0);
    acc.uv.push(0,dist/vScale, 1,dist/vScale);
    if(i>0){ var a=base+(i-1)*2; acc.idx.push(a,a+2,a+1, a+1,a+2,a+3); }
  }
}
function addFlatDisc(acc,x,z,r,y){
  var base=acc.pos.length/3, SEG=14;
  acc.pos.push(x,y,z); acc.nor.push(0,1,0); acc.uv.push(0.5,0.5);
  for(var i=0;i<=SEG;i++){
    var a=i/SEG*Math.PI*2;
    acc.pos.push(x+Math.cos(a)*r,y,z+Math.sin(a)*r); acc.nor.push(0,1,0); acc.uv.push(0.5,0.5);
    if(i>0) acc.idx.push(base,base+i+1,base+i);
  }
}
/* Extrude a real building footprint: windowed walls (+ shopfront band at
   street level) into per-facade accumulators, flat roof into the roof one. */
function addBuilding(wallAccs,shopAcc,roofAcc,b){
  var pts=b.pts.slice();
  var area2=0;
  for(var i=0;i<pts.length;i++){ var p=pts[i], q=pts[(i+1)%pts.length]; area2+=p[0]*q[1]-q[0]*p[1]; }
  if(area2>0) pts.reverse();               /* winding that faces walls outward, roof up */
  var wall=wallAccs[b.kind%wallAccs.length];
  var tint=b.tint||[1,1,1];
  var shopH=(b.shop&&b.h>7)?3.4:0, u=0;
  for(var e=0;e<pts.length;e++){
    var a=pts[e], c2=pts[(e+1)%pts.length];
    var dx=c2[0]-a[0], dz=c2[1]-a[1], len=Math.hypot(dx,dz);
    if(len<0.4) continue;
    var nx=-dz/len, nz=dx/len, u0=u/9.6, u1=(u+len)/9.6; u+=len;
    function band(acc,y0,y1,v0,v1){
      var base=acc.pos.length/3;
      acc.pos.push(a[0],y0,a[1], c2[0],y0,c2[1], c2[0],y1,c2[1], a[0],y1,a[1]);
      for(var k2=0;k2<4;k2++){ acc.nor.push(nx,0,nz); acc.col.push(tint[0],tint[1],tint[2]); }
      acc.uv.push(u0,v0, u1,v0, u1,v1, u0,v1);
      acc.idx.push(base,base+1,base+2, base,base+2,base+3);
    }
    if(shopH) band(shopAcc,0,shopH,0,1);
    band(wall,shopH,b.h,shopH/12,b.h/12);
  }
  var contour=pts.map(function(p){ return new THREE.Vector2(p[0],p[1]); });
  var faces=[];
  try{ faces=THREE.ShapeUtils.triangulateShape(contour,[]); }catch(err){ faces=[]; }
  var rbase=roofAcc.pos.length/3;
  pts.forEach(function(p){
    roofAcc.pos.push(p[0],b.h,p[1]); roofAcc.nor.push(0,1,0);
    roofAcc.uv.push(p[0]/10,p[1]/10);
    var rc=b.roofCol||[0.36,0.32,0.30]; roofAcc.col.push(rc[0],rc[1],rc[2]);
  });
  faces.forEach(function(f){
    var A=pts[f[0]], B=pts[f[1]], C=pts[f[2]];
    var cy=(B[1]-A[1])*(C[0]-A[0])-(B[0]-A[0])*(C[1]-A[1]);
    if(cy<0) roofAcc.idx.push(rbase+f[0],rbase+f[2],rbase+f[1]);
    else roofAcc.idx.push(rbase+f[0],rbase+f[1],rbase+f[2]);
  });
}
/* Axis-rotated box into an accumulator (roof plant, water tanks). */
function addBox(acc,cx,cy,cz,w,h,d,rot,col){
  var base=acc.pos.length/3, cs=Math.cos(rot), sn=Math.sin(rot);
  var corners=[[-1,-1],[1,-1],[1,1],[-1,1]];
  function pt(sx,sy,sz){
    var lx=sx*w/2, lz=sz*d/2;
    return [cx+lx*cs-lz*sn, cy+sy*h/2, cz+lx*sn+lz*cs];
  }
  var quads=[
    {n:[0,1,0], v:[[-1,1,-1],[-1,1,1],[1,1,1],[1,1,-1]]},
    {n:[0,0,-1],v:[[1,-1,-1],[-1,-1,-1],[-1,1,-1],[1,1,-1]]},
    {n:[0,0,1], v:[[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]]},
    {n:[-1,0,0],v:[[-1,-1,-1],[-1,-1,1],[-1,1,1],[-1,1,-1]]},
    {n:[1,0,0], v:[[1,-1,1],[1,-1,-1],[1,1,-1],[1,1,1]]}
  ];
  quads.forEach(function(qd){
    var b0=acc.pos.length/3;
    var nwx=qd.n[0]*cs-qd.n[2]*sn, nwz=qd.n[0]*sn+qd.n[2]*cs;
    qd.v.forEach(function(v){
      var p=pt(v[0],v[1],v[2]);
      acc.pos.push(p[0],p[1],p[2]); acc.nor.push(nwx,qd.n[1],nwz);
      acc.uv.push(0,0); acc.col.push(col[0],col[1],col[2]);
    });
    acc.idx.push(b0,b0+1,b0+2, b0,b0+2,b0+3);
  });
  return base;
}
function clearWorld(){
  while(worldGroup.children.length){
    var o=worldGroup.children[0];
    worldGroup.remove(o);
    if(o.traverse) o.traverse(function(n){ if(n.geometry) n.geometry.dispose(); });
  }
}
function buildWorld(){
  clearWorld();
  lampMats=[]; facadeMats=[]; shopMats=[]; seaMats=[]; boardMats=[]; seaTex=null; lastFacadeNight=null;
  var isStreet=(trackMode==='street'&&streetReady);
  ROAD_HALF=isStreet?6.0:7.5;          /* a city carriageway, not a motorway */
  streetSegGrid=null;
  baseFogNear=isStreet?175:90; baseFogFar=isStreet?660:340;  /* weather closes this in */
  (function(){
    var c=document.createElement('canvas'); c.width=c.height=256;
    var g=c.getContext('2d');
    /* Street mode ground is city pavement/blocks, so parks and roads read
       against it; mountain mode keeps the grass. */
    g.fillStyle=isStreet?'#8f9189':'#5d7a35'; g.fillRect(0,0,256,256);
    for(var k=0;k<5200;k++){
      var shades=isStreet?['#878a82','#989a92','#7e8078','#a2a49c','#8a8c84']:['#55702f','#678641','#4d682c','#718f47','#5a7538'];
      g.fillStyle=shades[(Math.random()*shades.length)|0];
      g.fillRect(Math.random()*256,Math.random()*256,2.4,2.4);
    }
    if(isStreet){
      g.strokeStyle='rgba(70,72,68,.45)'; g.lineWidth=2;
      for(var q=0;q<=256;q+=64){ g.beginPath(); g.moveTo(q,0); g.lineTo(q,256); g.stroke(); g.beginPath(); g.moveTo(0,q); g.lineTo(256,q); g.stroke(); }
      g.fillStyle='rgba(120,128,104,.30)';
      for(var q2=0;q2<14;q2++) g.fillRect(Math.random()*256,Math.random()*256,26,18);
    }
    var tex=new THREE.CanvasTexture(c);
    tex.wrapS=tex.wrapT=THREE.RepeatWrapping; tex.repeat.set(60,60); tex.encoding=THREE.sRGBEncoding;
    groundMat=new THREE.MeshStandardMaterial({map:tex,roughness:1,metalness:0});
    var ground=new THREE.Mesh(new THREE.PlaneGeometry(isStreet?980:760,isStreet?980:760),groundMat);
    ground.rotation.x=-Math.PI/2; ground.position.y=-0.08; ground.receiveShadow=true;
    worldGroup.add(ground);
  })();
  (function(){
    var pos=[],uv=[],idx=[];
    for(var i2=0;i2<=SAMPLES;i2++){
      var p=centerPts[i2%SAMPLES], tg=tangents[i2%SAMPLES];
      var nx=-tg.z, nz=tg.x;
      var ry=isStreet?0.07:0;
      pos.push(p.x+nx*ROAD_HALF,ry,p.z+nz*ROAD_HALF, p.x-nx*ROAD_HALF,ry,p.z-nz*ROAD_HALF);
      uv.push(0,i2/13, 1,i2/13);
      if(i2<SAMPLES){ var a=i2*2; idx.push(a,a+2,a+1, a+1,a+2,a+3); }
    }
    var geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
    geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    geo.setIndex(idx); geo.computeVertexNormals();
    roadMat=isStreet?new THREE.MeshStandardMaterial({map:asphaltTexture(true),roughness:.95,metalness:0,side:THREE.DoubleSide})
                    :new THREE.MeshStandardMaterial({map:dirtTexture('#8a6a42',['#77572f','#9c7c50','#6b4e2a','#a8895c']),roughness:1,metalness:0,side:THREE.DoubleSide});
    var road=new THREE.Mesh(geo,roadMat); road.receiveShadow=true; worldGroup.add(road);
    var pos2=[],idx2=[];
    for(var j=0;j<=SAMPLES;j++){
      var p2=centerPts[j%SAMPLES], t2=tangents[j%SAMPLES];
      var mx=-t2.z, mz=t2.x, W=ROAD_HALF+(isStreet?1.9:2.6), sy=isStreet?0.05:-0.03;
      pos2.push(p2.x+mx*W,sy,p2.z+mz*W, p2.x-mx*W,sy,p2.z-mz*W);
      if(j<SAMPLES){ var b=j*2; idx2.push(b,b+2,b+1, b+1,b+2,b+3); }
    }
    var geo2=new THREE.BufferGeometry();
    geo2.setAttribute('position',new THREE.Float32BufferAttribute(pos2,3));
    geo2.setIndex(idx2); geo2.computeVertexNormals();
    shoulderMat=new THREE.MeshStandardMaterial({color:isStreet?0xb9b7ae:0x77603c,roughness:1,side:THREE.DoubleSide});
    var sh=new THREE.Mesh(geo2,shoulderMat);
    sh.receiveShadow=true; worldGroup.add(sh);
  })();
  (function(){
    var posts=new THREE.Group();
    if(isStreet){
      var poleG=new THREE.CylinderGeometry(0.09,0.09,4.6,6);
      var poleM=new THREE.MeshStandardMaterial({color:0x2c2f36,roughness:.5,metalness:.6});
      var lampM=new THREE.MeshStandardMaterial({color:0xfff2b0,emissive:0xffdf7a,emissiveIntensity:0.3});
      lampMats.push(lampM);
      var armG=new THREE.BoxGeometry(0.13,0.13,1.9);
      for(var li=0;li<SAMPLES;li+=24){
        var lp=centerPts[li], lt=tangents[li], lnx=-lt.z, lnz=lt.x, ls=(li/24)%2===0?1:-1;
        var px=lp.x+lnx*ls*(ROAD_HALF+1.5), pz=lp.z+lnz*ls*(ROAD_HALF+1.5);
        var pole=new THREE.Mesh(poleG,poleM); pole.position.set(px,2.3,pz); pole.castShadow=true; posts.add(pole);
        var arm=new THREE.Mesh(armG,poleM);
        arm.position.set(px-lnx*ls*0.9,4.62,pz-lnz*ls*0.9);
        arm.rotation.y=Math.atan2(-lnx*ls,-lnz*ls); posts.add(arm);
        var lamp=new THREE.Mesh(new THREE.SphereGeometry(0.27,8,8),lampM);
        lamp.position.set(px-lnx*ls*1.75,4.55,pz-lnz*ls*1.75); posts.add(lamp);
      }
    } else {
      var postGeo=new THREE.BoxGeometry(0.32,1.0,0.32);
      var red=new THREE.MeshStandardMaterial({color:0xd8281c,roughness:.5});
      var whi=new THREE.MeshStandardMaterial({color:0xf2f0e8,roughness:.5});
      for(var i3=0;i3<SAMPLES;i3+=10){
        var p=centerPts[i3], tg2=tangents[i3], nx=-tg2.z, nz=tg2.x;
        [-1,1].forEach(function(s){
          var m=new THREE.Mesh(postGeo,(i3/10)%2===0?red:whi);
          m.position.set(p.x+nx*s*(ROAD_HALF+1.1),0.5,p.z+nz*s*(ROAD_HALF+1.1));
          m.castShadow=true; posts.add(m);
        });
      }
    }
    worldGroup.add(posts);
  })();
  if(!isStreet){
    (function(){
      var rockMat=new THREE.MeshStandardMaterial({color:0x77808c,roughness:.95,flatShading:true});
      var snowMat=new THREE.MeshStandardMaterial({color:0xeef3f7,roughness:.8,flatShading:true});
      for(var i4=0;i4<16;i4++){
        var ang=(i4/16)*Math.PI*2+Math.random()*0.25;
        var dist=300+Math.random()*110, h=55+Math.random()*65, r=55+Math.random()*55;
        var mtn=new THREE.Group();
        var cone=new THREE.Mesh(new THREE.ConeGeometry(r,h,6),rockMat); cone.position.y=h/2-4; mtn.add(cone);
        var cap=new THREE.Mesh(new THREE.ConeGeometry(r*0.42,h*0.4,6),snowMat); cap.position.y=h-h*0.2-4; mtn.add(cap);
        mtn.position.set(Math.cos(ang)*dist,0,Math.sin(ang)*dist); mtn.rotation.y=Math.random()*Math.PI;
        worldGroup.add(mtn);
      }
    })();
    (function(){
      var N=170;
      var trunkG=new THREE.CylinderGeometry(0.22,0.34,2.4,6);
      var canG=new THREE.ConeGeometry(2.1,5.4,7);
      var trunks=new THREE.InstancedMesh(trunkG,new THREE.MeshStandardMaterial({color:0x6b4a2c,roughness:1}),N);
      var cans=new THREE.InstancedMesh(canG,new THREE.MeshStandardMaterial({color:0x2f6126,roughness:.9,flatShading:true}),N);
      trunks.castShadow=true; cans.castShadow=true;
      var dummy=new THREE.Object3D(), placed=0, guard=0;
      var camStart=centerPts[0].clone().addScaledVector(tangents[0],-11);
      while(placed<N&&guard++<4000){
        var x=(Math.random()-0.5)*520, z=(Math.random()-0.5)*520;
        if(Math.abs(x)>330||Math.abs(z)>330) continue;
        var tmp=new THREE.Vector3(x,0,z);
        if(nearestOnTrack(tmp).dist<ROAD_HALF+12) continue;
        if(tmp.distanceTo(camStart)<17) continue;
        var s=0.8+Math.random()*0.9;
        dummy.position.set(x,1.2*s,z); dummy.scale.setScalar(s); dummy.rotation.y=Math.random()*3; dummy.updateMatrix(); trunks.setMatrixAt(placed,dummy.matrix);
        dummy.position.y=(2.4+2.4)*s; dummy.updateMatrix(); cans.setMatrixAt(placed,dummy.matrix);
        placed++;
      }
      trunks.count=cans.count=placed; worldGroup.add(trunks); worldGroup.add(cans);
      var rockMat=new THREE.MeshStandardMaterial({color:0x8b8d90,roughness:1,flatShading:true});
      for(var i5=0;i5<26;i5++){
        var u=Math.random(), pp=curve.getPointAt(u), tg=curve.getTangentAt(u);
        var s2=Math.random()<0.5?-1:1, off=ROAD_HALF+3+Math.random()*7;
        var rock=new THREE.Mesh(new THREE.DodecahedronGeometry(0.5+Math.random()*0.9,0),rockMat);
        rock.position.set(pp.x+(-tg.z)*s2*off,0.35,pp.z+tg.x*s2*off); rock.rotation.set(Math.random()*3,Math.random()*3,Math.random()*3); rock.castShadow=true; worldGroup.add(rock);
      }
      var hayMat=new THREE.MeshStandardMaterial({color:0xd9a83e,roughness:.9});
      var hayGeo=new THREE.CylinderGeometry(0.85,0.85,1.1,12);
      for(var i6=0;i6<14;i6++){
        var u2=(i6/14)+Math.random()*0.03, p2=curve.getPointAt(u2), t2=curve.getTangentAt(u2);
        var s3=i6%2===0?-1:1;
        var hay=new THREE.Mesh(hayGeo,hayMat); hay.rotation.z=Math.PI/2;
        hay.position.set(p2.x+(-t2.z)*s3*(ROAD_HALF+2.2),0.85,p2.z+t2.x*s3*(ROAD_HALF+2.2)); hay.castShadow=true; worldGroup.add(hay);
      }
    })();
  } else {
    /* ===== MY STREETS: the real neighbourhood, not a generic city =====
       Every mapped street is drawn, buildings are their real footprints
       extruded with windows, and signs carry the real street names. */
    var env=streetEnv||{buildings:[],trees:[],waters:[],parks:[],roads:[],junctions:[],signs:[],labels:[]};
    var grp=new THREE.Group();

    /* --- every real street: pavement ribbon under an asphalt ribbon --- */
    var paveAcc=geoAcc(), minorAcc=geoAcc(), majorAcc=geoAcc(), juncAcc=geoAcc();
    streetSegGrid={};
    (env.roads||[]).forEach(function(rd){
      addRibbon(paveAcc,rd.pts,rd.w/2+0.95,0.02,14);
      addRibbon(rd.major?majorAcc:minorAcc,rd.pts,rd.w/2,0.035,15);
      for(var si=0;si<rd.pts.length-1;si++){
        var A=rd.pts[si], B=rd.pts[si+1];
        var seg={ax:A[0],az:A[1],bx:B[0],bz:B[1],hw:rd.w/2};
        var steps=Math.max(1,Math.ceil(Math.hypot(B[0]-A[0],B[1]-A[1])/10));
        for(var st=0;st<=steps;st++){
          var gx=Math.floor((A[0]+(B[0]-A[0])*st/steps)/20), gz=Math.floor((A[1]+(B[1]-A[1])*st/steps)/20);
          var key=gx+','+gz;
          if(!streetSegGrid[key]) streetSegGrid[key]=[];
          if(streetSegGrid[key].indexOf(seg)<0) streetSegGrid[key].push(seg);
        }
      }
    });
    (env.junctions||[]).filter(function(j){ return j.dist<175; }).slice(0,180)
      .forEach(function(j){ addFlatDisc(juncAcc,j.x,j.z,j.r*0.85,0.045); });
    /* side streets are drawn dimmer than the circuit so the race track
       (bright asphalt, centre dashes, red/white kerbs) reads at a glance */
    [[paveAcc,new THREE.MeshStandardMaterial({color:0xa3a198,roughness:1})],
     [minorAcc,new THREE.MeshStandardMaterial({map:asphaltTexture(false),color:0x878d96,roughness:.95})],
     [majorAcc,new THREE.MeshStandardMaterial({map:asphaltTexture(true),color:0x9ba1a9,roughness:.95})],
     [juncAcc,new THREE.MeshStandardMaterial({color:0x2e3138,roughness:.95})]
    ].forEach(function(pair){ var m=accMesh(pair[0],pair[1],false); if(m) grp.add(m); });

    /* --- parks & water: their real outlines, not circles --- */
    function polyMesh(poly,color,y,rough,matOverride){
      if(!poly.pts||poly.pts.length<3) return;
      var shape=new THREE.Shape();
      poly.pts.forEach(function(p,i){ if(i===0) shape.moveTo(p[0],-p[1]); else shape.lineTo(p[0],-p[1]); });
      shape.closePath();
      var geo=new THREE.ShapeGeometry(shape);
      if(matOverride&&geo.attributes.uv){   /* water: wave texture at world scale */
        var uvA=geo.attributes.uv;
        for(var ui=0;ui<uvA.count;ui++) uvA.setXY(ui,uvA.getX(ui)/18,uvA.getY(ui)/18);
      }
      var m=new THREE.Mesh(geo,matOverride||
        new THREE.MeshStandardMaterial({color:color,roughness:rough,metalness:rough<0.5?0.15:0,side:THREE.DoubleSide}));
      m.rotation.x=-Math.PI/2; m.position.y=y; m.receiveShadow=true; grp.add(m);
    }
    (env.parks||[]).forEach(function(pk){ polyMesh(pk,0x4d7c33,0.012,1); });
    /* --- the sea: the harbour is NOT a water polygon in OpenStreetMap,
       it is only a coastline line, so the old code drew the grey ground
       plane right across it. seaRectsFromCoast() flood-fills the land
       from the start line, treating the coastline as a barrier; every
       cell the flood cannot reach is sea. Mapped water polygons (lakes,
       ponds, riverbanks) are drawn on top with the same animated water. --- */
    var hasSea=((env.waters||[]).length||(env.seaRects||[]).length);
    var seaMat=hasSea?makeSeaMaterial():null;
    if(seaMat){
      (env.waters||[]).forEach(function(w){ polyMesh(w,0,0.015,0.25,seaMat); });
      if((env.seaRects||[]).length){
        var seaAcc=geoAcc();
        env.seaRects.forEach(function(r){
          var b0=seaAcc.pos.length/3;
          seaAcc.pos.push(r.x0,0.004,r.z0, r.x1,0.004,r.z0, r.x1,0.004,r.z1, r.x0,0.004,r.z1);
          for(var k3=0;k3<4;k3++) seaAcc.nor.push(0,1,0);
          seaAcc.uv.push(r.x0/18,r.z0/18, r.x1/18,r.z0/18, r.x1/18,r.z1/18, r.x0/18,r.z1/18);
          seaAcc.idx.push(b0,b0+2,b0+1, b0,b0+3,b0+2);
        });
        var seaMesh=accMesh(seaAcc,seaMat,false);
        if(seaMesh) grp.add(seaMesh);
      }
    }
    /* shoreline: a pale foam edge and a concrete quay along the real
       coastline, so the water meets the land with a clean edge instead
       of the flood-fill steps */
    if((env.coasts||[]).length){
      var foamAcc=geoAcc(), quayAcc=geoAcc();
      env.coasts.forEach(function(line){
        var run=[];
        function flushRun(){
          if(run.length>1){
            addRibbon(foamAcc,run,2.15,0.010,14);
            addRibbon(quayAcc,run,1.25,0.028,14);
          }
          run=[];
        }
        line.forEach(function(pt){
          if(Math.abs(pt[0])>585||Math.abs(pt[1])>585){ flushRun(); return; }
          if(run.length&&Math.hypot(pt[0]-run[run.length-1][0],pt[1]-run[run.length-1][1])<1.3) return;
          run.push(pt);
        });
        flushRun();
      });
      var foamMesh=accMesh(foamAcc,new THREE.MeshStandardMaterial({color:0xcfe4ee,roughness:.55}),false);
      if(foamMesh) grp.add(foamMesh);
      var quayMesh=accMesh(quayAcc,new THREE.MeshStandardMaterial({color:0x9aa0a3,roughness:.95}),false);
      if(quayMesh) grp.add(quayMesh);
    }

    /* --- buildings: real footprints, windowed facades, shopfronts --- */
    var wallAccs=FACADE_KINDS.map(function(){ return geoAcc(); });
    var shopAcc=geoAcc(), roofAcc=geoAcc(), detailAcc=geoAcc();
    (env.buildings||[]).forEach(function(b,bi){
      addBuilding(wallAccs,shopAcc,roofAcc,b);
      if(b.area>110&&bi%2===0){   /* rooftop plant / water tank */
        var dw=Math.min(4.5,Math.sqrt(b.area)*0.32);
        addBox(detailAcc,b.cx+((bi*37)%5-2),b.h+0.6,b.cz+((bi*53)%5-2),dw,1.2,dw*0.75,b.rot||0,[0.55,0.56,0.58]);
      }
    });
    wallAccs.forEach(function(acc,i){
      var fm=new THREE.MeshStandardMaterial({map:facadeTexture(i,nightFactor>0.45?1:0),roughness:.88,vertexColors:true});
      facadeMats.push({mat:fm,kind:i});
      var m=accMesh(acc,fm,true);
      if(m) grp.add(m);
    });
    var shopTex=shopfrontTexture();
    var shopMat=new THREE.MeshStandardMaterial({map:shopTex,emissive:0xffb46b,emissiveMap:shopTex,emissiveIntensity:0,roughness:.7,vertexColors:true});
    shopMats.push(shopMat);
    var shopMesh=accMesh(shopAcc,shopMat,true);
    if(shopMesh) grp.add(shopMesh);
    var roofMesh=accMesh(roofAcc,new THREE.MeshStandardMaterial({roughness:1,vertexColors:true}),false);
    if(roofMesh) grp.add(roofMesh);
    var detailMesh=accMesh(detailAcc,new THREE.MeshStandardMaterial({roughness:.9,vertexColors:true}),true);
    if(detailMesh) grp.add(detailMesh);

    /* --- trees: mapped ones, plus planting inside real parks --- */
    function pointInPoly(x,z,pts){
      var inside=false;
      for(var i=0,j=pts.length-1;i<pts.length;j=i++){
        var xi=pts[i][0],zi=pts[i][1],xj=pts[j][0],zj=pts[j][1];
        if(((zi>z)!==(zj>z))&&(x<(xj-xi)*(z-zi)/(zj-zi)+xi)) inside=!inside;
      }
      return inside;
    }
    var treePts=(env.trees||[]).slice(0,180);
    (env.parks||[]).forEach(function(pk){
      if(!pk.pts||pk.pts.length<3) return;
      var mnx=1e9,mxx=-1e9,mnz=1e9,mxz=-1e9;
      pk.pts.forEach(function(p){ mnx=Math.min(mnx,p[0]); mxx=Math.max(mxx,p[0]); mnz=Math.min(mnz,p[1]); mxz=Math.max(mxz,p[1]); });
      var want=Math.min(36,Math.max(6,Math.round((mxx-mnx)*(mxz-mnz)/220)));
      for(var att=0;att<want*6&&want>0;att++){
        var tx=mnx+Math.random()*(mxx-mnx), tz=mnz+Math.random()*(mxz-mnz);
        if(pointInPoly(tx,tz,pk.pts)){ treePts.push({x:tx,z:tz}); want--; }
      }
    });
    /* Street trees along the circuit pavements. Mapped tree nodes are
       scarce in the map data (a few dozen in a whole district, mostly
       right on a carriageway, so the road filter below removed nearly
       all of them and the city came out treeless). Planting along the
       pavements — off every road, out of every building footprint —
       keeps the streets green wherever the track is built. */
    var streetTreePts=[];
    for(var sti=0;sti<SAMPLES;sti+=13){
      var sp=centerPts[sti], stg=tangents[sti];
      var sside=((sti/13)%2===0)?1:-1;
      var soff=ROAD_HALF+3.6+((sti*7)%3);
      var stx=sp.x+(-stg.z)*sside*soff, stz=sp.z+stg.x*sside*soff;
      if(Math.hypot(stx-centerPts[START_IDX].x,stz-centerPts[START_IDX].z)<13) continue;
      if(nearStreetRoad({x:stx,z:stz})) continue;
      var inBld=false;
      for(var sbi=0;sbi<(env.buildings||[]).length;sbi++){
        var sb=env.buildings[sbi];
        if(Math.abs(sb.cx-stx)<26&&Math.abs(sb.cz-stz)<26&&pointInPoly(stx,stz,sb.pts)){ inBld=true; break; }
      }
      if(inBld) continue;
      streetTreePts.push({x:stx,z:stz});
    }
    /* circuit street trees first, so the cap below can't squeeze them out */
    treePts=streetTreePts.concat(treePts);
    treePts=treePts.filter(function(tp){
      return nearestOnTrack(new THREE.Vector3(tp.x,0,tp.z)).dist>ROAD_HALF+2.2&&!nearStreetRoad(tp);
    }).slice(0,300);
    if(treePts.length){
      var trunkIM=new THREE.InstancedMesh(new THREE.CylinderGeometry(0.18,0.3,2.4,6),
        new THREE.MeshStandardMaterial({color:0x6b4a2c,roughness:1}),treePts.length);
      var canIM=new THREE.InstancedMesh(new THREE.SphereGeometry(2.15,9,7),
        new THREE.MeshStandardMaterial({roughness:.9,flatShading:true}),treePts.length);
      trunkIM.castShadow=true; canIM.castShadow=true;
      var dummy=new THREE.Object3D(), greens=[0x356b28,0x2e6126,0x47803a,0x3c7434];
      treePts.forEach(function(tp,i){
        var s=0.85+((i*29)%40)/55;
        dummy.rotation.set(0,(i*47)%6.28,0); dummy.scale.setScalar(s);
        dummy.position.set(tp.x,1.2*s,tp.z); dummy.updateMatrix(); trunkIM.setMatrixAt(i,dummy.matrix);
        dummy.position.y=3.7*s; dummy.scale.set(s,s*1.12,s); dummy.updateMatrix(); canIM.setMatrixAt(i,dummy.matrix);
        canIM.setColorAt(i,new THREE.Color(greens[i%greens.length]));
      });
      if(canIM.instanceColor) canIM.instanceColor.needsUpdate=true;
      grp.add(trunkIM); grp.add(canIM);
    }

    /* --- street-name signs carrying the real names from the map --- */
    (env.signs||[]).forEach(function(sg){
      var c=document.createElement('canvas'); c.width=640; c.height=96;
      var g=c.getContext('2d');
      g.fillStyle='#0f5132'; g.fillRect(0,0,640,96);
      g.strokeStyle='#ffffff'; g.lineWidth=5; g.strokeRect(6,6,628,84);
      g.fillStyle='#ffffff'; g.textAlign='center'; g.textBaseline='middle';
      var fs=52; g.font='700 '+fs+'px Arial, sans-serif';
      while(g.measureText(sg.name).width>590&&fs>20){ fs-=4; g.font='700 '+fs+'px Arial, sans-serif'; }
      g.fillText(sg.name,320,50);
      var tex=new THREE.CanvasTexture(c); tex.encoding=THREE.sRGBEncoding; tex.anisotropy=4;
      var bw=clamp(sg.name.length*0.48+1.2,4.4,9.5);
      var sign=new THREE.Group();
      var pole=new THREE.Mesh(new THREE.CylinderGeometry(0.09,0.09,3.7,8),
        new THREE.MeshStandardMaterial({color:0x3a3f47,roughness:.45,metalness:.6}));
      pole.position.y=1.85; pole.castShadow=true; sign.add(pole);
      var board=new THREE.Mesh(new THREE.BoxGeometry(bw,1.08,0.08),
        new THREE.MeshStandardMaterial({color:0x0d4630,roughness:.6}));
      board.position.y=3.55; board.castShadow=true; sign.add(board);
      [-1,1].forEach(function(side){
        var face=new THREE.Mesh(new THREE.PlaneGeometry(bw-0.06,1.0),
          new THREE.MeshStandardMaterial({map:tex,roughness:.55}));
        face.position.set(0,3.55,side*0.05);
        if(side<0) face.rotation.y=Math.PI;
        sign.add(face);
      });
      sign.position.set(sg.x,0,sg.z);
      sign.rotation.y=Math.atan2(sg.tx-sg.x,sg.tz-sg.z);   /* face the circuit */
      grp.add(sign);
    });

    /* --- name labels over named buildings / places from the map --- */
    (env.labels||[]).forEach(function(lb){
      var c=document.createElement('canvas'); c.width=640; c.height=84;
      var g=c.getContext('2d');
      g.fillStyle='rgba(16,24,34,.90)'; g.fillRect(0,0,640,84);
      g.strokeStyle='rgba(255,255,255,.65)'; g.lineWidth=3; g.strokeRect(3,3,634,78);
      g.fillStyle='#ffffff'; g.textAlign='center'; g.textBaseline='middle';
      var fs=46; g.font='700 '+fs+'px Arial, sans-serif';
      while(g.measureText(lb.text).width>600&&fs>18){ fs-=4; g.font='700 '+fs+'px Arial, sans-serif'; }
      g.fillText(lb.text,320,44);
      var tex=new THREE.CanvasTexture(c); tex.encoding=THREE.sRGBEncoding;
      var spr=new THREE.Sprite(new THREE.SpriteMaterial({map:tex,transparent:true,depthWrite:false}));
      spr.scale.set(clamp(lb.text.length*0.55+1.6,5.5,13),1.2,1);
      spr.position.set(lb.x,lb.y||13,lb.z);
      grp.add(spr);
    });

    /* --- traffic lights where real junctions meet the circuit --- */
    (env.junctions||[]).filter(function(j){ return j.dist<16&&j.dist>3; }).slice(0,6).forEach(function(j){
      var dx=j.x-j.tx, dz=j.z-j.tz, L=Math.hypot(dx,dz)||1; dx/=L; dz/=L;
      var px=j.x+dx*(j.r*0.5+1.6), pz=j.z+dz*(j.r*0.5+1.6);
      if(nearestOnTrack(new THREE.Vector3(px,0,pz)).dist<ROAD_HALF+0.8) return;
      var tl=new THREE.Group();
      var pole=new THREE.Mesh(new THREE.CylinderGeometry(0.09,0.09,3.4,8),
        new THREE.MeshStandardMaterial({color:0x2c2f36,roughness:.45,metalness:.6}));
      pole.position.y=1.7; pole.castShadow=true; tl.add(pole);
      var head=new THREE.Mesh(new THREE.BoxGeometry(0.52,1.35,0.34),
        new THREE.MeshStandardMaterial({color:0x17191d,roughness:.6}));
      head.position.y=3.35; tl.add(head);
      [0xd8281c,0xf2b01e,0x2fae4e].forEach(function(col,i){
        var dot=new THREE.Mesh(new THREE.SphereGeometry(0.14,10,8),
          new THREE.MeshStandardMaterial({color:col,emissive:col,emissiveIntensity:i===2?1.4:0.25}));
        dot.position.set(0,3.78-i*0.43,0.19); tl.add(dot);
      });
      tl.position.set(px,0,pz);
      tl.rotation.y=Math.atan2(j.tx-px,j.tz-pz);
      grp.add(tl);
    });

    worldGroup.add(grp);
  }
  (function(){
    /* start/finish gantry, chequered line and (on streets) red/white
       kerbs — all placed from the same centreline sample the car starts
       on and the lap counter measures from */
    var p0=centerPts[START_IDX], t0=tangents[START_IDX];
    var roadY=isStreet?0.07:0;
    var g=new THREE.Group();
    var poleMat=new THREE.MeshStandardMaterial({color:0x22262e,roughness:.4,metalness:.7});
    [-1,1].forEach(function(s){
      var pole=new THREE.Mesh(new THREE.CylinderGeometry(0.28,0.28,7.4,10),poleMat);
      pole.position.set(s*(ROAD_HALF+1.4),3.7,0); pole.castShadow=true; g.add(pole);
    });
    var banner=new THREE.Mesh(new THREE.BoxGeometry((ROAD_HALF+1.4)*2,1.5,0.35),new THREE.MeshStandardMaterial({color:0xf0440d,roughness:.5}));
    banner.position.y=6.6; banner.castShadow=true; g.add(banner);
    g.position.copy(p0); g.rotation.y=Math.atan2(t0.x,t0.z);
    worldGroup.add(g);
    /* chequered start/finish line painted across the carriageway */
    var cc=document.createElement('canvas'); cc.width=256; cc.height=64;
    var cg=cc.getContext('2d');
    for(var cx2=0;cx2<10;cx2++) for(var cy2=0;cy2<2;cy2++){
      cg.fillStyle=(cx2+cy2)%2===0?'#111318':'#f5f3ec';
      cg.fillRect(cx2*25.6,cy2*32,25.6,32);
    }
    var checkerTex=new THREE.CanvasTexture(cc);
    var lineMesh=new THREE.Mesh(new THREE.PlaneGeometry(ROAD_HALF*2,2.4),
      new THREE.MeshStandardMaterial({map:checkerTex,roughness:.85,polygonOffset:true,polygonOffsetFactor:-2}));
    lineMesh.rotation.x=-Math.PI/2;
    var lineGroup=new THREE.Group();
    lineGroup.add(lineMesh);
    lineGroup.position.set(p0.x,roadY+0.025,p0.z);
    lineGroup.rotation.y=Math.atan2(t0.x,t0.z);
    lineMesh.receiveShadow=true;
    worldGroup.add(lineGroup);
    if(isStreet){
      /* red/white kerbs along both edges of the circuit only, so the
         race track stands out from every side street it crosses */
      var kc=document.createElement('canvas'); kc.width=32; kc.height=64;
      var kg=kc.getContext('2d');
      kg.fillStyle='#d8281c'; kg.fillRect(0,0,32,32);
      kg.fillStyle='#f2f0e8'; kg.fillRect(0,32,32,32);
      var kerbTex=new THREE.CanvasTexture(kc);
      kerbTex.wrapS=kerbTex.wrapT=THREE.RepeatWrapping;
      var kerbMat=new THREE.MeshStandardMaterial({map:kerbTex,roughness:.8,side:THREE.DoubleSide});
      [-1,1].forEach(function(side){
        var kpos=[],kuv=[],kidx=[];
        for(var ki=0;ki<=SAMPLES;ki++){
          var kp=centerPts[ki%SAMPLES], kt=tangents[ki%SAMPLES];
          var knx=-kt.z*side, knz=kt.x*side;
          kpos.push(kp.x+knx*(ROAD_HALF-0.08),roadY+0.018,kp.z+knz*(ROAD_HALF-0.08),
                    kp.x+knx*(ROAD_HALF+0.85),roadY+0.018,kp.z+knz*(ROAD_HALF+0.85));
          kuv.push(0,ki/2.6, 1,ki/2.6);
          if(ki<SAMPLES){ var ka=ki*2; kidx.push(ka,ka+2,ka+1, ka+1,ka+2,ka+3); }
        }
        var kgeo=new THREE.BufferGeometry();
        kgeo.setAttribute('position',new THREE.Float32BufferAttribute(kpos,3));
        kgeo.setAttribute('uv',new THREE.Float32BufferAttribute(kuv,2));
        kgeo.setIndex(kidx); kgeo.computeVertexNormals();
        var kerb=new THREE.Mesh(kgeo,kerbMat); kerb.receiveShadow=true;
        worldGroup.add(kerb);
      });
    }
  })();
  worldGroup.add(buildChevronBoards(isStreet));
  if(typeof applyWeatherSurface==='function') applyWeatherSurface();
  updateDayNight();   /* fog distance + lamps for this track and weather */
  applyNightMaterials();
  if(typeof updateMinimapBounds==='function') updateMinimapBounds();
  if(typeof placeAtStart==='function' && typeof carState!=='undefined' && carState.pos) placeAtStart();
}

buildWorld();
/* clouds */
var clouds=[];
(function(){
  cloudMat=new THREE.MeshStandardMaterial({color:0xffffff,roughness:1,transparent:true,opacity:0.85});
  var cm=cloudMat;
  for(var i7=0;i7<10;i7++){
    var cl=new THREE.Group();
    for(var k3=0;k3<4;k3++){
      var s=new THREE.Mesh(new THREE.SphereGeometry(6+Math.random()*7,10,8),cm);
      s.position.set(k3*7-10,Math.random()*2,Math.random()*5); s.scale.y=0.45; cl.add(s);
    }
    cl.position.set((Math.random()-0.5)*600,70+Math.random()*40,(Math.random()-0.5)*600);
    clouds.push(cl); scene.add(cl);
  }
})();


/* ================= weather effects: rain / snow / wind / mist =================
   One Points cloud per effect, kept in a box around the car and wrapped
   as it drives, so weather is always falling where you can see it. */
function wxTexture(draw){
  var c=document.createElement('canvas'); c.width=c.height=64;
  draw(c.getContext('2d'));
  return new THREE.CanvasTexture(c);
}
var rainTex=wxTexture(function(g){
  var gr=g.createLinearGradient(0,2,0,62);
  gr.addColorStop(0,'rgba(190,215,245,0)'); gr.addColorStop(0.55,'rgba(190,215,245,.85)');
  gr.addColorStop(1,'rgba(220,238,255,.95)');
  g.fillStyle=gr; g.fillRect(29,2,5,60);
});
var softTex=wxTexture(function(g){
  var gr=g.createRadialGradient(32,32,2,32,32,30);
  gr.addColorStop(0,'rgba(255,255,255,.95)'); gr.addColorStop(1,'rgba(255,255,255,0)');
  g.fillStyle=gr; g.fillRect(0,0,64,64);
});
var streakTex=wxTexture(function(g){
  var gr=g.createLinearGradient(2,0,62,0);
  gr.addColorStop(0,'rgba(255,255,255,0)'); gr.addColorStop(0.5,'rgba(255,255,255,.8)');
  gr.addColorStop(1,'rgba(255,255,255,0)');
  g.fillStyle=gr; g.fillRect(2,29,60,5);
});
function makeWeatherPoints(n,size,color,opacity,tex,box,topY){
  var pos=new Float32Array(n*3), spd=new Float32Array(n);
  for(var i=0;i<n;i++){
    pos[i*3]=(Math.random()-0.5)*box*2;
    pos[i*3+1]=Math.random()*topY;
    pos[i*3+2]=(Math.random()-0.5)*box*2;
    spd[i]=0.7+Math.random()*0.6;
  }
  var geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.BufferAttribute(pos,3));
  var pts=new THREE.Points(geo,new THREE.PointsMaterial({size:size,map:tex,color:color,
    transparent:true,opacity:opacity,depthWrite:false}));
  pts.frustumCulled=false; pts.visible=false; scene.add(pts);
  return {pts:pts,pos:pos,spd:spd,n:n,box:box,topY:topY};
}
var rainFx=makeWeatherPoints(1500,1.55,0xbcd6f2,0.52,rainTex,52,40);
var snowFx=makeWeatherPoints(1150,0.52,0xffffff,0.92,softTex,52,38);
var windFx=makeWeatherPoints(430,1.15,0xdcc9a0,0.55,streakTex,58,15);
var mistFx=makeWeatherPoints(90,17,0xe6ecf2,0.10,softTex,66,7);
var lightningT=5, flashT=0;
function wrapFx(fx,cx,cz){
  for(var i=0;i<fx.n;i++){
    var dx=fx.pos[i*3]-cx, dz=fx.pos[i*3+2]-cz;
    if(dx>fx.box) fx.pos[i*3]-=fx.box*2; else if(dx<-fx.box) fx.pos[i*3]+=fx.box*2;
    if(dz>fx.box) fx.pos[i*3+2]-=fx.box*2; else if(dz<-fx.box) fx.pos[i*3+2]+=fx.box*2;
  }
}
function updateWeatherFx(dt){
  var cx=(typeof carState!=='undefined'&&carState.pos)?carState.pos.x:0;
  var cz=(typeof carState!=='undefined'&&carState.pos)?carState.pos.z:0;
  var wv=weatherWindVec(), windMs=weather.windKmh/3.6;
  var t=performance.now()*0.001, i;
  rainFx.pts.visible=weather.kind==='raining';
  snowFx.pts.visible=weather.kind==='snowing';
  mistFx.pts.visible=weather.kind==='foggy';
  windFx.pts.visible=weather.kind==='windy'||weather.windKmh>=24;
  if(rainFx.pts.visible){
    for(i=0;i<rainFx.n;i++){
      rainFx.pos[i*3+1]-=(27*rainFx.spd[i]+8)*dt;
      rainFx.pos[i*3]+=wv.x*windMs*1.35*dt;
      rainFx.pos[i*3+2]+=wv.z*windMs*1.35*dt;
      if(rainFx.pos[i*3+1]<0){
        rainFx.pos[i*3+1]=rainFx.topY;
        rainFx.pos[i*3]=cx+(Math.random()-0.5)*rainFx.box*2;
        rainFx.pos[i*3+2]=cz+(Math.random()-0.5)*rainFx.box*2;
      }
    }
    wrapFx(rainFx,cx,cz); rainFx.pts.geometry.attributes.position.needsUpdate=true;
  }
  if(snowFx.pts.visible){
    for(i=0;i<snowFx.n;i++){
      snowFx.pos[i*3+1]-=(2.6*snowFx.spd[i]+1.1)*dt;
      snowFx.pos[i*3]+=(wv.x*windMs*0.75+Math.sin(t*1.4+i*1.7)*0.85)*dt;
      snowFx.pos[i*3+2]+=(wv.z*windMs*0.75+Math.cos(t*1.1+i*2.3)*0.85)*dt;
      if(snowFx.pos[i*3+1]<0){
        snowFx.pos[i*3+1]=snowFx.topY;
        snowFx.pos[i*3]=cx+(Math.random()-0.5)*snowFx.box*2;
        snowFx.pos[i*3+2]=cz+(Math.random()-0.5)*snowFx.box*2;
      }
    }
    wrapFx(snowFx,cx,cz); snowFx.pts.geometry.attributes.position.needsUpdate=true;
  }
  if(windFx.pts.visible){
    var gust=0.65+0.55*Math.sin(t*0.9)+0.35*Math.sin(t*2.7+1.3);
    var blow=Math.max(windMs,7)*1.9*gust;
    for(i=0;i<windFx.n;i++){
      windFx.pos[i*3]+=wv.x*blow*windFx.spd[i]*dt;
      windFx.pos[i*3+2]+=wv.z*blow*windFx.spd[i]*dt;
      windFx.pos[i*3+1]+=Math.sin(t*3.1+i*2.9)*1.5*dt;
      if(windFx.pos[i*3+1]<0.25) windFx.pos[i*3+1]=0.25;
      if(windFx.pos[i*3+1]>windFx.topY) windFx.pos[i*3+1]=windFx.topY;
    }
    wrapFx(windFx,cx,cz); windFx.pts.geometry.attributes.position.needsUpdate=true;
  }
  if(mistFx.pts.visible){
    for(i=0;i<mistFx.n;i++){
      mistFx.pos[i*3]+=(wv.x*Math.max(windMs,0.7)*0.5+Math.sin(t*0.22+i)*0.35)*dt;
      mistFx.pos[i*3+2]+=(wv.z*Math.max(windMs,0.7)*0.5+Math.cos(t*0.19+i*1.4)*0.35)*dt;
    }
    wrapFx(mistFx,cx,cz); mistFx.pts.geometry.attributes.position.needsUpdate=true;
  }
  /* thunderstorm lightning */
  if(weather.thunder&&weather.kind==='raining'){
    lightningT-=dt;
    if(lightningT<=0){ lightningT=3.5+Math.random()*7; flashT=0.16; }
  }
  if(flashT>0){
    flashT-=dt;
    fill.intensity=baseFillI+2.4;
    if(flashT<=0) fill.intensity=baseFillI;
  }
}
function applyWeatherSurface(){
  /* wet roads darken and shine, snow whitens the world */
  if(!groundMat||!roadMat) return;
  if(weather.kind==='snowing'){
    groundMat.color.setHex(0xf2f6fb); roadMat.color.setHex(0xcdd7e2);
    roadMat.roughness=0.9;
    if(shoulderMat) shoulderMat.color.setHex(0xe8eef4);
  } else if(weather.kind==='raining'){
    groundMat.color.setHex(0x7e8894); roadMat.color.setHex(0x707a87);
    roadMat.roughness=0.5;
    if(shoulderMat) shoulderMat.color.setHex(0x8b8d88);
  } else if(weather.kind==='foggy'){
    groundMat.color.setHex(0xb9bfc4); roadMat.color.setHex(0xb4babe);
    roadMat.roughness=0.85;
    if(shoulderMat) shoulderMat.color.setHex(0xb9b7ae);
  } else {
    groundMat.color.setHex(0xffffff); roadMat.color.setHex(0xffffff);
    roadMat.roughness=0.95;
    if(shoulderMat) shoulderMat.color.setHex((typeof trackMode!=='undefined'&&trackMode==='street')?0xb9b7ae:0x77603c);
  }
}
function applyWeatherScene(){
  applyWeatherSurface();
  if(typeof dust!=='undefined'&&dust)
    dust.material.color.setHex(weather.kind==='snowing'?0xffffff:
      weather.kind==='raining'?0x9fb4c4:0xcbb27f);   /* spray / snow plume / dust */
  updateDayNight();
}
function weatherDetail(){
  var info=WEATHER_INFO[weather.kind]; if(!info) return '';
  var name=weather.thunder?'Thunderstorm':info.name;
  var bits=[info.icon+' '+name];
  if(weather.temp!=null) bits.push(Math.round(weather.temp)+'°C');
  bits.push('wind '+Math.round(weather.windKmh)+' km/h');
  if(weather.kind==='raining') bits.push('roads slippery');
  if(weather.kind==='snowing') bits.push('very slippery');
  if(weather.kind==='foggy') bits.push('short view, headlights on');
  if(weather.kind==='windy') bits.push('gusts push the car');
  return bits.join(' · ');
}
var weatherStatusOverride='';
function updateWeatherLabel(){
  var label=document.getElementById('weatherLabel');
  var hud=document.getElementById('hudWeather');
  if(weather.kind!=='unknown'){
    var detail=weatherDetail();
    if(label) label.textContent=detail+(weather.preview?' (preview)':' — your real weather, in the race.');
    if(hud) hud.textContent=detail;
  } else {
    if(label&&weatherStatusOverride) label.textContent=weatherStatusOverride;
    if(hud) hud.textContent='🌤️ weather —';
  }
}
function setWeatherStatus(s){ weatherStatusOverride=s; updateWeatherLabel(); }
function fetchWeather(lat,lon){
  weather.lat=lat; weather.lon=lon;
  var url='https://api.open-meteo.com/v1/forecast?latitude='+lat.toFixed(4)+
    '&longitude='+lon.toFixed(4)+
    '&current=temperature_2m,weather_code,wind_speed_10m,wind_direction_10m,cloud_cover&timezone=auto';
  return fetch(url).then(function(r){
    if(!r.ok) throw new Error('weather '+r.status);
    return r.json();
  }).then(function(j){
    var c=j&&j.current;
    if(!c||c.weather_code==null) throw new Error('weather empty');
    weather.code=c.weather_code;
    weather.temp=(c.temperature_2m==null?null:c.temperature_2m);
    weather.windKmh=c.wind_speed_10m||0;
    weather.windDir=c.wind_direction_10m||0;
    weather.cloud=(c.cloud_cover==null?null:c.cloud_cover);
    weather.thunder=[95,96,99].indexOf(c.weather_code)>=0;
    weather.kind=classifyWeather(c.weather_code,weather.cloud,weather.windKmh);
    weather.at=Date.now(); weather.preview=false;
    weatherStatusOverride='';
    applyWeatherScene(); updateWeatherLabel();
    return weather;
  }).catch(function(){
    if(weather.kind==='unknown')
      setWeatherStatus('🌤️ Weather couldn’t load — check your connection and tap MY WEATHER to retry.');
    return null;
  });
}
function locateWeather(){
  var btn=document.getElementById('btnWeather');
  if(!navigator.geolocation){
    setWeatherStatus('🌤️ No location on this browser — weather stays clear.');
    return;
  }
  if(btn) btn.textContent='⏳ FINDING YOU…';
  setWeatherStatus('🌤️ Finding you for the weather…');
  navigator.geolocation.getCurrentPosition(function(pos){
    fetchWeather(pos.coords.latitude,pos.coords.longitude).then(function(){
      if(btn) btn.textContent='📍 MY WEATHER';
    });
  },function(err){
    if(btn) btn.textContent='📍 MY WEATHER';
    setWeatherStatus(err.code===1
      ? '🌤️ Location denied — allow it, then tap MY WEATHER again.'
      : '🌤️ Couldn’t find you — tap MY WEATHER to try again.');
  },{enableHighAccuracy:false,timeout:12000,maximumAge:600000});
}
wire('btnWeather','click',function(){ initAudio(); locateWeather(); });
/* ?weather=raining (or sunny/cloudy/foggy/windy/snowing) previews an effect */
(function(){
  var m=/[?&]weather=(sunny|cloudy|foggy|raining|windy|snowing|rain|snow|fog|wind|cloud|sun)\b/
    .exec(window.location.search||'');
  if(m){
    var map={rain:'raining',snow:'snowing',fog:'foggy',wind:'windy',cloud:'cloudy',sun:'sunny'};
    weather.kind=map[m[1]]||m[1];
    weather.preview=true; weather.temp=null;
    weather.windKmh={sunny:8,cloudy:14,foggy:6,raining:24,windy:46,snowing:18}[weather.kind];
    weather.windDir=80;
    weather.cloud={sunny:10,cloudy:85,foggy:95,raining:100,windy:30,snowing:90}[weather.kind];
    applyWeatherScene(); updateWeatherLabel();
    return;
  }
  /* already-granted location permission: fetch silently, no prompt */
  if(navigator.permissions&&navigator.permissions.query&&navigator.geolocation){
    navigator.permissions.query({name:'geolocation'}).then(function(st){
      if(st.state==='granted')
        navigator.geolocation.getCurrentPosition(function(pos){
          fetchWeather(pos.coords.latitude,pos.coords.longitude);
        },function(){},{enableHighAccuracy:false,timeout:12000,maximumAge:600000});
    }).catch(function(){});
  }
})();
/* keep it current on a long session */
setInterval(function(){
  if(weather.lat!=null&&!weather.preview&&Date.now()-weather.at>14*60000)
    fetchWeather(weather.lat,weather.lon);
},60000);

/* ================= the car ================= */
function roundedBox(w,h,d,r,mat){
  if(THREE.RoundedBoxGeometry){ var m=new THREE.Mesh(new THREE.RoundedBoxGeometry(w,h,d,3,r),mat); m.castShadow=true; return m; }
  var m2=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat); m2.castShadow=true; return m2;
}
/* ================= the cars (pick 1 of 3) ================= */
var car=null, carBody=null, wheelList=[], selectedCar='rally';
var carAnim={heads:[],waveArm:null};
function cMat(color,rough,metal,extra){
  var m=new THREE.MeshStandardMaterial({color:color,roughness:rough==null?0.55:rough,metalness:metal||0});
  if(extra) for(var k in extra) m[k]=extra[k];
  return m;
}
function cMesh(geo,mat,x,y,z){
  var m=new THREE.Mesh(geo,mat);
  m.position.set(x||0,y||0,z||0); m.castShadow=true;
  return m;
}
function makeWheel(r,w,rimColor,whitewall){
  var grp=new THREE.Group();
  var tyre=cMesh(new THREE.CylinderGeometry(r,r,w,20),cMat(0x17181a,0.95));
  tyre.rotation.z=Math.PI/2; grp.add(tyre);
  if(whitewall){
    var ww=cMesh(new THREE.CylinderGeometry(r*0.72,r*0.72,w+0.012,20),cMat(0xf2eee2,0.7));
    ww.rotation.z=Math.PI/2; grp.add(ww);
  }
  var rim=cMesh(new THREE.CylinderGeometry(r*0.55,r*0.55,w+0.03,6),cMat(rimColor,0.3,0.85));
  rim.rotation.z=Math.PI/2; grp.add(rim);
  return grp;
}
function addWheels(parent,specs){
  specs.forEach(function(sp){
    var w=makeWheel(sp.r,sp.w,sp.rim,sp.whitewall);
    w.position.set(sp.x,sp.r,sp.z);
    w.rotation.order='YXZ';
    parent.add(w);
    wheelList.push({g:w,r:sp.r,front:!!sp.front});
  });
}
function addHeadlights(parent,x,y,z,r){
  var hm=new THREE.MeshStandardMaterial({color:0xfff6cf,emissive:0xffedb5,emissiveIntensity:1.1});
  headMats.push(hm);
  [-x,x].forEach(function(hx){
    var h=cMesh(new THREE.CylinderGeometry(r,r,0.09,14),hm,hx,y,z);
    h.rotation.x=Math.PI/2; parent.add(h);
  });
}
function addTailLight(parent,w,y,z){
  var tm=new THREE.MeshStandardMaterial({color:0x881111,emissive:0xdd1818,emissiveIntensity:1.1});
  tailMats.push(tm);
  parent.add(cMesh(new THREE.BoxGeometry(w,0.15,0.07),tm,0,y,z));
}
/* A cartoon character, origin at the seat. Front is +z. */
function makeCharacter(o){
  var grp=new THREE.Group();
  var torso=roundedBox(0.54,0.64,0.36,0.14,cMat(o.shirt,0.8));
  torso.position.y=0.34; grp.add(torso);
  var headGrp=new THREE.Group(); headGrp.position.y=0.98; grp.add(headGrp);
  var head=cMesh(new THREE.SphereGeometry(0.28,20,16),cMat(o.skin,0.65));
  headGrp.add(head);
  [-0.095,0.095].forEach(function(ex){
    headGrp.add(cMesh(new THREE.SphereGeometry(0.038,10,8),cMat(0x1a1a22,0.35),ex,0.03,0.255));
    var cheek=cMesh(new THREE.SphereGeometry(0.055,10,8),cMat(0xf49ac1,0.8),ex*1.75,-0.07,0.22);
    cheek.scale.set(1,0.75,0.45); headGrp.add(cheek);
  });
  headGrp.add(cMesh(new THREE.SphereGeometry(0.042,10,8),cMat(o.skin,0.6),0,-0.03,0.275));
  var smile=cMesh(new THREE.TorusGeometry(0.085,0.018,8,18,Math.PI),cMat(0x8a4b3a,0.6),0,-0.075,0.25);
  smile.rotation.z=Math.PI; headGrp.add(smile);
  if(o.helmet){
    var shell=cMesh(new THREE.SphereGeometry(0.325,20,14,0,Math.PI*2,0,Math.PI*0.62),cMat(o.helmet,0.3,0.15),0,0.045,-0.01);
    headGrp.add(shell);
    var visor=roundedBox(0.42,0.15,0.1,0.04,cMat(0x22384c,0.15,0.4));
    visor.position.set(0,0.05,0.25); headGrp.add(visor);
  } else if(o.hat){
    var brim=cMesh(new THREE.CylinderGeometry(0.4,0.42,0.045,20),cMat(o.hat,0.85),0,0.17,0);
    headGrp.add(brim);
    var top=cMesh(new THREE.SphereGeometry(0.27,18,12,0,Math.PI*2,0,Math.PI*0.55),cMat(o.hat,0.85),0,0.18,0);
    headGrp.add(top);
    var hair=cMesh(new THREE.SphereGeometry(0.29,18,14),cMat(o.hair,0.9),0,-0.02,-0.07);
    hair.scale.set(1,1.05,1); headGrp.add(hair);
    head.position.z=0.045;
  } else {
    var hair2=cMesh(new THREE.SphereGeometry(0.295,18,14),cMat(o.hair,0.9),0,0.075,-0.055);
    hair2.scale.set(1,0.82,1); headGrp.add(hair2);
    head.position.z=0.035;
  }
  carAnim.heads.push({g:headGrp,baseY:0.98,phase:Math.random()*6});
  function arm(side){
    var pivot=new THREE.Group();
    pivot.position.set(side*0.31,0.56,0.02);
    var a=cMesh(new THREE.CylinderGeometry(0.07,0.06,0.52,10),cMat(o.shirt,0.8),0,-0.24,0);
    pivot.add(a);
    pivot.add(cMesh(new THREE.SphereGeometry(0.075,10,8),cMat(o.skin,0.65),0,-0.5,0));
    grp.add(pivot);
    return pivot;
  }
  var armL=arm(1), armR=arm(-1);
  if(o.driver){ armL.rotation.x=-1.08; armR.rotation.x=-1.08; armL.rotation.z=0.28; armR.rotation.z=-0.28; }
  else if(o.wave){ armR.rotation.z=-2.62; armL.rotation.x=-0.35; carAnim.waveArm=armR; }
  else { armL.rotation.x=-0.5; armR.rotation.x=-0.5; }
  return grp;
}
function buildRallyCar(){
  var paint=cMat(0xe83e12,0.34,0.25), paint2=cMat(0xf5f2ec,0.42,0.15);
  var darkM=cMat(0x14171c,0.55,0.5);
  var glass=new THREE.MeshPhysicalMaterial({color:0x9fd4e8,roughness:0.08,metalness:0.1,transparent:true,opacity:0.72});
  var body=new THREE.Group();
  var lower=roundedBox(2.0,0.52,4.3,0.1,paint); lower.position.y=0.55; body.add(lower);
  var nose=roundedBox(1.9,0.34,0.9,0.09,paint); nose.position.set(0,0.48,2.25); body.add(nose);
  var stripe=roundedBox(0.55,0.06,4.34,0.02,paint2); stripe.position.y=0.83; body.add(stripe);
  var cabin=roundedBox(1.66,0.55,2.0,0.12,glass); cabin.position.set(0,1.06,-0.25); body.add(cabin);
  var roof=roundedBox(1.5,0.1,1.7,0.04,paint2); roof.position.set(0,1.36,-0.25); body.add(roof);
  var scoop=roundedBox(0.6,0.14,0.7,0.04,darkM); scoop.position.set(0,0.88,1.35); body.add(scoop);
  var bumperF=roundedBox(2.02,0.3,0.3,0.06,darkM); bumperF.position.set(0,0.36,2.5); body.add(bumperF);
  var bumperR=roundedBox(2.02,0.32,0.3,0.06,darkM); bumperR.position.set(0,0.38,-2.2); body.add(bumperR);
  [-1,1].forEach(function(sd){
    var skirt=roundedBox(0.12,0.24,2.6,0.04,darkM); skirt.position.set(sd*1.0,0.3,0); body.add(skirt);
    var strut=cMesh(new THREE.BoxGeometry(0.09,0.42,0.3),darkM,sd*0.7,1.05,-2.0); body.add(strut);
  });
  var wing=roundedBox(2.1,0.09,0.55,0.03,darkM); wing.position.set(0,1.3,-2.05); wing.rotation.x=0.16; body.add(wing);
  addHeadlights(body,0.62,0.62,2.68,0.14);
  addTailLight(body,1.7,0.68,-2.36);
  var exh=cMesh(new THREE.CylinderGeometry(0.09,0.09,0.3,10),cMat(0xb9bec6,0.3,0.9),0.55,0.3,-2.4);
  exh.rotation.x=Math.PI/2; body.add(exh);
  return {body:body,wheels:[
    {x:0.92,z:1.45,r:0.42,w:0.32,rim:0xd8b13a,front:true},
    {x:-0.92,z:1.45,r:0.42,w:0.32,rim:0xd8b13a,front:true},
    {x:0.92,z:-1.45,r:0.42,w:0.32,rim:0xd8b13a},
    {x:-0.92,z:-1.45,r:0.42,w:0.32,rim:0xd8b13a}],lampY:0.75,lampZ:2.6};
}
function buildKart(){
  var frame=cMat(0x2456c8,0.4,0.3), pod=cMat(0xffc21f,0.45,0.1), darkM=cMat(0x1b1e24,0.7);
  var body=new THREE.Group();
  var pan=roundedBox(1.15,0.12,2.5,0.05,frame); pan.position.y=0.24; body.add(pan);
  var nose=roundedBox(0.95,0.3,0.85,0.13,pod); nose.position.set(0,0.36,1.32); body.add(nose);
  var plate=roundedBox(0.52,0.42,0.06,0.03,cMat(0xf5f2ec,0.5)); plate.position.set(0,0.52,1.72); plate.rotation.x=-0.18; body.add(plate);
  [-1,1].forEach(function(sd){
    var sidePod=roundedBox(0.34,0.34,1.15,0.12,pod); sidePod.position.set(sd*0.68,0.36,-0.15); body.add(sidePod);
    var rail=cMesh(new THREE.CylinderGeometry(0.045,0.045,2.1,8),frame,sd*0.52,0.42,0.15);
    rail.rotation.x=Math.PI/2; body.add(rail);
  });
  var seatBase=roundedBox(0.78,0.14,0.8,0.05,darkM); seatBase.position.set(0,0.34,-0.55); body.add(seatBase);
  var seatBack=roundedBox(0.82,0.95,0.16,0.06,darkM); seatBack.position.set(0,0.78,-0.98); seatBack.rotation.x=0.22; body.add(seatBack);
  var engine=roundedBox(0.72,0.5,0.55,0.08,cMat(0x8b9099,0.45,0.7)); engine.position.set(0,0.52,-1.38); body.add(engine);
  var exh=cMesh(new THREE.CylinderGeometry(0.07,0.085,0.55,10),cMat(0xb9bec6,0.3,0.9),0.3,0.62,-1.72);
  exh.rotation.x=Math.PI/2-0.25; body.add(exh);
  var column=cMesh(new THREE.CylinderGeometry(0.04,0.04,0.85,8),darkM,0,0.62,0.62);
  column.rotation.x=0.85; body.add(column);
  var wheel=cMesh(new THREE.TorusGeometry(0.23,0.038,10,24),darkM,0,0.86,0.38);
  wheel.rotation.x=-0.62; body.add(wheel);
  var driver=makeCharacter({skin:0xf2c49b,shirt:0xe83e12,hair:0x3a2a1c,helmet:0xffc21f,driver:true});
  driver.position.set(0,0.4,-0.52); driver.scale.setScalar(0.94); body.add(driver);
  [-1,1].forEach(function(sd){
    var leg=cMesh(new THREE.CylinderGeometry(0.09,0.08,0.85,10),cMat(0x2456c8,0.85),sd*0.2,0.34,0.12);
    leg.rotation.x=Math.PI/2-0.12; body.add(leg);
  });
  addHeadlights(body,0.3,0.42,1.76,0.09);
  addTailLight(body,0.6,0.55,-1.68);
  return {body:body,wheels:[
    {x:0.78,z:1.18,r:0.26,w:0.24,rim:0xd8dde3,front:true},
    {x:-0.78,z:1.18,r:0.26,w:0.24,rim:0xd8dde3,front:true},
    {x:0.88,z:-1.08,r:0.37,w:0.4,rim:0xd8dde3},
    {x:-0.88,z:-1.08,r:0.37,w:0.4,rim:0xd8dde3}],lampY:0.55,lampZ:1.8};
}
function buildConvertible(){
  var paint=cMat(0x17a398,0.32,0.2), cream=cMat(0xf6ead2,0.75), chrome=cMat(0xd6dbe2,0.22,0.9);
  var body=new THREE.Group();
  var lower=roundedBox(2.02,0.55,4.45,0.16,paint); lower.position.y=0.58; body.add(lower);
  var hood=roundedBox(1.78,0.3,1.5,0.13,paint); hood.position.set(0,0.82,1.42); body.add(hood);
  var trunk=roundedBox(1.82,0.34,0.95,0.13,paint); trunk.position.set(0,0.84,-1.72); body.add(trunk);
  var tub=roundedBox(1.72,0.42,1.95,0.12,cMat(0x5b4636,0.85)); tub.position.set(0,0.82,-0.28); body.add(tub);
  [-0.44,0.44].forEach(function(sx){
    var seat=roundedBox(0.66,0.5,0.18,0.07,cream); seat.position.set(sx,0.98,-0.92); seat.rotation.x=0.16; body.add(seat);
    var cushion=roundedBox(0.66,0.16,0.62,0.06,cream); cushion.position.set(sx,0.78,-0.6); body.add(cushion);
  });
  var bench=roundedBox(1.6,0.46,0.18,0.07,cream); bench.position.set(0,0.96,-1.22); bench.rotation.x=0.14; body.add(bench);
  var shield=new THREE.Mesh(new THREE.PlaneGeometry(1.72,0.62),
    new THREE.MeshPhysicalMaterial({color:0xbfe6f2,roughness:0.06,metalness:0.05,transparent:true,opacity:0.4,side:THREE.DoubleSide}));
  shield.position.set(0,1.22,0.72); shield.rotation.x=-0.32; body.add(shield);
  var shieldFrame=roundedBox(1.8,0.07,0.07,0.03,chrome); shieldFrame.position.set(0,1.52,0.62); shieldFrame.rotation.x=-0.32; body.add(shieldFrame);
  var bumperF=roundedBox(2.1,0.2,0.24,0.08,chrome); bumperF.position.set(0,0.4,2.32); body.add(bumperF);
  var bumperR=roundedBox(2.1,0.2,0.24,0.08,chrome); bumperR.position.set(0,0.42,-2.32); body.add(bumperR);
  [-1,1].forEach(function(sd){
    var mirror=cMesh(new THREE.SphereGeometry(0.11,12,10),chrome,sd*1.08,1.18,0.66);
    mirror.scale.set(1,0.8,0.5); body.add(mirror);
  });
  var column=cMesh(new THREE.CylinderGeometry(0.035,0.035,0.55,8),cMat(0x3a3f47,0.5,0.6),0.44,0.98,0.42);
  column.rotation.x=0.9; body.add(column);
  var wheel=cMesh(new THREE.TorusGeometry(0.24,0.035,10,24),cMat(0xf6ead2,0.6),0.44,1.1,0.28);
  wheel.rotation.x=-0.65; body.add(wheel);
  /* driver + passenger, out for a sunny drive (or a night one) */
  var driver=makeCharacter({skin:0xf2c49b,shirt:0xff7a59,hair:0x2e2018,driver:true});
  driver.position.set(0.44,0.82,-0.55); body.add(driver);
  var passenger=makeCharacter({skin:0xc98a5e,shirt:0xffd23f,hair:0x1d1712,hat:0xf6ead2,wave:true});
  passenger.position.set(-0.44,0.82,-0.55); body.add(passenger);
  addHeadlights(body,0.68,0.72,2.24,0.16);
  addTailLight(body,1.5,0.72,-2.28);
  return {body:body,wheels:[
    {x:0.94,z:1.5,r:0.42,w:0.3,rim:0xd6dbe2,whitewall:true,front:true},
    {x:-0.94,z:1.5,r:0.42,w:0.3,rim:0xd6dbe2,whitewall:true,front:true},
    {x:0.94,z:-1.5,r:0.42,w:0.3,rim:0xd6dbe2,whitewall:true},
    {x:-0.94,z:-1.5,r:0.42,w:0.3,rim:0xd6dbe2,whitewall:true}],lampY:0.85,lampZ:2.3};
}
function buildCar(type){
  selectedCar=type;
  if(car){
    scene.remove(car);
    car.traverse(function(n){ if(n.geometry) n.geometry.dispose(); });
  }
  headMats=[]; tailMats=[]; wheelList=[]; carAnim={heads:[],waveArm:null};
  var built=type==='kart'?buildKart():(type==='convertible'?buildConvertible():buildRallyCar());
  car=new THREE.Group();
  carBody=built.body;
  car.add(carBody);
  addWheels(car,built.wheels);
  /* headlight beam for night driving */
  headSpot=new THREE.SpotLight(0xffe9b8,0,75,0.52,0.65,1.4);
  headSpot.position.set(0,built.lampY,built.lampZ);
  headSpot.target.position.set(0,0,20);
  car.add(headSpot); car.add(headSpot.target);
  scene.add(car);
  if(typeof carState!=='undefined'&&carState.pos){
    car.position.copy(carState.pos);
    car.rotation.set(0,carState.heading,0);
  }
  applyNightMaterials();
}
buildCar('rally');
wire('carSeg','click',function(e){
  var b=e.target.closest('button'); if(!b) return;
  var btns=this.querySelectorAll('button');
  for(var i=0;i<btns.length;i++) btns[i].classList.toggle('sel',btns[i]===b);
  initAudio();
  buildCar(b.getAttribute('data-car'));
});

/* dust particles */
var DUST_N=340, dustPos=new Float32Array(DUST_N*3), dustVel=[], dustLife=new Float32Array(DUST_N), dustGeo=new THREE.BufferGeometry();
for(var di=0;di<DUST_N;di++){ dustVel.push(new THREE.Vector3()); dustPos[di*3+1]=-50; }
dustGeo.setAttribute('position',new THREE.BufferAttribute(dustPos,3));
var dustTex=(function(){
  var c=document.createElement('canvas'); c.width=c.height=64;
  var g=c.getContext('2d'); var gr=g.createRadialGradient(32,32,2,32,32,30);
  gr.addColorStop(0,'rgba(255,255,255,.85)'); gr.addColorStop(1,'rgba(255,255,255,0)');
  g.fillStyle=gr; g.fillRect(0,0,64,64);
  return new THREE.CanvasTexture(c);
})();
var dust=new THREE.Points(dustGeo,new THREE.PointsMaterial({size:2.6,map:dustTex,transparent:true,opacity:0.5,color:0xcbb27f,depthWrite:false}));
dust.frustumCulled=false; scene.add(dust);
var dustHead=0;
function spawnDust(x,y,z,spread,up){
  var i3=dustHead; dustHead=(dustHead+1)%DUST_N;
  dustPos[i3*3]=x+(Math.random()-0.5)*spread; dustPos[i3*3+1]=y; dustPos[i3*3+2]=z+(Math.random()-0.5)*spread;
  dustVel[i3].set((Math.random()-0.5)*1.6,up+Math.random()*1.4,(Math.random()-0.5)*1.6);
  dustLife[i3]=0.7+Math.random()*0.7;
}

/* ================= audio ================= */
var AC=null, engOsc=null, engOsc2=null, engGain=null, skidSrc=null, skidGain=null;
function initAudio(){
  if(AC) { if(AC.resume) AC.resume(); return; }
  try{
    AC=new (window.AudioContext||window.webkitAudioContext)();
    engOsc=AC.createOscillator(); engOsc.type='sawtooth';
    engOsc2=AC.createOscillator(); engOsc2.type='square';
    var f=AC.createBiquadFilter(); f.type='lowpass'; f.frequency.value=900;
    engGain=AC.createGain(); engGain.gain.value=0;
    engOsc.connect(f); engOsc2.connect(f); f.connect(engGain); engGain.connect(AC.destination);
    engOsc.start(); engOsc2.start();
    var len=AC.sampleRate*1.2, buf=AC.createBuffer(1,len,AC.sampleRate), d=buf.getChannelData(0);
    for(var i=0;i<len;i++) d[i]=Math.random()*2-1;
    skidSrc=AC.createBufferSource(); skidSrc.buffer=buf; skidSrc.loop=true;
    var bp=AC.createBiquadFilter(); bp.type='bandpass'; bp.frequency.value=800; bp.Q.value=1.2;
    skidGain=AC.createGain(); skidGain.gain.value=0;
    skidSrc.connect(bp); bp.connect(skidGain); skidGain.connect(AC.destination);
    skidSrc.start();
    var wSrc=AC.createBufferSource(); wSrc.buffer=buf; wSrc.loop=true;
    wSrc.playbackRate.value=0.7;
    weatherNoiseFilter=AC.createBiquadFilter(); weatherNoiseFilter.type='lowpass';
    weatherNoiseFilter.frequency.value=600;
    weatherNoiseGain=AC.createGain(); weatherNoiseGain.gain.value=0;
    wSrc.connect(weatherNoiseFilter); weatherNoiseFilter.connect(weatherNoiseGain);
    weatherNoiseGain.connect(AC.destination);
    wSrc.start();
  }catch(e){ AC=null; }
}
function beep(freq,dur,when){
  if(!AC) return;
  var o=AC.createOscillator(), g=AC.createGain();
  o.type='square'; o.frequency.value=freq;
  g.gain.setValueAtTime(0.12,AC.currentTime+when);
  g.gain.exponentialRampToValueAtTime(0.001,AC.currentTime+when+dur);
  o.connect(g); g.connect(AC.destination);
  o.start(AC.currentTime+when); o.stop(AC.currentTime+when+dur+0.02);
}

/* ================= input ================= */
var input={left:false,right:false,gas:false,brake:false,hand:false,joy:0};  /* joy: -1 full left .. +1 full right */
var tilt={enabled:false, value:0, neutral:0, hasNeutral:false, raw:0, gotData:false, source:'', listening:false};
var steerMode='tilt';
function bindBtn(id,key){
  var el=document.getElementById(id);
  if(!el) return;
  function on(e){ e.preventDefault(); input[key]=true; el.classList.add('on'); initAudio(); }
  function off(e){ e.preventDefault(); input[key]=false; el.classList.remove('on'); }
  el.addEventListener('pointerdown',on);
  el.addEventListener('pointerup',off);
  el.addEventListener('pointerleave',off);
  el.addEventListener('pointercancel',off);
  el.addEventListener('contextmenu',function(e){e.preventDefault();});
}
bindBtn('btnGas','gas'); bindBtn('btnBrake','brake');
/* Virtual analog joypad: slide the knob left/right to steer. How far
   you slide is how much lock you get; let go and it springs to centre.
   Pointer capture + pointerId tracking, so the other thumb can hold
   GAS/BRAKE at the same time. */
(function(){
  var pad=document.getElementById('joypad');
  var knob=document.getElementById('joyKnob');
  var fill=document.getElementById('joyFill');
  if(!pad||!knob||!fill) return;
  var activeId=null;
  function travel(){ return Math.max(pad.clientWidth/2-42,30); }
  function render(v,animate){
    knob.style.transition=animate?'transform .16s ease-out':'none';
    knob.style.transform='translateX('+(v*travel())+'px)';
    fill.style.left=(v<0?(50+v*50):50)+'%';
    fill.style.width=(Math.abs(v)*50)+'%';
    pad.setAttribute('aria-valuenow',String(Math.round(v*100)));
  }
  function setFromEvent(e){
    var r=pad.getBoundingClientRect();
    var dx=e.clientX-(r.left+r.width/2);
    var v=clamp(dx/travel(),-1,1);
    if(Math.abs(v)<0.06) v=0;                    /* centre deadzone */
    else v=(v>0?1:-1)*Math.pow(Math.abs(v),0.85); /* gentle near centre, full lock at the edge */
    input.joy=v;
    render(v,false);
  }
  function release(e){
    if(activeId===null||(e&&e.pointerId!==activeId)) return;
    activeId=null; input.joy=0;
    pad.classList.remove('on');
    render(0,true);
  }
  pad.addEventListener('pointerdown',function(e){
    e.preventDefault(); initAudio();
    activeId=e.pointerId;
    try{ pad.setPointerCapture(e.pointerId); }catch(err){}
    pad.classList.add('on');
    setFromEvent(e);
  });
  pad.addEventListener('pointermove',function(e){
    if(e.pointerId!==activeId) return;
    e.preventDefault();
    setFromEvent(e);
  });
  pad.addEventListener('pointerup',release);
  pad.addEventListener('pointercancel',release);
  pad.addEventListener('lostpointercapture',release);
  pad.addEventListener('contextmenu',function(e){ e.preventDefault(); });
  render(0,false);
})();
window.addEventListener('keydown',function(e){
  if(e.repeat) return;
  var k=e.key.toLowerCase();
  if(k==='arrowleft'||k==='a') input.left=true;
  if(k==='arrowright'||k==='d') input.right=true;
  if(k==='arrowup'||k==='w') input.gas=true;
  if(k==='arrowdown'||k==='s') input.brake=true;
  if(k===' ') { input.hand=true; e.preventDefault(); }
  if(k==='r') resetCarToTrack();
  if(k==='p'||k==='escape'){ if(typeof setPaused==='function') setPaused(state!=='paused'); }
  if(['arrowleft','arrowright','arrowup','arrowdown'].indexOf(k)>=0) e.preventDefault();
  initAudio();
});
window.addEventListener('keyup',function(e){
  var k=e.key.toLowerCase();
  if(k==='arrowleft'||k==='a') input.left=false;
  if(k==='arrowright'||k==='d') input.right=false;
  if(k==='arrowup'||k==='w') input.gas=false;
  if(k==='arrowdown'||k==='s') input.brake=false;
  if(k===' ') input.hand=false;
});
function screenAngle(){
  if(window.screen&&screen.orientation&&typeof screen.orientation.angle==='number') return screen.orientation.angle;
  if(typeof window.orientation==='number') return window.orientation;
  return 0;
}
var tiltStateEl=elOr('tiltState');
var tiltBtn=elOr('btnTilt');
var tiltWatchTimer=null;
function wrapDeg(d){ while(d>180)d-=360; while(d<-180)d+=360; return d; }
var lastScreenAngle=screenAngle();
function resetTiltNeutral(){
  tilt.hasNeutral=false; tilt.neutral=0; tilt.neutralCount=0; tilt.value=0;
}
function applyTiltRoll(roll,source){
  /* Every sensor source is converted to ONE physical quantity before it gets
     here: the steering angle of the phone, measured from the direction of
     gravity inside the phone's own screen plane —
       roll = atan2(gravityX, -gravityY)   (degrees, -180..180)
     Turning the phone clockwise like a steering wheel (a right turn) always
     increases this angle by the same amount, in portrait AND in either
     landscape, because the measurement lives in the screen plane itself.
     The old code instead fed raw beta in landscape (beta sits near ±90 there
     and barely moves when you steer, so the car pinned to full lock) and raw
     gamma in portrait (which moves BACKWARDS once the phone is held tilted
     back, so steering came out reversed) — and the orientation, motion and
     accelerometer paths each wrote a different scale into one shared
     "neutral", so they fought and saturated the steering. */
  var ang=screenAngle();
  if(ang!==lastScreenAngle){
    /* Rotating the phone shifts the gravity baseline by ±90° — recalibrate
       the centre from the new orientation instead of steering against the
       old one. */
    lastScreenAngle=ang; resetTiltNeutral();
  }
  /* First real sensor reading proves tilt actually works — only then say ON.
     Browsers can "allow" the permission yet deliver nothing but null events
     (embedded/content:// views, non-secure copies), which used to surface as
     a misleading "permission denied". */
  if(!tilt.gotData){
    tilt.gotData=true; tilt.source=source; tilt.enabled=true;
    if(tiltWatchTimer){ clearTimeout(tiltWatchTimer); tiltWatchTimer=null; }
    tiltBtn.textContent='TILT STEERING ON ✓';
    tiltStateEl.textContent='Tilt: ON — hold the phone steady for a second to set your centre, then tilt to steer.';
  }
  tilt.raw=roll;
  if(!tilt.hasNeutral){
    /* Centre = average of the first few readings, so a wobble or the tail
       of the rotation that triggered recalibration doesn't skew it. */
    tilt.neutralCount=(tilt.neutralCount||0)+1;
    tilt.neutral+=(roll-tilt.neutral)/tilt.neutralCount;
    if(tilt.neutralCount>=8) tilt.hasNeutral=true;
    tilt.value=0;
    return;
  }
  var d=wrapDeg(roll-tilt.neutral);
  tilt.value=clamp(d/22,-1,1);
  if(Math.abs(tilt.value)<0.06) tilt.value=0;
}
function onOrient(e){
  if(!e||e.beta==null||e.gamma==null) return;
  /* Convert beta/gamma to the gravity direction in device axes:
     gravity = (cos(beta)·sin(gamma), -sin(beta), …). Only x/y are needed —
     they are the components inside the screen plane. */
  var b=e.beta*Math.PI/180, g=e.gamma*Math.PI/180;
  var gx=Math.cos(b)*Math.sin(g), gy=-Math.sin(b);
  if(gx===0&&gy===0) return;
  applyTiltRoll(Math.atan2(gx,-gy)*180/Math.PI,'orientation');
}
function onMotion(e){
  /* Fallback source: gravity from devicemotion works on some browsers/views
     that never deliver deviceorientation events. Note the accelerometer
     reports the force OPPOSITE to gravity (a resting phone reads +9.8 up),
     so the gravity direction is (-x, -y). */
  var a=e&&e.accelerationIncludingGravity;
  if(!a||a.x==null||a.y==null) return;
  applyTiltRoll(Math.atan2(-a.x,a.y)*180/Math.PI,'motion');
}
function startTiltListeners(){
  if(tilt.listening) return;
  tilt.listening=true;
  window.addEventListener('deviceorientation',onOrient);
  window.addEventListener('deviceorientationabsolute',onOrient);
  window.addEventListener('devicemotion',onMotion);
}
function startGenericSensor(){
  /* Generic Sensor API — another delivery path when orientation events are blocked. */
  if(tilt.sensorTried) return;
  tilt.sensorTried=true;
  try{
    if(typeof Accelerometer==='undefined') return;
    var acc=new Accelerometer({frequency:60});
    acc.addEventListener('reading',function(){
      if(acc.x==null||acc.y==null) return;
      /* Same conversion as devicemotion: the sensor reports the force
         opposite to gravity, so gravity direction is (-x, -y). */
      applyTiltRoll(Math.atan2(-acc.x,acc.y)*180/Math.PI,'sensor');
    });
    acc.addEventListener('error',function(){ /* fall back to the other sources */ });
    acc.start();
    tilt.sensor=acc;
  }catch(err){ /* not available / blocked by policy — other sources still apply */ }
}
function tiltBlockedMessage(permDenied){
  var bits=[];
  if(permDenied) bits.push('the browser answered “denied” inside this view even though your site setting is Allow — that happens when the game is opened embedded or as a downloaded file, where the browser will not hand motion data to the page');
  else bits.push('your site setting is already Allow, but no tilt data is reaching the game — this view is blocking the sensor');
  if(!window.isSecureContext) bits.push('this copy is not on a secure https address, which browsers require for tilt sensors');
  else if(window.location&&window.location.protocol==='content:') bits.push('this copy was opened as a content:// file, which browsers treat as untrusted for tilt sensors');
  return 'Tilt: still blocked — '+bits.join('; ')+'. Fix: open the game’s shared link directly in Chrome (not inside another app or from a downloaded file), then tap “Try Tilt Again”. Joypad steering keeps working either way.';
}
function enableTilt(){
  /* Must run synchronously inside the tap for iOS permission prompts. */
  resetTiltNeutral();
  startTiltListeners();
  startGenericSensor();
  tiltBtn.textContent='WAITING FOR TILT…';
  tiltStateEl.textContent='Tilt: asking for permission — hold the phone steady…';
  var permDenied=false, permPromises=[];
  function ask(Ctor){
    if(typeof Ctor!=='undefined'&&Ctor&&typeof Ctor.requestPermission==='function'){
      try{
        permPromises.push(Promise.resolve(Ctor.requestPermission()).then(function(r){
          if(r!=='granted') permDenied=true;
        }).catch(function(){ permDenied=true; }));
      }catch(err){ permDenied=true; }
    }
  }
  /* iOS keeps orientation and motion as two separate permissions — ask for both.
     The old code asked for orientation only, and treated any non-grant as final
     even when sensor data was still deliverable through another path. */
  ask(typeof DeviceOrientationEvent!=='undefined'?DeviceOrientationEvent:null);
  ask(typeof DeviceMotionEvent!=='undefined'?DeviceMotionEvent:null);
  function armWatchdog(){
    if(tiltWatchTimer) clearTimeout(tiltWatchTimer);
    tiltWatchTimer=setTimeout(function(){
      tiltWatchTimer=null;
      if(tilt.gotData) return;
      tilt.enabled=false;
      tiltBtn.textContent='TRY TILT AGAIN';
      tiltStateEl.textContent=tiltBlockedMessage(permDenied);
    },3000);
  }
  if(permPromises.length) Promise.all(permPromises).then(armWatchdog);
  else armWatchdog();
  if(typeof DeviceOrientationEvent==='undefined'&&typeof DeviceMotionEvent==='undefined'&&typeof Accelerometer==='undefined'){
    tiltStateEl.textContent='Tilt: this browser exposes no tilt sensor API — joypad steering it is.';
  }
}
wire('btnTilt','click',function(){ initAudio(); enableTilt(); });
wire('steerModeSeg','click',function(e){
  var b=e.target.closest('button'); if(!b) return;
  steerMode=b.getAttribute('data-mode');
  var btns=this.querySelectorAll('button');
  for(var i=0;i<btns.length;i++) btns[i].classList.toggle('sel',btns[i]===b);
  if(steerMode==='tilt'&&!tilt.enabled) enableTilt();
});

/* ================= street-map track (geolocation + OpenStreetMap) ================= */
var locStatusEl=elOr('locStatus');
var locNameEl=elOr('locName');
var locPanelEl=elOr('locPanel');
var streetBuilding=false;
function setLocStatus(s){ if(locStatusEl) locStatusEl.textContent=s; }
wire('trackModeSeg','click',function(e){
  var b=e.target.closest('button'); if(!b) return;
  var mode=b.getAttribute('data-mode');
  var btns=this.querySelectorAll('button');
  for(var i=0;i<btns.length;i++) btns[i].classList.toggle('sel',btns[i]===b);
  if(mode===trackMode) return;
  trackMode=mode;
  locPanelEl.style.display=(mode==='street')?'block':'none';
  if(mode==='random'){
    CTRL=RANDOM_CTRL.map(function(p){return p.slice();});
    computeSamples(); buildWorld(); if(typeof placeAtStart==='function'&&carState.pos) placeAtStart();
    setLocStatus('Random mountain track selected.');
  } else if(streetReady){
    /* street CTRL is kept in streetCTRL */
    CTRL=streetCTRL.map(function(p){return p.slice();});
    computeSamples(); buildWorld(); if(typeof placeAtStart==='function'&&carState.pos) placeAtStart();
  }
});
var streetCTRL=null;
/* ---- fetching the map without dying on a busy server ----
   Reproduced at Times Square, Causeway Bay (22.27864, 114.18256):
   the old code fired the road query and the scenery query at the one
   main Overpass server in parallel. That server answered
   "502 Gateway Timeout — currently at capacity, all query workers are
   busy and the request queue is full; retry with exponential backoff",
   and the game gave up on the first 502. A backup instance also
   answered HTTP 200 with an XML error page, which the old r.json()
   would have choked on. So now: queries run one at a time (not in
   parallel), every reply is validated as real JSON map data, and a
   busy/broken server falls through to backup Overpass instances with
   a growing wait between tries, telling the player what's happening
   instead of failing straight away. */
/* Independent instances before the main cluster's sister machines
   (lz4/z share the main server's capacity, so when it 502s they are
   likely packed too). In the Causeway Bay test the French instance
   answered in ~3s after the main server 502'd. */
var OVERPASS_ENDPOINTS=[
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
  'https://z.overpass-api.de/api/interpreter'
];
var lastOverpassEndpoint=null;
var streetSceneFailed=false;
function overpassFetch(q,opts){
  opts=opts||{};
  var label=opts.label||'street map';
  var timeoutMs=opts.timeoutMs||35000;
  var endpoints=OVERPASS_ENDPOINTS.slice();
  if(opts.prefer){
    endpoints=[opts.prefer].concat(endpoints.filter(function(u){ return u!==opts.prefer; }));
  }
  if(opts.maxAttempts) endpoints=endpoints.slice(0,opts.maxAttempts);
  var attempt=0, lastErr=null;
  function tryNext(){
    if(attempt>=endpoints.length) throw lastErr||new Error('all map servers busy');
    var url=endpoints[attempt], myAttempt=attempt;
    attempt++;
    var ctrl=(typeof AbortController!=='undefined')?new AbortController():null;
    var timer=ctrl?setTimeout(function(){ ctrl.abort(); },timeoutMs):null;
    function clearTimer(){ if(timer) clearTimeout(timer); }
    return fetch(url,{method:'POST',
        headers:{'Content-Type':'application/x-www-form-urlencoded'},
        body:'data='+encodeURIComponent(q),
        signal:ctrl?ctrl.signal:undefined})
      .then(function(r){
        clearTimer();
        if(!r.ok) throw new Error('map server '+r.status);
        return r.text();
      })
      .then(function(text){
        var j;
        try{ j=JSON.parse(text); }
        catch(e){ throw new Error('map server sent a broken reply'); }
        if(!j||!Array.isArray(j.elements))
          throw new Error('map server sent no map data');
        if(j.remark&&/runtime error|timed out/i.test(j.remark)&&!j.elements.length)
          throw new Error('map server timed out');
        lastOverpassEndpoint=url;
        return j;
      })
      .catch(function(err){
        clearTimer();
        lastErr=(err&&err.name==='AbortError')
          ? new Error('map server took too long to answer') : err;
        if(attempt>=endpoints.length) throw lastErr;
        /* 502/429 = "at capacity, retry with exponential backoff" */
        var wait=Math.min(2000*Math.pow(2,myAttempt),9000);
        if(opts.onRetry) opts.onRetry(lastErr,attempt+1,endpoints.length,wait);
        return new Promise(function(resolve){ setTimeout(resolve,wait); })
          .then(tryNext);
      });
  }
  return tryNext();
}
function projFactory(lat0,lon0){
  var kx=111320*Math.cos(lat0*Math.PI/180), kz=110540;
  return function(lat,lon){ return {x:(lon-lon0)*kx, z:-(lat-lat0)*kz}; };
}
/* ---- finding a PROPER loop ----
   The old greedy "keep going straightest" walk ran straight down one main
   road, never closed, and the connector back made a thin out-and-back
   sliver (exactly what the screenshot minimap showed). Instead: take a
   bigger slice of map, put ring anchors around the player (and around
   centres offset in each direction, for waterfronts where half the ring
   is sea), route real streets between consecutive anchors with Dijkstra,
   penalising re-used streets so legs can't retrace each other, and keep
   the routed loop with the best shape: real enclosed area, decent aspect
   ratio, almost no repeated road. A sliver scores near zero on area.
   Reproduced at Hoi Bun Road, Kwun Tong (waterfront): every ring was
   rejected there — anchors bunched onto the coast road, routed rings ran
   over the old 3.6 km cap, and only 16 near-identical configs were tried
   — so the game errored with "could not find a closed loop" despite
   1,858 streets fetched. Now the search is wider and more diverse, loop
   length is scored rather than gated, and if rings still fail it falls
   back to any real street cycle in the graph, then (only if the streets
   genuinely form no loop) one added connector road, rather than failing. */
function edgeKeyOf(a,b){ return a<b?a+'|'+b:b+'|'+a; }
function dijkstraPath(nodes,startKey,targetKey,usedEdges,usedNodes){
  if(startKey===targetKey) return [nodes[startKey]];
  var dist={}, prev={}, done={};
  var heapK=[], heapD=[];
  function push(k,d){
    heapK.push(k); heapD.push(d);
    var i=heapK.length-1;
    while(i>0){ var p=(i-1)>>1; if(heapD[p]<=heapD[i]) break;
      var tk=heapK[p]; heapK[p]=heapK[i]; heapK[i]=tk;
      var td=heapD[p]; heapD[p]=heapD[i]; heapD[i]=td; i=p; }
  }
  function pop(){
    var topK=heapK[0], topD=heapD[0];
    var lk=heapK.pop(), ld=heapD.pop();
    if(heapK.length){
      heapK[0]=lk; heapD[0]=ld;
      var i=0;
      for(;;){
        var l=i*2+1, r=l+1, m=i;
        if(l<heapK.length&&heapD[l]<heapD[m]) m=l;
        if(r<heapK.length&&heapD[r]<heapD[m]) m=r;
        if(m===i) break;
        var tk=heapK[m]; heapK[m]=heapK[i]; heapK[i]=tk;
        var td=heapD[m]; heapD[m]=heapD[i]; heapD[i]=td; i=m;
      }
    }
    return {k:topK,d:topD};
  }
  dist[startKey]=0; push(startKey,0);
  while(heapK.length){
    var cur=pop();
    if(done[cur.k]) continue;
    if(cur.d>(dist[cur.k]==null?Infinity:dist[cur.k])+1e-9) continue;
    done[cur.k]=true;
    if(cur.k===targetKey) break;
    var node=nodes[cur.k]; if(!node) continue;
    for(var nk in node.nb){
      if(done[nk]) continue;
      var nb=node.nb[nk], other=nb.n;
      var len=Math.hypot(other.x-node.x,other.z-node.z);
      var cost=len*(nb.f||1);
      if(usedEdges&&usedEdges[edgeKeyOf(cur.k,nk)]) cost*=9;      /* don't retrace a leg */
      else if(usedNodes&&usedNodes[nk]&&nk!==targetKey) cost*=2.6;
      var nd=cur.d+cost;
      if(dist[nk]==null||nd<dist[nk]-1e-9){ dist[nk]=nd; prev[nk]=cur.k; push(nk,nd); }
    }
  }
  if(!targetKey) return {dist:dist,prev:prev};   /* whole shortest-path tree */
  if(dist[targetKey]==null) return null;
  var keys=[], k=targetKey, guard=0;
  while(k&&guard++<20000){ keys.push(k); if(k===startKey) break; k=prev[k]; }
  if(keys[keys.length-1]!==startKey) return null;
  keys.reverse();
  return keys.map(function(kk){ return nodes[kk]; });
}
function loopMetrics(pts){
  var per=0, area2=0, mnx=1e18,mxx=-1e18,mnz=1e18,mxz=-1e18;
  var seen={}, uniqLen=0, minHome=1e18;
  for(var i=0;i<pts.length;i++){
    var a=pts[i], b=pts[(i+1)%pts.length];
    var len=Math.hypot(b.x-a.x,b.z-a.z);
    per+=len; area2+=a.x*b.z-b.x*a.z;
    mnx=Math.min(mnx,a.x); mxx=Math.max(mxx,a.x);
    mnz=Math.min(mnz,a.z); mxz=Math.max(mxz,a.z);
    minHome=Math.min(minHome,Math.hypot(a.x,a.z));
    if(a.k&&b.k){ var ek=edgeKeyOf(a.k,b.k); if(!seen[ek]){ seen[ek]=true; uniqLen+=len; } }
    else uniqLen+=len;
  }
  var spanX=Math.max(mxx-mnx,1), spanZ=Math.max(mxz-mnz,1);
  /* player inside the loop? */
  var inside=false;
  for(var i2=0,j=pts.length-1;i2<pts.length;j=i2++){
    var xi=pts[i2].x, zi=pts[i2].z, xj=pts[j].x, zj=pts[j].z;
    if(((zi>0)!==(zj>0))&&(0<(xj-xi)*(0-zi)/(zj-zi)+xi)) inside=!inside;
  }
  /* parallel out-and-back legs: sampled points far apart along the route
     but close in space */
  var samples=[], acc=0, sinceSample=1e9;
  for(var s=0;s<pts.length;s++){
    var p=pts[s], q=pts[(s+1)%pts.length];
    var sl=Math.hypot(q.x-p.x,q.z-p.z);
    if(sinceSample>=55){ samples.push({x:p.x,z:p.z,at:acc}); sinceSample=0; }
    acc+=sl; sinceSample+=sl;
  }
  var closePairs=0, pairs=0;
  for(var u=0;u<samples.length;u++) for(var v=u+2;v<samples.length;v++){
    var along=Math.abs(samples[v].at-samples[u].at);
    if(along<220||per-along<220) continue;
    pairs++;
    if(Math.hypot(samples[v].x-samples[u].x,samples[v].z-samples[u].z)<48) closePairs++;
  }
  return {perimeter:per, area:Math.abs(area2/2),
    areaRatio:per>0?Math.abs(area2/2)/(per*per):0,
    aspect:Math.min(spanX,spanZ)/Math.max(spanX,spanZ),
    spanX:spanX, spanZ:spanZ, minHome:minHome, inside:inside,
    reuse:per>0?Math.max(0,1-uniqLen/per):1,
    parallel:pairs?closePairs/pairs:0};
}
function scoreLoopRoute(route){
  var m=loopMetrics(route);
  var shape=Math.min(m.areaRatio/0.058,1);
  var aspectS=Math.min(m.aspect/0.62,1);
  var sizeS=1-Math.min(Math.abs(Math.log(m.perimeter/2050)),1.6)*0.62;
  var nearS=m.inside?1:1-Math.min(m.minHome/800,1)*0.6;
  var score=shape*3.2+aspectS*1.6+sizeS*1.3+(1-m.reuse)*1.6+nearS-m.parallel*2.2;
  /* a tiny block loop or a huge sprawling one can still be raced, but
     either should lose to a proper neighbourhood circuit */
  if(m.perimeter<900) score-=(900-m.perimeter)/900*2.2;
  if(m.perimeter>3400) score-=Math.min((m.perimeter-3400)/2000,1.2);
  return {pts:route,metrics:m,score:score};
}
/* Any real cycle in the street graph, however the rings did: build a
   shortest-path tree from the street nearest the player, then every
   street that is NOT in the tree closes a genuine loop (tree path between
   its ends + that street). On a waterfront / dead-end estate the ring
   anchors bunch onto the one coast road and get rejected, but a real
   block loop inland still exists — this finds it instead of erroring. */
function cycleLoopFallback(nodes,all){
  var sorted=all.slice().sort(function(a,b){
    return (a.x*a.x+a.z*a.z)-(b.x*b.x+b.z*b.z);
  });
  var visited={}, candidates=[], components=0;
  for(var s=0;s<sorted.length&&components<3;s++){
    var start=sorted[s];
    if(visited[start.k]) continue;
    if(candidates.length&&Math.hypot(start.x,start.z)>1300) break;
    components++;
    var tree=dijkstraPath(nodes,start.k,null,null,null);
    if(!tree) continue;
    var prev=tree.prev, treeEdges={};
    for(var k in tree.dist){
      visited[k]=true;
      if(prev[k]) treeEdges[edgeKeyOf(k,prev[k])]=true;
    }
    function pathToRoot(kk){
      var arr=[], guard=0;
      while(kk&&guard++<6000){ arr.push(kk); kk=prev[kk]; }
      return arr;
    }
    for(var u in tree.dist){
      var node=nodes[u]; if(!node) continue;
      for(var v in node.nb){
        if(v<=u) continue;
        if(treeEdges[edgeKeyOf(u,v)]) continue;
        var uPath=pathToRoot(u), vPath=pathToRoot(v), vIndex={}, i;
        for(i=0;i<vPath.length;i++) vIndex[vPath[i]]=i;
        var lcaAt=-1, vAt=-1;
        for(i=0;i<uPath.length;i++){
          if(vIndex[uPath[i]]!=null){ lcaAt=i; vAt=vIndex[uPath[i]]; break; }
        }
        if(lcaAt<0) continue;
        var keys=uPath.slice(0,lcaAt+1).concat(vPath.slice(0,vAt).reverse());
        if(keys.length<6) continue;
        var pts=keys.map(function(kk){ return nodes[kk]; });
        var per=0, area2=0, mnx=1e18,mxx=-1e18,mnz=1e18,mxz=-1e18, minHome=1e18;
        for(i=0;i<pts.length;i++){
          var a=pts[i], b=pts[(i+1)%pts.length];
          per+=Math.hypot(b.x-a.x,b.z-a.z);
          area2+=a.x*b.z-b.x*a.z;
          mnx=Math.min(mnx,a.x); mxx=Math.max(mxx,a.x);
          mnz=Math.min(mnz,a.z); mxz=Math.max(mxz,a.z);
          minHome=Math.min(minHome,Math.hypot(a.x,a.z));
        }
        if(per<380||per>5400) continue;
        var areaRatio=Math.abs(area2/2)/(per*per);
        var aspect=Math.min(mxx-mnx,mxz-mnz)/Math.max(mxx-mnx,mxz-mnz,1);
        if(areaRatio<0.012||aspect<0.16) continue;   /* sliver, not a circuit */
        var quick=Math.min(areaRatio/0.058,1)*3.2+Math.min(aspect/0.62,1)*1.6+
          (1-Math.min(Math.abs(Math.log(per/2050)),1.6)*0.62)*1.3+
          (1-Math.min(minHome/800,1)*0.6);
        if(per<900) quick-=(900-per)/900*2.2;
        if(per>3400) quick-=Math.min((per-3400)/2000,1.2);
        candidates.push({pts:pts,quick:quick});
        if(candidates.length>900){
          candidates.sort(function(a,b){ return b.quick-a.quick; });
          candidates=candidates.slice(0,300);
        }
      }
    }
  }
  if(!candidates.length) return null;
  candidates.sort(function(a,b){ return b.quick-a.quick; });
  var best=null;
  candidates.slice(0,36).forEach(function(c){
    var scored=scoreLoopRoute(c.pts);
    if(!best||scored.score>best.score) best=scored;
  });
  return best;
}
/* Last resort, only when the fetched streets contain no closed loop at
   all (a peninsula / dead-end estate): race out along real streets and
   back on one added connector road offset beside them, making a wide
   oval instead of failing. Flagged synthetic so the game says so. */
function connectorLoopFallback(nodes,all){
  var sorted=all.slice().sort(function(a,b){
    return (a.x*a.x+a.z*a.z)-(b.x*b.x+b.z*b.z);
  });
  var path=null;
  for(var s=0;s<Math.min(sorted.length,40)&&!path;s+=8){
    var start=sorted[s];
    var tree=dijkstraPath(nodes,start.k,null,null,null);
    if(!tree) continue;
    var bestKey=null, bestScore=-1e18;
    for(var k in tree.dist){
      var cost=tree.dist[k];
      if(cost<380||cost>1250) continue;
      var n=nodes[k];
      var sc=cost-Math.hypot(n.x,n.z)*0.35;
      if(sc>bestScore){ bestScore=sc; bestKey=k; }
    }
    if(!bestKey) continue;
    var keys=[], kk=bestKey, guard=0;
    while(kk&&guard++<6000){ keys.push(kk); if(kk===start.k) break; kk=tree.prev[kk]; }
    if(keys[keys.length-1]!==start.k||keys.length<8) continue;
    keys.reverse();
    path=keys.map(function(k2){ return nodes[k2]; });
  }
  if(!path) return null;
  var best=null;
  [-1,1].forEach(function(side){
    var offset=[];
    for(var i=path.length-1;i>=0;i--){
      var p=path[i];
      var a=path[Math.max(i-1,0)], b=path[Math.min(i+1,path.length-1)];
      var tx=b.x-a.x, tz=b.z-a.z, L=Math.hypot(tx,tz)||1;
      offset.push({x:p.x+(-tz/L)*78*side, z:p.z+(tx/L)*78*side});
    }
    var scored=scoreLoopRoute(path.concat(offset));
    if(!best||scored.score>best.score) best=scored;
  });
  if(best){ best.synthetic=true; best.score-=2.5; }
  return best;
}
function findStreetLoop(nodes){
  var all=Object.keys(nodes).map(function(k){ return nodes[k]; })
    .filter(function(n){ return Object.keys(n.nb).length>=2; });
  if(all.length<8) return null;
  all.forEach(function(n){ n.deg=Object.keys(n.nb).length; });
  function anchorNear(tx,tz,maxSnap){
    var best=null, bestScore=1e18, max2=maxSnap*maxSnap;
    for(var i=0;i<all.length;i++){
      var n=all[i], dx=n.x-tx, dz=n.z-tz, d2=dx*dx+dz*dz;
      if(d2>max2) continue;
      var score=Math.sqrt(d2)-(n.deg>=3?45:0);
      if(score<bestScore){ bestScore=score; best=n; }
    }
    return best;
  }
  /* candidate rings: centred on the player, on the centroid of nearby
     streets (inland, on a waterfront), and offset each way at two
     distances — a ring that is half sea should not sink the whole build */
  var centres=[{x:0,z:0,w:0}];
  var cxSum=0, czSum=0, cCount=0;
  all.forEach(function(n){
    if(Math.hypot(n.x,n.z)<1300){ cxSum+=n.x; czSum+=n.z; cCount++; }
  });
  if(cCount){
    var cenX=cxSum/cCount, cenZ=czSum/cCount, cenL=Math.hypot(cenX,cenZ);
    if(cenL>750){ cenX*=750/cenL; cenZ*=750/cenL; }
    if(cenL>120) centres.push({x:cenX,z:cenZ,w:0.5});
  }
  [320,640].forEach(function(off,oi){
    for(var ci=0;ci<8;ci++){
      var ca=ci/8*Math.PI*2;
      centres.push({x:Math.cos(ca)*off,z:Math.sin(ca)*off,w:oi+1});
    }
  });
  var shapes=[
    {r:300,n:5,rot:0.20},{r:420,n:5,rot:0.83},{r:560,n:5,rot:0.51},
    {r:700,n:6,rot:0.35},{r:860,n:6,rot:0.05},{r:1050,n:6,rot:0.62},
    {r:420,n:4,rot:0.40},{r:640,n:4,rot:0.90},{r:240,n:5,rot:0.60},
    {r:560,n:6,rot:0.12}
  ];
  var configs=[];
  centres.forEach(function(c,centreIdx){
    shapes.forEach(function(sh){
      var anchors=[], ok=true, snapTotal=0;
      for(var i=0;i<sh.n;i++){
        var a=sh.rot+i/sh.n*Math.PI*2;
        var tx=c.x+Math.cos(a)*sh.r, tz=c.z+Math.sin(a)*sh.r;
        var node=anchorNear(tx,tz,Math.max(260,sh.r*0.66));
        if(!node){ ok=false; break; }
        if(anchors.indexOf(node)>=0){ ok=false; break; }
        snapTotal+=Math.hypot(node.x-tx,node.z-tz);
        anchors.push(node);
      }
      if(!ok) return;
      var minPair=1e18;
      for(var u=0;u<anchors.length;u++) for(var v=u+1;v<anchors.length;v++)
        minPair=Math.min(minPair,Math.hypot(anchors[u].x-anchors[v].x,anchors[u].z-anchors[v].z));
      if(minPair<Math.max(120,sh.r*0.34)) return;   /* anchors bunched into a sliver */
      configs.push({anchors:anchors,centre:centreIdx,r:sh.r,
        pre:snapTotal/sh.n + c.w*30 + Math.max(0,sh.r*0.9-minPair)*0.25});
    });
  });
  configs.sort(function(a,b){ return a.pre-b.pre; });
  /* evaluate a diverse set, not 16 near-identical rings around one centre:
     the old top-16 could all be the same failing waterfront ring while a
     workable inland ring sat at number 17, never tried */
  var chosen=[], perCentre={}, perCentreR={};
  configs.forEach(function(cfg){
    if(chosen.length>=34) return;
    var ck=cfg.centre, rk=cfg.centre+'|'+cfg.r;
    if((perCentre[ck]||0)>=5||(perCentreR[rk]||0)>=2) return;
    perCentre[ck]=(perCentre[ck]||0)+1;
    perCentreR[rk]=(perCentreR[rk]||0)+1;
    chosen.push(cfg);
  });
  for(var fi=0;fi<configs.length&&chosen.length<34;fi++)
    if(chosen.indexOf(configs[fi])<0) chosen.push(configs[fi]);
  var best=null, weak=null, startedAt=Date.now();
  for(var ci2=0;ci2<chosen.length;ci2++){
    if(best&&best.score>7.9) break;
    if(best&&Date.now()-startedAt>8000) break;
    var cfg=chosen[ci2];
    var usedEdges={}, usedNodes={}, route=[], ok=true;
    for(var leg=0;leg<cfg.anchors.length;leg++){
      var from=cfg.anchors[leg], to=cfg.anchors[(leg+1)%cfg.anchors.length];
      var path=dijkstraPath(nodes,from.k,to.k,usedEdges,usedNodes);
      if(!path||path.length<2){ ok=false; break; }
      for(var i=0;i<path.length-1;i++){
        usedEdges[edgeKeyOf(path[i].k,path[i+1].k)]=true;
        usedNodes[path[i].k]=true;
      }
      route=route.concat(path.slice(0,-1));
    }
    if(!ok||route.length<12) continue;
    var scored=scoreLoopRoute(route);
    var m=scored.metrics;
    /* no hard 3.6 km cap: a big ring routed round a waterfront is longer
       than that, and rejecting every one of them was the reported error.
       Length is scored, not gated, and the squeeze fits it anyway. */
    if(m.perimeter<420||m.perimeter>5400){
      scored.weakKind='size';
      if(m.perimeter>=300&&m.perimeter<=5400&&(!weak||scored.score>weak.score)) weak=scored;
      continue;
    }
    /* heavy road reuse is the out-and-back tell, even when the bounding
       box looks fat because the route wanders */
    if(m.reuse>0.30||(m.areaRatio<0.01&&m.aspect<0.20)){
      scored.weakKind='sliver';
      if(!weak||scored.score>weak.score) weak=scored;
      continue;
    }
    if(!best||scored.score>best.score) best=scored;
  }
  if(!best||best.score<6.2){
    var cycle=cycleLoopFallback(nodes,all);
    if(cycle&&(!best||cycle.score>best.score+0.35)) best=cycle;
  }
  if(!best){
    var connector=connectorLoopFallback(nodes,all);
    /* a wide oval on one added road beats a thin out-and-back sliver of
       real streets — that sliver is what the player already rejected */
    if(connector&&(!weak||weak.weakKind==='sliver'||connector.score>weak.score)) best=connector;
    else best=weak;
  }
  if(!best) return null;
  /* start at the point of the loop nearest the player */
  var startIdx=0, startD=1e18;
  best.pts.forEach(function(p,i){
    var d=p.x*p.x+p.z*p.z;
    if(d<startD){ startD=d; startIdx=i; }
  });
  best.pts=best.pts.slice(startIdx).concat(best.pts.slice(0,startIdx));
  return best;
}
/* ---- keeping buildings off the carriageway ----
   The race road is drawn wider than the squeezed map scale, so a building
   that sits beside its real street can land on the drawn road — and a big
   footprint can contain the road while every corner is far away, which is
   how a wall ended up across the track. Every footprint is cut back out
   of the road corridor (see clipFootprint below). */
function pointSegDist(px,pz,ax,az,bx,bz){
  var dx=bx-ax, dz=bz-az, L2=dx*dx+dz*dz||1;
  var t=((px-ax)*dx+(pz-az)*dz)/L2; t=t<0?0:(t>1?1:t);
  var ex=ax+dx*t-px, ez=az+dz*t-pz;
  return {d:Math.hypot(ex,ez), x:ax+dx*t, z:az+dz*t};
}
function segSegDist(a,b,c,d){
  function orient(p,q,r){ return (q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]); }
  var o1=orient(a,b,c), o2=orient(a,b,d), o3=orient(c,d,a), o4=orient(c,d,b);
  if(((o1>0)!==(o2>0))&&((o3>0)!==(o4>0))) return {d:0,x:(a[0]+b[0])/2,z:(a[1]+b[1])/2};
  var cands=[
    pointSegDist(a[0],a[1],c[0],c[1],d[0],d[1]),
    pointSegDist(b[0],b[1],c[0],c[1],d[0],d[1]),
    pointSegDist(c[0],c[1],a[0],a[1],b[0],b[1]),
    pointSegDist(d[0],d[1],a[0],a[1],b[0],b[1])
  ];
  var best=cands[0];
  cands.forEach(function(cd){ if(cd.d<best.d) best=cd; });
  return best;
}
function pointInPolyXY(x,z,pts){
  var inside=false;
  for(var i=0,j=pts.length-1;i<pts.length;j=i++){
    var xi=pts[i][0],zi=pts[i][1],xj=pts[j][0],zj=pts[j][1];
    if(((zi>z)!==(zj>z))&&(x<(xj-xi)*(z-zi)/(zj-zi)+xi)) inside=!inside;
  }
  return inside;
}
/* segs are {a:[x,z], b:[x,z], target:half-width of the corridor to keep
   clear around the segment, hard:true for the race circuit}.
   The corridor is subtracted from the footprint, rectangle by rectangle:
   whatever part of the building stands on the road is cut away and the
   rest stays exactly where the map puts it. A building spanning the road
   becomes two buildings, one either side, with the road running between
   them. This replaces shrink-and-nudge, which had three holes the player
   photographed: buildings with radius >= 42 skipped the check entirely
   (a 49-unit footprint covered the Hoi Bun Road centreline, a 124-unit
   one did the same in Causeway Bay), walls were allowed 0.4-1.8 units
   inside the clearance line, and clearance was measured to the straight
   lines between track points while the drawn road is a curve that bulges
   up to ~1.1 units away from them. Now every building is cut back to the
   pavement edge of the actual curved road, and side streets are cut back
   to their asphalt edge too, so no wall stands on any carriageway. */
function polyAreaAbs(pts){
  var a=0;
  for(var i=0;i<pts.length;i++){ var p=pts[i], q=pts[(i+1)%pts.length]; a+=p[0]*q[1]-q[0]*p[1]; }
  return Math.abs(a/2);
}
/* Sutherland-Hodgman: keep the part of pts where (p-o).n >= 0
   (or <= 0 when keepPositive is false). */
function clipHalfPlane(pts,ox,oz,nx,nz,keepPositive){
  if(!pts.length) return pts;
  var out=[], sgn=keepPositive?1:-1;
  function val(p){ return sgn*((p[0]-ox)*nx+(p[1]-oz)*nz); }
  var prev=pts[pts.length-1], pv=val(prev);
  for(var i=0;i<pts.length;i++){
    var cur=pts[i], cv=val(cur);
    if(cv>=-1e-9){
      if(pv<-1e-9){
        var t=pv/(pv-cv);
        out.push([prev[0]+(cur[0]-prev[0])*t, prev[1]+(cur[1]-prev[1])*t]);
      }
      out.push(cur);
    } else if(pv>=-1e-9){
      var t2=pv/(pv-cv);
      out.push([prev[0]+(cur[0]-prev[0])*t2, prev[1]+(cur[1]-prev[1])*t2]);
    }
    prev=cur; pv=cv;
  }
  return out;
}
function cleanPiece(pts){
  var out=[];
  pts.forEach(function(p){
    if(!out.length||Math.hypot(p[0]-out[out.length-1][0],p[1]-out[out.length-1][1])>0.06)
      out.push(p);
  });
  if(out.length>1&&Math.hypot(out[0][0]-out[out.length-1][0],out[0][1]-out[out.length-1][1])<=0.06)
    out.pop();
  return out;
}
function pieceWorthKeeping(pts){
  if(pts.length<3) return false;
  var area=polyAreaAbs(pts);
  if(area<4) return false;
  var per=0;
  for(var i=0;i<pts.length;i++){
    var p=pts[i], q=pts[(i+1)%pts.length];
    per+=Math.hypot(q[0]-p[0],q[1]-p[1]);
  }
  /* drop paper-thin slivers left along a cut line */
  return per>0&&(2*area/per)>=0.7;
}
/* Subtract one road-corridor rectangle from every piece. A piece minus a
   convex rectangle is the union of: outside edge 0, plus inside edge 0
   and outside edge 1, plus inside edges 0-1 and outside edge 2, ... —
   each part is the piece clipped by half-planes, so no general polygon
   boolean is needed and concave footprints survive. */
function subtractRect(pieces,rect){
  var rmnx=1e18,rmxx=-1e18,rmnz=1e18,rmxz=-1e18;
  rect.forEach(function(p){
    rmnx=Math.min(rmnx,p[0]); rmxx=Math.max(rmxx,p[0]);
    rmnz=Math.min(rmnz,p[1]); rmxz=Math.max(rmxz,p[1]);
  });
  var wind=0;
  for(var wi=0;wi<4;wi++){
    var wp=rect[wi], wq=rect[(wi+1)%4];
    wind+=wp[0]*wq[1]-wq[0]*wp[1];
  }
  var sgn=wind>=0?1:-1;
  var out=[];
  pieces.forEach(function(piece){
    var mnx=1e18,mxx=-1e18,mnz=1e18,mxz=-1e18;
    piece.forEach(function(p){
      mnx=Math.min(mnx,p[0]); mxx=Math.max(mxx,p[0]);
      mnz=Math.min(mnz,p[1]); mxz=Math.max(mxz,p[1]);
    });
    if(mxx<rmnx||mnx>rmxx||mxz<rmnz||mnz>rmxz){ out.push(piece); return; }
    for(var i=0;i<4;i++){
      var part=piece;
      for(var j=0;j<=i&&part.length;j++){
        var u=rect[j], v=rect[(j+1)%4];
        /* inside of edge u->v is sgn*cross(v-u, p-u) >= 0 */
        var nx=sgn*(-(v[1]-u[1])), nz=sgn*(v[0]-u[0]);
        part=clipHalfPlane(part,u[0],u[1],nx,nz,j<i);
      }
      part=cleanPiece(part);
      if(pieceWorthKeeping(part)) out.push(part);
    }
  });
  return out;
}
function clipFootprint(pts,segs){
  if(!segs.length) return [pts];
  var ordered=segs.slice().sort(function(a,b){ return (b.hard?1:0)-(a.hard?1:0); });
  var pieces=[pts];
  for(var t=0;t<ordered.length&&pieces.length;t++){
    var seg=ordered[t];
    var dx=seg.b[0]-seg.a[0], dz=seg.b[1]-seg.a[1];
    var len=Math.hypot(dx,dz);
    if(len<0.01) continue;
    dx/=len; dz/=len;
    var px=-dz, pz=dx, hw=seg.target;
    var ext=Math.min(hw,6);   /* square caps cover the joints */
    /* only bother if some piece actually reaches into the corridor */
    var reach=hw+ext*0.8, near=false;
    for(var pi=0;pi<pieces.length&&!near;pi++){
      var piece=pieces[pi];
      if(pointInPolyXY(seg.a[0],seg.a[1],piece)||pointInPolyXY(seg.b[0],seg.b[1],piece)){
        near=true; break;
      }
      for(var e=0;e<piece.length;e++){
        if(segSegDist(piece[e],piece[(e+1)%piece.length],seg.a,seg.b).d<reach){
          near=true; break;
        }
      }
    }
    if(!near) continue;
    var rect=[
      [seg.a[0]+px*hw-dx*ext, seg.a[1]+pz*hw-dz*ext],
      [seg.b[0]+px*hw+dx*ext, seg.b[1]+pz*hw+dz*ext],
      [seg.b[0]-px*hw+dx*ext, seg.b[1]-pz*hw+dz*ext],
      [seg.a[0]-px*hw-dx*ext, seg.a[1]-pz*hw-dz*ext]
    ];
    pieces=subtractRect(pieces,rect);
    if(pieces.length>16){
      pieces.sort(function(a,b){ return polyAreaAbs(b)-polyAreaAbs(a); });
      pieces=pieces.slice(0,16);
    }
  }
  return pieces;
}

/* ================= sea from the coastline =================
   OpenStreetMap does not draw the sea as a polygon: the ocean is
   everything on the water side of natural=coastline lines (lakes and
   ponds are natural=water polygons, and those already drew). So the
   sea is found by flood-filling the land from a known land point
   (the start line, or the street nearest the player on the preview
   map) with the coastline as a barrier: cells the flood cannot reach
   are sea. That handles harbours, bays, peninsulas and islands with
   no special cases, and an inland track simply gets no sea. The sea
   cells are merged into rectangles for one cheap mesh / map fill. */
function pointInPolyXZ(x,z,pts){
  var inside=false;
  for(var i=0,j=pts.length-1;i<pts.length;j=i++){
    var xi=pts[i][0],zi=pts[i][1],xj=pts[j][0],zj=pts[j][1];
    if(((zi>z)!==(zj>z))&&(x<(xj-xi)*(z-zi)/(zj-zi)+xi)) inside=!inside;
  }
  return inside;
}
function seaRectsFromCoast(coasts,waters,minX,maxX,minZ,maxZ,cell,seedX,seedZ){
  if(!coasts||!coasts.length) return [];
  var nx=Math.ceil((maxX-minX)/cell), nz=Math.ceil((maxZ-minZ)/cell);
  var grid=new Uint8Array(nx*nz);   /* 0 unknown, 1 coastline, 2 mapped water, 3 land */
  coasts.forEach(function(line){
    for(var i=0;i<line.length-1;i++){
      var ax=line[i][0],az=line[i][1],bx=line[i+1][0],bz=line[i+1][1];
      if(Math.max(ax,bx)<minX||Math.min(ax,bx)>maxX||Math.max(az,bz)<minZ||Math.min(az,bz)>maxZ) continue;
      var steps=Math.max(1,Math.ceil(Math.hypot(bx-ax,bz-az)/(cell*0.45)));
      for(var st=0;st<=steps;st++){
        var x=ax+(bx-ax)*st/steps, z=az+(bz-az)*st/steps;
        var ix=Math.floor((x-minX)/cell), iz=Math.floor((z-minZ)/cell);
        if(ix>=0&&ix<nx&&iz>=0&&iz<nz) grid[iz*nx+ix]=1;
      }
    }
  });
  (waters||[]).forEach(function(w){
    var pts=w.pts||w;
    if(!pts||pts.length<3) return;
    var mnx=1e18,mxx=-1e18,mnz=1e18,mxz=-1e18;
    pts.forEach(function(p){ mnx=Math.min(mnx,p[0]); mxx=Math.max(mxx,p[0]); mnz=Math.min(mnz,p[1]); mxz=Math.max(mxz,p[1]); });
    var ix0=Math.max(0,Math.floor((mnx-minX)/cell)), ix1=Math.min(nx-1,Math.floor((mxx-minX)/cell));
    var iz0=Math.max(0,Math.floor((mnz-minZ)/cell)), iz1=Math.min(nz-1,Math.floor((mxz-minZ)/cell));
    for(var iz=iz0;iz<=iz1;iz++) for(var ix=ix0;ix<=ix1;ix++){
      if(grid[iz*nx+ix]===0&&pointInPolyXZ(minX+(ix+0.5)*cell,minZ+(iz+0.5)*cell,pts))
        grid[iz*nx+ix]=2;   /* mapped water blocks the land flood; drawn as its own polygon */
    }
  });
  var six=clamp(Math.floor((seedX-minX)/cell),0,nx-1), siz=clamp(Math.floor((seedZ-minZ)/cell),0,nz-1);
  var seed=siz*nx+six;
  if(grid[seed]!==0){   /* seed on the quay line / in a pond: nearest open cell */
    var bestD=1e18;
    for(var ci=0;ci<grid.length;ci++){
      if(grid[ci]!==0) continue;
      var dx=(ci%nx)-six, dz=Math.floor(ci/nx)-siz, d=dx*dx+dz*dz;
      if(d<bestD){ bestD=d; seed=ci; }
    }
    if(bestD===1e18) return [];
  }
  var stack=[seed]; grid[seed]=3;
  while(stack.length){
    var cur=stack.pop(), cx=cur%nx, cz=(cur-cx)/nx;
    if(cx>0&&grid[cur-1]===0){ grid[cur-1]=3; stack.push(cur-1); }
    if(cx<nx-1&&grid[cur+1]===0){ grid[cur+1]=3; stack.push(cur+1); }
    if(cz>0&&grid[cur-nx]===0){ grid[cur-nx]=3; stack.push(cur-nx); }
    if(cz<nz-1&&grid[cur+nx]===0){ grid[cur+nx]=3; stack.push(cur+nx); }
  }
  var seaCells=0;
  for(var gi=0;gi<grid.length;gi++) if(grid[gi]===0) seaCells++;
  if(!seaCells||seaCells>grid.length*0.97) return [];   /* no sea, or the seed was not land */
  var rects=[], active={};
  for(var rz=0;rz<nz;rz++){
    var rx=0;
    while(rx<nx){
      if(grid[rz*nx+rx]!==0){ rx++; continue; }
      var rx0=rx;
      while(rx<nx&&grid[rz*nx+rx]===0) rx++;
      var key=rx0+'_'+(rx-1), z0=minZ+rz*cell, cur2=active[key];
      if(cur2&&Math.abs(cur2.z1-z0)<0.001) cur2.z1=z0+cell;
      else{
        cur2={x0:minX+rx0*cell,z0:z0,x1:minX+rx*cell,z1:z0+cell};
        active[key]=cur2; rects.push(cur2);
      }
    }
  }
  return rects;
}
/* Animated water: a tiled wave texture, scrolled slowly in step(). */
function makeSeaMaterial(){
  var c=document.createElement('canvas'); c.width=c.height=256;
  var g=c.getContext('2d');
  var grad=g.createLinearGradient(0,0,256,256);
  grad.addColorStop(0,'#1c5d8c'); grad.addColorStop(0.55,'#22709f'); grad.addColorStop(1,'#18557f');
  g.fillStyle=grad; g.fillRect(0,0,256,256);
  for(var k=0;k<2600;k++){
    g.fillStyle=['#2a7cab','#17527c','#3b8cba','#1f689b'][(Math.random()*4)|0];
    g.globalAlpha=0.16+Math.random()*0.26;
    g.fillRect(Math.random()*256,Math.random()*256,3,1.6);
  }
  g.globalAlpha=0.5; g.strokeStyle='#bfe2f2'; g.lineWidth=2; g.lineCap='round';
  for(var wv=0;wv<46;wv++){
    var wx=Math.random()*256, wy=Math.random()*256, wl=14+Math.random()*30;
    g.beginPath(); g.moveTo(wx,wy);
    g.quadraticCurveTo(wx+wl/2,wy-4-Math.random()*4,wx+wl,wy); g.stroke();
    if(wx+wl>256){ g.beginPath(); g.moveTo(wx-256,wy);
      g.quadraticCurveTo(wx-256+wl/2,wy-4,wx-256+wl,wy); g.stroke(); }
  }
  g.globalAlpha=1;
  var tex=new THREE.CanvasTexture(c);
  tex.wrapS=tex.wrapT=THREE.RepeatWrapping; tex.encoding=THREE.sRGBEncoding; tex.anisotropy=4;
  seaTex=tex;
  var mat=new THREE.MeshStandardMaterial({map:tex,roughness:0.16,metalness:0.08,side:THREE.DoubleSide});
  seaMats.push(mat);
  return mat;
}
/* ================= chevron turning boards =================
   A yellow board with black chevrons on the outside of every tight
   corner, facing the approaching car, arrows pointing the way the
   track turns — the rally / roadworks turning hint. Corners are found
   from how fast the centreline heading swings; the strongest, well
   spaced ones get a board just before the apex. */
var chevTexCache=null;
function chevronTexture(pointRightInTexture){
  if(!chevTexCache) chevTexCache={};
  var key=pointRightInTexture?'r':'l';
  if(chevTexCache[key]) return chevTexCache[key];
  var c=document.createElement('canvas'); c.width=512; c.height=168;
  var g=c.getContext('2d');
  g.fillStyle='#f7c948'; g.fillRect(0,0,512,168);
  g.strokeStyle='#c1271b'; g.lineWidth=16; g.strokeRect(8,8,496,152);
  g.strokeStyle='#16181d'; g.lineWidth=34; g.lineCap='square'; g.lineJoin='miter';
  for(var k=0;k<3;k++){
    var cx=118+k*138;
    g.beginPath();
    if(pointRightInTexture){ g.moveTo(cx-42,34); g.lineTo(cx+34,84); g.lineTo(cx-42,134); }
    else{ g.moveTo(cx+42,34); g.lineTo(cx-34,84); g.lineTo(cx+42,134); }
    g.stroke();
  }
  var tex=new THREE.CanvasTexture(c);
  tex.encoding=THREE.sRGBEncoding; tex.anisotropy=4;
  chevTexCache[key]=tex;
  return tex;
}
function buildChevronBoards(isStreet){
  var grp=new THREE.Group();
  var perim=0;
  for(var i=0;i<SAMPLES;i++){
    var a=centerPts[i], b=centerPts[(i+1)%SAMPLES];
    perim+=Math.hypot(b.x-a.x,b.z-a.z);
  }
  var spacing=perim/SAMPLES||1.4;
  var W=Math.max(7,Math.round(15/spacing));        /* heading swing over ~30 m */
  var deltas=[];
  for(var j=0;j<SAMPLES;j++){
    var ta=tangents[(j-W+SAMPLES)%SAMPLES], tb=tangents[(j+W)%SAMPLES];
    deltas.push(Math.atan2(ta.z*tb.x-ta.x*tb.z, ta.x*tb.x+ta.z*tb.z));  /* >0 = left turn (heading grows turning left) */
  }
  var cand=[];
  for(var m=0;m<SAMPLES;m++) if(Math.abs(deltas[m])>=0.68) cand.push(m);
  cand.sort(function(x,y){ return Math.abs(deltas[y])-Math.abs(deltas[x]); });
  var picked=[];
  cand.forEach(function(idx){
    if(picked.length>=16) return;
    var dStart=Math.min(Math.abs(idx-START_IDX),SAMPLES-Math.abs(idx-START_IDX));
    if(dStart<16) return;
    for(var q=0;q<picked.length;q++){
      var dd=Math.min(Math.abs(idx-picked[q]),SAMPLES-Math.abs(idx-picked[q]));
      if(dd<42) return;
    }
    picked.push(idx);
  });
  var postMat=new THREE.MeshStandardMaterial({color:0x2c2f36,roughness:.45,metalness:.6});
  var backMat=new THREE.MeshStandardMaterial({color:0x23262d,roughness:.7});
  picked.forEach(function(apex){
    var delta=deltas[apex], leftTurn=delta>0;
    var side=leftTurn?1:-1;   /* board on the outside: right side for a left turn */
    var placeBase=apex-Math.round(17/spacing);       /* ~17 m before the apex */
    var attempts=[];
    [side,-side].forEach(function(sd){
      [0,-6,6,-12,12].forEach(function(sh){
        [ROAD_HALF+2.4,ROAD_HALF+1.7,ROAD_HALF+3.4].forEach(function(off){
          attempts.push({sd:sd,sh:sh,off:off});
        });
      });
    });
    var chosen=null;
    for(var ai=0;ai<attempts.length&&!chosen;ai++){
      var at=attempts[ai];
      var pi=((placeBase+at.sh)%SAMPLES+SAMPLES)%SAMPLES;
      var pc=centerPts[pi], tg=tangents[pi];
      var rx=-tg.z, rz=tg.x;                          /* driver's right */
      var px=pc.x+rx*at.sd*at.off, pz=pc.z+rz*at.sd*at.off;
      if(nearestOnTrack({x:px,z:pz}).dist<ROAD_HALF+1.1) continue;   /* another leg of the track */
      if(isStreet&&streetEnv){
        if(nearStreetRoad({x:px,z:pz})) continue;                     /* on a side street */
        var bad=false, blds=streetEnv.buildings||[];
        for(var bi=0;bi<blds.length;bi++){
          var bb=blds[bi];
          if(Math.abs(bb.cx-px)<32&&Math.abs(bb.cz-pz)<32&&pointInPolyXZ(px,pz,bb.pts)){ bad=true; break; }
        }
        if(bad) continue;                                             /* inside a building */
        var rects=streetEnv.seaRects||[];
        for(var ri=0;ri<rects.length;ri++){
          var r=rects[ri];
          if(px>r.x0&&px<r.x1&&pz>r.z0&&pz<r.z1){ bad=true; break; }
        }
        if(bad) continue;                                             /* standing in the sea */
      }
      chosen={x:px,z:pz,tx:tg.x,tz:tg.z};
    }
    if(!chosen) return;
    var wide=Math.abs(delta)>0.95;
    var bw=wide?5.8:4.8, bh=1.55;
    var board=new THREE.Group();
    [-bw*0.32,bw*0.32].forEach(function(offx){
      var post=new THREE.Mesh(new THREE.CylinderGeometry(0.09,0.09,1.85,8),postMat);
      post.position.set(offx,0.92,-0.09); post.castShadow=true; board.add(post);
    });
    var panel=new THREE.Mesh(new THREE.BoxGeometry(bw,bh,0.1),backMat);
    panel.position.y=1.78; panel.castShadow=true; board.add(panel);
    /* The face looks back at the approaching car and texture +u runs
       toward the driver's right, so chevrons drawn pointing right in
       the texture are seen pointing right, i.e. a right turn. */
    var faceMat=new THREE.MeshStandardMaterial({
      map:chevronTexture(!leftTurn),emissive:0xffffff,
      emissiveMap:chevronTexture(!leftTurn),emissiveIntensity:0.3,roughness:.55});
    boardMats.push(faceMat);
    var face=new THREE.Mesh(new THREE.PlaneGeometry(bw-0.08,bh-0.08),faceMat);
    face.position.set(0,1.78,0.06); board.add(face);
    board.position.set(chosen.x,0,chosen.z);
    board.rotation.y=Math.atan2(-chosen.tx,-chosen.tz);
    grp.add(board);
  });
  return grp;
}
/* ---- map preview: show the area when it loads, then the track on it ----
   Instead of paragraphs of status text while the map downloads, the
   player sees a one-line status, then the real map of their area, then
   the orange circuit drawn over that same map. */
var mapPreviewData=null, streetPreviewTrack=null, streetPreviewStart=null;
function setMapLoading(on){
  var bar=document.getElementById('loadBar');
  if(bar) bar.style.display=on?'block':'none';
}
function parseMapPreview(data,lat0,lon0){
  var proj=projFactory(lat0,lon0);
  var out={roads:[],buildings:[],parks:[],waters:[],trees:[],coasts:[],seaRects:[]};
  function ptsOf(geom){
    return geom.map(function(gp){ var p=proj(gp.lat,gp.lon); return [p.x,p.z]; });
  }
  function near(pts){
    for(var i=0;i<pts.length;i++)
      if(Math.abs(pts[i][0])<1080&&Math.abs(pts[i][1])<1080) return true;
    return false;
  }
  function addWay(tags,geometry){
    if(!tags||!geometry||geometry.length<2) return;
    var pts=ptsOf(geometry);
    if(tags.natural==='coastline'){
      if(pts.some(function(p){ return Math.abs(p[0])<1600&&Math.abs(p[1])<1600; })) out.coasts.push(pts);
      return;
    }
    if(!near(pts)) return;
    if(tags.highway) out.roads.push({pts:pts,
      major:/^(motorway|trunk|primary|secondary|tertiary)/.test(tags.highway)});
    else if(tags.building&&pts.length>2) out.buildings.push(pts);
    else if(tags.leisure&&/park|garden|pitch|playground/.test(tags.leisure)&&pts.length>2) out.parks.push(pts);
    else if((tags.natural==='water'||tags.waterway==='riverbank'||tags.landuse==='reservoir')&&pts.length>2) out.waters.push(pts);
  }
  ((data&&data.elements)||[]).forEach(function(el){
    if(!el.tags) return;
    if(el.type==='way') addWay(el.tags,el.geometry);
    else if(el.type==='relation'&&el.members)
      el.members.forEach(function(m){
        if(m.geometry&&(!m.role||m.role==='outer')) addWay(el.tags,m.geometry);
      });
    else if(el.type==='node'&&el.tags.natural==='tree'){
      var p=proj(el.lat,el.lon);
      if(Math.abs(p.x)<1080&&Math.abs(p.z)<1080) out.trees.push([p.x,p.z]);
    }
  });
  /* sea on the preview too: flood the land from the street nearest
     the player, the coastline is the barrier (see seaRectsFromCoast) */
  var seedX=0, seedZ=0, seedD=1e18;
  out.roads.forEach(function(rd){ rd.pts.forEach(function(p){
    var d=p[0]*p[0]+p[1]*p[1];
    if(d<seedD){ seedD=d; seedX=p[0]; seedZ=p[1]; }
  }); });
  out.seaRects=seaRectsFromCoast(out.coasts,out.waters,-950,950,-950,950,14,seedX,seedZ);
  mapPreviewData=out;
}
function drawMapPreview(showTrack){
  var cv=document.getElementById('mapPreview');
  var cap=document.getElementById('mapCaption');
  if(!cv||!mapPreviewData) return;
  var g=cv.getContext('2d'), W=cv.width, H=cv.height, pad=26;
  var mnx=-820,mxx=820,mnz=-820,mxz=820;
  if(showTrack&&streetPreviewTrack)
    streetPreviewTrack.forEach(function(p){
      mnx=Math.min(mnx,p.x-90); mxx=Math.max(mxx,p.x+90);
      mnz=Math.min(mnz,p.z-90); mxz=Math.max(mxz,p.z+90);
    });
  var s=Math.min((W-pad*2)/(mxx-mnx),(H-pad*2)/(mxz-mnz));
  var cx=(mnx+mxx)/2, cz=(mnz+mxz)/2;
  function X(x){ return W/2+(x-cx)*s; }
  function Y(z){ return H/2+(z-cz)*s; }   /* proj z is -north, so north is up */
  g.fillStyle='#ecead8'; g.fillRect(0,0,W,H);
  g.fillStyle='#8fbfdf';
  (mapPreviewData.seaRects||[]).forEach(function(r){
    g.fillRect(X(r.x0),Y(r.z0),(r.x1-r.x0)*s,(r.z1-r.z0)*s);
  });
  function poly(pts,fill,stroke){
    g.beginPath();
    pts.forEach(function(p,i){ if(i===0) g.moveTo(X(p[0]),Y(p[1])); else g.lineTo(X(p[0]),Y(p[1])); });
    g.closePath();
    if(fill){ g.fillStyle=fill; g.fill(); }
    if(stroke){ g.strokeStyle=stroke; g.lineWidth=1; g.stroke(); }
  }
  mapPreviewData.waters.forEach(function(p){ poly(p,'#7fb2dd'); });
  mapPreviewData.parks.forEach(function(p){ poly(p,'#a9d18e'); });
  mapPreviewData.buildings.forEach(function(p){ poly(p,'#d9c6ae','#b8a284'); });
  g.lineJoin='round'; g.lineCap='round';
  function roadPass(casing){
    mapPreviewData.roads.forEach(function(rd){
      g.beginPath();
      rd.pts.forEach(function(p,i){ if(i===0) g.moveTo(X(p[0]),Y(p[1])); else g.lineTo(X(p[0]),Y(p[1])); });
      g.strokeStyle=casing?'#c9c4b2':(rd.major?'#f7c873':'#ffffff');
      g.lineWidth=Math.max(casing?3.4:2.2,(rd.major?13:8)*s+(casing?2:0));
      g.stroke();
    });
  }
  roadPass(true); roadPass(false);
  g.fillStyle='#4d8a3a';
  mapPreviewData.trees.forEach(function(p){
    g.beginPath(); g.arc(X(p[0]),Y(p[1]),3,0,7); g.fill();
  });
  if(showTrack&&streetPreviewTrack&&streetPreviewTrack.length>2){
    [11,7].forEach(function(wd,wi){
      g.beginPath();
      streetPreviewTrack.forEach(function(p,i){
        if(i===0) g.moveTo(X(p.x),Y(p.z)); else g.lineTo(X(p.x),Y(p.z));
      });
      g.closePath();
      g.strokeStyle=wi===0?'#ffffff':'#ff5a1f';
      g.lineWidth=wd; g.stroke();
    });
    if(streetPreviewStart){
      var sx=X(streetPreviewStart.x), sy=Y(streetPreviewStart.z);
      g.beginPath(); g.arc(sx,sy,10,0,7);
      g.fillStyle='#ffffff'; g.fill();
      g.strokeStyle='#111318'; g.lineWidth=3; g.stroke();
      g.beginPath(); g.arc(sx,sy,3.6,0,7); g.fillStyle='#111318'; g.fill();
    }
  }
  /* you are here */
  g.beginPath(); g.arc(X(0),Y(0),9,0,7);
  g.fillStyle='#1a73e8'; g.fill();
  g.strokeStyle='#ffffff'; g.lineWidth=3.5; g.stroke();
  cv.style.display='block';
  if(cap){
    cap.style.display='block';
    cap.textContent=showTrack
      ? '🟠 your track · ⚪ start/finish · 🔵 you'
      : 'Your area — building your track…';
  }
}
function buildStreetTrack(){
  if(streetBuilding) return;
  if(!navigator.geolocation){ setLocStatus('No location on this browser — try the random track.'); return; }
  streetBuilding=true;
  streetPreviewTrack=null; streetPreviewStart=null;
  var btn=document.getElementById('btnLocate'); btn.textContent='⏳ WORKING…';
  setLocStatus('Finding you…');
  setMapLoading(true);
  navigator.geolocation.getCurrentPosition(function(pos){
    var lat=pos.coords.latitude, lon=pos.coords.longitude;
    fetchWeather(lat,lon);   /* same location, real weather in the race too */
    setLocStatus('Loading your map…');
    /* place name (best effort, kept short) */
    fetch('https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat='+lat+'&lon='+lon)
      .then(function(r){return r.json();})
      .then(function(j){
        if(j&&j.display_name){
          streetPlaceName=j.display_name;
          locNameEl.textContent='📍 '+j.display_name.split(',').slice(0,2).join(',');
        }
      })
      .catch(function(){});
    /* Requests run one at a time, each falling back through backup map
       servers (see overpassFetch). Buildings get their own lighter
       request and, if that still fails, a second try over a smaller
       area — one big combined scenery request used to fail silently on
       busy servers and the city came out with no buildings or trees. */
    var roadQ='[out:json][timeout:30];('+
      'way["highway"]["highway"!~"footway|path|cycleway|steps|track|corridor|elevator|construction|proposed|service|pedestrian|living_street"](around:1600,'+lat+','+lon+');'+
      'way["highway"~"service|pedestrian|living_street"](around:1150,'+lat+','+lon+');'+
      ');out geom 5000;';
    function bldQ(r){
      return '[out:json][timeout:30];('+
        'way["building"](around:'+r+','+lat+','+lon+');'+
        'relation["building"](around:'+r+','+lat+','+lon+');'+
        ');out geom 4000;';
    }
    var greenQ='[out:json][timeout:30];('+
      'node["natural"="tree"](around:900,'+lat+','+lon+');'+
      'way["leisure"~"park|garden|pitch|playground"](around:1050,'+lat+','+lon+');'+
      'relation["leisure"~"park|garden"](around:1050,'+lat+','+lon+');'+
      'way["natural"="water"](around:1150,'+lat+','+lon+');'+
      'relation["natural"="water"](around:1150,'+lat+','+lon+');'+
      'way["waterway"="riverbank"](around:1150,'+lat+','+lon+');'+
      'way["landuse"="reservoir"](around:1150,'+lat+','+lon+');'+
      'way["natural"="coastline"](around:2400,'+lat+','+lon+');'+
      'node["name"]["amenity"](around:650,'+lat+','+lon+');'+
      'node["name"]["shop"](around:650,'+lat+','+lon+');'+
      'node["name"]["tourism"](around:650,'+lat+','+lon+');'+
      'way["name"]["amenity"](around:650,'+lat+','+lon+');'+
      ');out geom 3000;';
    streetSceneFailed=false;
    function retryNote(){
      setLocStatus('Map server busy — retrying…');
    }
    var parts=[];
    overpassFetch(roadQ,{label:'streets',onRetry:retryNote})
      .then(function(roadsData){
        parts.push(roadsData);
        return overpassFetch(bldQ(950),{label:'buildings',
            prefer:lastOverpassEndpoint,onRetry:retryNote})
          .catch(function(){
            return overpassFetch(bldQ(650),{label:'buildings',
              maxAttempts:3,onRetry:retryNote});
          })
          .catch(function(){ streetSceneFailed=true; return {elements:[]}; });
      })
      .then(function(bldData){
        parts.push(bldData);
        if(bldData&&bldData.elements&&!bldData.elements.length)
          streetSceneFailed=true;
        return overpassFetch(greenQ,{label:'parks',maxAttempts:3,
            prefer:lastOverpassEndpoint,onRetry:retryNote})
          .catch(function(){ return {elements:[]}; });
      })
      .then(function(greenData){
        parts.push(greenData);
        var els=[];
        parts.forEach(function(p){ els=els.concat((p&&p.elements)||[]); });
        var data={elements:els};
        /* show the map of the area first, then build (and draw) the track */
        parseMapPreview(data,lat,lon);
        drawMapPreview(false);
        setLocStatus('Building your track…');
        setTimeout(function(){ finishStreetBuild(data,lat,lon,btn); },90);
      })
      .catch(function(){
        streetBuilding=false; setMapLoading(false);
        btn.textContent='📍 TRY AGAIN';
        setLocStatus('Map server busy — try again in a minute.');
      });
  },function(err){
    streetBuilding=false; setMapLoading(false);
    btn.textContent='📍 BUILD MY TRACK';
    setLocStatus(err.code===1
      ? 'Location denied — allow it, then try again.'
      : 'Couldn’t find you — try again outdoors.');
  },{enableHighAccuracy:true,timeout:15000,maximumAge:60000});
}
function finishStreetBuild(data,lat0,lon0,btn){
  try{
    var proj=projFactory(lat0,lon0);
    var els=(data&&data.elements)||[];
    var roadWays=[], bldWays=[], treeNodes=[], parkWays=[], waterWays=[], coastWays=[], poiEls=[];
    function addWay(tags,geometry){
      if(!tags||!geometry||geometry.length<2) return;
      var el={tags:tags,geometry:geometry};
      if(tags.highway) roadWays.push(el);
      if(tags.building&&geometry.length>2) bldWays.push(el);
      if(tags.leisure&&/park|garden|pitch|playground/.test(tags.leisure)&&geometry.length>2) parkWays.push(el);
      if((tags.natural==='water'||tags.waterway==='riverbank'||tags.landuse==='reservoir')&&geometry.length>2) waterWays.push(el);
      if(tags.natural==='coastline') coastWays.push(el);
      if(tags.name&&(tags.amenity||tags.shop||tags.tourism)) poiEls.push(el);
    }
    els.forEach(function(el){
      if(!el.tags) return;
      if(el.type==='way') addWay(el.tags,el.geometry);
      else if(el.type==='relation'&&el.members){
        /* multipolygon buildings/parks/water: each outer ring is a footprint */
        el.members.forEach(function(m){
          if(m.geometry&&(!m.role||m.role==='outer')) addWay(el.tags,m.geometry);
        });
      }
      else if(el.type==='node'){
        if(el.tags.natural==='tree') treeNodes.push(el);
        else if(el.tags.name&&(el.tags.amenity||el.tags.shop||el.tags.tourism)) poiEls.push(el);
      }
    });
    if(!roadWays.length) throw new Error('no roads found nearby');
    /* --- route a proper closed loop over real streets (see findStreetLoop).
       Service alleys and pedestrian streets are drawn but not raced on,
       unless nothing else connects. --- */
    var nodes={};
    function key(lat,lon){ return lat.toFixed(5)+','+lon.toFixed(5); }
    function getNode(lat,lon){ var k=key(lat,lon); if(!nodes[k]){ var pr=proj(lat,lon); nodes[k]={k:k,x:pr.x,z:pr.z,nb:{}}; } return nodes[k]; }
    var CLASS_COST={motorway:1.7,trunk:1.5,motorway_link:1.6,trunk_link:1.5,
      primary:1.02,primary_link:1.15,secondary:0.96,secondary_link:1.1,
      tertiary:1.0,tertiary_link:1.1,residential:1.06,unclassified:1.12,
      living_street:1.35,service:1.5,pedestrian:1.6};
    function buildGraph(includeMinor){
      nodes={};
      roadWays.forEach(function(w){
        var cls=w.tags.highway;
        if(!includeMinor&&(cls==='service'||cls==='pedestrian'||cls==='living_street')) return;
        var f=CLASS_COST[cls]||1.1, prev=null;
        w.geometry.forEach(function(gp){
          var n=getNode(gp.lat,gp.lon);
          if(prev&&prev!==n){
            if(!n.nb[prev.k]||f<n.nb[prev.k].f) n.nb[prev.k]={n:prev,f:f};
            if(!prev.nb[n.k]||f<prev.nb[n.k].f) prev.nb[n.k]={n:n,f:f};
          }
          prev=n;
        });
      });
      return Object.keys(nodes).length;
    }
    buildGraph(false);
    var loop=findStreetLoop(nodes);
    if(!loop||loop.synthetic||loop.metrics.areaRatio<0.02||loop.metrics.aspect<0.26){
      /* minor streets might connect a ring the main roads don't */
      var majorNodes=nodes, majorLoop=loop;
      buildGraph(true);
      var minorLoop=findStreetLoop(nodes);
      if(minorLoop&&(!majorLoop||minorLoop.score>majorLoop.score)) loop=minorLoop;
      else { loop=majorLoop; nodes=majorNodes; }
    }
    if(!loop) throw new Error('could not find a closed loop of streets in the bigger map area ('+roadWays.length+' streets fetched) — try again a little further from the water / dead ends');
    var rawPts=loop.pts.map(function(n){ return {x:n.x,z:n.z}; });
    var perimeter=loop.metrics.perimeter;
    /* Simplify gently — keep the real corners (a 90° street corner must stay
       a corner, not be smoothed into a sweep through the buildings). */
    /* spacing scales with loop size, so a small block loop keeps enough
       corners to race instead of simplifying down to a triangle */
    var keepDist=clamp(perimeter/95,7,22), cornerDist=clamp(perimeter/170,5,10);
    var simp=[rawPts[0]], lastKept=rawPts[0];
    for(var si=1;si<rawPts.length;si++){
      var p0=rawPts[si-1], p1=rawPts[si], p2=rawPts[(si+1)%rawPts.length];
      var dKept=Math.hypot(p1.x-lastKept.x,p1.z-lastKept.z);
      var v1x=p1.x-p0.x, v1z=p1.z-p0.z, v2x=p2.x-p1.x, v2z=p2.z-p1.z;
      var cosT=(v1x*v2x+v1z*v2z)/((Math.hypot(v1x,v1z)||1)*(Math.hypot(v2x,v2z)||1));
      if(dKept>=keepDist||(dKept>=cornerDist&&cosT<0.65)){ simp.push(p1); lastKept=p1; }
    }
    if(simp.length<12&&rawPts.length>=12){
      var stride0=rawPts.length/14; simp=[];
      for(var oi0=0;oi0<14;oi0++) simp.push(rawPts[Math.floor(oi0*stride0)]);
    }
    if(simp.length>92){
      var stride=simp.length/92, out=[];
      for(var oi=0;oi<92;oi++) out.push(simp[Math.floor(oi*stride)]);
      simp=out;
    }
    if(simp.length<10) throw new Error('the street loop found was too small to race');
    /* transform: centre + squeeze the bigger real layout into the game
       world (~360 units across). Deliberately not to scale: roads and
       buildings are drawn chunkier than the squeeze so the place still
       reads as itself. */
    var mnx=1e18,mxx=-1e18,mnz=1e18,mxz=-1e18;
    simp.forEach(function(p){ mnx=Math.min(mnx,p.x); mxx=Math.max(mxx,p.x); mnz=Math.min(mnz,p.z); mxz=Math.max(mxz,p.z); });
    var ccx=(mnx+mxx)/2, ccz=(mnz+mxz)/2;
    /* cap the blow-up for a small block loop, or its buildings would be
       drawn enormous against the fixed road width and mostly dropped */
    var sc=Math.min(0.9,360/Math.max(mxx-mnx, mxz-mnz, 40));
    function toWorld(px,pz){ return {x:(px-ccx)*sc, z:(pz-ccz)*sc}; }
    var worldPts=simp.map(function(p){ var w=toWorld(p.x,p.z); return [Math.round(w.x*10)/10, Math.round(w.z*10)/10]; });
    /* guard points either side of sharp corners + subdivision of long
       straights, so the spline hugs the real streets instead of cutting
       across the block (and through the buildings on it) */
    streetCTRL=[];
    for(var wi=0;wi<worldPts.length;wi++){
      var A=worldPts[wi], B=worldPts[(wi+1)%worldPts.length], P=worldPts[(wi+worldPts.length-1)%worldPts.length];
      streetCTRL.push(A);
      var inX=A[0]-P[0], inZ=A[1]-P[1], outX=B[0]-A[0], outZ=B[1]-A[1];
      var inL=Math.hypot(inX,inZ)||1, outL=Math.hypot(outX,outZ)||1;
      var cosC=(inX*outX+inZ*outZ)/(inL*outL);
      var segLen=outL, cursor=0;
      if(cosC<0.55&&segLen>10){
        var guard=Math.min(8,segLen*0.34);
        streetCTRL.push([A[0]+outX/outL*guard, A[1]+outZ/outL*guard]);
        cursor=guard;
      }
      while(segLen-cursor>34){
        cursor+=27;
        streetCTRL.push([A[0]+outX/outL*cursor, A[1]+outZ/outL*cursor]);
      }
    }
    CTRL=streetCTRL.map(function(p){return p.slice();});
    computeSamples();
    /* circuit segments for building-clearance checks: the actual curved
       road the player drives on (centreline samples), not the straight
       lines between control points — the curve bulges away from those
       lines by up to ~1 unit, enough to put a wall back on the kerb */
    var trackSegs=[];
    for(var ti=0;ti<SAMPLES;ti++){
      var cpA=centerPts[ti], cpB=centerPts[(ti+1)%SAMPLES];
      trackSegs.push([[cpA.x,cpA.z],[cpB.x,cpB.z]]);
    }
    /* --- the real surroundings from the same map --- */
    ROAD_HALF=6.0;
    function worldPt(gp){ var pr=proj(gp.lat,gp.lon); return toWorld(pr.x,pr.z); }
    function cleanPoly(geom,maxPts){
      var pts=[];
      geom.forEach(function(gp){
        var w=worldPt(gp);
        if(!pts.length||Math.hypot(w.x-pts[pts.length-1][0],w.z-pts[pts.length-1][1])>0.7) pts.push([w.x,w.z]);
      });
      if(pts.length>1&&Math.hypot(pts[0][0]-pts[pts.length-1][0],pts[0][1]-pts[pts.length-1][1])<1.2) pts.pop();
      if(pts.length>maxPts){
        var out=[], stride=pts.length/maxPts;
        for(var i=0;i<maxPts;i++) out.push(pts[Math.floor(i*stride)]);
        pts=out;
      }
      return pts;
    }
    function polyArea(pts){
      var a=0;
      for(var i=0;i<pts.length;i++){ var p=pts[i], q=pts[(i+1)%pts.length]; a+=p[0]*q[1]-q[0]*p[1]; }
      return Math.abs(a/2);
    }
    function hashOf(x,z){ var h=Math.sin(x*12.9898+z*78.233)*43758.5453; return h-Math.floor(h); }
    function mapName(tags){
      var n=(tags&&((tags['name:en']||tags.name)||'')).trim();
      return n.length>=2?n:'';
    }
    function parseColour(v){
      if(!v) return null;
      var m=/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(v).trim());
      if(!m) return null;
      var hex=m[1];
      if(hex.length===3) hex=hex[0]+hex[0]+hex[1]+hex[1]+hex[2]+hex[2];
      return [parseInt(hex.slice(0,2),16)/255,parseInt(hex.slice(2,4),16)/255,parseInt(hex.slice(4,6),16)/255];
    }

    /* every street, at a width from its class / lane count */
    var ROAD_W={motorway:15,trunk:13,primary:11.5,secondary:10,tertiary:8.5,residential:7.5,
      unclassified:7,living_street:6,service:5,pedestrian:6.5,motorway_link:8,trunk_link:8,
      primary_link:7.5,secondary_link:7,tertiary_link:6.5};
    var roads=[];
    roadWays.forEach(function(w){
      var cls=w.tags.highway;
      var lanes=parseInt(w.tags.lanes,10);
      var realW=lanes?Math.max(lanes*3.2,5):(ROAD_W[cls]||7);
      var worldW=clamp(realW*sc*1.12,cls==='service'?3.2:4.2,10); /* chunkier than scale, but not so fat that parallel streets merge */
      var major=/^(motorway|trunk|primary|secondary|tertiary)/.test(cls);
      var run=[];
      function flush(){
        if(run.length>1) roads.push({pts:run,w:worldW,major:major,name:mapName(w.tags),cls:cls});
        run=[];
      }
      w.geometry.forEach(function(gp){
        var p=worldPt(gp);
        if(Math.abs(p.x)>400||Math.abs(p.z)>400){ flush(); return; }
        if(run.length&&Math.hypot(p.x-run[run.length-1][0],p.z-run[run.length-1][1])<0.9) return;
        run.push([p.x,p.z]);
      });
      flush();
    });
    roads.forEach(function(rd){
      rd.dist=1e9;
      rd.pts.forEach(function(p){
        var d=nearestOnTrack({x:p[0],z:p[1]}).dist;
        if(d<rd.dist) rd.dist=d;
      });
    });
    roads=roads.filter(function(rd){ return rd.dist<235; })
      .sort(function(a,b){ return (b.major-a.major)||(a.dist-b.dist); })
      .slice(0,1100);

    /* every road segment (circuit + side streets) in a grid, so each
       building can be cut back from the roads actually near it (see
       clipFootprint). The circuit corridor reaches to the pavement edge;
       side-street corridors reach just past their asphalt edge. */
    var roadSegGrid={};
    function gridAddSeg(a,b,target,hard){
      var seg={a:a,b:b,target:target,hard:!!hard};
      var steps=Math.max(1,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/12));
      for(var st=0;st<=steps;st++){
        var key=Math.floor((a[0]+(b[0]-a[0])*st/steps)/24)+','+Math.floor((a[1]+(b[1]-a[1])*st/steps)/24);
        if(!roadSegGrid[key]) roadSegGrid[key]=[];
        if(roadSegGrid[key].indexOf(seg)<0) roadSegGrid[key].push(seg);
      }
    }
    trackSegs.forEach(function(ts){ gridAddSeg(ts[0],ts[1],ROAD_HALF+1.7,true); });
    roads.forEach(function(rd){
      for(var ri=0;ri<rd.pts.length-1;ri++)
        gridAddSeg(rd.pts[ri],rd.pts[ri+1],rd.w/2+0.55,false);
    });
    var segStamp=0;
    function segsNear(pts){
      segStamp++;
      var mnx2=1e18,mxx2=-1e18,mnz2=1e18,mxz2=-1e18;
      pts.forEach(function(p){
        mnx2=Math.min(mnx2,p[0]); mxx2=Math.max(mxx2,p[0]);
        mnz2=Math.min(mnz2,p[1]); mxz2=Math.max(mxz2,p[1]);
      });
      var out=[];
      for(var gx=Math.floor((mnx2-16)/24);gx<=Math.floor((mxx2+16)/24);gx++)
        for(var gz=Math.floor((mnz2-16)/24);gz<=Math.floor((mxz2+16)/24);gz++){
          var cell=roadSegGrid[gx+','+gz];
          if(!cell) continue;
          for(var ci=0;ci<cell.length;ci++){
            if(cell[ci]._stamp===segStamp) continue;
            cell[ci]._stamp=segStamp;
            out.push(cell[ci]);
          }
        }
      return out;
    }

    /* real junctions (graph nodes where 3+ streets meet) */
    var junctions=[];
    Object.keys(nodes).forEach(function(k){
      var n=nodes[k];
      if(Object.keys(n.nb).length<3) return;
      var w=toWorld(n.x,n.z);
      if(Math.abs(w.x)>360||Math.abs(w.z)>360) return;
      var near=nearestOnTrack(w), tp=centerPts[near.index];
      junctions.push({x:w.x,z:w.z,r:5.4,dist:near.dist,tx:tp.x,tz:tp.z});
    });
    junctions.sort(function(a,b){ return a.dist-b.dist; });
    junctions=junctions.slice(0,300);

    /* buildings: footprint, height and type from the map */
    var buildings=[], labels=[], seenBld={}, buildingsCleared=0, buildingsDropped=0;
    bldWays.forEach(function(w){
      var pts=cleanPoly(w.geometry,56);
      if(pts.length<3) return;
      var area=polyArea(pts);
      if(area<5.5) return;                      /* sheds / kiosks (squeezed scale) */
      var cx=0,cz=0,radius=0,rot=0,longest=0;
      pts.forEach(function(p){ cx+=p[0]; cz+=p[1]; });
      cx/=pts.length; cz/=pts.length;
      for(var i=0;i<pts.length;i++){
        var p=pts[i], q=pts[(i+1)%pts.length];
        radius=Math.max(radius,Math.hypot(p[0]-cx,p[1]-cz));
        var el=Math.hypot(q[0]-p[0],q[1]-p[1]);
        if(el>longest){ longest=el; rot=Math.atan2(q[1]-p[1],q[0]-p[0]); }
      }
      var dedupeKey=Math.round(cx)+','+Math.round(cz)+','+Math.round(area);
      if(seenBld[dedupeKey]) return;
      seenBld[dedupeKey]=true;
      var ctrDist=nearestOnTrack({x:cx,z:cz}).dist;
      if(ctrDist>255) return;
      /* Cut the footprint back out of every road corridor near it —
         every building, however big. (The old code skipped footprints
         with radius >= 42, and those huge podiums were exactly the
         walls photographed standing across the road.) What is left may
         be several pieces; each becomes a building in its own right. */
      var pieces=clipFootprint(pts,segsNear(pts));
      if(!pieces.length){ buildingsDropped++; return; }
      if(pieces.length>1||pieces[0]!==pts) buildingsCleared++;
      var tags=w.tags, type=tags.building||'yes', hash=hashOf(cx,cz);
      var hReal=parseFloat(tags.height);
      if(!hReal||!isFinite(hReal)){
        var lv=parseInt(tags['building:levels'],10);
        if(lv) hReal=lv*3.2;
        else if(/house|detached|terrace|bungalow|villa/.test(type)) hReal=6.5+hash*3.5;
        else if(/apartments|residential|dormitory/.test(type)) hReal=20+hash*22;
        else if(/office|commercial|hotel/.test(type)) hReal=24+hash*30;
        else if(/retail|supermarket|mall/.test(type)) hReal=8+hash*5;
        else if(/school|hospital|university|public|civic|government/.test(type)) hReal=13+hash*8;
        else if(/industrial|warehouse|factory/.test(type)) hReal=9+hash*5;
        else if(/church|temple|mosque|chapel|cathedral/.test(type)) hReal=12+hash*6;
        else hReal=11+hash*15;
      }
      /* heights are exaggerated against the squeeze (not to scale), so
         the skyline still reads without turning into needles */
      var h=clamp(hReal*clamp(sc*1.85,0.6,1.05),5.5,60);
      var kind;
      if(/office|commercial|retail|hotel/.test(type)||hReal>40) kind=3;
      else if(/house|detached|terrace|bungalow|villa/.test(type)) kind=[0,2,4][Math.floor(hash*3)%3];
      else if(/industrial|warehouse|factory/.test(type)) kind=1;
      else if(/school|hospital|university|public|civic/.test(type)) kind=hash<0.5?5:1;
      else if(/apartments|residential/.test(type)) kind=[0,1,4,5][Math.floor(hash*4)%4];
      else kind=Math.floor(hash*6)%6;
      var colour=parseColour(tags['building:colour']||tags['building:color']);
      var tint=colour
        ? [0.42+colour[0]*0.62,0.42+colour[1]*0.62,0.42+colour[2]*0.62]
        : [[1,1,1],[0.92,0.94,0.98],[1,0.96,0.90],[0.90,0.93,0.90],[0.97,0.92,0.95]][Math.floor(hash*5)%5];
      var roofColour=parseColour(tags['roof:colour']||tags['roof:color']);
      var roofCol=roofColour||(/house|detached|terrace|villa/.test(type)
        ? [0.48,0.27,0.20]
        : [[0.34,0.32,0.31],[0.40,0.38,0.36],[0.30,0.33,0.36],[0.44,0.36,0.30]][Math.floor(hash*4)%4]);
      var shop=/retail|commercial|office|hotel|supermarket|mall/.test(type)||ctrDist<34;
      var largestPiece=null;
      pieces.forEach(function(piece){
        var pcx=0,pcz=0;
        piece.forEach(function(pp){ pcx+=pp[0]; pcz+=pp[1]; });
        pcx/=piece.length; pcz/=piece.length;
        var entry={pts:piece,cx:pcx,cz:pcz,area:polyArea(piece),rot:rot,h:h,kind:kind,
          tint:tint,roofCol:roofCol,shop:shop,
          dist:nearestOnTrack({x:pcx,z:pcz}).dist};
        buildings.push(entry);
        if(!largestPiece||entry.area>largestPiece.area) largestPiece=entry;
      });
      var bname=mapName(tags);
      if(bname&&bname.length<=30&&largestPiece&&largestPiece.area>34)
        labels.push({text:bname,x:largestPiece.cx,z:largestPiece.cz,y:h+2.8,dist:largestPiece.dist});
    });
    buildings.sort(function(a,b){ return a.dist-b.dist; });
    buildings=buildings.slice(0,520);

    /* named places (schools, shops, stations…) as labels */
    poiEls.forEach(function(el){
      var name=mapName(el.tags);
      if(!name||name.length>30) return;
      var p;
      if(el.geometry&&el.geometry.length){
        var sx=0,sz=0;
        el.geometry.forEach(function(gp){ var w=worldPt(gp); sx+=w.x; sz+=w.z; });
        p={x:sx/el.geometry.length,z:sz/el.geometry.length};
      } else if(el.lat!=null){
        var pr=proj(el.lat,el.lon); p=toWorld(pr.x,pr.z);
      } else return;
      if(Math.abs(p.x)>330||Math.abs(p.z)>330) return;
      labels.push({text:name,x:p.x,z:p.z,y:11.5,dist:nearestOnTrack(p).dist});
    });
    labels=labels.filter(function(l){ return l.dist<125; })
      .sort(function(a,b){ return a.dist-b.dist; });
    var seenLabel={}, keptLabels=[];
    labels.forEach(function(l){
      var k=l.text.toLowerCase();
      if(seenLabel[k]||keptLabels.length>=8) return;
      for(var i=0;i<keptLabels.length;i++)
        if(Math.hypot(keptLabels[i].x-l.x,keptLabels[i].z-l.z)<23) return;
      seenLabel[k]=true; keptLabels.push(l);
    });
    labels=keptLabels;

    /* street-name signs where named streets meet the circuit */
    var bestSignByName={};
    roads.forEach(function(rd){
      if(!rd.name||rd.name.length>34||rd.cls==='service') return;
      for(var i=0;i<rd.pts.length;i++){
        var p=rd.pts[i], near=nearestOnTrack({x:p[0],z:p[1]});
        var cur=bestSignByName[rd.name];
        if(!cur||near.dist<cur.dist){
          var q=rd.pts[Math.min(i+1,rd.pts.length-1)], o=rd.pts[Math.max(i-1,0)];
          var tp=centerPts[near.index];
          bestSignByName[rd.name]={name:rd.name,x:p[0],z:p[1],tx:tp.x,tz:tp.z,
            dist:near.dist,w:rd.w,dx:q[0]-o[0],dz:q[1]-o[1]};
        }
      }
    });
    var signs=Object.keys(bestSignByName).map(function(k){ return bestSignByName[k]; })
      .sort(function(a,b){ return a.dist-b.dist; });
    var keptSigns=[];
    signs.forEach(function(sg){
      if(keptSigns.length>=8) return;
      if(sg.dist>24&&keptSigns.length>=4) return;
      if(sg.dist>50) return;
      var L=Math.hypot(sg.dx,sg.dz)||1;
      var px=-sg.dz/L, pz=sg.dx/L;
      if(px*(sg.x-sg.tx)+pz*(sg.z-sg.tz)<0){ px=-px; pz=-pz; }
      var off=sg.w/2+2.2;
      var sx=sg.x+px*off, sz=sg.z+pz*off;
      if(nearestOnTrack({x:sx,z:sz}).dist<ROAD_HALF+1.2){ sx+=px*2.4; sz+=pz*2.4; }
      for(var i=0;i<keptSigns.length;i++)
        if(Math.hypot(keptSigns[i].x-sx,keptSigns[i].z-sz)<21) return;
      keptSigns.push({name:sg.name,x:sx,z:sz,tx:sg.tx,tz:sg.tz});
    });
    signs=keptSigns;

    var trees=treeNodes.map(function(n){ var pr=proj(n.lat,n.lon); return toWorld(pr.x,pr.z); })
      .filter(function(p){ return Math.abs(p.x)<330&&Math.abs(p.z)<330; }).slice(0,240);
    function realPolys(ways){
      return ways.map(function(w){ return {pts:cleanPoly(w.geometry,90)}; })
        .filter(function(poly){
          return poly.pts.length>2&&polyArea(poly.pts)>45&&
            poly.pts.some(function(p){ return Math.abs(p[0])<370&&Math.abs(p[1])<370; });
        })
        .sort(function(a,b){ return polyArea(b.pts)-polyArea(a.pts); })
        .slice(0,36);
    }
    var waters=realPolys(waterWays);
    /* the coastline in world units, and the sea it bounds: flood the
       land from the start line (known land), the rest is water */
    var coasts=coastWays.map(function(w){
      var pts=[];
      w.geometry.forEach(function(gp){
        var wp=worldPt(gp);
        if(!pts.length||Math.hypot(wp.x-pts[pts.length-1][0],wp.z-pts[pts.length-1][1])>0.8)
          pts.push([wp.x,wp.z]);
      });
      return pts;
    }).filter(function(pts){ return pts.length>1; });
    var seaRects=seaRectsFromCoast(coasts,waters,-560,560,-560,560,2.2,
      centerPts[START_IDX].x,centerPts[START_IDX].z);
    streetEnv={buildings:buildings,trees:trees,parks:realPolys(parkWays),
      waters:waters,seaRects:seaRects,coasts:coasts,
      roads:roads,junctions:junctions,signs:signs,labels:labels};
    streetReady=true; streetBuilding=false;
    buildWorld(); placeAtStart();
    btn.textContent='↻ REBUILD MY TRACK';
    setMapLoading(false);
    /* now show the track on the map of the area */
    streetPreviewTrack=rawPts;
    streetPreviewStart={
      x:centerPts[START_IDX].x/sc+ccx,
      z:centerPts[START_IDX].z/sc+ccz
    };
    drawMapPreview(true);
    if(streetSceneFailed||!buildings.length)
      setLocStatus('Done — but buildings didn’t load. Tap Rebuild, or press START RACE 🏁');
    else if(loop.synthetic)
      setLocStatus('Done! One connector road added. Press START RACE 🏁');
    else
      setLocStatus('Done! Press START RACE 🏁');
    showMsg('YOUR STREETS','Track built — press Start',2200);
  }catch(err){
    streetBuilding=false; setMapLoading(false);
    btn.textContent='📍 TRY AGAIN';
    setLocStatus(/closed loop/.test(err.message)
      ? 'No loop of streets found there — try again.'
      : 'That area didn’t work — try again.');
  }
}
wire('btnLocate','click',function(){ initAudio(); buildStreetTrack(); });

/* ================= race state ================= */
var TOTAL_LAPS=3;
var state='menu'; /* menu | count | race | paused | done */
var carState={};
var lap=1, lapStart=0, raceStart=0, lastLapT=null, bestLapT=null, score=0, driftChain=0;
var lastIdx=0, progressCount=0, wrongWayT=0;
var raceClock=0;
function placeAtStart(){
  var p=centerPts[START_IDX], t=tangents[START_IDX];
  carState.pos=new THREE.Vector3(p.x,0,p.z);
  carState.heading=Math.atan2(t.x,t.z);
  carState.velAngle=carState.heading;
  carState.speed=0; carState.steerVis=0; carState.slip=0; carState.drifting=false;
  lastIdx=START_IDX; progressCount=0; wrongWayT=0;
  car.position.copy(carState.pos);
  car.rotation.set(0,carState.heading,0);
  snapCamera();
}
function resetCarToTrack(){
  if(state!=='race'&&state!=='count') return;
  var n=nearestOnTrack(carState.pos);
  var p=centerPts[n.index], t=tangents[n.index];
  carState.pos.set(p.x,0,p.z);
  carState.heading=Math.atan2(t.x,t.z);
  carState.velAngle=carState.heading;
  carState.speed=Math.min(carState.speed,6);
  var jump=n.index-lastIdx;
  if(jump>SAMPLES/2) jump-=SAMPLES;
  if(jump<-SAMPLES/2) jump+=SAMPLES;
  progressCount+=jump;
  lastIdx=n.index;
}
function snapCamera(){
  var back=new THREE.Vector3(Math.sin(carState.heading),0,Math.cos(carState.heading));
  camera.position.copy(carState.pos).addScaledVector(back,-9.5).add(new THREE.Vector3(0,3.8,0));
  camera.lookAt(carState.pos.x,1.2,carState.pos.z);
  if(typeof camPos!=='undefined'&&camPos) camPos.copy(camera.position);
}
placeAtStart();

var bigMsg=elOr('bigMsg'), subMsg=elOr('subMsg');
var msgTimer=null;
function showMsg(big,sub,hold){
  bigMsg.textContent=big||''; subMsg.textContent=sub||'';
  if(msgTimer) clearTimeout(msgTimer);
  if(hold!==Infinity){ msgTimer=setTimeout(function(){ bigMsg.textContent=''; subMsg.textContent=''; },hold||1600); }
}
var countT=0;
function startRace(){
  initAudio();
  if(trackMode==='street'&&!streetReady){
    locPanelEl.style.display='block';
    setLocStatus('Building your track first…');
    buildStreetTrack();
    return;
  }
  if(steerMode==='tilt'&&!tilt.gotData) enableTilt();
  else if(steerMode==='tilt') resetTiltNeutral(); /* centre = how the phone is held as the race starts */
  if(weather.lat!=null&&!weather.preview&&Date.now()-weather.at>10*60000)
    fetchWeather(weather.lat,weather.lon);
  updateDayNight();
  document.getElementById('startOverlay').style.display='none';
  document.getElementById('finishOverlay').style.display='none';
  document.getElementById('pauseOverlay').style.display='none';
  document.getElementById('btnPause').textContent='⏸ PAUSE';
  document.getElementById('hud').style.display='block';
  lap=1; lastLapT=null; bestLapT=null; score=0; driftChain=0; raceClock=0;
  placeAtStart();
  state='count'; countT=3.999;
  if(trackMode==='street') showMsg('', streetPlaceName?('Racing near '+streetPlaceName.split(',').slice(0,2).join(',')):'Racing your streets',2600);
  document.getElementById('driftScore').textContent='SCORE 0';
  updateLapPips();
}
function updateLapPips(){
  var pips=document.getElementById('lapPips').children;
  for(var i=0;i<pips.length;i++){
    pips[i].className= i<lap-1?'done':(i===lap-1?'now':'');
  }
}
wire('btnStart','click',startRace);
wire('btnAgain','click',startRace);
wire('btnResetCar','click',function(){ resetCarToTrack(); });
var pausedFrom=null;
function setPaused(on){
  var btn=document.getElementById('btnPause');
  if(on&&(state==='race'||state==='count')){
    pausedFrom=state; state='paused';
    document.getElementById('pauseOverlay').style.display='flex';
    btn.textContent='▶ RESUME';
    if(engGain) engGain.gain.value=0;
    if(skidGain) skidGain.gain.value=0;
  } else if(!on&&state==='paused'){
    state=pausedFrom||'race'; pausedFrom=null;
    document.getElementById('pauseOverlay').style.display='none';
    btn.textContent='⏸ PAUSE';
  }
}
function goToMenu(){
  state='menu'; pausedFrom=null;
  document.getElementById('pauseOverlay').style.display='none';
  document.getElementById('finishOverlay').style.display='none';
  document.getElementById('hud').style.display='none';
  document.getElementById('startOverlay').style.display='flex';
  document.getElementById('btnPause').textContent='⏸ PAUSE';
  showMsg('','',1);
  if(engGain) engGain.gain.value=0;
  if(skidGain) skidGain.gain.value=0;
  placeAtStart();
  updateDayNight();
}
wire('btnPause','click',function(){
  setPaused(state!=='paused');
});
wire('btnResume','click',function(){ setPaused(false); });
wire('btnRestart','click',function(){ startRace(); });
wire('btnMenu','click',function(){ goToMenu(); });
wire('btnFinishMenu','click',function(){ goToMenu(); });
function finishRace(){
  state='done';
  document.getElementById('finTotal').textContent=fmt(raceClock);
  document.getElementById('finBest').textContent=fmt(bestLapT);
  document.getElementById('finScore').textContent=Math.round(score).toLocaleString();
  document.getElementById('finishLine').textContent=
    score>2500?'Flat-out and sideways — the crowd loved it.':(score>900?'Clean, quick stage. The mechanics approve.':'You brought it home in one piece. Mostly.');
  document.getElementById('finishOverlay').style.display='flex';
  if(engGain) engGain.gain.value=0;
  if(skidGain) skidGain.gain.value=0;
}

/* ================= minimap ================= */
var mmEl=document.getElementById('minimap');
var mm=mmEl?mmEl.getContext('2d'):null;
var mmBounds={minX:1e9,maxX:-1e9,minZ:1e9,maxZ:-1e9};
function updateMinimapBounds(){
  mmBounds={minX:1e9,maxX:-1e9,minZ:1e9,maxZ:-1e9};
  centerPts.forEach(function(p){ mmBounds.minX=Math.min(mmBounds.minX,p.x); mmBounds.maxX=Math.max(mmBounds.maxX,p.x); mmBounds.minZ=Math.min(mmBounds.minZ,p.z); mmBounds.maxZ=Math.max(mmBounds.maxZ,p.z); });
  if(trackMode==='street'&&streetReady){   /* room for the surrounding streets */
    mmBounds.minX-=42; mmBounds.maxX+=42; mmBounds.minZ-=42; mmBounds.maxZ+=42;
  }
}
updateMinimapBounds();
function drawMinimap(){
  if(!mm) return;
  var W=236,H=236,pad=18;
  var sx=(W-pad*2)/(mmBounds.maxX-mmBounds.minX), sz=(H-pad*2)/(mmBounds.maxZ-mmBounds.minZ), s=Math.min(sx,sz);
  function X(x){ return pad+(x-mmBounds.minX)*s; }
  function Y(z){ return pad+(z-mmBounds.minZ)*s; }
  mm.clearRect(0,0,W,H);
  var isStreetMM=(trackMode==='street'&&streetReady&&streetEnv);
  if(isStreetMM){
    /* the real neighbourhood under the circuit: water, parks, buildings, streets */
    function mmPoly(poly,fill){
      mm.beginPath();
      poly.pts.forEach(function(p,i){ if(i===0) mm.moveTo(X(p[0]),Y(p[1])); else mm.lineTo(X(p[0]),Y(p[1])); });
      mm.closePath(); mm.fillStyle=fill; mm.fill();
    }
    mm.fillStyle='rgba(47,111,158,.85)';
    (streetEnv.seaRects||[]).forEach(function(r){
      mm.fillRect(X(r.x0),Y(r.z0),(r.x1-r.x0)*s,(r.z1-r.z0)*s);
    });
    (streetEnv.waters||[]).forEach(function(w){ mmPoly(w,'rgba(63,127,174,.75)'); });
    (streetEnv.parks||[]).forEach(function(pk){ mmPoly(pk,'rgba(78,122,50,.8)'); });
    (streetEnv.buildings||[]).forEach(function(b){ mmPoly(b,'rgba(216,207,192,.55)'); });
    mm.lineJoin='round'; mm.lineCap='round';
    (streetEnv.roads||[]).forEach(function(rd){
      mm.beginPath();
      rd.pts.forEach(function(p,i){ if(i===0) mm.moveTo(X(p[0]),Y(p[1])); else mm.lineTo(X(p[0]),Y(p[1])); });
      mm.strokeStyle=rd.major?'rgba(230,233,238,.9)':'rgba(170,176,184,.75)';
      mm.lineWidth=rd.major?3:2; mm.stroke();
    });
  }
  mm.beginPath();
  centerPts.forEach(function(p,i){ if(i===0) mm.moveTo(X(p.x),Y(p.z)); else mm.lineTo(X(p.x),Y(p.z)); });
  mm.closePath();
  mm.strokeStyle='rgba(255,255,255,.35)'; mm.lineWidth=9; mm.lineJoin='round'; mm.stroke();
  mm.strokeStyle=isStreetMM?'#ffb020':'#c99a5b'; mm.lineWidth=4; mm.stroke();
  mm.fillStyle='#fff';
  mm.beginPath(); mm.arc(X(centerPts[START_IDX].x),Y(centerPts[START_IDX].z),4.5,0,7); mm.fill();
  mm.strokeStyle='#111318'; mm.lineWidth=1.6; mm.stroke();
  var cx=X(carState.pos.x), cy=Y(carState.pos.z);
  mm.save(); mm.translate(cx,cy); mm.rotate(Math.atan2(Math.sin(carState.heading),-Math.cos(carState.heading))+Math.PI);
  mm.fillStyle='#ff5a1f';
  mm.beginPath(); mm.moveTo(0,-8); mm.lineTo(5.5,6); mm.lineTo(-5.5,6); mm.closePath(); mm.fill();
  mm.restore();
}

/* Side streets are real asphalt too — driving on one shouldn't feel like dirt. */
function nearStreetRoad(p){
  if(!streetSegGrid) return false;
  var gx=Math.floor(p.x/20), gz=Math.floor(p.z/20);
  for(var ix=gx-1;ix<=gx+1;ix++) for(var iz=gz-1;iz<=gz+1;iz++){
    var segs=streetSegGrid[ix+','+iz];
    if(!segs) continue;
    for(var i=0;i<segs.length;i++){
      var s=segs[i], dx=s.bx-s.ax, dz=s.bz-s.az;
      var L2=dx*dx+dz*dz||1;
      var t=clamp(((p.x-s.ax)*dx+(p.z-s.az)*dz)/L2,0,1);
      var ex=s.ax+dx*t-p.x, ez=s.az+dz*t-p.z;
      if(ex*ex+ez*ez<=(s.hw+0.4)*(s.hw+0.4)) return true;
    }
  }
  return false;
}


/* ================= invisible wall =================
   10 m of run-off beyond the track edge, then an invisible wall: the
   car is projected back to that line and the outward part of its
   velocity is removed, so it slides along the wall instead of
   sticking to it or bouncing off. Measured from the nearest point of
   the centreline, so it follows every corner on both track kinds. */
var lastWallHint=0;
function enforceInvisibleWall(){
  var limit=ROAD_HALF+10;
  var near=nearestOnTrack(carState.pos);
  var cx=centerPts[near.index].x, cz=centerPts[near.index].z, bestD=1e18;
  [-1,0].forEach(function(off){   /* refine against the two centreline segments */
    var i0=((near.index+off)%SAMPLES+SAMPLES)%SAMPLES, i1=(i0+1)%SAMPLES;
    var ax=centerPts[i0].x, az=centerPts[i0].z;
    var dx=centerPts[i1].x-ax, dz=centerPts[i1].z-az;
    var L2=dx*dx+dz*dz||1;
    var t=clamp(((carState.pos.x-ax)*dx+(carState.pos.z-az)*dz)/L2,0,1);
    var px=ax+dx*t, pz=az+dz*t;
    var d=(carState.pos.x-px)*(carState.pos.x-px)+(carState.pos.z-pz)*(carState.pos.z-pz);
    if(d<bestD){ bestD=d; cx=px; cz=pz; }
  });
  var ox=carState.pos.x-cx, oz=carState.pos.z-cz;
  var dist=Math.hypot(ox,oz);
  if(dist<=limit||dist<0.001) return;
  var nx=ox/dist, nz=oz/dist;
  carState.pos.x=cx+nx*limit;
  carState.pos.z=cz+nz*limit;
  var vx=Math.sin(carState.velAngle)*carState.speed;
  var vz=Math.cos(carState.velAngle)*carState.speed;
  var vn=vx*nx+vz*nz;                 /* outward speed into the wall */
  if(vn>0){
    vx-=vn*nx; vz-=vn*nz;             /* keep only the slide along it */
    var sgn=carState.speed<0?-1:1, ns=Math.hypot(vx,vz);
    carState.speed=sgn*ns;
    if(ns>0.01) carState.velAngle=Math.atan2(vx*sgn,vz*sgn);
    if(vn>7){
      for(var q=0;q<5;q++) spawnDust(carState.pos.x,0.35,carState.pos.z,1.6,1.1);
      beep(82,0.16,0);
      var nowMs=performance.now();
      if(nowMs-lastWallHint>5000){
        lastWallHint=nowMs;
        showMsg('','🧱 Invisible wall — 10 m from the track edge is as far as you go!',1500);
      }
    }
  }
}
/* ================= main loop ================= */
var clock=new THREE.Clock();
var camPos=camera.position.clone();
var steerSmooth=0, wheelSpin=0, fovCur=64, menuAngle=2.6;
var lapTimeEl=elOr('lapTime'), lastLapEl=elOr('lastLap'), bestLapEl=elOr('bestLap');
var speedNum=elOr('speedNum'), speedFill=elOr('speedFill'), driftTag=elOr('driftTag'), driftScoreEl=elOr('driftScore');
var tiltDot=elOr('tiltDot'), tiltLab=elOr('tiltLab');
var hudTick=0;

function step(dt){
  /* --- steering input --- */
  var steerTarget=0;
  if(input.left) steerTarget+=1;   /* note: heading math below uses + = left turn of the nose */
  if(input.right) steerTarget-=1;
  steerTarget+=-input.joy;         /* joypad: slide right = steer right */
  if(steerMode==='tilt'&&tilt.enabled) steerTarget+=-tilt.value;
  steerTarget=clamp(steerTarget,-1,1);
  steerSmooth=lerp(steerSmooth,steerTarget,1-Math.pow(0.0001,dt));

  var near=nearestOnTrack(carState.pos);
  var onRoad=near.dist<=ROAD_HALF+0.4||nearStreetRoad(carState.pos);

  if(state==='race'||state==='count'){
    /* --- longitudinal --- */
    var maxSpeed=onRoad?54:26;
    var accel=0;
    if(state==='race'){
      if(input.gas) accel=15;
      if(input.brake){
        if(carState.speed>0.6) accel=-26;
        else accel=-7; /* reverse */
      }
    }
    carState.speed+=accel*dt;
    carState.speed-=carState.speed*0.28*dt;
    if(!onRoad) carState.speed-=carState.speed*0.55*dt;
    if(input.hand) carState.speed-=carState.speed*0.9*dt;
    carState.speed=clamp(carState.speed,-9,maxSpeed);
    if(state==='count') carState.speed=0;

    /* --- steering / drift model --- */
    var spd=Math.abs(carState.speed);
    var steerAuthority=clamp(spd/7,0,1)* (1/(1+spd*0.012));
    var yawRate=steerSmooth*1.55*steerAuthority*(carState.speed<0?-1:1);
    carState.heading+=yawRate*dt;
    var grip=(input.hand?2.2:(onRoad?5.2:3.4))*weatherParams().grip;  /* rain/snow = slippery */
    carState.velAngle=angLerp(carState.velAngle,carState.heading,clamp(grip*dt,0,1));
    var slipA=carState.heading-carState.velAngle;
    while(slipA>Math.PI)slipA-=Math.PI*2; while(slipA<-Math.PI)slipA+=Math.PI*2;
    carState.slip=slipA;
    var vx=Math.sin(carState.velAngle)*carState.speed, vz=Math.cos(carState.velAngle)*carState.speed;
    if(weather.windKmh>=26&&state==='race'){
      /* strong gusts shove the car sideways — steer into them */
      var gustT=performance.now()*0.001;
      var gust=clamp((weather.windKmh-22)/18,0,1.6)*
        (0.45+0.4*Math.sin(gustT*0.9)+0.3*Math.sin(gustT*2.7+1.3));
      var wv2=weatherWindVec();
      vx+=wv2.x*Math.max(gust,0); vz+=wv2.z*Math.max(gust,0);
    }
    carState.pos.x+=vx*dt; carState.pos.z+=vz*dt;
    carState.pos.x=clamp(carState.pos.x,-440,440);
    carState.pos.z=clamp(carState.pos.z,-440,440);
    enforceInvisibleWall();

    /* --- lap progress ---
       Measured against a window of centreline around the car's last
       known position, NOT the globally nearest point: on a street
       circuit a parallel leg can be closer than the leg you are on,
       and the old global search teleported the progress counter there
       (often backwards), so crossing the finish line never completed
       the lap. The window can only move along the circuit. */
    var idx=nearestOnTrackWindow(carState.pos,lastIdx,115).index;
    var delta=idx-lastIdx;
    if(delta>SAMPLES/2) delta-=SAMPLES;
    if(delta<-SAMPLES/2) delta+=SAMPLES;
    if(state==='race'){
      progressCount+=delta;
      if(delta<-2){ wrongWayT+=dt; } else wrongWayT=Math.max(0,wrongWayT-dt*2);
      if(progressCount>=SAMPLES){
        progressCount-=SAMPLES;
        var lt=raceClock-lapStart; lastLapT=lt;
        if(bestLapT==null||lt<bestLapT) bestLapT=lt;
        lastLapEl.textContent=fmt(lastLapT); bestLapEl.textContent=fmt(bestLapT);
        lap++;
        if(lap>TOTAL_LAPS){ finishRace(); }
        else { lapStart=raceClock; updateLapPips(); showMsg('LAP '+lap, lt===bestLapT?'Best lap!':'Lap '+fmt(lt),1500); beep(880,0.18,0); }
      }
    }
    lastIdx=idx;

    /* --- drift score --- */
    var drifting=Math.abs(carState.slip)>0.16&&spd>9;
    if(drifting&&state==='race'){
      driftChain+=dt;
      score+=Math.abs(carState.slip)*spd*dt*14;
    } else driftChain=Math.max(0,driftChain-dt*2);
    carState.drifting=drifting;

    /* --- dust --- */
    if(spd>4&&( !onRoad || drifting || (input.gas&&spd<10) )){
      var back=new THREE.Vector3(Math.sin(carState.heading),0,Math.cos(carState.heading));
      var n=drifting?3:2;
      for(var q=0;q<n;q++) spawnDust(carState.pos.x-back.x*1.9,0.25,carState.pos.z-back.z*1.9,1.4,0.8+spd*0.02);
    }
    if(state==='race') raceClock+=dt;
  }

  /* dust update */
  for(var i=0;i<DUST_N;i++){
    if(dustLife[i]<=0) continue;
    dustLife[i]-=dt;
    dustPos[i*3]+=dustVel[i].x*dt; dustPos[i*3+1]+=dustVel[i].y*dt; dustPos[i*3+2]+=dustVel[i].z*dt;
    dustVel[i].y-=dt*0.4; dustVel[i].multiplyScalar(1-dt*0.8);
    if(dustLife[i]<=0) dustPos[i*3+1]=-50;
  }
  dustGeo.attributes.position.needsUpdate=true;

  /* --- car visuals --- */
  car.position.copy(carState.pos);
  if(trackMode==='street'&&streetReady) car.position.y+=0.07;   /* sit on the asphalt */
  var spdA=Math.abs(carState.speed);
  carBody.rotation.z=lerp(carBody.rotation.z,-steerSmooth*clamp(spdA/30,0,1)*0.07,0.12);
  carBody.rotation.x=lerp(carBody.rotation.x,clamp((input.gas?-0.02:0)+(input.brake?0.025:0),-0.03,0.03),0.1);
  carBody.position.y=spdA>2?Math.sin(performance.now()*0.05)*0.012*Math.min(spdA/20,1):0;
  car.rotation.y=carState.heading;
  wheelSpin+=carState.speed*dt;
  wheelList.forEach(function(w){
    if(w.front) w.g.rotation.y=steerSmooth*0.45;
    w.g.rotation.x=wheelSpin/w.r;
  });
  var animT=performance.now()*0.001;
  carAnim.heads.forEach(function(h){
    h.g.position.y=h.baseY+Math.sin(animT*7+h.phase)*0.016*Math.min(spdA/14,1);
    h.g.rotation.z=Math.sin(animT*2.2+h.phase)*0.05;
  });
  if(carAnim.waveArm) carAnim.waveArm.rotation.z=-2.62+Math.sin(animT*6)*0.38;

  /* shadow follows car, from wherever the sun (or moon) is right now */
  sun.position.set(
    carState.pos.x+lightDir.x*170,
    Math.max(lightDir.y,0.14)*170,
    carState.pos.z+lightDir.z*170);
  sun.target.position.copy(carState.pos);

  /* --- camera: behind + above, 3rd person (slow orbit in the menu,
         so you can see the car you picked and the time of day) --- */
  if(state==='menu'){
    menuAngle+=dt*0.32;
    camera.position.set(
      carState.pos.x+Math.sin(menuAngle)*9.2, 3.1,
      carState.pos.z+Math.cos(menuAngle)*9.2);
    camera.lookAt(carState.pos.x,0.95,carState.pos.z);
    camPos.copy(camera.position);
  } else {
  var back2=new THREE.Vector3(Math.sin(carState.velAngle),0,Math.cos(carState.velAngle));
  var camDist=9.5+spdA*0.045, camH=3.7+spdA*0.012;
  var desired=carState.pos.clone().addScaledVector(back2,-camDist).add(new THREE.Vector3(0,camH,0));
  var camLerp=1-Math.pow(0.0015,dt);
  camPos.lerp(desired,camLerp);
  if(camPos.y<1.4) camPos.y=1.4;
  camera.position.copy(camPos);
  var look=carState.pos.clone().addScaledVector(back2,7).add(new THREE.Vector3(0,1.15,0));
  camera.lookAt(look);
  }
  var targetFov=64+clamp(spdA/54,0,1)*9;
  fovCur=lerp(fovCur,targetFov,0.06);
  if(Math.abs(fovCur-camera.fov)>0.05){ camera.fov=fovCur; camera.updateProjectionMatrix(); }

  /* clouds drift on the real wind */
  var cloudWv=weatherWindVec(), cloudSpd=1.1+weather.windKmh*0.10;
  for(var ci=0;ci<clouds.length;ci++){
    clouds[ci].position.x+=cloudWv.x*cloudSpd*dt;
    clouds[ci].position.z+=cloudWv.z*cloudSpd*dt;
    if(clouds[ci].position.x>400) clouds[ci].position.x=-400;
    if(clouds[ci].position.x<-400) clouds[ci].position.x=400;
    if(clouds[ci].position.z>400) clouds[ci].position.z=-400;
    if(clouds[ci].position.z<-400) clouds[ci].position.z=400;
  }
  updateWeatherFx(dt);
  if(seaTex){ var wt=performance.now()*0.001; seaTex.offset.set((wt*0.010)%1,(wt*0.006)%1); }

  /* --- audio --- */
  if(AC&&engGain){
    var rpm=state==='race'||state==='count'? clamp(Math.abs(carState.speed)/54,0,1):0;
    var freq=55+rpm*165+(input.gas?14:0);
    engOsc.frequency.value=freq; engOsc2.frequency.value=freq*0.5+2;
    engGain.gain.value=(state==='paused'||state==='done')?0:(0.028+rpm*0.05);
    skidGain.gain.value=carState.drifting&&spdA>9?0.05:0;
    if(weatherNoiseGain){
      var wTarget=0, wFreq=600;
      if(weather.kind==='raining'){ wTarget=0.038; wFreq=950; }
      else if(weather.kind==='windy'||weather.windKmh>=30){
        wTarget=0.016+0.014*Math.max(Math.sin(performance.now()*0.0009),0);
        wFreq=420+weather.windKmh*7;
      }
      else if(weather.kind==='snowing'){ wTarget=0.007; wFreq=500; }
      else if(weather.kind==='foggy'){ wTarget=0.004; wFreq=380; }
      if(state==='paused'||state==='done') wTarget*=0.35;
      weatherNoiseGain.gain.value+=(wTarget-weatherNoiseGain.gain.value)*0.06;
      weatherNoiseFilter.frequency.value=wFreq;
    }
  }

  /* --- countdown --- */
  if(state==='count'){
    var prev=Math.ceil(countT);
    countT-=dt;
    var now=Math.ceil(countT);
    if(now!==prev&&now>0){ showMsg(String(now),'Get ready',900); beep(440,0.12,0); }
    if(countT<=0){ state='race'; lapStart=0; raceStart=0; raceClock=0; showMsg('GO!','',800); beep(880,0.35,0); }
  }

  /* --- HUD (throttled) --- */
  hudTick+=dt;
  if(hudTick>0.08){
    hudTick=0;
    var kmh=Math.round(Math.abs(carState.speed)*3.6);
    speedNum.textContent=kmh;
    speedFill.style.width=clamp(kmh/195*100,0,100)+'%';
    lapTimeEl.textContent=state==='race'||state==='done'?fmt(raceClock-lapStart):'0:00.0';
    driftTag.style.opacity=carState.drifting?1:0;
    driftTag.style.visibility=carState.drifting?'visible':'hidden';
    if(driftChain>0.4) driftScoreEl.textContent='SCORE '+Math.round(score).toLocaleString()+'  ·  DRIFT x'+(1+Math.floor(driftChain)).toString();
    else driftScoreEl.textContent='SCORE '+Math.round(score).toLocaleString();
    tiltDot.style.left=(50-steerSmooth*42)+'%';
    tiltLab.textContent=tilt.enabled&&steerMode==='tilt'?'Steering — tilt + joypad':(steerMode==='tilt'?'Steering — joypad':'Steering — joypad / keys');
    if(state==='race'&&wrongWayT>0.7) showMsg('','WRONG WAY!',400);
    drawMinimap();
  }
}
function animate(){
  requestAnimationFrame(animate);
  try{
    var dt=Math.min(clock.getDelta(),0.05);
    if(state!=='paused') step(dt);
    renderer.render(scene,camera);
  }catch(err){
    errBox.style.display='block'; errBox.textContent='Error: '+err.message;
  }
}
updateDayNight();
animate();

window.addEventListener('resize',function(){
  camera.aspect=window.innerWidth/window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth,window.innerHeight);
});
/* first tap anywhere wakes audio (mobile) */
window.addEventListener('pointerdown',function(){ initAudio(); },{once:false});

/* ================= auto-update =================
   The installed app (Chrome "Install app" / home-screen shortcut) used to
   keep serving a cached old index.html, so uploads to GitHub never showed
   up in it. sw.js fixes that: network-first for every game file, cache
   only as an offline fallback, so a new upload is picked up on the next
   launch. Here we register it, check for a newer worker on launch and
   whenever the app comes back to the foreground, and apply an update by
   reloading — straight away from the menu/finish screen, but never
   mid-race (then a tap-to-update banner shows instead).
   Bump APP_VERSION, VERSION in sw.js, and the ?v= tags + version line in
   index.html together every release. */
var APP_VERSION='1.2.0';
(function(){
  var vLine=document.getElementById('versionLine');
  if(vLine) vLine.textContent='Version '+APP_VERSION;
  try{
    if(!('serviceWorker' in navigator)) return;
    if(location.protocol!=='http:'&&location.protocol!=='https:') return;
    /* The worker must sit next to index.html to control the game (flat
       package layout). In the Muse preview the files live under assets/,
       where a worker's scope cannot cover index.html, so skip there —
       detected from the stylesheet path instead of probing with a request
       that would 404. */
    var css=document.querySelector('link[rel="stylesheet"]');
    var href=css?(css.getAttribute('href')||''):'';
    if(href.indexOf('assets/')===0) return;
    var banner=document.getElementById('updateBanner');
    var reloading=false, updateReady=false;
    function applyUpdate(){
      if(reloading) return;
      reloading=true;
      location.reload();
    }
    function onUpdateReady(){
      updateReady=true;
      if(state==='menu'||state==='done') applyUpdate();
      else if(banner) banner.style.display='block';
    }
    if(banner) banner.addEventListener('click',applyUpdate);
    navigator.serviceWorker.addEventListener('controllerchange',function(){
      /* Fires on first install too (clients.claim) — only reload when an
         actual update was waiting, never on first install. */
      if(updateReady) applyUpdate();
    });
    navigator.serviceWorker.register('sw.js').then(function(reg){
      function check(){ if(reg.update) reg.update().catch(function(){}); }
      check();
      document.addEventListener('visibilitychange',function(){
        if(document.visibilityState==='visible') check();
      });
      reg.addEventListener('updatefound',function(){
        var nw=reg.installing;
        if(!nw) return;
        nw.addEventListener('statechange',function(){
          /* 'installed' + an existing controller = a newer version is
             ready (no controller means this is the first install). */
          if(nw.state==='installed'&&navigator.serviceWorker.controller) onUpdateReady();
        });
      });
      if(reg.waiting&&navigator.serviceWorker.controller) onUpdateReady();
    }).catch(function(){ /* no worker (offline first run, old browser): game still runs */ });
  }catch(e){ /* updating must never break the game */ }
})();
})();
