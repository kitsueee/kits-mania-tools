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
    // a skin from the Skins folder hands over its bytes, not a File: make a real one from them
    const blob=file instanceof Blob?file:new File([await file.arrayBuffer()],file.name,{type:/\.jpe?g$/i.test(file.name)?"image/jpeg":"image/png"});
    if(window.SkinArt?.loadImage){const url=URL.createObjectURL(blob);const converted=await window.SkinArt.loadImage(url);URL.revokeObjectURL(url);if(converted?.url&&converted.url!==url)im=await imageFromUrl(converted.url);}
    if(!im)im=await imageFromFile(blob);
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
    // combo digits from the skin's combo font ([Fonts] ComboPrefix, default "score")
    const prefix=String((st.skin.fonts||{}).ComboPrefix||"score").replace(/\\/g,"/");
    st.skin.comboDigits=await Promise.all([...Array(10).keys()].map(d=>skinImage(`${prefix}-${d}`,localFiles)));
    if(st.skin.comboDigits.some(x=>!x))st.skin.comboDigits=null;
    st.skin.comboOverlap=Number((st.skin.fonts||{}).ComboOverlap)||0;
    if(st.std)await loadStdSkin(localFiles);
    prepareHitsounds().catch(()=>{});
    st.skin.upsideDown=ini.UpsideDown==="1"; st.up=!!st.gameUp||st.skin.upsideDown; $("#upscroll").checked=st.up; render();
  }

  // osu!standard pictures from the skin (when it has them; otherwise replay-std.js draws its own).
  // An animation is loaded once into an array of frames (name-0, name-1, … or sliderb0, sliderb1, …).
  async function loadStdSkin(files){
    const fonts=st.skin.fonts||{},general=st.skin.general||{},colours=st.skin.colours||{},prefix=String(fonts.HitCirclePrefix||"default").replace(/\\/g,"/");
    const get=async b=>{try{return files?await localSkinImage(b,files):await remoteSkinImage(b);}catch{return null;}};
    const frames=async(base,sep="-")=>{const out=[];for(let i=0;i<120;i++){const im=await get(`${base}${sep}${i}`);if(!im)break;out.push(im);}if(out.length)return out;const one=await get(base);return one?[one]:null;};
    const [hitcircle,overlay,approach,cursor,startCircle,startOverlay,endCircle,endOverlay,reverse,scorePoint,ballNd,ballSpec]=await Promise.all(["hitcircle","hitcircleoverlay","approachcircle","cursor","sliderstartcircle","sliderstartcircleoverlay","sliderendcircle","sliderendcircleoverlay","reversearrow","sliderscorepoint","sliderb-nd","sliderb-spec"].map(get));
    const [ball,follow,hit300,hit100,hit50,hit0,hit300g,hit300k,hit100k]=await Promise.all([frames("sliderb",""),frames("sliderfollowcircle"),frames("hit300"),frames("hit100"),frames("hit50"),frames("hit0"),frames("hit300g"),frames("hit300k"),frames("hit100k")]);
    const digits=await Promise.all([...Array(10).keys()].map(d=>get(`${prefix}-${d}`)));
    const col=v=>{const n=String(v||"").split(",").map(x=>Number(x.trim()));return n.length>=3&&n.slice(0,3).every(Number.isFinite)?n.slice(0,3).map(x=>clamp(x,0,255)):null;};
    const combos=[];for(let i=1;i<=8;i++){const c=col(colours[`Combo${i}`]);if(c)combos.push(c);}
    st.skin.std={hitcircle,overlay:hitcircle?overlay:null,approach,cursor,digits:digits.every(Boolean)?digits:null,digitOverlap:Number(fonts.HitCircleOverlap)||0,overlayAbove:general.HitCircleOverlayAboveNumber!=="0"&&general.HitCircleOverlayAboveNumer!=="0",
      startCircle,startOverlay,endCircle,endOverlay,reverse,scorePoint,ball,ballNd,ballSpec,follow,
      hits:{0:hit300,1:hit100,2:hit50,3:hit0,"300g":hit300g,"300k":hit300k,"100k":hit100k},
      combos:combos.length?combos:null,sliderBorder:col(colours.SliderBorder),sliderTrack:col(colours.SliderTrackOverride),sliderBall:col(colours.SliderBall),
      ballFlip:general.SliderBallFlip==="1",ballTint:general.AllowSliderBallTint==="1",frameRate:Number(general.AnimationFramerate)||0};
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
      const iniText=new TextDecoder().decode(iniBytes);st.skin={name,ini:maniaIni(iniText,st.map.keys),fonts:iniSections(iniText).fonts||{},general:iniSections(iniText).general||{},colours:iniSections(iniText).colours||{},cols:[],keys:[]};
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
    st.remoteSkin=""; const iniText=iniFile?await iniFile.text():"";st.skin={name:iniFile?filePath(iniFile).split("/")[0]:"Selected skin",ini:iniText?maniaIni(iniText,st.map.keys):{},fonts:iniSections(iniText).fonts||{},general:iniSections(iniText).general||{},colours:iniSections(iniText).colours||{},cols:[],keys:[]};
    await loadSkinTextures(list); $("#skinStatus").textContent=`${st.skin.name} · ${st.skin.cols.filter(x=>x.head||x.body).length}/${st.map.keys} columns loaded`;
    $("#skinSlot").classList.add("ready");
    const notes=st.skin.cols.filter(x=>x.head||x.body||x.tail).length, keyArt=st.skin.cols.filter(x=>x.keyUp||x.keyDown).length, stageArt=Object.values(st.skin.stage).filter(Boolean).length;
    setLog("Skin images loaded: "+notes+"/"+st.map.keys+" note columns, "+keyArt+"/"+st.map.keys+" key sprites, "+stageArt+"/5 stage images.", !!(notes||keyArt||stageArt));
  }

  async function loadMapFile(file, files, sourceBytes=null) {
    $("#mapStatus").textContent="Loading beatmap…";
    await new Promise(requestAnimationFrame);
    const bytes=sourceBytes?new Uint8Array(sourceBytes):new Uint8Array(await file.arrayBuffer()), map=core.parseMap(bytes);
    map.text=new TextDecoder().decode(bytes);
    st.mapFiles=files||[file]; st.selectedMapFile=file; st.map=map;
    buildReplayHits();
    $("#mapStatus").textContent=mapLabel(map);
    $("#mapSlot").classList.add("ready"); $("#title").textContent=mapLabel(map);
    st.bg=null;if(st.std)loadStdBackground();
    st.end=computeEnd();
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
    $("#mapStatus").textContent=mapLabel(map);
    await useDefaultSkin(); updateReady(); render();
  }

  // "Artist — Title [Diff] · 4K" (mania) or "· osu!" (a standard replay's map)
  function mapLabel(map){return `${map.artist} — ${map.title} [${map.version}] · ${st.std?"osu!":`${map.keys}K`}`;}
  async function loadStdBackground(){
    const name=st.map&&st.map.background;if(!name)return;
    try{const f=assetFile(name);const bytes=f?await f.arrayBuffer():st.autoBeatmapPath?await window.desk.readBeatmapAsset(st.autoBeatmapPath,name):null;if(!bytes)return;
      const im=await imageFromFile(new Blob([bytes]));if(im&&st.std){st.bg=im;render();}}catch{}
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
  // ---------- osu!standard ----------
  // A standard replay (mode byte 0) is drawn by replay-std.js from StdCore.parse / StdCore.judge.
  function buildStd(){
    st.std=null;
    if(!window.StdCore||!window.MFReplayStd){setLog("osu!standard replays need stdcore.js, which isn't loaded.",true);return;}
    const mods=st.replay.mods>>>0,rate=st.replay.rate||1;
    let map=null;try{map=window.StdCore.parse(st.map.text,{hr:!!(mods&16),ez:!!(mods&2),rate});}catch(e){setLog(`Couldn't read the beatmap: ${e.message}`,true);return;}
    if(!map){setLog("This replay is osu!standard, but the beatmap isn't.",true);return;}
    const frames=core.stdFrames(st.replay);let judged=null;
    try{judged=window.StdCore.judge(map,frames,{rate,mods});}catch(e){setLog(`Couldn't judge the replay: ${e.message}`,true);}
    st.std=window.MFReplayStd.build(map,judged,frames,st.map.text);
    // hitsounds, like osu!: a circle or slider head when it's hit; each slider repeat and its end
    // when the ball was held there (its own edge sound); each tick held (slidertick); a spinner at
    // its end when it was spun enough
    const notes=st.map.notes,noteAt=t=>{let lo=0,hi=notes.length;while(lo<hi){const m=(lo+hi)>>1;if(notes[m].start<t)lo=m+1;else hi=m;}return lo<notes.length&&notes[lo].start===t?lo:-1;};
    const evs=[],hits=(judged&&judged.hits)||[],res=(judged&&judged.objects)||[];
    map.objects.forEach((o,n)=>{
      const r=res[n],index=noteAt(o.t);if(!r||index<0)return;
      if(o.kind==="spinner"){if(r.j<3)evs.push({time:o.end,index,hit:true,kind:"spinner"});return;}
      const h=r.hit!=null?hits[r.hit]:null;
      if(h)evs.push({time:h.t,index,hit:true,edge:0});
      if(o.kind!=="slider")return;
      const steps=r.steps;let edge=0;
      if(steps){for(const p of steps){if(p.kind==="repeat")edge++;if(!p.ok)continue;
        if(p.kind==="tick")evs.push({time:p.t,index,hit:true,tick:true});
        else if(p.kind==="repeat")evs.push({time:p.t,index,hit:true,edge});
        else evs.push({time:o.end,index,hit:true,edge:o.slides||1});}}
      else if(r.j<3){(o.repeats||[]).forEach((p,k)=>evs.push({time:p.t,index,hit:true,edge:k+1}));evs.push({time:o.end,index,hit:true,edge:o.slides||1});}
    });
    st.hitEvents=evs.sort((a,b)=>a.time-b.time);
    st.noteHits=[];
  }
  function buildReplayHits(){
    st.std=null;
    if(!st.map||!st.replay){st.noteHits=[];return;}
    if(st.replay.mode===0){buildStd();st.hitsounds=null;prepareHitsounds().catch(()=>{});return;}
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
    st.hitsounds=null;prepareHitsounds().catch(()=>{});
  }
  // ---------- hitsounds ----------
  // Like osu!: each hit plays its note's sounds. A keysound file named on the note plays alone;
  // otherwise hitnormal plus whistle/finish/clap from the note's bits, in the sample set and custom
  // index the note or its timing point asks for. Files come from the map's folder (custom index),
  // then the skin, then simple built-in sounds.
  const SETS=["","normal","soft","drum"];
  const sampleCache=new Map();
  async function decodeBytes(bytes){if(!bytes)return null;const buf=bytes instanceof ArrayBuffer?bytes:bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);try{st.audio ||= new AudioContext();return await st.audio.decodeAudioData(buf.slice(0));}catch{return null;}}
  async function mapSample(name){
    for(const ext of [".wav",".ogg",".mp3",""]){
      const n=ext&&/\.(wav|ogg|mp3)$/i.test(name)?null:name+ext;if(!n)continue;
      try{const f=assetFile(n);const bytes=f?await f.arrayBuffer():st.autoBeatmapPath?await window.desk.readBeatmapAsset(st.autoBeatmapPath,n):null;if(bytes&&!bytes.byteLength)return silentSample();const b=await decodeBytes(bytes);if(b)return b;}catch{}
    }
    return null;
  }
  async function skinSample(name){
    for(const ext of [".wav",".ogg",".mp3"]){
      try{
        let bytes=null;
        if(st.localSkinFiles){const f=st.localSkinFiles.find(x=>filePath(x).split("/").pop().toLowerCase()===(name+ext).toLowerCase());if(f)bytes=await f.arrayBuffer();}
        else if(st.remoteSkin)bytes=await window.desk.readTosuSkinAsset(name+ext);
        if(bytes&&!bytes.byteLength)return silentSample();
        const b=await decodeBytes(bytes);if(b)return b;
      }catch{}
    }
    return null;
  }
  function builtinSample(type){
    st.audio ||= new AudioContext();const rate=st.audio.sampleRate,len=Math.round(rate*(type==="finish"?.45:type==="slidertick"?.04:.09)),buf=st.audio.createBuffer(1,len,rate),d=buf.getChannelData(0);
    let seed=7;const noise=()=>((seed=(seed*1103515245+12345)&0x7fffffff)/0x3fffffff-1);
    for(let i=0;i<len;i++){const t=i/rate,env=Math.exp(-t*(type==="finish"?9:type==="clap"?45:60));
      d[i]=env*(type==="normal"?.55*Math.sin(2*Math.PI*1900*t)+.25*noise():type==="whistle"?.4*Math.sin(2*Math.PI*(1200+2600*t)*t):type==="clap"?.6*noise():type==="slidertick"?.3*Math.sin(2*Math.PI*3200*t):.35*noise()+.2*Math.sin(2*Math.PI*5200*t));}
    return buf;
  }
  function getSample(key,loader){if(!sampleCache.has(key))sampleCache.set(key,loader());return sampleCache.get(key);}
  async function soundFor(set,type,index){
    const base=type==="slidertick"?`${set}-slidertick`:`${set}-hit${type}`;
    if(index>0){const b=await getSample(`map:${base}${index>1?index:""}`,()=>mapSample(`${base}${index>1?index:""}`));if(b)return b;}
    const sk=await getSample(`skin:${st.remoteSkin||st.skin.name}:${base}`,()=>skinSample(base));if(sk)return sk;
    return getSample(`builtin:${type}`,async()=>builtinSample(type));
  }
  // an empty sample file (a skin or map silencing a sound) plays nothing, as in osu!
  function silentSample(){st.audio ||= new AudioContext();return st.audio.createBuffer(1,1,st.audio.sampleRate);}
  function timingAt(time){const timing=st.map.timing||[];let tp=null;for(let lo=0,hi=timing.length-1;lo<=hi;){const mid=(lo+hi)>>1;if(timing[mid].time<=time+5){tp=timing[mid];lo=mid+1;}else hi=mid-1;}return tp;}
  async function prepareHitsounds(){
    if(!st.map||!st.replay)return;
    const map=st.map,timing=map.timing||[],defSet=Math.max(1,SETS.indexOf(map.sampleSet));
    const token=(st.hsToken=(st.hsToken||0)+1);
    const plan=[];
    for(const ev of st.hitEvents){
      if(!ev.hit)continue;
      const n=map.notes[ev.index],f=String(n.raw||"").split(","),stdType=Number(f[3])||0,stdSlider=!!st.std&&!!(stdType&2),stdSpinner=!!st.std&&!!(stdType&8);
      // a slider's edges (head, each repeat, the end) each have their own sounds and sets (fields 8, 9)
      const edge=stdSlider?(ev.edge||0):0,edgeBits=stdSlider?String(f[8]||"").split("|")[edge]:undefined,edgeSet=stdSlider?String(f[9]||"").split("|")[edge]:undefined;
      const bits=edgeBits!==undefined&&edgeBits!==""&&Number.isFinite(Number(edgeBits))?Number(edgeBits):Number(f[4])||0;
      let ex=String((stdSlider?f[10]:stdSpinner?f[6]:f[5])||"").split(":");if(n.hold)ex=ex.slice(1);
      const es=String(edgeSet||"").split(":");
      const normalSet=Number(es[0])||Number(ex[0])||0,addSet=Number(es[1])||Number(ex[1])||0,idx=Number(ex[2])||0,vol=Number(ex[3])||0,file=ev.tick?"":ex[4]||"";
      // the timing point where the sound plays (a slider's later edges can fall under another one)
      const tp=timingAt(st.std&&(ev.edge||ev.tick||ev.kind)?ev.time:n.start);
      const set=SETS[normalSet||(tp&&tp.set)||defSet]||"normal",aset=SETS[addSet||normalSet||(tp&&tp.set)||defSet]||set;
      // "Skin only": no custom sample index and no keysound files, so every sound comes from the skin
      const skinOnly=($("#hitsoundSource")?.value||st.settings.replayHitsoundSource)==="skin";
      const index=skinOnly?0:idx||(tp?tp.index:0),volume=(vol||(tp?tp.volume:100)||100)/100;
      const sounds=[];
      if(ev.tick)sounds.push(await soundFor(set,"slidertick",index));
      else if(file&&!skinOnly){const b=await getSample(`file:${file}`,()=>mapSample(file.replace(/\.(wav|ogg|mp3)$/i,"")).then(x=>x||mapSample(file)));if(b)sounds.push(b);}
      else{sounds.push(await soundFor(set,"normal",index));if(bits&2)sounds.push(await soundFor(aset,"whistle",index));if(bits&4)sounds.push(await soundFor(aset,"finish",index));if(bits&8)sounds.push(await soundFor(aset,"clap",index));}
      if(token!==st.hsToken)return;
      plan.push({time:ev.time,volume,sounds:sounds.filter(Boolean)});
    }
    st.hitsounds=plan;st.soundAt=st.t;
  }
  function hitsoundGain(){const el=$("#hitsoundVolume");return clamp(Number(el?el.value:st.settings.replayHitsoundVolume??60)/100,0,1);}
  // during playback: play what the clock just passed
  function playHitsounds(from,to){
    if(!st.hitsounds||!st.audio||to<=from||to-from>250)return;
    const g=hitsoundGain();if(!g)return;
    let lo=0,hi=st.hitsounds.length;while(lo<hi){const mid=(lo+hi)>>1;if(st.hitsounds[mid].time<=from)lo=mid+1;else hi=mid;}
    for(let i=lo;i<st.hitsounds.length&&st.hitsounds[i].time<=to;i++){const h=st.hitsounds[i];for(const b of h.sounds){const src=st.audio.createBufferSource(),gain=st.audio.createGain();src.buffer=b;gain.gain.value=g*h.volume*.8;src.connect(gain);gain.connect(st.audio.destination);src.start();}}
  }

  // the replay's mods, from osu!'s mod bits, as osu! writes them
  function modText(bits){
    const names=[[1,"NF"],[2,"EZ"],[8,"HD"],[1024,"FL"],[1048576,"FI"],[256,"HT"],[16,"HR"],[512,"NC"],[64,"DT"],[16384,"PF"],[32,"SD"],[2097152,"RD"],[1073741824,"MR"],[33554432,"CO"],[536870912,"V2"]];
    const out=[];for(const [b,n] of names){if(!(bits&b))continue;if(n==="DT"&&(bits&512))continue;if(n==="SD"&&(bits&16384))continue;out.push(n);}
    return out.length?"+"+out.join(" "):"NM";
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
  const popcount=(n)=>{let c=0;while(n){n&=n-1;c++;}return c;};
  // how many times each key was pressed up to time t (counted once per replay, then looked up)
  function pressCounts(t){
    if(!st.replay)return[];
    if(!st.pressIndex||st.pressIndex.replay!==st.replay){
      const keys=st.map?st.map.keys:18,times=Array.from({length:keys},()=>[]);let prev=0;
      for(const f of st.replay.frames){const k=f.keys>>>0;for(let c=0;c<keys;c++)if((k&(1<<c))&&!(prev&(1<<c)))times[c].push(f.time);prev=k;}
      st.pressIndex={replay:st.replay,times};
    }
    return st.pressIndex.times.map((a)=>{let lo=0,hi=a.length;while(lo<hi){const m=(lo+hi)>>1;if(a[m]<=t)lo=m+1;else hi=m;}return lo;});
  }
  // a perfect play of a map, for previewing it: each note pressed on time, long notes held to the end
  function autoplayReplay(map,rate){
    const ev=[];for(const n of map.notes){ev.push([n.start,n.lane,1]);ev.push([n.hold?n.end:n.start+Math.min(70,60),n.lane,0]);}
    ev.sort((a,b)=>a[0]-b[0]||a[2]-b[2]);let k=0;const frames=[{time:-2000,keys:0}];
    for(const [t,c,dn] of ev){k=dn?(k|(1<<c)):(k&~(1<<c));if(frames.length&&frames[frames.length-1].time===t)frames[frames.length-1].keys=k;else frames.push({time:t,keys:k});}
    const n=map.notes.length;
    return{frames,rate:rate||1,player:"Preview",mods:0,score:1000000,maxCombo:n,perfect:true,counts:{geki:n,n300:0,katu:0,n100:0,n50:0,miss:0},beatmapHash:map.hash,preview:true};
  }
  async function previewFile(file){
    if(!file)return setLog("Hover a map in osu!'s song select first (tosu needs to be running).",true);
    try{
      setLog("Loading the map for a preview…");
      const bytes=await window.desk.readOsuFile(file);
      const map=core.parseMap(bytes);
      st.replay=autoplayReplay(map,1);
      st.autoBeatmapPath=file;
      $("#replayStatus").textContent=`Preview · ${file.split(/[\\/]/).pop()}`;$("#replayStatus").classList.add("ready");
      const pseudoFile={name:file.split(/[\\/]/).pop(),webkitRelativePath:file,arrayBuffer:async()=>bytes.buffer};
      await loadMapFile(pseudoFile,[],bytes);
      setTime(Math.max(-1500,(map.notes[0]?map.notes[0].start:0)-1500));
      setLog("Preview ready: a perfect play of the map with your skin. Press play.");
    }catch(e){setLog(e.message,true);}
  }

  function render() {
    const W=canvas.width,FH=canvas.height; ctx.clearRect(0,0,W,FH); ctx.fillStyle="#090b12";ctx.fillRect(0,0,W,FH);
    if(!st.map||!st.replay)return;
    if(st.std)return renderStd(W,FH);
    if(st.replay.mode===0){ctx.fillStyle="#c5cad7";ctx.font="600 28px Segoe UI, sans-serif";ctx.textAlign="center";ctx.fillText("This osu!standard replay can't be drawn (its map didn't read as osu!standard).",W/2,FH/2);ctx.textAlign="left";return;}
    // a tall (portrait) video: the HUD in a band above the stage, the keys in a band below it, and
    // the stage in between, as tall as it can be (so it comes out bigger than in a wide video)
    const portrait=FH>W,u=W/720,topBand=portrait?Math.round(FH*.13):0,botBand=portrait?Math.round(FH*.12):0,H=FH-topBand-botBand;
    ctx.save();if(topBand)ctx.translate(0,topBand);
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
    // combo, with the skin's combo font when it has one, at ComboPosition
    if($("#showCombo")?.checked!==false){
      const last=shown,combo=last?last.combo:0;
      if(combo>0){
        const age=st.t-last.time,pop=age<80?1.18-age/80*.18:1,cy=(Number(ini.ComboPosition)||111)*U,digits=String(combo).split("").map(Number);
        if(skin.comboDigits){
          const imgs=digits.map(d=>skin.comboDigits[d]),h=dispH(imgs[0])*S*pop,ws=imgs.map(im=>dispW(im)*S*pop),ov=skin.comboOverlap*S*pop;
          const total=ws.reduce((a,b)=>a+b,0)-ov*(ws.length-1);let x=left+fieldW/2-total/2;
          imgs.forEach((im,j)=>{drawTexture(im,x,cy-h/2,ws[j],h);x+=ws[j]-ov;});
        }else{ctx.save();ctx.font=`800 ${Math.round(30*S*1.6*pop)}px Segoe UI, sans-serif`;ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillStyle=skinColor(ini.ColourCombo,"rgba(255,255,255,.92)");ctx.shadowColor="rgba(0,0,0,.6)";ctx.shadowBlur=6;ctx.fillText(String(combo),left+fieldW/2,cy);ctx.restore();}
      }
    }
    for(let i=hitLo;i<st.hitEvents.length&&st.hitEvents[i].time<=st.t;i++){const ev=st.hitEvents[i],age=st.t-ev.time;
      if(skin.comboBurst&&ev.hit&&ev.combo>=50&&ev.combo%50===0&&age<450){const burstW=Math.min(fieldW*.55,620,portrait?Math.max(0,stageX-24):Infinity);if(burstW<60)continue;constburstH=burstW*skin.comboBurst.naturalHeight/skin.comboBurst.naturalWidth,y=H/2-burstH/2,style=Number(ini.ComboBurstStyle??1);if(style===0||style===2)drawTexture(skin.comboBurst,stageX-burstW-12,y,burstW,burstH);if(style===1||style===2)drawTexture(skin.comboBurst,left+fieldW+rightWidth+12,y,burstW,burstH);}
    }
    ctx.restore();
    // key overlay: each key lit while it's held, presses per key, and keys per second
    if($("#showKeys")?.checked!==false){
      const fr=st.replay.frames;let lo2=0,hi2=fr.length;while(lo2<hi2){const m=(lo2+hi2)>>1;if(fr[m].time<st.t-1000*(st.replay.rate||1))lo2=m+1;else hi2=m;}
      let kps=0,prevK=lo2>0?fr[lo2-1].keys>>>0:0;for(let i=lo2;i<fr.length&&fr[i].time<=st.t;i++){const k=fr[i].keys>>>0;kps+=popcount(k&~prevK);prevK=k;}
      const counts=pressCounts(st.t);
      // portrait: centred in the band under the stage, with the KPS beside the keys
      const kpsW=portrait?Math.round(110*u):0;
      const bw=portrait?Math.min(64*u,Math.max(28*u,(W-48*u-kpsW)/keys-8*u),botBand*.62):Math.min(64,Math.max(34,(W*.16)/keys)),gap=portrait?Math.round(8*u):8,total=keys*bw+(keys-1)*gap;
      const bx=portrait?Math.round((W-total+kpsW)/2):Math.min(W-total-48,left+fieldW+rightWidth+48),by=portrait?Math.round(topBand+H+(botBand-bw)/2):H-bw-70;
      ctx.save();ctx.font=`700 ${Math.round(bw*.3)}px Segoe UI, sans-serif`;ctx.textAlign="center";ctx.textBaseline="middle";
      for(let c=0;c<keys;c++){const x=bx+c*(bw+gap);roundRect(x,by,bw,bw,10*(portrait?u:1),press[c]?"rgba(182,243,255,.92)":"rgba(255,255,255,.1)");ctx.fillStyle=press[c]?"#0b0d14":"#e8ecf6";ctx.fillText(String(counts[c]),x+bw/2,by+bw/2);}
      if(portrait){ctx.font=`800 ${Math.round(22*u)}px Segoe UI, sans-serif`;ctx.textAlign="right";ctx.fillStyle="#e8ecf6";ctx.fillText(`${kps} KPS`,bx-gap*2,by+bw/2);}
      else{ctx.font="800 22px Segoe UI, sans-serif";ctx.textAlign="left";ctx.fillStyle="#e8ecf6";ctx.fillText(`${kps} KPS`,bx,by-22);}
      ctx.restore();
    }
    // replay HUD
    if($("#showHud").checked&&portrait){
      // portrait: a card across the top band: the map, the player, then the score and judgements
      const x0=Math.round(24*u),y0=Math.round(20*u),bwid=W-2*x0,bh=topBand-Math.round(36*u),pad=Math.round(20*u),maxW=bwid-2*pad;
      roundRect(x0,y0,bwid,bh,12*u,"rgba(5,7,12,.72)");
      ctx.save();ctx.textBaseline="alphabetic";ctx.textAlign="left";
      const line=(i)=>y0+pad+bh*[0.08,0.3,0.55,0.76][i];
      ctx.fillStyle="#fff";ctx.font=`700 ${Math.round(24*u)}px Segoe UI, sans-serif`;ctx.fillText(`${map.artist} — ${map.title}`,x0+pad,line(0),maxW);
      ctx.font=`500 ${Math.round(16*u)}px Segoe UI, sans-serif`;ctx.fillStyle="#c5cad7";ctx.fillText(`${st.replay.player}  ·  ${map.version}  ·  ${keys}K  ·  ${modText(st.replay.mods)}`,x0+pad,line(1),maxW);
      ctx.font=`700 ${Math.round(22*u)}px Segoe UI, sans-serif`;ctx.fillStyle="#bdefff";ctx.fillText(`${st.replay.score.toLocaleString()}  ·  ${st.replay.maxCombo}x`,x0+pad,line(2),maxW);
      ctx.font=`600 ${Math.round(14*u)}px Segoe UI, sans-serif`;ctx.fillStyle="#c5cad7";ctx.fillText(`MAX ${st.replay.counts.geki}   300 ${st.replay.counts.n300}   200 ${st.replay.counts.katu}   100 ${st.replay.counts.n100}   50 ${st.replay.counts.n50}   MISS ${st.replay.counts.miss}`,x0+pad,line(3),maxW);
      ctx.restore();
    }
    else if($("#showHud").checked){ctx.fillStyle="rgba(5,7,12,.72)";roundRect(48,42,Math.max(300,Math.min(700,stageX-96)),112,12,"rgba(5,7,12,.72)");ctx.fillStyle="#fff";ctx.font="700 26px Segoe UI, sans-serif";ctx.fillText(`${map.artist} — ${map.title}`,72,82,Math.max(250,Math.min(650,stageX-140)));ctx.font="500 18px Segoe UI, sans-serif";ctx.fillStyle="#c5cad7";ctx.fillText(`${st.replay.player}  ·  ${map.version}  ·  ${keys}K  ·  ${modText(st.replay.mods)}`,72,119,Math.max(250,Math.min(640,stageX-140)));ctx.textAlign="right";ctx.font="700 25px Segoe UI, sans-serif";ctx.fillStyle="#bdefff";ctx.fillText(`${st.replay.score.toLocaleString()}  ·  ${st.replay.maxCombo}x`,W-60,84);ctx.font="600 16px Segoe UI, sans-serif";ctx.fillStyle="#c5cad7";ctx.fillText(`MAX ${st.replay.counts.geki}   300 ${st.replay.counts.n300}   200 ${st.replay.counts.katu}   100 ${st.replay.counts.n100}   50 ${st.replay.counts.n50}   MISS ${st.replay.counts.miss}`,W-60,119);ctx.textAlign="left";}
    drawResults(W,FH);
    // timeline strip
    ctx.fillStyle="rgba(90,209,255,.9)";ctx.fillRect(0,FH-7,W*clamp(st.t/st.end,0,1),7);
  }

  // ---------- results at the end ----------
  // With "Results at the end" on, the replay holds on a results panel for about 5 seconds after the
  // last object (drawn on the canvas, so it's in exported videos too).
  const endScreenOn=()=>{if(st.replay&&st.replay.preview)return false;const el=$("#showEnd");return el?el.checked:st.settings.replayEndScreen!==false;};
  function computeEnd(){
    const rate=(st.replay&&st.replay.rate)||1,lastFrame=st.replay?st.replay.frames[st.replay.frames.length-1].time:0;
    st.resultsAt=Infinity;
    if(!st.map)return lastFrame+1800;
    const lastObject=st.std?st.std.last:st.map.length;
    if(st.replay&&endScreenOn()){st.resultsAt=lastObject+1000*rate;return st.resultsAt+5400*rate;}
    return Math.max(st.map.length,lastFrame)+1800;
  }
  function refreshEnd(){if(!st.replay)return;st.end=computeEnd();$("#seek").max=String(Math.ceil(st.end));if(st.t>st.end)st.t=st.end;$("#time").textContent=`${fmtTime(st.t)} / ${fmtTime(st.end)}`;render();}
  function resultData(){
    const r=st.replay,c=r.counts,mods=r.mods>>>0,silver=!!(mods&(8|1024|1048576)),rate=r.rate||1;
    let acc,grade,rows,ur=null;
    if(st.std){
      const total=c.n300+c.n100+c.n50+c.miss||1,r300=c.n300/total,r50=c.n50/total;
      acc=(300*c.n300+100*c.n100+50*c.n50)/(300*total)*100;
      grade=c.n300===total?"SS":r300>.9&&r50<.01&&!c.miss?"S":(r300>.8&&!c.miss)||r300>.9?"A":(r300>.7&&!c.miss)||r300>.8?"B":r300>.6?"C":"D";
      rows=[["300",c.n300,"#8fd4ff"],["100",c.n100,"#57e313"],["50",c.n50,"#ffb13c"],["MISS",c.miss,"#ff3b3b"]];
      const j=st.std.judged;if(j&&Number.isFinite(j.ur))ur=j.ur/rate;
    }else{
      const total=c.geki+c.n300+c.katu+c.n100+c.n50+c.miss||1;
      acc=(300*(c.geki+c.n300)+200*c.katu+100*c.n100+50*c.n50)/(300*total)*100;
      grade=acc>=100?"SS":acc>95?"S":acc>90?"A":acc>80?"B":acc>70?"C":"D";
      rows=JUDGEMENTS.map((name,i)=>[name,[c.geki,c.n300,c.katu,c.n100,c.n50,c.miss][i],["#c9f3ff","#ffe36e","#7ee37e","#5fa8ff","#c492ff","#ff5a5a"][i]]);
      const errs=[];st.noteHits.forEach((h,i)=>{if(h&&h.hitAt!=null)errs.push(h.hitAt-st.map.notes[i].start);});
      if(errs.length>1){const m=errs.reduce((a,b)=>a+b,0)/errs.length;ur=10*Math.sqrt(errs.reduce((a,b)=>a+(b-m)*(b-m),0)/errs.length)/rate;}
    }
    if(silver&&(grade==="SS"||grade==="S"))grade+="H";
    // .osr timestamps are .NET ticks (100 ns since the year 1)
    const ms=r.timestamp?(r.timestamp-621355968e9)/1e4:NaN,date=Number.isFinite(ms)&&ms>0?new Date(ms):null;
    return{acc,grade,rows,ur,date,pp:Number.isFinite(Number(st.playPP))&&st.playPP!=null?Number(st.playPP):null};
  }
  function drawResults(W,FH){
    if(!st.replay||!st.map||!(st.t>=st.resultsAt))return;
    const rate=st.replay.rate||1,a=clamp((st.t-st.resultsAt)/(450*rate),0,1),u=Math.min(W,FH)/1080,map=st.map,r=st.replay,d=resultData();
    const font=(w,px)=>`${w} ${Math.round(px)}px Outfit, Segoe UI, sans-serif`;
    ctx.save();ctx.globalAlpha=a;ctx.fillStyle="rgba(4,6,10,.82)";ctx.fillRect(0,0,W,FH);
    const cw=Math.min(W-48*u,1240*u),ch=Math.min(FH-48*u,FH>W?870*u:545*u),cx=(W-cw)/2,cy=(FH-ch)/2+(1-a)*30*u,pad=40*u;
    roundRect(cx,cy,cw,ch,22*u,"rgba(16,19,28,.96)");ctx.lineWidth=1.5*u;ctx.strokeStyle="rgba(255,255,255,.12)";ctx.stroke();
    ctx.textBaseline="alphabetic";ctx.textAlign="left";
    ctx.fillStyle="#fff";ctx.font=font(700,34*u);ctx.fillText(`${map.artist} — ${map.title}`,cx+pad,cy+pad+30*u,cw-2*pad);
    ctx.fillStyle="#c5cad7";ctx.font=font(500,21*u);ctx.fillText(`[${map.version}]${map.creator?`  ·  mapped by ${map.creator}`:""}${st.std?"":`  ·  ${map.keys}K`}`,cx+pad,cy+pad+64*u,cw-2*pad);
    ctx.fillStyle="#9aa3b5";ctx.font=font(500,19*u);ctx.fillText(`Played by ${r.player}  ·  ${modText(r.mods)}${d.date?`  ·  ${d.date.toLocaleString()}`:""}`,cx+pad,cy+pad+96*u,cw-2*pad);
    const tall=FH>W,top=cy+pad+130*u,gradeColour={SS:"#ffd94a",SSH:"#e6ecf5",S:"#ffcc22",SH:"#d4dbe6",A:"#6fe36f",B:"#4fa8ff",C:"#d66fff",D:"#ff5a5a"}[d.grade]||"#fff";
    // the grade, big, with the accuracy under it
    const gx=cx+pad+(tall?cw/2-pad:150*u),gy=top+(tall?190*u:200*u);
    ctx.textAlign="center";ctx.fillStyle=gradeColour;ctx.shadowColor=gradeColour;ctx.shadowBlur=30*u;ctx.font=font(900,(tall?230:250)*u);ctx.fillText(d.grade,gx,gy);ctx.shadowBlur=0;
    ctx.fillStyle="#fff";ctx.font=font(800,52*u);ctx.fillText(`${d.acc.toFixed(2)}%`,gx,gy+72*u);
    if(d.pp!=null){ctx.fillStyle="#ffce6e";ctx.font=font(800,34*u);ctx.fillText(`${Math.round(d.pp)}pp`,gx,gy+118*u);}
    // the numbers
    const sx=tall?cx+pad:cx+pad+340*u,sw=tall?cw-2*pad:cw-2*pad-340*u,sy=tall?gy+(d.pp!=null?170:130)*u:top+10*u;
    const stat=[["Score",r.score.toLocaleString()],["Max combo",`${r.maxCombo.toLocaleString()}x`],["Unstable rate",d.ur!=null?d.ur.toFixed(2):"—"]];
    const colW=sw/stat.length;
    stat.forEach(([k,v],i)=>{const x=sx+colW*i;ctx.textAlign="left";ctx.fillStyle="#9aa3b5";ctx.font=font(600,18*u);ctx.fillText(k.toUpperCase(),x,sy+20*u);ctx.fillStyle="#fff";ctx.font=font(800,36*u);ctx.fillText(v,x,sy+62*u,colW-12*u);});
    const per=d.rows.length>4?3:2,bw=(sw-(per-1)*14*u)/per,bh=74*u,by=sy+100*u;
    d.rows.forEach(([name,n,col],i)=>{const x=sx+(i%per)*(bw+14*u),y=by+Math.floor(i/per)*(bh+14*u);roundRect(x,y,bw,bh,12*u,"rgba(255,255,255,.06)");
      ctx.fillStyle=col;ctx.fillRect(x,y+12*u,5*u,bh-24*u);ctx.textAlign="left";ctx.font=font(700,22*u);ctx.fillText(name,x+22*u,y+bh/2+8*u);
      ctx.textAlign="right";ctx.fillStyle="#fff";ctx.font=font(800,34*u);ctx.fillText(String(n),x+bw-20*u,y+bh/2+12*u);});
    ctx.restore();
  }
  function renderStd(W,FH){
    const map=st.map,r=st.replay;
    window.MFReplayStd.draw(ctx,W,FH,st.t,st.std,{skin:(st.skin&&st.skin.std)||{},bg:st.bg,showHud:$("#showHud").checked,showCombo:$("#showCombo").checked,showKeys:$("#showKeys").checked,showHeat:$("#showHeat").checked,
      info:{line1:`${map.artist} — ${map.title}`,line2:`${r.player}  ·  ${map.version}  ·  ${modText(r.mods)}  ·  ${r.score.toLocaleString()}  ·  ${r.maxCombo}x`}});
    drawResults(W,FH);
    ctx.fillStyle="rgba(90,209,255,.9)";ctx.fillRect(0,FH-7,W*clamp(st.t/st.end,0,1),7);
  }
  function updateReady(){const ready=!!(st.replay&&st.map);$("#play").disabled=!ready;$("#seek").disabled=!ready;$("#exportVideo").disabled=!ready||st.exporting;$("#back").disabled=!ready;$("#forward").disabled=!ready;$("#empty").hidden=ready;$("#rebuildMapIndex").disabled=!st.replay;}

  async function loadReplayBuffer(buffer,name){
    try{
      $("#replayStatus").textContent=`Loading ${name}…`;
      $("#mapStatus").textContent="Waiting for replay data…";
      setLog("Loading replay…");
      await new Promise(requestAnimationFrame);
      st.replay=core.parseOsr(buffer,{std:true});
      buildReplayHits();
      if(st.map&&st.map.hash.toLowerCase()!==st.replay.beatmapHash.toLowerCase()){st.map=null;st.autoBeatmapPath="";st.mapFiles=[];st.selectedMapFile=null;st.music=null;$("#title").textContent="Finding this replay’s beatmap…";}
      $("#replayStatus").textContent=`${st.replay.player} · ${st.replay.mode===0?`osu! ${modText(st.replay.mods)}`:st.replay.rate===1?"NM":st.replay.rate+"x"} · ${name}`;
      $("#replayStatus").classList.add("ready");
      st.end=computeEnd();
      setLog(`Replay loaded · ${st.replay.frames.length.toLocaleString()} frames`);
      updateReady();$("#seek").max=String(Math.ceil(st.end));setTime(0);render();
      if(st.map)$("#mapStatus").textContent=mapLabel(st.map);
      else if(st.settings.replayFolder) await findBeatmapForReplay();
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
    try{const data=await window.desk.readReplayFile(file);st.playPP=null;await loadReplayBuffer(data,name);}
    catch(e){setLog(e.message,true);}
  }
  function setTime(value){if(st.exporting)return;st.t=clamp(value,-1500,st.end);$("#seek").value=String(Math.max(0,Math.round(st.t)));$("#time").textContent=`${fmtTime(st.t)} / ${fmtTime(st.end)}`;render();}
  function frame(now){requestAnimationFrame(frame);if(st.playing&&!st.exporting){const delta=Math.min(80,now-st.startedAt);st.startedAt=now;const before=st.t;st.t+=delta*st.playRate*(st.replay?st.replay.rate:1);playHitsounds(before,st.t);if(st.t>=st.end){st.t=st.end;pause();}$("#seek").value=String(Math.round(st.t));$("#time").textContent=`${fmtTime(st.t)} / ${fmtTime(st.end)}`;render();} }
  function stopMusic(){if(st.source){try{st.source.stop();}catch{}st.source.disconnect();st.source=null;}st.musicGain=null;}
  async function startMusic(){if(!st.music)return;st.audio ||= new AudioContext();if(st.audio.state==="suspended")await st.audio.resume();stopMusic();const source=st.audio.createBufferSource();source.buffer=st.music;source.playbackRate.value=st.playRate*(st.replay?st.replay.rate:1);const gain=st.audio.createGain();gain.gain.value=clamp(Number(st.settings.replayVolume??80)/100,0,1);source.connect(gain);gain.connect(st.audio.destination);if(st.recordDest)gain.connect(st.recordDest);const when=st.audio.currentTime+Math.max(0,-st.t/(1000*source.playbackRate.value)),offset=Math.max(0,st.t/1000);if(offset<st.music.duration)source.start(when,offset);st.source=source;st.musicGain=gain;}
  function play(){if(!st.replay||!st.map)return;st.playing=true;st.startedAt=performance.now();$("#play").textContent="Ⅱ";startMusic().catch(()=>{});}
  function pause(){st.playing=false;$("#play").textContent="▶";stopMusic();}
  function togglePlay(){if(st.exporting)return;st.playing?pause():play();}

  function cleanName(s){return String(s||"replay").replace(/[<>:"/\\|?*\x00-\x1f]/g,"_").replace(/\s+/g," ").trim().slice(0,100)||"replay";}
  // Video export: draws every frame off screen as fast as the PC can and encodes it with WebCodecs,
  // so it doesn't play in real time and nothing shows on screen while it works.
  async function pickVideoCodecs(width,height,fps){
    const bitrate=st.autoVideo?st.autoVideo.bitrate:Math.round(width*height*fps*0.11);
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
      const config={codec,sampleRate,numberOfChannels,bitrate:st.autoVideo?st.autoVideo.audioBitrate:192_000};
      try{const r=await AudioEncoder.isConfigSupported(config);if(r.supported)return {config:r.config,muxCodec};}catch{}
    }
    return null;
  }
  function setExportProgress(p,text){
    if(st.autoVideo&&window.desk.autoVideoProgress&&p>=0)window.desk.autoVideoProgress(p,text);
    $("#exportStatus").textContent=text;
    const bar=$("#exportBar");if(bar){bar.hidden=p<0;bar.querySelector("i").style.width=`${Math.round(clamp(p,0,1)*100)}%`;}
  }
  async function exportVideo(){
    if(st.exporting||!st.replay||!st.map)return;
    if(!window.VideoEncoder||!window.VideoFrame)return setLog("This system can't encode video.",true);
    st.exporting=true;st.cancelExport=false;pause();updateReady();
    $("#cancelExport").hidden=false;setExportProgress(0,"Preparing…");
    // "1080" is 1920×1080; "p1080" is the tall (portrait) 1080×1920
    const res=String($("#resolution").value),tall=res.startsWith("p"),side=Number(res.replace(/^p/,"")),wide=Math.round(side*16/9/2)*2;
    const width=tall?side:wide,height=tall?wide:side,fps=Number($("#fps").value);
    const savedT=st.t,step=1000/fps*Number($("#speed").value)*(st.replay.rate||1),startT=-1500,endT=st.end;
    const frames=Math.max(1,Math.ceil((endT-startT)/step)+1),duration=frames/fps;
    let videoEncoder=null,audioEncoder=null,failure=null;
    const off=document.createElement("canvas");off.width=width;off.height=height;
    try{
      const vid=await pickVideoCodecs(width,height,fps);
      if(!vid)throw new Error("No video encoder is available on this PC.");
      // the song, sped up like playback, mixed off screen
      let audioBuf=null,aud=null;
      if(!st.hitsounds)await prepareHitsounds().catch(()=>{});
      const hs=hitsoundGain()>0&&st.hitsounds&&st.hitsounds.length?st.hitsounds:null;
      if((st.music||hs)&&window.AudioEncoder&&window.OfflineAudioContext){
        setExportProgress(0,"Preparing audio…");
        const rate=48000,ch=st.music?Math.min(2,st.music.numberOfChannels)||2:2,k=Number($("#speed").value)*(st.replay.rate||1);
        aud=await pickAudioCodec(vid.container,rate,ch);
        if(aud){
          const oc=new OfflineAudioContext(ch,Math.ceil(duration*rate),rate);
          if(st.music){
            const src=oc.createBufferSource();src.buffer=st.music;src.playbackRate.value=k;
            const gain=oc.createGain();gain.gain.value=clamp(Number(st.settings.replayVolume??80)/100,0,1);
            src.connect(gain);gain.connect(oc.destination);src.start(-startT/1000/k,0);
          }
          if(hs){
            // each hit's sounds at the moment of the hit in the video (hitsounds aren't sped up)
            const g=hitsoundGain();
            for(const h of hs){const at=(h.time-startT)/1000/k;if(at<0||at>duration)continue;
              for(const b of h.sounds){const src=oc.createBufferSource(),gain=oc.createGain();src.buffer=b;gain.gain.value=g*h.volume*.8;src.connect(gain);gain.connect(oc.destination);src.start(at);}}
          }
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
        while(st.autoPaused&&!st.cancelExport)await new Promise(r=>setTimeout(r,300));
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
      const saved=st.autoVideo?st.autoVideo.done(target.buffer,vid.container,width,height,fps,duration):await window.desk.saveReplayVideo(target.buffer,name);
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

  $("#previewHovered").addEventListener("click",async()=>{const i=await window.desk.toolsInfo();previewFile(i&&i.map&&i.map.file);});
  $("#showKeys").addEventListener("change",render);
  $("#showEnd").addEventListener("change",e=>{st.settings.replayEndScreen=e.target.checked;try{window.desk.setSettings({replayEndScreen:e.target.checked});}catch{}refreshEnd();});
  $("#showHeat").addEventListener("change",e=>{st.settings.replayHeatmap=e.target.checked;try{window.desk.setSettings({replayHeatmap:e.target.checked});}catch{}render();});
  $("#replayFile").addEventListener("change",async e=>{const file=e.target.files&&e.target.files[0];if(file){st.playPP=null;await loadReplayBuffer(await file.arrayBuffer(),file.name);}});
  $("#pickReplayFolder").addEventListener("click",async()=>{setLog("Choose your osu! replay folder…");try{const result=await window.desk.pickReplayFolder();if(!result)return;st.settings.replayFolder=result.path;$("#replayFolderPath").textContent="Scanning replay folder…";await refreshReplays(result.path);}catch(e){setLog(e.message,true);}});
  $("#refreshReplays").addEventListener("click",()=>refreshReplays().catch(e=>setLog(e.message,true)));
  $("#loadLatest").addEventListener("click",async()=>{setLog("Refreshing replay folder…");await refreshReplays();if(st.replayFiles&&st.replayFiles[0])await loadSavedReplay(st.replayFiles[0].path);});
  $("#loadSavedReplay").addEventListener("click",()=>loadSavedReplay($("#savedReplays").value));
  $("#rebuildMapIndex").addEventListener("click",()=>{if(st.replay)findBeatmapForReplay(true);});
  $("#mapFile").addEventListener("change",async e=>{const file=e.target.files&&e.target.files[0];if(!file)return;st.autoBeatmapPath="";try{await loadMapFile(file,[file]);}catch(err){setLog(err.message,true);}});
  $("#songsFolder").addEventListener("change",async e=>{if(!e.target.files.length)return;st.autoBeatmapPath="";try{await matchSongs(e.target.files);}catch(err){setLog(err.message,true);}});
  $("#skinFolder").addEventListener("change",async e=>{if(!e.target.files.length||!st.map)return;try{st.localSkinFiles=[...e.target.files];await useLocalSkin(st.localSkinFiles);}catch(err){setLog(err.message,true);}});
  $("#activeSkin").addEventListener("click",()=>{$("#skinPick").value="";pickSkin("");});
  // ---- the skin list: osu!'s Skins folder; the skin you pick is remembered and used every time ----
  async function fillSkinList(){
    try{
      const r=await window.desk.skinList();const sel=$("#skinPick");
      sel.innerHTML=`<option value="">osu!'s current skin</option>`+(r.skins||[]).map(n=>`<option value="${n.replace(/&/g,"&amp;").replace(/"/g,"&quot;")}">${n.replace(/&/g,"&amp;").replace(/</g,"&lt;")}</option>`).join("");
      st.skinNames=r.skins||[];
      const want=(st.settings&&st.settings.replaySkin)||"";
      sel.value=st.skinNames.includes(want)?want:"";
      sel.title=r.dir?`The skins in ${r.dir}. The one you pick is used every time`:"osu!'s Skins folder wasn't found";
    }catch{}
  }
  // a skin from the Skins folder, as files the skin loader understands (each read when it's needed)
  async function namedSkinFiles(name){
    const rels=await window.desk.skinFiles(name);
    return rels.map(rel=>{let cache=null;const get=async()=>cache||(cache=await window.desk.skinFile(name,rel));return{name:rel.split("/").pop(),webkitRelativePath:`${name}/${rel}`,arrayBuffer:async()=>{const b=await get();return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);},text:async()=>new TextDecoder().decode(await get())};});
  }
  // osu!'s own mania scroll speed and direction, from tosu (the renderer starts with them; moving the
  // slider overrides the speed for this window)
  let scrollTouched=false;
  async function gameScroll(){
    try{
      const r=await fetch(`http://${st.host}/json/v2`,{cache:"no-store"});if(!r.ok)return null;
      const d=await r.json(),m=d&&d.settings&&d.settings.mania;if(!m)return null;
      const speed=Math.round(Number(m.scrollSpeed));
      const up=!!(m.scrollDirection&&/up/i.test(m.scrollDirection.name||""));
      st.gameUp=up;
      if(speed>=1&&speed<=40&&!scrollTouched&&!(st.settings&&st.settings.replayScrollGame===false)){$("#scrollSpeed").value=String(speed);$("#scrollOut").textContent=String(speed);}
      if(st.skin){st.up=up||!!st.skin.upsideDown;$("#upscroll").checked=st.up;}
      render();
      return {speed,up};
    }catch{return null;}
  }
  async function useDefaultSkin(){
    if(!st.map) return;
    // a replay video for Discord: the skin you play with (osu!'s current skin), unless set otherwise
    if(st.autoSkinGame){await useActiveSkin();if(st.remoteSkin)return;}
    // the list may still be filling in: the saved choice counts then
    const want=$("#skinPick").value||(!st.skinNames&&st.settings&&st.settings.replaySkin)||"";
    if(st.localSkinFiles) return useLocalSkin(st.localSkinFiles);
    if(want){try{st.localSkinFiles=await namedSkinFiles(want);return useLocalSkin(st.localSkinFiles);}catch(e){setLog(`Couldn't load ${want}: ${e.message}`,true);}}
    return useActiveSkin();
  }
  async function pickSkin(name){
    st.localSkinFiles=null;st.settings=st.settings||{};st.settings.replaySkin=name;
    try{window.desk.setSettings({replaySkin:name});}catch{}
    st.hitsounds=null;
    if(st.map){await useDefaultSkin();prepareHitsounds().catch(()=>{});render();}
  }
  $("#skinPick").addEventListener("change",e=>pickSkin(e.target.value));
  $("#play").addEventListener("click",togglePlay);$("#back").addEventListener("click",()=>{setTime(st.t-5000);if(st.playing)startMusic();});$("#forward").addEventListener("click",()=>{setTime(st.t+5000);if(st.playing)startMusic();});
  $("#seek").addEventListener("input",e=>{setTime(Number(e.target.value));if(st.playing)startMusic();});
  $("#speed").addEventListener("input",e=>{$("#speedOut").textContent=`${Number(e.target.value).toFixed(2)}×`;st.playRate=Number(e.target.value);if(st.playing)startMusic();});
  $("#scrollSpeed").addEventListener("input",e=>{scrollTouched=true;$("#scrollOut").textContent=String(e.target.value);render();});
  $("#hitsoundSource").addEventListener("change",e=>{st.settings.replayHitsoundSource=e.target.value;window.desk.setSettings({replayHitsoundSource:e.target.value});st.hitsounds=null;prepareHitsounds().catch(()=>{});});
  $("#hitsoundVolume").addEventListener("input",e=>{const value=Number(e.target.value);st.settings.replayHitsoundVolume=value;$("#hitsoundVolumeOut").textContent=`${value}%`;window.desk.setSettings({replayHitsoundVolume:value});});$("#showCombo").addEventListener("change",render);
  $("#volume").addEventListener("input",e=>{const value=Number(e.target.value);st.settings.replayVolume=value;$("#volumeOut").textContent=`${value}%`;if(st.musicGain)st.musicGain.gain.value=value/100;window.desk.setSettings({replayVolume:value});});
  $("#upscroll").addEventListener("change",()=>{st.up=$("#upscroll").checked;render();});$("#showHud").addEventListener("change",render);$("#showHits").addEventListener("change",render);$("#exportVideo").addEventListener("click",exportVideo);$("#cancelExport").addEventListener("click",()=>{st.cancelExport=true;});
  document.addEventListener("keydown",e=>{if(e.code==="Space"&&!/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)){e.preventDefault();togglePlay();}if(e.key==="ArrowLeft")setTime(st.t-5000);if(e.key==="ArrowRight")setTime(st.t+5000);});
  $("#speedOut").textContent="1.00×";$("#scrollOut").textContent="20";
  window.desk.getSettings().then(s=>{st.settings=s||{};st.host=s.tosuHost||st.host;const volume=clamp(Number(s.replayVolume??80),0,100);$("#volume").value=String(volume);$("#volumeOut").textContent=`${volume}%`;$("#hitsoundSource").value=s.replayHitsoundSource==="skin"?"skin":"map";$("#showHeat").checked=!!s.replayHeatmap;$("#showEnd").checked=s.replayEndScreen!==false;refreshEnd();const hv=clamp(Number(s.replayHitsoundVolume??60),0,100);$("#hitsoundVolume").value=String(hv);$("#hitsoundVolumeOut").textContent=`${hv}%`;if(s.replayFolder)refreshReplays(s.replayFolder).catch(e=>setLog(e.message,true));fillSkinList();gameScroll();});
  window.desk.getTosuState().then(s=>{$("#tosuBadge").textContent=s&&s.label||"tosu status unavailable";$("#tosuBadge").classList.toggle("online",!!(s&&s.code==="running"));});
  window.desk.on("beatmapSearchProgress",p=>{$("#mapStatus").textContent=`Building beatmap index… ${p.checked}/${p.total} files`;});
  updateReady();setTime(0);requestAnimationFrame(frame);
  // ?embed=1: just the picture and the controls, for the Library's preview panel
  const EMBED=new URLSearchParams(location.search).has("embed");
  if(EMBED){
    document.body.classList.add("embed");
    const mini=document.createElement("span");mini.className="embedMini";
    mini.innerHTML=`<label title="Scroll speed">Scroll <input id="eScroll" type="range" min="1" max="40" step="1" value="${$("#scrollSpeed").value}"></label><label title="Speed">Speed <input id="eSpeed" type="range" min="0.5" max="2" step="0.05" value="1"><output id="eSpeedOut">1.00×</output></label>`;
    $("#controls").appendChild(mini);
    $("#eScroll").addEventListener("input",e=>{$("#scrollSpeed").value=e.target.value;$("#scrollSpeed").dispatchEvent(new Event("input"));});
    $("#eSpeed").addEventListener("input",e=>{$("#eSpeedOut").textContent=`${Number(e.target.value).toFixed(2)}×`;$("#speed").value=e.target.value;$("#speed").dispatchEvent(new Event("input"));});
    // the Library sends the next map to preview without reloading the page
    window.addEventListener("message",e=>{const m=e.data;if(!m||m.kmt!=="preview")return;if(m.file)embedPreview(m.file);else if(m.stop&&st.playing)togglePlay();});
  }
  async function embedPreview(file){
    if(st.playing)togglePlay();
    await previewFile(file);
    // start at once, a moment before the first note
    if(EMBED&&st.map&&!st.playing&&!$("#play").disabled)togglePlay();
  }
  {const pv=new URLSearchParams(location.search).get("preview");if(pv)setTimeout(()=>EMBED?embedPreview(pv):previewFile(pv),300);}
  // ?replay=<file>: a replay from the replay vault (the analysis page's Watch replay)
  async function vaultReplay(file){
    try{
      setLog("Loading the replay from the vault…");
      const r=await window.desk.readVaultReplay(file);
      st.playPP=r.pp!=null?r.pp:null;
      if(r.map){
        // its map first, so the replay doesn't go looking for it
        const bytes=await window.desk.readOsuFile(r.map);
        st.autoBeatmapPath=r.map;
        const pseudoFile={name:r.map.split(/[\\/]/).pop(),webkitRelativePath:r.map,arrayBuffer:async()=>bytes.buffer};
        const replay=core.parseOsr(r.bytes.buffer.slice(r.bytes.byteOffset,r.bytes.byteOffset+r.bytes.byteLength),{std:true});
        st.replay=replay;await loadMapFile(pseudoFile,[],bytes);
      }
      const ok=await loadReplayBuffer(r.bytes.buffer.slice(r.bytes.byteOffset,r.bytes.byteOffset+r.bytes.byteLength),r.name);
      if(ok&&st.map){setTime(Math.max(-1500,(st.map.notes[0]?st.map.notes[0].start:0)-1500));setLog("Replay ready from the vault. Press play.");}
      else if(ok&&!r.map&&!st.settings.replayFolder)setLog("Replay loaded. Choose its map below (or your osu! replay folder, so maps are found by themselves).",true);
    }catch(e){setLog(e.message,true);}
  }
  {const rp=new URLSearchParams(location.search).get("replay");if(rp)setTimeout(()=>vaultReplay(rp),300);}

  // ?auto=1: a hidden window that renders a great play's replay for Discord (main.js renderAutoVideo).
  // The replay, its map and the skin load like ?replay=, then exportVideo() runs at a bitrate that
  // fits the upload limit, and hands the video to main instead of asking where to save it
  // sizes and frame rates, best first; a try that comes out too big goes down this list
  const AUTO_LADDER=[[1080,60],[1080,30],[720,60],[720,30],[480,30],[360,30],[360,24],[270,24],[240,20]];
  const ladderWidth=side=>Math.round(side*16/9/2)*2;
  async function autoVideoRender(job,plan){
    const rate=st.replay.rate||1,dur=Math.max(1,(st.end+1500)/1000/rate),scale=plan.scale||1;
    // bits: 92% of the limit (room for the container), less ~8% as the encoder goes over its bitrate a bit
    const budget=job.maxMB*8e6*0.85*scale;
    const audioBitrate=budget/dur>1_500_000?128_000:budget/dur>600_000?96_000:budget/dur>300_000?64_000:48_000;
    const bitrate=Math.floor((budget-audioBitrate*dur)/dur);
    const pixels=i=>ladderWidth(AUTO_LADDER[i][0])*AUTO_LADDER[i][0]*AUTO_LADDER[i][1];
    // the biggest size and frame rate (up to the ones set) that still gets enough bits per pixel; a
    // retry goes further down by how much the last try was over (encoders keep a minimum quality, so a
    // lower bitrate alone often isn't smaller)
    let rung=AUTO_LADDER.findIndex(([side,fps])=>side<=job.res&&fps<=job.fps);
    if(rung<0)rung=AUTO_LADDER.length-1;
    if(plan.rung!=null)rung=Math.max(rung,plan.rung+Math.max(1,Math.ceil(Math.log((plan.over||1)*1.1)/Math.log(1.7))));
    while(rung<AUTO_LADDER.length-1&&bitrate<pixels(rung)*0.018)rung++;
    if(rung>=AUTO_LADDER.length||bitrate<Math.max(40_000,pixels(AUTO_LADDER.length-1)*0.018))return {ok:false,tooBig:true};
    const [side,fps]=AUTO_LADDER[rung];
    const sel=$("#resolution");if(![...sel.options].some(o=>o.value===String(side)))sel.add(new Option(`${side}p`,String(side)));
    sel.value=String(side);
    const fpsSel=$("#fps");if(![...fpsSel.options].some(o=>o.value===String(fps)))fpsSel.add(new Option(String(fps)));
    fpsSel.value=String(fps);$("#speed").value="1";
    const vbr=Math.round(Math.min(bitrate,8_000_000,pixels(rung)*0.11));
    let out=null;
    st.autoVideo={bitrate:vbr,audioBitrate,done:(buffer,container,width,height,fps,duration)=>{out={ok:true,buffer,container,width,height,fps,duration,bitrate:vbr,scale,rung};return true;}};
    try{await exportVideo();}finally{st.autoVideo=null;}
    return out||{ok:false,error:$("#log").textContent||$("#exportStatus").textContent||"render failed"};
  }
  async function autoVideo(){
    const job=await window.desk.autoVideoJob();
    if(!job)return;
    try{
      st.settings=(await window.desk.getSettings())||{};
      st.host=st.settings.tosuHost||st.host;
      st.autoSkinGame=st.settings.discordVideoSkin!=="renderer";
      await gameScroll();
      const bytes=await window.desk.readOsuFile(job.map);
      const buf=job.bytes.buffer.slice(job.bytes.byteOffset,job.bytes.byteOffset+job.bytes.byteLength);
      st.autoBeatmapPath=job.map;
      st.replay=core.parseOsr(buf,{std:true});
      await loadMapFile({name:job.map.split(/[\\/]/).pop(),webkitRelativePath:job.map,arrayBuffer:async()=>bytes.buffer},[],bytes);
      if(!(await loadReplayBuffer(buf,job.name))||!st.map)throw new Error($("#log").textContent||"the replay didn't load");
      if(!st.hitsounds)await prepareHitsounds().catch(()=>{});
      let plan={scale:1};
      for(let i=0;i<4;i++){
        const next=await window.desk.autoVideoResult(await autoVideoRender(job,plan));
        if(!next||!next.retry)return;
        plan=next.retry;
      }
    }catch(e){window.desk.autoVideoResult({ok:false,error:(e&&e.message)||String(e)});}
  }
  if(new URLSearchParams(location.search).has("auto")){if(window.desk.on)window.desk.on("autoVideoPause",p=>{st.autoPaused=!!p;});setTimeout(autoVideo,300);}
})();
