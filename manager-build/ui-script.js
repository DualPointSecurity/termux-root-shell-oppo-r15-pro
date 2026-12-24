var $=function(id){return document.getElementById(id)};
var esc=function(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})};

// Async root socket bridge: all I/O runs off the WebView UI thread.
var pending={}, REQID=1;
window.__rootCb=function(id,res){ var f=pending[id]; if(f){ delete pending[id]; try{ f(res); }catch(e){} } };
function call(line){
  return new Promise(function(done){
    var id=REQID++;
    pending[id]=done;
    try{ ROOT.async(line,id); }
    catch(e){ delete pending[id]; done('-1\nbridge: '+e); }
  });
}
function api(line){
  return call(line).then(function(r){
    var i=r.indexOf('\n');
    var code=parseInt(r.slice(0,i<0?undefined:i),10);
    return {code:isNaN(code)?-1:code, body:i<0?'':r.slice(i+1)};
  });
}
function b64d(s){ try{ return decodeURIComponent(escape(atob(s))); }catch(e){ try{ return atob(s); }catch(e2){ return ''; } } }
function b64e(s){ return btoa(unescape(encodeURIComponent(s))); }

var APPS=[], PERMS={}, FILTER='all', TAB='super', STATUS={}, DAEMON=false, MGRUID=-1;
var MODULES=[], PROMPT=null, TOAST=null, SHOW=120, PERMVER=0, RENDERKEY='', RENDERTIMER=null;
var LAST={dot:'',sub:'',status:'',offline:null};

function toast(t){ var el=$('toast'); el.textContent=t; el.className='on'; clearTimeout(TOAST); TOAST=setTimeout(function(){el.className=''},1600); }
function hue(uid){ return (uid*47)%360; }

function tab(t){
  TAB=t;
  ['super','mod','set'].forEach(function(x){ $('v-'+x).className='view'+(x===t?' on':''); $('n-'+x).className=(x===t?'on':''); });
  if(t==='mod') loadModules();
  if(t==='set') refreshStatus();
}
function setFilter(f){
  FILTER=f; SHOW=120;
  var cs=$('chips').children;
  for(var i=0;i<cs.length;i++) cs[i].className='chip'+(cs[i].getAttribute('data-f')===f?' on':'');
  renderNow();
}

async function refreshStatus(){
  var r=await api('STATUS');
  var on=(r.code===0);
  DAEMON=on;
  var sb=$('setBoot'), stx=$('setBootTxt');
  if(sb){ sb.disabled=on; sb.style.opacity=on?'0.5':''; if(stx) stx.textContent=on?'Daemon running':'Start root daemon'; }
  var dot='dot '+(on?'on':'off');
  if(LAST.dot!==dot){ LAST.dot=dot; $('dot').className=dot; }
  var bar=$('offlineBar');
  if(LAST.offline!==on){ LAST.offline=on; if(bar) bar.style.display=on?'none':'block'; }
  if(!on){
    var sub='daemon offline · '+(r.body||'no response').slice(0,70);
    if(LAST.sub!==sub){ LAST.sub=sub; $('subt').textContent=sub; }
    var st='<span class="pill">offline</span>';
    if(LAST.status!==st){ LAST.status=st; $('status').innerHTML=st; }
    return;
  }
  STATUS={};
  r.body.trim().split(/\s+/).forEach(function(kv){ var p=kv.split('='); if(p.length===2) STATUS[p[0]]=p[1]; });
  var uid=parseInt(STATUS.manager_uid,10); if(isNaN(uid)) uid=-1;
  var changed=(uid!==MGRUID); MGRUID=uid;
  var s='uid 0 · pid '+STATUS.pid+' · '+STATUS.allow+' allowed';
  if(LAST.sub!==s){ LAST.sub=s; $('subt').textContent=s; }
  var h='<span class="pill ok">uid0='+esc(STATUS.uid0)+'</span>'+
    '<span class="pill">pid '+esc(STATUS.pid)+'</span>'+
    '<span class="pill">allow '+esc(STATUS.allow)+'</span>'+
    '<span class="pill">deny '+esc(STATUS.deny)+'</span>'+
    '<span class="pill">pending '+esc(STATUS.pending)+'</span>'+
    '<span class="pill">mgr '+esc(STATUS.manager_uid)+'</span>';
  if(LAST.status!==h){ LAST.status=h; $('status').innerHTML=h; }
  if(changed) renderNow();
}
async function ping(){ var r=await api('PING'); toast(r.code===0?'Daemon alive':'No daemon'); refreshStatus(); }
async function killDaemon(){ if(!confirm('Stop the root daemon?'))return; var r=await api('KILL'); toast(r.code===0?'Daemon stopped':'Not allowed'); refreshStatus(); }

async function bootDaemon(){
  if(!ROOT.boot){ toast('Boot bridge missing'); return; }
  var bs=document.getElementsByClassName('bootbtn');
  var orig=[];
  for(var i=0;i<bs.length;i++){ orig.push(bs[i].innerHTML); bs[i].disabled=true; bs[i].textContent='Gaining root…'; }
  toast('Gaining root and starting daemon…');
  setTimeout(async function(){
    var r='';
    try{ r=ROOT.boot(); }catch(e){ r='error: '+e; }
    for(var tries=0;tries<60;tries++){
      await refreshStatus();
      if(DAEMON){
        toast('Root daemon online');
        refreshAll();
        for(var j=0;j<bs.length;j++){ bs[j].disabled=false; bs[j].innerHTML=orig[j]; }
        refreshStatus();
        return;
      }
      for(var m=0;m<bs.length;m++) bs[m].textContent='Gaining root… ('+(tries+1)+')';
      await new Promise(function(d){ setTimeout(d,1000); });
    }
    toast('Failed: '+r+' — wait a moment and retry');
    for(var k=0;k<bs.length;k++){ bs[k].disabled=false; bs[k].innerHTML=orig[k]; }
  },40);
}

function loadApps(){
  try{
    var v=JSON.parse(ROOT.apps());
    if(v && !v.error && v instanceof Array && v.length){
      APPS=v;
      APPS.sort(function(a,b){ return a.label<b.label?-1:a.label>b.label?1:0; });
      for(var i=0;i<APPS.length;i++){ APPS[i].ll=(APPS[i].label||'').toLowerCase(); APPS[i].lp=(APPS[i].pkg||'').toLowerCase(); }
      RENDERKEY='';
      renderNow();
      return;
    }
  }catch(e){}
  loadApps.tries=(loadApps.tries||0)+1;
  if(loadApps.tries<12 && !loadApps.retried){
    loadApps.retried=1;
    setTimeout(function(){ loadApps.retried=0; loadApps(); },350);
  }
}
async function loadPerms(){
  var r=await api('PERMS');
  if(r.code!==0) return;
  var next={};
  r.body.split('\n').forEach(function(l){ if(!l)return; var p=l.split('\t'); if(p.length>=3) next[+p[0]]=p[2]; });
  var same=Object.keys(next).length===Object.keys(PERMS).length;
  if(same){ for(var k in next){ if(PERMS[k]!==next[k]){ same=false; break; } } }
  if(!same){ PERMS=next; PERMVER++; renderNow(); }
}
function stateOf(uid){ return PERMS[uid]||'ask'; }
function renderSoon(){ if(RENDERTIMER) return; RENDERTIMER=setTimeout(function(){ RENDERTIMER=null; renderNow(); },70); }
function renderNow(){
  var host=$('applist'); if(!host || !APPS.length) return;
  var q=($('q').value||'').toLowerCase().trim();
  var key=FILTER+'|'+q+'|'+SHOW+'|'+MGRUID+'|'+PERMVER;
  if(key===RENDERKEY) return;
  RENDERKEY=key;
  var list=[];
  for(var i=0;i<APPS.length;i++){
    var a=APPS[i];
    if(q && a.ll.indexOf(q)<0 && a.lp.indexOf(q)<0) continue;
    if(FILTER!=='all' && stateOf(a.uid)!==FILTER) continue;
    list.push(a);
    if(list.length>=SHOW) break;
  }
  $('count').textContent=list.length+(list.length<SHOW && APPS.length>0 ? ' shown' : ' of '+APPS.length+' apps');
  if(!list.length){ host.innerHTML='<div class="empty">No apps.</div>'; return; }
  var h=[];
  for(var j=0;j<list.length;j++){
    var a=list[j], st=stateOf(a.uid), cls=st==='allow'?'allow':st==='deny'?'deny':'', txt=st==='allow'?'Allow':st==='deny'?'Deny':'Ask';
    var isMgr=(a.uid===MGRUID);
    var stbtn=isMgr?'<button class="state allow" data-mgr="1">Manager</button>':'<button class="state '+cls+'">'+txt+'</button>';
    h.push('<div class="app" data-uid="'+a.uid+'" data-pkg="'+esc(a.pkg)+'">'+
      '<div class="av" style="background:hsl('+hue(a.uid)+',62%,62%)">'+esc((a.label||'?').charAt(0).toUpperCase())+'</div>'+
      '<div class="meta"><div class="lbl">'+esc(a.label)+(a.sys?'<span class="sys">sys</span>':'')+'</div>'+
      '<div class="pkg">'+esc(a.pkg)+' · '+a.uid+'</div></div>'+stbtn+'</div>');
  }
  if(SHOW<APPS.length) h.push('<button class="btn sm" data-more="1" style="margin:10px 8px">Show more apps</button>');
  host.innerHTML=h.join('');
}
$('q').addEventListener('input',renderSoon);
$('applist').addEventListener('click',async function(e){
  var more=e.target.closest?e.target.closest('[data-more]'):null;
  if(more){ SHOW+=150; RENDERKEY=''; renderNow(); return; }
  var btn=e.target.closest?e.target.closest('.state'):null; if(!btn) return; if(btn.getAttribute('data-mgr')) return;
  var row=btn.closest('.app'); var uid=+row.getAttribute('data-uid'); var pkg=row.getAttribute('data-pkg');
  var cur=stateOf(uid), next=cur==='ask'?'allow':cur==='allow'?'deny':'ask';
  var r;
  if(next==='allow') r=await api('GRANT\t'+pkg+'\t'+uid);
  else if(next==='deny') r=await api('DENY\t'+pkg+'\t'+uid);
  else r=await api('REVOKE\t'+uid);
  if(r.code!==0){ toast(r.body||'failed'); return; }
  PERMS[uid]=next; PERMVER++; renderNow();
  setTimeout(loadPerms,500);
});

/* ---- modules ---- */
function toggleNewModule(){ var n=$('newmod'); n.style.display=n.style.display==='none'?'block':'none'; }
function fillDl(){ $('zipPath').value='/storage/emulated/0/Download/'; $('zipPath').focus(); }
async function loadModules(){
  var r=await api('MODULES'); MODULES=[];
  if(r.code===0) r.body.split('\n').forEach(function(l){
    if(!l) return; var p=l.split('\t'); if(p.length<2) return;
    MODULES.push({id:p[0],on:p[1]==='1',name:p[2]||p[0],ver:p[3]||'',author:p[4]||'',desc:p[5]||'',dir:p[6]==='1'});
  });
  MODULES.sort(function(a,b){ var x=a.name||a.id, y=b.name||b.id; return x<y?-1:x>y?1:0; });
  renderModules(); loadModLog();
}
function renderModules(){
  var host=$('modlist');
  if(!MODULES.length){ host.innerHTML='<div class="empty">No modules yet.</div>'; return; }
  host.innerHTML=MODULES.map(function(m){
    var meta = (m.ver?esc(m.ver):'') + (m.author?' · '+esc(m.author):'') + (m.dir?' · folder':' · script');
    var sub = (m.desc?esc(m.desc)+'<br>':'') + '<span style="opacity:.75">'+meta+'</span>';
    return '<div class="mod" data-id="'+esc(m.id)+'" style="align-items:flex-start">'+
      '<div class="nm"><div class="t">'+esc(m.name||m.id)+'</div><div class="s" style="white-space:normal;line-height:1.35">'+sub+'</div></div>'+
      '<label class="sw" style="margin-top:4px"><input type="checkbox" '+(m.on?'checked':'')+'><i></i></label>'+
      '<button class="btn sm danger" data-del="1" style="margin-top:2px">Delete</button></div>';
  }).join('');
}
$('modlist').addEventListener('change',async function(e){
  var cb=e.target; if(cb.type!=='checkbox') return;
  var row=cb.closest('.mod'); var id=row.getAttribute('data-id'); var on=cb.checked;
  var r=await api('SETMODULE\t'+id+'\t'+(on?1:0));
  if(r.code!==0){ toast(r.body||'failed'); cb.checked=!on; return; }
  toast(id+(on?' enabled':' disabled')); loadModules();
});
async function deleteModule(id){
  if(!/^[A-Za-z0-9._-]+$/.test(id)){ toast('Invalid module id'); return; }
  if(!confirm('Delete module "'+id+'"?')) return;
  var m=null;
  for(var i=0;i<MODULES.length;i++) if(MODULES[i].id===id){ m=MODULES[i]; break; }
  var r;
  // Directory-style modules (Zygisk/KernelSU) contain files, so the daemon's
  // rmdir-based RMMODULE cannot remove them; delete the folder as root instead.
  if(m && m.dir){
    r=await api('RUN\trm -rf /data/local/tmp/.rootsh/modules/'+id);
    if(r.code===0) await api('RMMODULE\t'+id);
  } else {
    r=await api('RMMODULE\t'+id);
    if(r.code!==0) r=await api('RUN\trm -rf /data/local/tmp/.rootsh/modules/'+id);
  }
  toast(r.code===0?'Deleted '+id:(r.body||'Delete failed'));
  loadModules();
}
$('modlist').addEventListener('click',function(e){
  var b=e.target.closest?e.target.closest('[data-del]'):null; if(!b) return;
  var row=b.closest('.mod'); deleteModule(row.getAttribute('data-id'));
});
async function saveModule(){
  var n=($('modName').value||'').trim(); var body=$('modBody').value||'';
  if(!n){ toast('name required'); return; }
  var r=await api('PUTMODULE\t'+n+'\t'+b64e(body));
  if(r.code!==0){ toast(r.body||'failed'); return; }
  toast('module saved'); $('modName').value=''; $('modBody').value=''; toggleNewModule(); loadModules();
}
async function installZip(){
  var p=($('zipPath').value||'').trim();
  if(!p){ toast('zip path required'); return; }
  $('ziprc').textContent='Installing…';
  var r=await api('INSTALLMODPATH\t'+p);
  if(r.code!==0){ $('ziprc').textContent='Error: '+(r.body||'failed'); toast('install failed'); return; }
  $('ziprc').textContent=r.body; toast('Module installed'); loadModules();
}
async function runModules(){ var r=await api('RUNMODULES'); toast(r.code===0?'Modules started':(r.body||'failed')); setTimeout(loadModLog,800); }
async function loadModLog(){ var r=await api('GETMODLOG'); $('modlog').textContent=(r.code===0&&r.body)?r.body:'(empty)'; }

/* ---- settings ---- */
async function runCmd(){
  var cmd=($('cmd').value||'').replace(/[\r\n]+/g,' ; ').trim(); if(!cmd){ $('cmdrc').textContent='empty'; return; }
  $('cmdrc').textContent='running…'; $('cmdout').style.display='block'; $('cmdout').textContent='…';
  var r=await api('RUN\t'+cmd); $('cmdout').style.display='block';
  if(r.code!==0){ $('cmdrc').textContent='error'; $('cmdout').textContent=r.body; return; }
  var body=r.body, rc=null;
  if(body.indexOf('RC ')===0){ var nl=body.indexOf('\n'); rc=body.slice(3,nl<0?undefined:nl); body=nl<0?'':body.slice(nl+1); }
  $('cmdrc').textContent=rc!==null?('rc='+rc):''; $('cmdout').textContent=body||'(no output)';
}
async function loadAllow(){ var r=await api('GETALLOW'); var el=$('allow'); el.style.display='block'; el.textContent=r.code===0?((r.body||'(empty)')):('denied: '+r.body); }
async function clearPerms(){ if(!confirm('Revoke all per-app decisions? Every app will be prompted again.'))return; var r=await api('CLEARPERMS'); toast(r.code===0?'Permissions cleared':(r.body||'failed')); loadPerms(); }

/* ---- root prompt ---- */
async function pollPending(){
  if(!DAEMON || document.hidden || PROMPT) return;
  var r=await api('GETPENDING'); if(r.code!==0) return;
  var lines=r.body.trim().split('\n').filter(Boolean);
  if(!lines.length){ if(PROMPT){ PROMPT=null; $('ov').className='overlay'; } return; }
  var f=lines[0].split('\t');
  if(f.length<4) return;
  var uid=+f[1], pkg=f[2], cmd=b64d(f[3]||'');
  var app=null; for(var i=0;i<APPS.length;i++){ if(APPS[i].uid===uid){ app=APPS[i]; break; } }
  PROMPT={id:f[0],uid:uid,pkg:pkg,cmd:cmd,deadline:Date.now()+120000};
  $('pAv').textContent=esc((app?app.label:pkg).charAt(0).toUpperCase());
  $('pAv').style.background='hsl('+hue(uid)+',62%,62%)';
  $('pTitle').textContent=app?app.label:pkg;
  $('pSub').textContent=pkg+' · uid '+uid;
  $('pCmd').textContent=cmd||'(interactive shell)';
  $('pRemember').checked=true;
  $('ov').className='overlay on';
  console.log('PROMPT '+PROMPT.id+' uid='+uid);
}
async function decide(kind,remember){
  if(!PROMPT) return; var p=PROMPT; PROMPT=null; $('ov').className='overlay';
  console.log('DECIDE '+p.id+' '+kind);
  var r=await api('DECIDE\t'+p.id+'\t'+kind+'\t'+(remember?1:0));
  toast(r.code===0?(kind==='allow'?'Root granted':'Root denied'):(r.body||'failed'));
  setTimeout(loadPerms,500);
}
function tickPrompt(){
  if(!PROMPT) return;
  var left=Math.max(0,Math.ceil((PROMPT.deadline-Date.now())/1000));
  $('pCount').textContent=left;
  $('pBar').style.width=(left/120*100)+'%';
  if(left<=0) decide('deny',false);
}

window.onDaemonPush=function(){ tab('super'); refreshStatus(); pollPending(); };
async function refreshAll(){
  await refreshStatus();
  loadApps();
  if(DAEMON) await loadPerms();
  if(TAB==='mod') await loadModules();
}
async function manualRefresh(){
  var ico=$('refreshIco'); if(ico) ico.className='spin';
  toast('Refreshing…');
  await refreshAll();
  if(ico) ico.className='';
  toast(DAEMON?'Refreshed':'Daemon offline');
}

// Show the UI immediately; all daemon queries are asynchronous and never block first paint.
try{ ROOT.ready(); }catch(e){}
setTimeout(function(){ refreshStatus(); loadApps(); if(DAEMON) loadPerms(); },80);
setInterval(function(){ if(!document.hidden){ refreshStatus(); if(DAEMON){ pollPending(); tickPrompt(); } } },4000);
setInterval(function(){ if(!document.hidden && DAEMON && TAB==='super') loadPerms(); },20000);
