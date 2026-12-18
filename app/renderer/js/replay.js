(() => {
  "use strict";
  const $ = s => document.querySelector(s), core = window.MFReplayCore;
  const screenCanvas = $("#canvas"), screenCtx = screenCanvas.getContext("2d", { alpha: false });
  // render() draws into these; video export points them at an off-screen canvas for a while
  let canvas = screenCanvas, ctx = screenCtx;
  const st = { replay:null, map:null, mapFiles:[], selectedMapFile:null, autoBeatmapPath:"", noteHits:[], hitEvents:[], skin:{ name:"Default skin", cols:[], keys:[], stage:{}, hits:{} }, bg:null, music:null, audio:null, source:null, t:-1500, end:0, playing:false, exporting:false, frameAt:0, startedAt:0, playRate:1, up:false, remoteSkin:"", host:"127.0.0.1:24050", settings:{} };
  const JUDGEMENTS = ["MAX", "300", "200", "100", "50", "MISS"];
  const fmtTime = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2,"0")}`; };
  const clamp = (x,a,b) => Math.max(a,Math.min(b,x));
  const setLog = (s, bad=false) => { $("#log").textContent = s || ""; $("#log").style.color = bad ? "#ffc65c" : "#52e3a1"; };

  function filePath(file) { return String(file.webkitRelativePath || file.name).replace(/\\/g,"/"); }
  function normPath(p) { const out=[]; for (const x of String(p).replace(/\\/g,"/").split("/")) { if (!x || x === ".") continue; if (x === "..") out.pop(); else out.push(x); } return out.join("/").toLowerCase(); }
  function assetFile(name) {
    if (!name || !st.mapFiles.length) return null;
    const root = st.selectedMapFile ? filePath(st.selectedMapFile).split("/").slice(0,-1).join("/") : "";
    return st.mapFiles.find(f => normPath(filePath(f)) === normPath(`${root}/${name}`)) || st.mapFiles.find(f => filePath(f).split("/").pop().toLowerCase() === String(name).split("/").pop().toLowerCase()) || null;
  }
  function imageFromFile(file) { return new Promise(resolve => { if (!file) return resolve(null); const im = new Image(); im.onload = () => resolve(im); im.onerror = () => resolve(null); im.src = URL.createObjectURL(file); }); }
  function imageFromUrl(url) { return new Promise(resolve => { if (!url) return resolve(null); const im = new Image(); im.crossOrigin = "anonymous"; im.onload = () => resolve(im); im.onerror = () => resolve(null); im.src = url; }); }

  function iniSections(text) {
    const sections = {}; let section = "", current = null;
    for (const raw of String(text || "").replace(/^\uFEFF/,"").split(/\r?\n/)) { const line=raw.replace(/\/\/.*$/,"" ).trim(); if(!line) continue; const m=/^\[(.+)]$/.exec(line); if(m){section=m[1].toLowerCase();current={};if(section==="mania"){sections.maniaSections ||= [];sections.maniaSections.push(current);sections.mania=current;}else sections[section] ||= current;continue;} const i=line.indexOf(":"); if(section&&current&&i>0) current[line.slice(0,i).trim()]=line.slice(i+1).trim(); }
    return sections;
  }
  function maniaIni(text,keys){const sections=iniSections(text).maniaSections||[];return sections.findLast?.(x=>Number(x.Keys)===keys)||sections.find(x=>Number(x.Keys)===keys)||sections.findLast?.(x=>!x.Keys)||sections.at(-1)||{};}
  async function remoteSkinImage(base) {
    base=String(base||"").replace(/\.(png|jpg|jpeg|gif|bmp|webp|tif|tiff)$/i,"");
    const candidates=[`${base}@2x.png`,`${base}.png`,`${base}.jpg`,`${base}.jpeg`,`${base}.webp`,`${base}.gif`,`${base}.tif`,`${base}.tiff`];
    for(const name of candidates){
      try{
        const bytes=await window.desk.readTosuSkinAsset(name), blob=new Blob([bytes],{type:"image/png"}), url=URL.createObjectURL(blob);
        const decoded=window.SkinArt?.loadImage?await window.SkinArt.loadImage(url):null, source=decoded?.url||url;
        const image=await imageFromUrl(source);
        URL.revokeObjectURL(url); if(source!==url)URL.revokeObjectURL(source);
        if(image){image.hd=/@2x\./i.test(name);return image;}
      }catch{}
    }
    return null;
  }
  async function localSkinImage(base, files) {
    base=String(base||"").replace(/\.(png|jpg|jpeg|gif|bmp|webp|tif|tiff)$/i,"");
    const candidates=[`${base}@2x.png`,`${base}.png`,`${base}.jpg`,`${base}.jpeg`,`${base}.gif`,`${base}.bmp`,`${base}.webp`,`${base}.tif`,`${base}.tiff`].map(x=>x.toLowerCase());
    const target=String(base).replace(/\\/g,"/").toLowerCase();
    const file=files.find(x=>{const p=filePath(x).toLowerCase();return candidates.includes(p.split("/").pop())||candidates.some(n=>p.endsWith(`/${target}${n.slice(target.length)}`));});
    if(!file)return null;
    const hd=/@2x\./i.test(file.name);let im=null;
    if(window.SkinArt?.loadImage){const url=URL.createObjectURL(file);const converted=await window.SkinArt.loadImage(url);URL.revokeObjectURL(url);if(converted?.url&&converted.url!==url)im=await imageFromUrl(converted.url);}
    if(!im)im=await imageFromFile(file);
    if(im)im.hd=hd;return im;
  }
  async function skinImage(base, files) {
    if(!base)return null;
    for(const name of [base,`${base}-0`]){const img=files?await localSkinImage(name,files):await remoteSkinImage(name);if(img)return img;}
    return null;
  }
  const suffix = (keys,col) => keys%2===1&&col===(keys-1)/2 ? "S" : ((col<keys/2?col:keys-1-col)%2===0?"1":"2");

  async function loadSkinTextures(localFiles=null) {
    if (!st.map) return;
    const skinArtCols=null;
    const keys=st.map.keys, ini=st.skin.ini || {}, cols=[];
    for(let c=0;c<keys;c++){
      const s=suffix(keys,c), ref=(k)=>ini[`NoteImage${c}${k}`], both=(k,base)=>[ref(k)&&`${ref(k)}-0`,ref(k),`${base}-0`,base].filter(Boolean);
      const names={head:both("H",`mania-note${s}H`).concat(both("",`mania-note${s}`)),body:both("L",`mania-note${s}L`),tail:both("T",`mania-note${s}T`)};
      const get=async list=>{for(const base of list){const img=localFiles?await localSkinImage(base,localFiles):await remoteSkinImage(base);if(img)return img;}return null;};
      const art=skinArtCols&&skinArtCols[c];
      const head=(art&&art.head?await imageFromUrl(art.head.url):null)||await get(names.head);
      const body=(art&&art.body?await imageFromUrl(art.body.url):null)||await get(names.body);
      let tail=(art&&art.tail?await imageFromUrl(art.tail.url):null)||await get(names.tail);const tailIsHead=art?art.tailIsHead:!tail;if(!tail)tail=head;
      const keyBase=s==="S"?"mania-keyS":`mania-key${c+1}`;
      const keyUp=(ini[`KeyImage${c}`]?await skinImage(ini[`KeyImage${c}`],localFiles):null)||(await skinImage(keyBase,localFiles))||(s==="S"?null:await skinImage("mania-key1",localFiles));
      const keyDown=(ini[`KeyImage${c}D`]?await skinImage(ini[`KeyImage${c}D`],localFiles):null)||(await skinImage(`${keyBase}D`,localFiles))||(s==="S"?null:await skinImage("mania-key1D",localFiles));
      cols.push({head,body,tail,tailIsHead,keyUp,keyDown,bodyStyle:art?art.bodyStyle:Number(ini[`NoteBodyStyle${c}`]??ini.NoteBodyStyle??1)});
    }
    const get=base=>skinImage(ini[base[0]]||base[1],localFiles);
    const [stageLeft,stageRight,stageBottom,stageLight,stageHint,hit0,hit50,hit100,hit200,hit300,hit300g,hit300k,comboBurst]=await Promise.all([
      get(["StageLeft","mania-stage-left"]),get(["StageRight","mania-stage-right"]),get(["StageBottom","mania-stage-bottom"]),
      get(["StageLight","mania-stage-light"]),get(["StageHint","mania-stage-hint"]),get(["Hit0","mania-hit0"]),
      get(["Hit50","mania-hit50"]),get(["Hit100","mania-hit100"]),get(["Hit200","mania-hit200"]),
      get(["Hit300","mania-hit300"]),get(["Hit300g","mania-hit300g"]),get(["Hit300k","mania-hit300k"]),skinImage("comboburst-mania",localFiles),
    ]);
    st.skin.cols=cols;
    st.skin.stage={left:stageLeft,right:stageRight,bottom:stageBottom,light:stageLight,hint:stageHint,lightPosition:Number(ini.LightPosition)||0};
    st.skin.hits={0:hit0,50:hit50,100:hit100,200:hit200,300:hit300,"300g":hit300g||hit300,"300k":hit300k};st.skin.comboBurst=comboBurst;
    // start from osu!'s scroll setting or the skin's UpsideDown; the checkbox decides after that
    st.skin.upsideDown=ini.UpsideDown==="1"; st.up=!!st.gameUp||st.skin.upsideDown; $("#upscroll").checked=st.up; render();
  }

  async function useActiveSkin() {
    if (!st.map) return setLog("Load a replay and beatmap first.",true);
    try {
      $("#skinStatus").textContent="Loading active skin from tosu…";
      const response=await fetch(`http://${st.host}/json/v2`,{cache:"no-store"}); if(!response.ok) throw new Error("tosu is not responding");
      const data=await response.json(), name=data.settings?.skin?.name||data.directPath?.skinFolder||data.folders?.skin;
      if(!name) throw new Error("tosu has not reported an active skin yet");
      st.gameUp=!!(data.settings&&data.settings.mania&&data.settings.mania.scrollDirection&&/up/i.test(data.settings.mania.scrollDirection.name||""));
      st.remoteSkin=name; const iniBytes=await window.desk.readTosuSkinAsset("skin.ini");
      st.skin={name,ini:maniaIni(new TextDecoder().decode(iniBytes),st.map.keys),cols:[],keys:[]};
      $("#skinStatus").textContent=`Loading ${name} from osu!…`; $("#skinSlot").classList.add("ready");
      await loadSkinTextures(); $("#skinStatus").textContent=`${name} · ${st.skin.cols.filter(x=>x.head||x.body).length}/${st.map.keys} columns loaded`;
      const notes=st.skin.cols.filter(x=>x.head||x.body||x.tail).length, keyArt=st.skin.cols.filter(x=>x.keyUp||x.keyDown).length, stageArt=Object.values(st.skin.stage).filter(Boolean).length;
      setLog("Skin images loaded: "+notes+"/"+st.map.keys+" note columns, "+keyArt+"/"+st.map.keys+" key sprites, "+stageArt+"/5 stage images.", !!(notes||keyArt||stageArt));
    } catch(e) { st.remoteSkin=""; $("#skinStatus").textContent="tosu could not read the active skin. Choose its folder instead."; setLog(e.message,true); }
  }

  async function useLocalSkin(files) {
    $("#skinStatus").textContent="Loading selected skin…";
    await new Promise(requestAnimationFrame);
    const list=[...files], iniFile=list.find(f=>f.name.toLowerCase()==="skin.ini");
    st.remoteSkin=""; st.skin={name:iniFile?filePath(iniFile).split("/")[0]:"Selected skin",ini:iniFile?maniaIni(await iniFile.text(),st.map.keys):{},cols:[],keys:[]};
    await loadSkinTextures(list); $("#skinStatus").textContent=`${st.skin.name} · ${st.skin.cols.filter(x=>x.head||x.body).length}/${st.map.keys} columns loaded`;
    $("#skinSlot").classList.add("ready");
    const notes=st.skin.cols.filter(x=>x.head||x.body||x.tail).length, keyArt=st.skin.cols.filter(x=>x.keyUp||x.keyDown).length, stageArt=Object.values(st.skin.stage).filter(Boolean).length;
    setLog("Skin images loaded: "+notes+"/"+st.map.keys+" note columns, "+keyArt+"/"+st.map.keys+" key sprites, "+stageArt+"/5 stage images.", !!(notes||keyArt||stageArt));
  }

  async function loadMapFile(file, files, sourceBytes=null) {
    $("#mapStatus").textContent="Loading beatmap…";
    await new Promise(requestAnimationFrame);
    const bytes=sourceBytes?new Uint8Array(sourceBytes):new Uint8Array(await file.arrayBuffer()), map=core.parseMap(bytes);
    st.mapFiles=files||[file]; st.selectedMapFile=file; st.map=map;
    buildReplayHits();
    $("#mapStatus").textContent=`${map.artist} — ${map.title} [${map.version}] · ${map.keys}K`;
    $("#mapSlot").classList.add("ready"); $("#title").textContent=`${map.artist} — ${map.title} [${map.version}] · ${map.keys}K`;
    st.bg=null;
    st.end=st.replay?Math.max(map.length,st.replay.frames[st.replay.frames.length-1].time)+1800:map.length+1800;
    $("#seek").max=String(Math.ceil(st.end));
    const audioFile=assetFile(map.audio); st.music=null;
    if(map.audio&&(audioFile||st.autoBeatmapPath)){
      $("#audioStatus").textContent=`Loading ${map.audio}…`;
      try{
        await new Promise(requestAnimationFrame);
        const audioBytes=audioFile?await audioFile.arrayBuffer():await window.desk.readBeatmapAsset(st.autoBeatmapPath,map.audio);
        const audioBuffer=audioBytes instanceof ArrayBuffer?audioBytes:audioBytes.buffer.slice(audioBytes.byteOffset,audioBytes.byteOffset+audioBytes.byteLength);
        st.audio ||= new AudioContext();st.music=await st.audio.decodeAudioData(audioBuffer);
        $("#audioStatus").textContent=`Audio ready · ${map.audio}`;
      }catch(e){st.music=null;$("#audioStatus").textContent=`Audio unavailable · ${e.message}`;setLog("Beatmap loaded, but its audio could not be decoded.",true);}
    }else $("#audioStatus").textContent=map.audio?`Audio file not found · ${map.audio}`:"This beatmap has no audio file.";
    $("#mapStatus").textContent=`${map.artist} — ${map.title} [${map.version}] · ${map.keys}K`;
    if(st.localSkinFiles) await loadSkinTextures(st.localSkinFiles); else await useActiveSkin(); updateReady(); render();
  }

  async function matchSongs(files) {
    st.mapFiles=[...files]; const candidates=st.mapFiles.filter(f=>/\.osu$/i.test(f.name));
    if(!candidates.length) throw new Error("No .osu beatmaps were found in that folder.");
    $("#mapStatus").textContent=`Checking ${candidates.length} beatmaps for this replay…`;
    let matched=null; const maps=[];
    for(let i=0;i<candidates.length;i++){
      const file=candidates[i];
      try{const m=core.parseMap(new Uint8Array(await file.arrayBuffer()));if(st.replay&&m.hash.toLowerCase()===st.replay.beatmapHash.toLowerCase()){matched=file;break;}maps.push({file,meta:{artist:m.artist,title:m.title,version:m.version,keys:m.keys}});}catch{}
      if(i%40===0){$("#mapStatus").textContent=`Checking beatmaps… ${i+1}/${candidates.length}`;await new Promise(r=>setTimeout(r,0));}
    }
    if(matched) return loadMapFile(matched,st.mapFiles);
    if(!maps.length) throw new Error("No readable beatmaps were found.");
    const select=$("#mapSelect"); select.replaceChildren();
    for(const x of maps){const o=document.createElement("option");o.value=filePath(x.file);o.textContent=`${x.meta.artist} — ${x.meta.title} [${x.meta.version}] · ${x.meta.keys}K`;select.append(o);}
    select.hidden=false; select.onchange=()=>{const chosen=maps.find(x=>filePath(x.file)===select.value);if(chosen)loadMapFile(chosen.file,st.mapFiles).catch(e=>setLog(e.message,true));};
    $("#mapStatus").textContent="The replay hash did not match. Choose the correct difficulty from the list.";
  }

  function currentKeys(t) {
    const frames=st.replay.frames; let lo=0,hi=frames.length-1,found=-1;
    while(lo<=hi){const m=(lo+hi)>>1;if(frames[m].time<=t){found=m;lo=m+1;}else hi=m-1;}
    return found<0?0:frames[found].keys;
  }
  function buildReplayHits(){
    if(!st.map||!st.replay){st.noteHits=[];return;}
    const notes=st.map.notes, rate=st.replay.rate||1, lanes=Array.from({length:st.map.keys},()=>[]), hits=notes.map(()=>({hitAt:null,releaseAt:null,judgement:null}));
    notes.forEach((note,index)=>lanes[note.lane].push({index,start:note.start,end:note.end,note}));
    const active=Array(st.map.keys).fill(null);let previous=0;
    for(const frame of st.replay.frames){
      const keys=frame.keys>>>0, time=frame.time;
      for(let lane=0;lane<st.map.keys;lane++){
        const mask=1<<lane, was=!!(previous&mask), now=!!(keys&mask);
        if(!was&&now){
          let best=null, distance=181;
          for(const item of lanes[lane]){
            if(hits[item.index].hitAt!==null)continue;
            const d=Math.abs(item.start-time);if(d>180){if(item.start>time+180)break;continue;}
            if(d<distance){best=item;distance=d;}
          }
          if(best){hits[best.index].hitAt=time;if(best.note.hold)active[lane]=best.index;}
        }else if(was&&!now){
          const index=active[lane];if(index!==null){hits[index].releaseAt=time;active[lane]=null;}
        }
      }
      previous=keys;
    }
    st.noteHits=hits;
    st.hitEvents=hits.map((hit,index)=>{
      const note=notes[index],start=note.start;
      if(hit.hitAt===null)return{time:start+160,lane:note.lane,index,judgement:0,hit:false};
      const delta=Math.abs(hit.hitAt-start),judgement=delta<=16?"300g":delta<=64?300:delta<=97?200:delta<=127?100:delta<=151?50:0;
      hit.judgement=judgement;return{time:hit.hitAt,lane:note.lane,index,judgement,hit:judgement!==0};
    }).sort((a,b)=>a.time-b.time);
    let combo=0;for(const event of st.hitEvents){combo=event.hit?combo+1:0;event.combo=combo;}
  }
  function roundRect(x,y,w,h,r,fill){ctx.beginPath();ctx.roundRect(x,y,w,h,r);if(fill){ctx.fillStyle=fill;ctx.fill();}}
  function drawTexture(img,x,y,w,h){if(img&&img.complete&&img.naturalWidth>0)ctx.drawImage(img,x,y,w,h);}
  function skinColor(value,fallback){const nums=String(value||"").split(",").map(Number);if(nums.length<3||nums.slice(0,3).some(x=>!Number.isFinite(x)))return fallback;const alpha=Number.isFinite(nums[3])?clamp(nums[3]/255,0,1):1;return `rgba(${clamp(nums[0],0,255)},${clamp(nums[1],0,255)},${clamp(nums[2],0,255)},${alpha})`;}
  function capHeight(img,w,fallback){return img&&img.naturalWidth?clamp(w*img.naturalHeight/img.naturalWidth,10,64):fallback;}
  // osu! hold bodies: style 0 stretches, 1 repeats from the tail end (the default), 2 from the head end.
  // On upscroll the picture is turned over (NoteFlipWhenUpsideDownL), so its top still faces the tail.
  function drawHoldBody(img,x,y0,y1,w,style,up=false,flip=true){
    const top=Math.min(y0,y1),bottom=Math.max(y0,y1),height=bottom-top;
    if(height<=0)return;
    if(!img||!img.naturalWidth){roundRect(x+w*.2,top,w*.6,height,Math.min(6,w*.12),"rgba(170,204,255,.56)");return;}
    const turn=up&&flip;
    ctx.save();ctx.beginPath();ctx.rect(x,top,w,height);ctx.clip();
    const tileAt=(y,h)=>{if(!turn)return drawTexture(img,x,y,w,h);ctx.save();ctx.translate(0,2*y+h);ctx.scale(1,-1);drawTexture(img,x,y,w,h);ctx.restore();};
    if(style===0)tileAt(top,height);
    else{
      const tile=Math.max(2,w*img.naturalHeight/img.naturalWidth),count=Math.min(400,Math.ceil(height/tile)+1);
      // which screen end the tiling starts from: the tail end for style 1, the head end for style 2
      const tailAtTop=!up,startTop=style===2?!tailAtTop:tailAtTop;
      // the picture's top edge goes at the end the tiling starts from (turned over on upscroll)
      for(let i=0;i<count;i++){const y=startTop?top+tile*i:bottom-tile*(i+1);tileAt(y,tile);}
    }
    ctx.restore();
  }
  function render() {
    const W=canvas.width,H=canvas.height; ctx.clearRect(0,0,W,H); ctx.fillStyle="#090b12";ctx.fillRect(0,0,W,H);
    if(!st.map||!st.replay)return;
    // Layout the way osu! places mania skins: the stage is 768 units tall, skin.ini positions are in
    // 480-unit space (x1.6), and pictures keep their own shape (column width sets the scale).
    const map=st.map, keys=map.keys, ini=st.skin.ini||{}, skin=st.skin, stage=skin.stage||{};
    const S=H/768, U=1.6*S;
    const list=(value,fallback)=>{const v=String(value??fallback).split(",").map(Number).filter(Number.isFinite);return v.length?v:[Number(fallback)||0];};
    const pick=(arr,i)=>arr[i]??arr.at(-1);
    const defaultW=keys<=4?36:keys<=6?32:keys<=8?28:24;
    const widths=list(ini.ColumnWidth,String(defaultW)),gaps=list(ini.ColumnSpacing,"0"),lineW=list(ini.ColumnLineWidth,"2");
    const laneWidths=Array.from({length:keys},(_,i)=>Math.max(1,pick(widths,i))*U),laneX=[];let cur=0;
    for(let c=0;c<keys;c++){laneX[c]=cur;cur+=laneWidths[c]+(c<keys-1?Math.max(0,pick(gaps,c))*U:0);}
    const fieldW=cur,stageTop=0,stageBottom=H,stageH=H;
    const up=$("#upscroll").checked;
    const hitPos=(Number(ini.HitPosition)||402)*U,receptor=up?H-hitPos:hitPos;
    // times are song times; with a rate mod the song runs faster, the scroll on screen stays the same
    const speed=H*1000*Number($("#scrollSpeed").value)/11485/(st.replay.rate||1), visible=H/speed*1000+220;
    const dispW=img=>img.naturalWidth/(img.hd?2:1),dispH=img=>img.naturalHeight/(img.hd?2:1);
    const fitH=(img,w)=>img&&img.naturalWidth?w*img.naturalHeight/img.naturalWidth:0;
    const drawFlipped=(img,x,y,w,h,flip)=>{if(!flip)return drawTexture(img,x,y,w,h);ctx.save();ctx.translate(0,2*y+h);ctx.scale(1,-1);drawTexture(img,x,y,w,h);ctx.restore();};
    const flipOn=key=>up&&ini[key]!=="0"&&ini.NoteFlipWhenUpsideDown!=="0";
    const leftWidth=stage.left?dispW(stage.left)*S:0,rightWidth=stage.right?dispW(stage.right)*S:0;
    const left=Math.round((W-fieldW)/2),stageX=left-leftWidth;
    // stage background and lanes
    ctx.fillStyle="rgba(8,10,16,.92)";ctx.fillRect(stageX,0,fieldW+leftWidth+rightWidth,H);
    drawTexture(stage.left,stageX,0,leftWidth,H);drawTexture(stage.right,left+fieldW,0,rightWidth,H);
    ctx.save();ctx.beginPath();ctx.rect(left,0,fieldW,H);ctx.clip();
    for(let c=0;c<keys;c++){const x=left+laneX[c],w=laneWidths[c];ctx.fillStyle=ini[`Colour${c+1}`]?skinColor(ini[`Colour${c+1}`],"transparent"):"rgba(0,0,0,.85)";ctx.fillRect(x,0,w,H);}
    for(let c=0;c<=keys;c++){const lw=pick(lineW,c)*S;if(lw<=0)continue;const x=c===keys?left+fieldW:left+laneX[c];ctx.fillStyle=skinColor(ini.ColourColumnLine,"rgba(255,255,255,.25)");ctx.fillRect(x-lw/2,0,lw,H);}
    const frameIndex=currentKeys(st.t), press=[];for(let c=0;c<keys;c++)press[c]=!!(frameIndex&(1<<c));
    if(stage.light&&stage.light.naturalWidth>1){for(let c=0;c<keys;c++)if(press[c]){ctx.save();ctx.globalAlpha=.55;ctx.globalCompositeOperation="screen";const lw=laneWidths[c],lh=dispH(stage.light)*S,pos=(Number(ini.LightPosition)||413)*U,ly=up?H-pos:pos;drawFlipped(stage.light,left+laneX[c],up?ly:ly-lh,lw,lh,up);ctx.restore();}}
    else if($("#showHits").checked){for(let c=0;c<keys;c++)if(press[c]){ctx.fillStyle=skinColor(ini[`ColourLight${c+1}`],"rgba(143,147,230,.24)");ctx.globalAlpha=.35;ctx.fillRect(left+laneX[c],up?receptor:0,laneWidths[c],up?H-receptor:receptor);ctx.globalAlpha=1;}}
    // notes
    let low=0,high=map.notes.length;while(low<high){const mid=(low+high)>>1;const when=map.notes[mid].start;if(when<st.t-visible)low=mid+1;else high=mid;}
    const dir=up?1:-1;
    for(let i=low;i<map.notes.length;i++){
      const n=map.notes[i], start=n.start, end=n.end;if(start>st.t+visible)break;
      const hit=st.noteHits[i]||{},matched=hit.hitAt!==null&&hit.hitAt!==undefined,activeHold=n.hold&&matched&&st.t>=hit.hitAt;
      if(!n.hold&&matched&&st.t>=hit.hitAt)continue;
      if(n.hold&&activeHold&&st.t>(hit.releaseAt??end)+100)continue;
      const x=left+laneX[n.lane],w=laneWidths[n.lane],tex=skin.cols[n.lane]||{},head=tex.head,tail=tex.tail;
      // upcoming notes come from the far end: below the line on upscroll, above it on downscroll
      let y0=receptor+(start-st.t)*speed/1000*dir, y1=receptor+(end-st.t)*speed/1000*dir;
      if(activeHold){y0=receptor;y1=up?Math.max(y1,receptor):Math.min(y1,receptor);}
      const headH=head?fitH(head,w):Math.max(8,w*.3);
      // a note's edge nearest the stage end sits on the hit line: its bottom on downscroll, its top on upscroll
      const place=(y,h)=>up?y:y-h;
      if(n.hold){
        const tailH=tail&&tail.naturalWidth>1?fitH(tail,w):0;
        const bodyFrom=y0+dir*0-(up?0:headH/2)+(up?headH/2:0),bodyTo=y1-(up?0:headH/2)+(up?headH/2:0);
        drawHoldBody(tex.body,x,bodyFrom,bodyTo,w,tex.bodyStyle,up,ini.NoteFlipWhenUpsideDownL!=="0");
        if(tail&&tailH){const flip=tex.tailIsHead?!up:flipOn("NoteFlipWhenUpsideDownT");drawFlipped(tail,x,place(y1,tailH),w,tailH,flip);}
      }
      {if(head)drawFlipped(head,x,place(y0,headH),w,headH,flipOn(n.hold?"NoteFlipWhenUpsideDownH":"NoteFlipWhenUpsideDown"));else{roundRect(x+2,place(y0,headH),w-4,headH,4,"#d9e7ff");}}
    }
    ctx.restore();
    if(stage.bottom&&stage.bottom.naturalWidth>1){const bw=dispW(stage.bottom)*S,bh=dispH(stage.bottom)*S;drawFlipped(stage.bottom,left+(fieldW-bw)/2,up?0:H-bh,bw,bh,up);}
    // keys (receptors): column wide, their own height, standing on the stage end (hanging from the top on upscroll)
    for(let c=0;c<keys;c++){const x=left+laneX[c],w=laneWidths[c],tex=st.skin.cols[c]||{},pressed=press[c],key=pressed&&tex.keyDown?tex.keyDown:tex.keyUp;
      if(key&&key.naturalWidth>1){const kh=dispH(key)*S;drawFlipped(key,x,up?0:H-kh,w,kh,up&&ini.KeyFlipWhenUpsideDown!=="0");}
      else if(!key){ctx.lineWidth=3;ctx.strokeStyle=pressed?"#b6f3ff":"rgba(230,238,255,.72)";roundRect(x+w*.1,receptor-(up?0:w*.4),w*.8,w*.4,6);ctx.stroke();}
    }
    if(stage.hint&&stage.hint.naturalWidth>1){const hh=dispH(stage.hint)*S;drawTexture(stage.hint,left,receptor-hh/2,fieldW,hh);}
    if(ini.JudgementLine==="1"||(!stage.hint&&ini.JudgementLine!=="0")){ctx.fillStyle=skinColor(ini.ColourJudgementLine,"rgba(255,255,255,.62)");ctx.fillRect(left,receptor-1,fieldW,2);}
    // judgements, at their own size, centred on the stage at ScorePosition
    let hitLo=0,hitHi=st.hitEvents.length;while(hitLo<hitHi){const mid=(hitLo+hitHi)>>1;if(st.hitEvents[mid].time<st.t-420)hitLo=mid+1;else hitHi=mid;}
    let shown=null;
    for(let i=hitLo;i<st.hitEvents.length&&st.hitEvents[i].time<=st.t;i++)shown=st.hitEvents[i];
    if(shown){
      const ev=shown,age=st.t-ev.time,img=skin.hits?.[ev.judgement]||(ev.judgement==="300g"?skin.hits?.[300]:null);
      if(img&&img.naturalWidth>1&&age<300){const pop=age<60?1.1-age/600:1,jw=dispW(img)*S*pop,jh=dispH(img)*S*pop,sp=(Number(ini.ScorePosition)||(up?768-325:325)/1.6)*U;ctx.globalAlpha=age>220?1-(age-220)/80:1;drawTexture(img,left+(fieldW-jw)/2,sp-jh/2,jw,jh);ctx.globalAlpha=1;}
    }
    for(let i=hitLo;i<st.hitEvents.length&&st.hitEvents[i].time<=st.t;i++){const ev=st.hitEvents[i],age=st.t-ev.time;
      if(skin.comboBurst&&ev.hit&&ev.combo>=50&&ev.combo%50===0&&age<450){const burstW=Math.min(fieldW*.55,620),burstH=burstW*skin.comboBurst.naturalHeight/skin.comboBurst.naturalWidth,y=H/2-burstH/2,style=Number(ini.ComboBurstStyle??1);if(style===0||style===2)drawTexture(skin.comboBurst,stageX-burstW-12,y,burstW,burstH);if(style===1||style===2)drawTexture(skin.comboBurst,left+fieldW+rightWidth+12,y,burstW,burstH);}
    }
    ctx.save();
    ctx.restore();
    // replay HUD
    if($("#showHud").checked){ctx.fillStyle="rgba(5,7,12,.72)";roundRect(48,42,Math.max(300,Math.min(700,stageX-96)),112,12,"rgba(5,7,12,.72)");ctx.fillStyle="#fff";ctx.font="700 26px Segoe UI, sans-serif";ctx.fillText(`${map.artist} — ${map.title}`,72,82,Math.max(250,Math.min(650,stageX-140)));ctx.font="500 18px Segoe UI, sans-serif";ctx.fillStyle="#c5cad7";ctx.fillText(`${st.replay.player}  ·  ${map.version}  ·  ${keys}K  ·  ${st.replay.rate===1?"NM":st.replay.rate+"x"}`,72,119,Math.max(250,Math.min(640,stageX-140)));ctx.textAlign="right";ctx.font="700 25px Segoe UI, sans-serif";ctx.fillStyle="#bdefff";ctx.fillText(`${st.replay.score.toLocaleString()}  ·  ${st.replay.maxCombo}x`,W-60,84);ctx.font="600 16px Segoe UI, sans-serif";ctx.fillStyle="#c5cad7";ctx.fillText(`MAX ${st.replay.counts.geki}   300 ${st.replay.counts.n300}   200 ${st.replay.counts.katu}   100 ${st.replay.counts.n100}   50 ${st.replay.counts.n50}   MISS ${st.replay.counts.miss}`,W-60,119);ctx.textAlign="left";}
    // timeline strip
    ctx.fillStyle="rgba(90,209,255,.9)";ctx.fillRect(0,H-7,W*clamp(st.t/st.end,0,1),7);
  }

  function updateReady(){const ready=!!(st.replay&&st.map);$("#play").disabled=!ready;$("#seek").disabled=!ready;$("#exportVideo").disabled=!ready||st.exporting;$("#back").disabled=!ready;$("#forward").disabled=!ready;$("#empty").hidden=ready;$("#rebuildMapIndex").disabled=!st.replay;}

  async function loadReplayBuffer(buffer,name){
    try{
      $("#replayStatus").textContent=`Loading ${name}…`;
      $("#mapStatus").textContent="Waiting for replay data…";
      setLog("Loading replay…");
      await new Promise(requestAnimationFrame);
      st.replay=core.parseOsr(buffer);
      buildReplayHits();
      if(st.map&&st.map.hash.toLowerCase()!==st.replay.beatmapHash.toLowerCase()){st.map=null;st.autoBeatmapPath="";st.mapFiles=[];st.selectedMapFile=null;st.music=null;$("#title").textContent="Finding this replay’s beatmap…";}
      $("#replayStatus").textContent=`${st.replay.player} · ${st.replay.rate===1?"NM":st.replay.rate+"x"} · ${name}`;
      $("#replayStatus").classList.add("ready");
      st.end=st.map?Math.max(st.map.length,st.replay.frames[st.replay.frames.length-1].time)+1800:st.replay.frames[st.replay.frames.length-1].time+1800;
      setLog(`Replay loaded · ${st.replay.frames.length.toLocaleString()} frames`);
      updateReady();$("#seek").max=String(Math.ceil(st.end));setTime(0);render();
      if(st.settings.replayFolder) await findBeatmapForReplay();
      return true;
    }catch(err){setLog(err.message,true);return false;}
  }
  async function findBeatmapForReplay(forceRebuild=false){
    $("#rebuildMapIndex").disabled=true;
    $("#mapStatus").textContent=forceRebuild?"Rebuilding beatmap index…":"Checking beatmap index…";
    setLog(forceRebuild?"Rebuilding installed beatmap index…":"Checking cached beatmap index…");
    await new Promise(requestAnimationFrame);
    try{
      const found=await window.desk.findReplayBeatmap(st.replay.beatmapHash,forceRebuild);
      if(!found.found){
        $("#mapStatus").textContent=found.reason==="no-songs-folder"?"No Songs folder found beside the replay folder. Choose the Songs folder below.":found.reason==="no-beatmaps"?"No .osu beatmaps found in Songs.":found.cached?"Not in the saved index. Rebuild the index after adding maps.":"Beatmap not found in Songs. Choose the matching .osu file or Songs folder.";
        setLog(found.cached?"Beatmap index checked; no match. Rebuild the index if you recently added maps.":"Beatmap not found automatically. Choose it below.",true);return false;
      }
      st.autoBeatmapPath=found.path;
      const pseudoFile={name:found.name,webkitRelativePath:found.path,arrayBuffer:async()=>found.bytes.buffer};
      await loadMapFile(pseudoFile,[],found.bytes);
      setLog(found.cached?"Beatmap matched using the saved index.":"Beatmap matched; index saved for next time.");
      return true;
    }catch(e){$("#mapStatus").textContent="Beatmap search failed. Choose the matching .osu file or Songs folder.";setLog(e.message,true);return false;}
    finally{$("#rebuildMapIndex").disabled=!st.replay;}
  }
  async function refreshReplays(folder=st.settings.replayFolder){
    if(!folder)return;
    $("#replayFolderPath").textContent="Loading replay list…";
    $("#savedReplays").replaceChildren(new Option("Loading replays…",""));
    await new Promise(requestAnimationFrame);
    const files=await window.desk.getReplayFolderFiles(folder);
    st.replayFiles=files;
    const select=$("#savedReplays");select.replaceChildren();
    for(const file of files){const option=document.createElement("option");option.value=file.path;const date=new Date(file.modified).toLocaleString();option.textContent=`${file.name}  ·  ${date}`;select.append(option);}
    select.disabled=!files.length;$("#loadSavedReplay").disabled=!files.length;$("#refreshReplays").disabled=false;$("#loadLatest").disabled=!files.length;
    if(!files.length){const option=document.createElement("option");option.textContent="No .osr files found in this folder";select.append(option);}
    $("#replayFolderPath").textContent=folder;
    if(files.length)setLog(`${files.length} replay${files.length===1?"":"s"} found · newest first`);else setLog("No exported .osr replays found in that folder.",true);
  }
  async function loadSavedReplay(file){
    if(!file)return;
    const name=st.replayFiles.find(x=>x.path===file)?.name||file.split(/[\\/]/).pop();
    $("#replayStatus").textContent=`Loading ${name}…`;setLog("Loading replay…");
    try{const data=await window.desk.readReplayFile(file);await loadReplayBuffer(data,name);}
    catch(e){setLog(e.message,true);}
  }
  function setTime(value){if(st.exporting)return;st.t=clamp(value,-1500,st.end);$("#seek").value=String(Math.max(0,Math.round(st.t)));$("#time").textContent=`${fmtTime(st.t)} / ${fmtTime(st.end)}`;render();}
  function frame(now){requestAnimationFrame(frame);if(st.playing&&!st.exporting){const delta=Math.min(80,now-st.startedAt);st.startedAt=now;st.t+=delta*st.playRate*(st.replay?st.replay.rate:1);if(st.t>=st.end){st.t=st.end;pause();}$("#seek").value=String(Math.round(st.t));$("#time").textContent=`${fmtTime(st.t)} / ${fmtTime(st.end)}`;render();} }
  function stopMusic(){if(st.source){try{st.source.stop();}catch{}st.source.disconnect();st.source=null;}st.musicGain=null;}
  async function startMusic(){if(!st.music)return;st.audio ||= new AudioContext();if(st.audio.state==="suspended")await st.audio.resume();stopMusic();const source=st.audio.createBufferSource();source.buffer=st.music;source.playbackRate.value=st.playRate*(st.replay?st.replay.rate:1);const gain=st.audio.createGain();gain.gain.value=clamp(Number(st.settings.replayVolume??80)/100,0,1);source.connect(gain);gain.connect(st.audio.destination);if(st.recordDest)gain.connect(st.recordDest);const when=st.audio.currentTime+Math.max(0,-st.t/(1000*source.playbackRate.value)),offset=Math.max(0,st.t/1000);if(offset<st.music.duration)source.start(when,offset);st.source=source;st.musicGain=gain;}
  function play(){if(!st.replay||!st.map)return;st.playing=true;st.startedAt=performance.now();$("#play").textContent="Ⅱ";startMusic().catch(()=>{});}
  function pause(){st.playing=false;$("#play").textContent="▶";stopMusic();}
  function togglePlay(){if(st.exporting)return;st.playing?pause():play();}

  function cleanName(s){return String(s||"replay").replace(/[<>:"/\\|?*\x00-\x1f]/g,"_").replace(/\s+/g," ").trim().slice(0,100)||"replay";}
  // Video export: draws every frame off screen as fast as the PC can and encodes it with WebCodecs,
  // so it doesn't play in real time and nothing shows on screen while it works.
  async function pickVideoCodecs(width,height,fps){
    const bitrate=Math.round(width*height*fps*0.11);
    const avcLevel=width*height>2_200_000?"34":(width*height>1_000_000||fps>30?"2A":"1F");
    const tries=[
      {container:"mp4",codec:`avc1.6400${avcLevel}`,muxCodec:"avc"},
      {container:"mp4",codec:`avc1.4D00${avcLevel}`,muxCodec:"avc"},
      {container:"webm",codec:"vp09.00.41.08",muxCodec:"V_VP9"},
      {container:"webm",codec:"vp8",muxCodec:"V_VP8"},
    ];
    for(const t of tries){
      for(const hardwareAcceleration of ["prefer-hardware","no-preference","prefer-software"]){
        const config={codec:t.codec,width,height,bitrate,framerate:fps,hardwareAcceleration,latencyMode:"quality",...(t.muxCodec==="avc"?{avc:{format:"avc"}}:{})};
        try{const r=await VideoEncoder.isConfigSupported(config);if(r.supported)return {...t,config:r.config};}catch{}
      }
    }
    return null;
  }
  async function pickAudioCodec(container,sampleRate,numberOfChannels){
    const tries=container==="mp4"?[["mp4a.40.2","aac"],["opus","opus"]]:[["opus","A_OPUS"]];
    for(const [codec,muxCodec] of tries){
      const config={codec,sampleRate,numberOfChannels,bitrate:192_000};
      try{const r=await AudioEncoder.isConfigSupported(config);if(r.supported)return {config:r.config,muxCodec};}catch{}
    }
    return null;
  }
  function setExportProgress(p,text){
    $("#exportStatus").textContent=text;
    const bar=$("#exportBar");if(bar){bar.hidden=p<0;bar.querySelector("i").style.width=`${Math.round(clamp(p,0,1)*100)}%`;}
  }
  async function exportVideo(){
    if(st.exporting||!st.replay||!st.map)return;
    if(!window.VideoEncoder||!window.VideoFrame)return setLog("This system can't encode video.",true);
    st.exporting=true;st.cancelExport=false;pause();updateReady();
    $("#cancelExport").hidden=false;setExportProgress(0,"Preparing…");
    const height=Number($("#resolution").value),width=Math.round(height*16/9/2)*2,fps=Number($("#fps").value);
    const savedT=st.t,step=1000/fps*Number($("#speed").value)*(st.replay.rate||1),startT=-1500,endT=st.end;
    const frames=Math.max(1,Math.ceil((endT-startT)/step)+1),duration=frames/fps;
    let videoEncoder=null,audioEncoder=null,failure=null;
    const off=document.createElement("canvas");off.width=width;off.height=height;
    try{
      const vid=await pickVideoCodecs(width,height,fps);
      if(!vid)throw new Error("No video encoder is available on this PC.");
      // the song, sped up like playback, mixed off screen
      let audioBuf=null,aud=null;
      if(st.music&&window.AudioEncoder&&window.OfflineAudioContext){
        setExportProgress(0,"Preparing audio…");
        const rate=48000,ch=Math.min(2,st.music.numberOfChannels)||2,k=Number($("#speed").value)*(st.replay.rate||1);
        aud=await pickAudioCodec(vid.container,rate,ch);
        if(aud){
          const oc=new OfflineAudioContext(ch,Math.ceil(duration*rate),rate);
          const src=oc.createBufferSource();src.buffer=st.music;src.playbackRate.value=k;
          const gain=oc.createGain();gain.gain.value=clamp(Number(st.settings.replayVolume??80)/100,0,1);
          src.connect(gain);gain.connect(oc.destination);src.start(-startT/1000/k,0);
          audioBuf=await oc.startRendering();
        }
      }
      const Lib=vid.container==="mp4"?window.Mp4Muxer:window.WebMMuxer;
      const target=new Lib.ArrayBufferTarget();
      const muxOpts={target,video:{codec:vid.muxCodec,width,height,frameRate:fps},firstTimestampBehavior:"offset"};
      if(audioBuf)muxOpts.audio={codec:aud.muxCodec,numberOfChannels:aud.config.numberOfChannels,sampleRate:aud.config.sampleRate};
      if(vid.container==="mp4")muxOpts.fastStart="in-memory";
      const muxer=new Lib.Muxer(muxOpts);
      videoEncoder=new VideoEncoder({output:(chunk,meta)=>muxer.addVideoChunk(chunk,meta),error:e=>{failure=e;}});
      videoEncoder.configure(vid.config);
      if(audioBuf){
        audioEncoder=new AudioEncoder({output:(chunk,meta)=>muxer.addAudioChunk(chunk,meta),error:e=>{failure=e;}});
        audioEncoder.configure(aud.config);
        const chs=audioBuf.numberOfChannels,block=4800;
        for(let i=0;i<audioBuf.length;i+=block){
          const n=Math.min(block,audioBuf.length-i),data=new Float32Array(n*chs);
          for(let c=0;c<chs;c++)data.set(audioBuf.getChannelData(c).subarray(i,i+n),c*n);
          const ad=new AudioData({format:"f32-planar",sampleRate:audioBuf.sampleRate,numberOfFrames:n,numberOfChannels:chs,timestamp:Math.round(i/audioBuf.sampleRate*1e6),data});
          audioEncoder.encode(ad);ad.close();
          if(audioEncoder.encodeQueueSize>64)await new Promise(r=>setTimeout(r,0));
        }
      }
      // draw and encode every frame off screen
      canvas=off;ctx=off.getContext("2d",{alpha:false});
      const began=performance.now();let lastUi=0;
      for(let i=0;i<frames;i++){
        if(st.cancelExport)throw new Error("cancelled");
        if(failure)throw failure;
        st.t=Math.min(endT,startT+i*step);render();
        const vf=new VideoFrame(off,{timestamp:Math.round(i*1e6/fps),duration:Math.round(1e6/fps)});
        videoEncoder.encode(vf,{keyFrame:i%(fps*2)===0});vf.close();
        while(videoEncoder.encodeQueueSize>6)await new Promise(r=>setTimeout(r,1));
        const now=performance.now();
        if(now-lastUi>200){
          lastUi=now;const done=(i+1)/frames,speedX=((i+1)/fps)/((now-began)/1000);
          const left=speedX>0?((frames-i-1)/fps)/speedX:0;
          setExportProgress(done,`Rendering… ${Math.round(done*100)}% · ${speedX.toFixed(1)}× real time · ${fmtTime(left*1000)} left`);
          await new Promise(r=>setTimeout(r,0));
        }
      }
      setExportProgress(1,"Finishing…");
      await videoEncoder.flush();if(audioEncoder)await audioEncoder.flush();
      if(failure)throw failure;
      muxer.finalize();
      const name=`${cleanName(st.replay.player)} - ${cleanName(st.map.title)}.${vid.container}`;
      setExportProgress(1,"Choose where to save…");
      const saved=await window.desk.saveReplayVideo(target.buffer,name);
      setExportProgress(-1,saved?"Video saved.":"Save cancelled.");
    }catch(e){
      setExportProgress(-1,e&&e.message==="cancelled"?"Export cancelled.":"Could not export the video.");
      if(!(e&&e.message==="cancelled"))setLog((e&&e.message)||String(e),true);
    }finally{
      try{if(videoEncoder&&videoEncoder.state!=="closed")videoEncoder.close();}catch{}
      try{if(audioEncoder&&audioEncoder.state!=="closed")audioEncoder.close();}catch{}
      canvas=screenCanvas;ctx=screenCtx;st.exporting=false;$("#cancelExport").hidden=true;updateReady();setTime(savedT);
    }
  }

  $("#replayFile").addEventListener("change",async e=>{const file=e.target.files&&e.target.files[0];if(file)await loadReplayBuffer(await file.arrayBuffer(),file.name);});
  $("#pickReplayFolder").addEventListener("click",async()=>{setLog("Choose your osu! replay folder…");try{const result=await window.desk.pickReplayFolder();if(!result)return;st.settings.replayFolder=result.path;$("#replayFolderPath").textContent="Scanning replay folder…";await refreshReplays(result.path);}catch(e){setLog(e.message,true);}});
  $("#refreshReplays").addEventListener("click",()=>refreshReplays().catch(e=>setLog(e.message,true)));
  $("#loadLatest").addEventListener("click",async()=>{setLog("Refreshing replay folder…");await refreshReplays();if(st.replayFiles&&st.replayFiles[0])await loadSavedReplay(st.replayFiles[0].path);});
  $("#loadSavedReplay").addEventListener("click",()=>loadSavedReplay($("#savedReplays").value));
  $("#rebuildMapIndex").addEventListener("click",()=>{if(st.replay)findBeatmapForReplay(true);});
  $("#mapFile").addEventListener("change",async e=>{const file=e.target.files&&e.target.files[0];if(!file)return;st.autoBeatmapPath="";try{await loadMapFile(file,[file]);}catch(err){setLog(err.message,true);}});
  $("#songsFolder").addEventListener("change",async e=>{if(!e.target.files.length)return;st.autoBeatmapPath="";try{await matchSongs(e.target.files);}catch(err){setLog(err.message,true);}});
  $("#skinFolder").addEventListener("change",async e=>{if(!e.target.files.length||!st.map)return;try{st.localSkinFiles=[...e.target.files];await useLocalSkin(st.localSkinFiles);}catch(err){setLog(err.message,true);}});
  $("#activeSkin").addEventListener("click",()=>useActiveSkin());
  $("#play").addEventListener("click",togglePlay);$("#back").addEventListener("click",()=>{setTime(st.t-5000);if(st.playing)startMusic();});$("#forward").addEventListener("click",()=>{setTime(st.t+5000);if(st.playing)startMusic();});
  $("#seek").addEventListener("input",e=>{setTime(Number(e.target.value));if(st.playing)startMusic();});
  $("#speed").addEventListener("input",e=>{$("#speedOut").textContent=`${Number(e.target.value).toFixed(2)}×`;st.playRate=Number(e.target.value);if(st.playing)startMusic();});
  $("#scrollSpeed").addEventListener("input",e=>{$("#scrollOut").textContent=String(e.target.value);render();});
  $("#volume").addEventListener("input",e=>{const value=Number(e.target.value);st.settings.replayVolume=value;$("#volumeOut").textContent=`${value}%`;if(st.musicGain)st.musicGain.gain.value=value/100;window.desk.setSettings({replayVolume:value});});
  $("#upscroll").addEventListener("change",()=>{st.up=$("#upscroll").checked;render();});$("#showHud").addEventListener("change",render);$("#showHits").addEventListener("change",render);$("#exportVideo").addEventListener("click",exportVideo);$("#cancelExport").addEventListener("click",()=>{st.cancelExport=true;});
  document.addEventListener("keydown",e=>{if(e.code==="Space"&&!/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)){e.preventDefault();togglePlay();}if(e.key==="ArrowLeft")setTime(st.t-5000);if(e.key==="ArrowRight")setTime(st.t+5000);});
  $("#speedOut").textContent="1.00×";$("#scrollOut").textContent="20";
  window.desk.getSettings().then(s=>{st.settings=s||{};st.host=s.tosuHost||st.host;const volume=clamp(Number(s.replayVolume??80),0,100);$("#volume").value=String(volume);$("#volumeOut").textContent=`${volume}%`;if(s.replayFolder)refreshReplays(s.replayFolder).catch(e=>setLog(e.message,true));});
  window.desk.getTosuState().then(s=>{$("#tosuBadge").textContent=s&&s.label||"tosu status unavailable";$("#tosuBadge").classList.toggle("online",!!(s&&s.code==="running"));});
  window.desk.on("beatmapSearchProgress",p=>{$("#mapStatus").textContent=`Building beatmap index… ${p.checked}/${p.total} files`;});
  updateReady();setTime(0);requestAnimationFrame(frame);
})();
