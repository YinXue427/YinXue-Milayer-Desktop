/* ============================================================
   歌词解析（LRC / YRC）
   ============================================================ */

function parseLrc(text){
  const out=[];
  text.split(/\r?\n/).forEach(raw=>{
    const stamps=[...raw.matchAll(/\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g)];
    if(!stamps.length)return;
    const content=raw.replace(/\[[^\]]*\]/g,'').trim();
    if(!content)return;
    const startM = stamps[0];
    const t = (+startM[1])*60 + (+startM[2]) + (startM[3] ? parseInt(startM[3].padEnd(3,'0'),10)/1000 : 0);
    let endT = null;
    if (stamps.length > 1) { const endM = stamps[1]; endT = (+endM[1])*60 + (+endM[2]) + (endM[3] ? parseInt(endM[3].padEnd(3,'0'),10)/1000 : 0); }
    out.push({ t, text: content, endT });
  });
  return out.sort((a,b)=>a.t-b.t);
}

function parseYRC(rawText) {
  const lines = [];
  if (!rawText) return lines;
  const rows = rawText.split(/\r?\n/);
  const lineRe = /^\[(\d+),(\d+)\](.*)$/;
  const charRe = /\((\d+),(\d+),(\d+)\)([^()]*)/g;

  for (const row of rows) {
    const trimmed = row.trim();
    if (!trimmed || trimmed.startsWith('{')) continue; 
    const lineMatch = trimmed.match(lineRe);
    if (!lineMatch) continue;

    const lineStartMs = parseInt(lineMatch[1], 10);
    const lineDurMs = parseInt(lineMatch[2], 10);
    const body = lineMatch[3];

    const chars = [];
    let charMatch;
    charRe.lastIndex = 0;
    while ((charMatch = charRe.exec(body)) !== null) {
      const sylStartMs = parseInt(charMatch[1], 10);
      const sylDurMs = parseInt(charMatch[2], 10);
      const type = parseInt(charMatch[3], 10); 
      const text = charMatch[4];
      if (!text || type !== 0) continue; 
      
      chars.push({ start: sylStartMs / 1000, dur: sylDurMs / 1000, text });
    }

    for (let i = 0; i < chars.length; i++) {
      if (i < chars.length - 1) {
        const maxDur = chars[i + 1].start - chars[i].start;
        if (chars[i].dur > maxDur || chars[i].dur <= 0) chars[i].dur = maxDur;
      } else {
        const maxDur = (lineStartMs + lineDurMs) / 1000 - chars[i].start;
        if (chars[i].dur > maxDur || chars[i].dur <= 0) chars[i].dur = maxDur;
      }
      if (chars[i].dur < 0.05) chars[i].dur = 0.05;
    }

    if (chars.length) {
      lines.push({
        t: lineStartMs / 1000,
        endT: (lineStartMs + lineDurMs) / 1000,
        text: chars.map(c=>c.text).join(''),
        chars
      });
    }
  }
  return lines;
}


/* 翻译 / 音译 LRC → { 秒: 文本 }，用于按时间轴并到主歌词行上 */
function parseLrcMap(text){
  const map=[];
  if(!text) return map;
  text.split(/\r?\n/).forEach(raw=>{
    const m=raw.match(/^\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\](.*)$/);
    if(!m) return;
    const t=(+m[1])*60+(+m[2])+(m[3]?parseInt(m[3].padEnd(3,'0'),10)/1000:0);
    const txt=(m[4]||'').trim();
    if(txt) map.push({t,text:txt});
  });
  return map.sort((a,b)=>a.t-b.t);
}

/* 把翻译/音译贴到主歌词行（容差 0.7s，逐行取最近的一条） */
function attachTrans(lines, tmap, rmap){
  if(!lines||!lines.length) return;
  const pick=(map,t)=>{
    if(!map||!map.length) return '';
    let best='', bd=0.7;
    /* 双向扫描：翻译行时间通常与主行一致，但偶有 0.1~0.4s 偏移 */
    for(let i=0;i<map.length;i++){
      const d=Math.abs(map[i].t-t);
      if(d<bd){ bd=d; best=map[i].text; }
    }
    return best;
  };
  lines.forEach(l=>{
    if(l.tr===undefined) l.tr = pick(tmap,l.t);
    if(l.ro===undefined) l.ro = pick(rmap,l.t);
  });
}

/* ---------- 歌词本地缓存：最近 12 首，秒开且离线可见 ---------- */
var LYRIC_CACHE_MAX = 12;

function lyricCacheGet(nid) {
  if (nid == null) return null;
  var c = Store.get('lyric_' + nid, null);
  return (c && (c.lrc || c.yrc)) ? c : null;
}

function lyricCacheSet(nid, payload) {
  if (nid == null) return;
  var idx = Store.get('lyric_cache_index', []) || [];
  idx = idx.filter(function (x) { return String(x) !== String(nid); });
  idx.unshift(String(nid));
  while (idx.length > LYRIC_CACHE_MAX) {
    var dead = idx.pop();
    try { localStorage.removeItem('yin_lyric_' + dead); } catch (e) {}
  }
  Store.set('lyric_cache_index', idx);
  Store.set('lyric_' + nid, payload);
}

async function loadNeteaseLyric(song) {
  if (!song || !isOnlineSource(song.source) || song._lyricLoaded) return;
  song._lyricLoaded = true;
  const lKey = song.source + ':' + song.nid;
  try {
    let data = lyricCacheGet(lKey);
    if (!data) {
      const res = await API.fetchFor(song.source, `/lyric/new?id=${song.nid}`);
      data = await res.json();
      if (data && (data.lrc || data.yrc)) {
        lyricCacheSet(lKey, {
          yrc: data.yrc || null,
          lrc: data.lrc || null,
          tlyric: data.tlyric || null,
          romalrc: data.romalrc || null
        });
      }
    }
    
    const tmap = parseLrcMap(data && data.tlyric && data.tlyric.lyric);
    const rmap = parseLrcMap(data && data.romalrc && data.romalrc.lyric);

    if (data && data.yrc && data.yrc.lyric) {
      const yrcLines = parseYRC(data.yrc.lyric);
      if (yrcLines.length) {
        attachTrans(yrcLines, tmap, rmap);
        song.lyrics = yrcLines;
        song.lyricsType = 'yrc';
        song.hasTrans = tmap.length > 0;
        return;
      }
    }
    
    if (data && data.lrc && data.lrc.lyric) {
      const lines = parseLrc(data.lrc.lyric);
      if (lines.length) {
        attachTrans(lines, tmap, rmap);
        song.lyrics = lines;
        song.lyricsType = 'lrc';
        song.hasTrans = tmap.length > 0;
      }
    }
  } catch(e) { song._lyricLoaded = false; }
}
