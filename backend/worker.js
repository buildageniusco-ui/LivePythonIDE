const headers = {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp','Cross-Origin-Resource-Policy':'same-origin','Permissions-Policy':'cross-origin-isolated=(self)'};
const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{...headers,'Content-Type':'application/json; charset=utf-8'}});
const validPath=p=>typeof p==='string' && p.length<=140 && /^[\w .-]+(?:\/[\w .-]+)*$/.test(p)&&p.split('/').every(x=>x!=='.'&&x!=='..'&&x.trim()===x)&&/\.(py|json|txt|csv|md|html?|css|js|mjs)$/i.test(p);
const validContent=s=>typeof s==='string' && s.length<=125000;
const key=()=>Array.from(crypto.getRandomValues(new Uint8Array(24)),n=>n.toString(16).padStart(2,'0')).join('');
async function getState(db,id){const files=(await db.prepare('SELECT path,content,revision,deleted FROM files WHERE room=? ORDER BY path').bind(id).all()).results; const members=(await db.prepare('SELECT client,name,active_file,seen FROM members WHERE room=? AND seen>? ORDER BY seen DESC LIMIT 10').bind(id,Date.now()-22000).all()).results;return {files,members,terminal:await terminalState(db,id)};}
const terminalPhases=new Set(['starting','running','waiting','gui','finished','error','stopped']);
const runningPhases="('starting','running','waiting','gui')";
const isClient=s=>typeof s==='string'&&/^[a-zA-Z0-9-]{8,80}$/.test(s);
async function terminalState(db,id){
 const now=Date.now();
 // Expired execution leases are never allowed to block a new lesson.
 let t=await db.prepare('SELECT * FROM room_terminals WHERE room=?').bind(id).first();
 if(t&&['starting','running','waiting','gui'].includes(t.phase)&&t.lease_until<now){
  await db.prepare("UPDATE room_terminals SET phase='stopped',status='Runner disconnected',answer=NULL,gui='null',gui_event=NULL,stop_requested=0,revision=revision+1 WHERE room=? AND run_id=? AND lease_until<? AND phase IN "+runningPhases).bind(id,t.run_id,now).run();
  t=await db.prepare('SELECT * FROM room_terminals WHERE room=?').bind(id).first();
 }
 if(!t)return null;
 let output=[],gui=null,gui_event=null;try{output=JSON.parse(t.output);gui=JSON.parse(t.gui);gui_event=JSON.parse(t.gui_event||'null')}catch{}
 return {run_id:t.run_id,owner:t.owner,owner_name:t.owner_name,path:t.path,phase:t.phase,status:t.status,output,gui,gui_event,prompt:t.prompt,answer:t.answer,stop_requested:t.stop_requested,clear_requested:t.clear_requested,revision:t.revision};
}
const widgetID=s=>typeof s==='string'&&/^\d{1,10}$/.test(s);
function validGUI(g){
 if(g===null||g===undefined)return true;
 if(!g||typeof g.title!=='string'||g.title.length>200||!Array.isArray(g.widgets)||g.widgets.length>100||!Number.isSafeInteger(g.version)||g.version<1)return false;
 const seen=new Set();
 return g.widgets.every(w=>{
  if(!w||!widgetID(w.id)||seen.has(w.id)||!['Entry','Button','Label','ScrolledText'].includes(w.kind)||typeof w.text!=='string'||w.text.length>1000||typeof w.value!=='string'||w.value.length>20000||typeof w.disabled!=='boolean'||!Number.isSafeInteger(w.stamp)||w.stamp<0)return false;
  seen.add(w.id);return true;
 });
}
async function terminalRoute(db,id,path,b){
 const now=Date.now(), lease=now+30000;
 const result=async(status=200,error)=>reply({terminal:await terminalState(db,id),...(error?{error}:{})},status);
 if(path==='/api/terminal/start'){
  if(!isClient(b.client)||!isClient(b.run_id)||!validPath(b.path)||!b.path.toLowerCase().endsWith('.py')||typeof b.name!=='string'||b.name.length>40)return reply({error:'Invalid terminal request'},400);
  const current=await terminalState(db,id);
  if(current?.run_id===b.run_id&&current.owner===b.client&&['starting','running','waiting','gui'].includes(current.phase))return result();
  const r=await db.prepare("INSERT INTO room_terminals(room,run_id,owner,owner_name,path,phase,status,output,prompt,answer,stop_requested,clear_requested,revision,lease_until) VALUES(?,?,?,?,?,'starting','Starting Python…','[]',0,NULL,0,0,1,?) ON CONFLICT(room) DO UPDATE SET run_id=excluded.run_id,owner=excluded.owner,owner_name=excluded.owner_name,path=excluded.path,phase=excluded.phase,status=excluded.status,output='[]',prompt=0,answer=NULL,gui='null',gui_event=NULL,gui_last_event=NULL,stop_requested=0,clear_requested=0,revision=room_terminals.revision+1,lease_until=excluded.lease_until WHERE room_terminals.phase NOT IN "+runningPhases+" OR room_terminals.lease_until<?").bind(id,b.run_id,b.client,b.name.trim()||'Partner',b.path,lease,now).run();
  return r.meta.changes?result():result(409,'A Python program is already running in this room.');
 }
 if(!isClient(b.run_id))return reply({error:'Invalid run ID'},400);
 if(path==='/api/terminal/update'){
  if(!isClient(b.client)||!terminalPhases.has(b.phase)||typeof b.status!=='string'||b.status.length>200||!Number.isSafeInteger(b.prompt)||b.prompt<0||!Array.isArray(b.output)||b.output.length>500||b.output.some(x=>!x||typeof x.text!=='string'||!['out','err','input','system'].includes(x.kind)))return reply({error:'Invalid terminal update'},400);
  const encoded=JSON.stringify(b.output);if(encoded.length>120000)return reply({error:'Terminal output too large'},413);
  if(!validGUI(b.gui)||(b.gui_ack!=null&&!isClient(b.gui_ack)))return reply({error:'Invalid GUI update'},400);
  const gui=JSON.stringify(b.gui??null);if(gui.length>120000)return reply({error:'GUI preview too large'},413);
  // Preserve an answer that arrived while the runner was publishing the same prompt.
  const r=await db.prepare("UPDATE room_terminals SET phase=?,status=?,output=?,gui=CASE WHEN ? IN "+runningPhases+" THEN ? ELSE 'null' END,gui_event=CASE WHEN ? NOT IN "+runningPhases+" OR json_extract(gui_event,'$.id')=? THEN NULL ELSE gui_event END,answer=CASE WHEN ?='waiting' AND prompt=? THEN answer ELSE NULL END,prompt=?,stop_requested=CASE WHEN ? IN "+runningPhases+" THEN stop_requested ELSE 0 END,revision=revision+1,lease_until=? WHERE room=? AND run_id=? AND owner=? AND phase IN "+runningPhases+" AND lease_until>=? AND prompt<=?").bind(b.phase,b.status,encoded,b.phase,gui,b.phase,b.gui_ack??null,b.phase,b.prompt,b.prompt,b.phase,lease,id,b.run_id,b.client,now,b.prompt).run();
  return r.meta.changes?result():result(409,'The shared execution has ended or moved to another device.');
 }
 if(path==='/api/terminal/input'){
  if(!Number.isSafeInteger(b.prompt)||b.prompt<1||typeof b.text!=='string'||new TextEncoder().encode(b.text).length>65536)return reply({error:'Invalid terminal input'},400);
  const r=await db.prepare("UPDATE room_terminals SET answer=?,revision=revision+1 WHERE room=? AND run_id=? AND phase='waiting' AND prompt=? AND answer IS NULL AND lease_until>=?").bind(b.text,id,b.run_id,b.prompt,now).run();
  return r.meta.changes?result():result(409,'That prompt has already been answered or closed.');
 }
 if(path==='/api/terminal/gui-event'){
  if(!isClient(b.event_id)||!widgetID(b.widget)||!b.values||Array.isArray(b.values)||typeof b.values!=='object'||Object.keys(b.values).length>32||Object.entries(b.values).some(([k,v])=>!widgetID(k)||typeof v!=='string'||v.length>4096)||JSON.stringify(b.values).length>32768)return reply({error:'Invalid GUI interaction'},400);
  const current=await db.prepare('SELECT run_id,phase,gui,gui_last_event,gui_event,lease_until,stop_requested FROM room_terminals WHERE room=?').bind(id).first();
  if(!current||current.run_id!==b.run_id||current.phase!=='gui'||current.lease_until<now||current.stop_requested)return result(409,'The GUI is no longer active.');
  if(current.gui_last_event===b.event_id)return result();
  const model=JSON.parse(current.gui||'null');
  if(!model?.widgets.some(w=>w.id===b.widget&&w.kind==='Button'&&!w.disabled)||Object.keys(b.values).some(k=>!model.widgets.some(w=>w.id===k&&w.kind==='Entry'&&!w.disabled)))return result(409,'The GUI changed. Try again.');
  const event=JSON.stringify({id:b.event_id,widget:b.widget,values:b.values});
  const r=await db.prepare("UPDATE room_terminals SET gui_event=?,gui_last_event=?,revision=revision+1 WHERE room=? AND run_id=? AND phase='gui' AND lease_until>=? AND stop_requested=0 AND gui_event IS NULL AND gui=?").bind(event,b.event_id,id,b.run_id,now,current.gui).run();
  return r.meta.changes?result():result(409,'Another GUI action is processing. Try again.');
 }
 if(path==='/api/terminal/stop'){
  const r=await db.prepare("UPDATE room_terminals SET stop_requested=1,revision=revision+1 WHERE room=? AND run_id=? AND phase IN "+runningPhases+" AND lease_until>=?").bind(id,b.run_id,now).run();
  return r.meta.changes?result():result(409,'The program has already ended.');
 }
 if(path==='/api/terminal/clear'){
  const r=await db.prepare("UPDATE room_terminals SET clear_requested=clear_requested+1,output=CASE WHEN phase IN "+runningPhases+" THEN output ELSE '[]' END,revision=revision+1 WHERE room=? AND run_id=?").bind(id,b.run_id).run();
  return r.meta.changes?result():result(409,'No shared terminal to clear.');
 }
 return reply({error:'Not found'},404);
}

const githubOrigin='https://buildageniusco-ui.github.io';
async function handle(req,env){
 const u=new URL(req.url); const path=u.pathname;
 if(req.method==='GET'&&path==='/favicon.ico') return new Response(null,{status:204});
 if(!path.startsWith('/api/')||req.method!=='POST') return reply({error:'Not found'},404);
 if(req.headers.get('origin') && req.headers.get('origin')!==u.origin && req.headers.get('origin')!==githubOrigin) return reply({error:'Same-origin requests only'},403);
 try{
 const raw=await req.text();if(raw.length>1500000)return reply({error:'Project too large'},413);
 let b;try{b=JSON.parse(raw)}catch{return reply({error:'Invalid request'},400)}
 const db=env.DB; if(!db)return reply({error:'Room database unavailable'},503);
 if(path==='/api/create'){
  const items=Object.entries(b.files||{});if(items.length>70||items.some(([p,c])=>!validPath(p)||!validContent(c)))return reply({error:'Invalid project files'},400);
  const id=key(),now=Date.now();await db.batch([db.prepare('INSERT INTO rooms VALUES (?,?,?)').bind(id,now,now),...items.map(([p,c])=>db.prepare('INSERT INTO files(room,path,content,revision) VALUES (?,?,?,1)').bind(id,p,c))]);return reply({id,...await getState(db,id)});
 }
 const id=(req.headers.get('authorization')||'').replace(/^Bearer /,'');if(!/^[a-f0-9]{48}$/.test(id))return reply({error:'Invalid room invite'},401);
 if(!await db.prepare('SELECT id FROM rooms WHERE id=?').bind(id).first())return reply({error:'Room not found'},404);
 if(path.startsWith('/api/terminal/'))return await terminalRoute(db,id,path,b);
 if(path==='/api/state'){
  if(typeof b.client==='string'&&/^[a-zA-Z0-9-]{8,80}$/.test(b.client)&&typeof b.name==='string'&&b.name.length<=40&&typeof b.active==='string'&&b.active.length<=140&&b.heartbeat){
    await db.prepare('INSERT INTO members VALUES (?,?,?,?,?) ON CONFLICT(room,client) DO UPDATE SET name=excluded.name,active_file=excluded.active_file,seen=excluded.seen').bind(id,b.client,b.name.trim()||'Partner',b.active,Date.now()).run();
  }
  return reply(await getState(db,id));
 }
 if(path==='/api/edit'){
   if(!validPath(b.path)||!validContent(b.content)||!Number.isInteger(b.revision)||b.revision<0)return reply({error:'Invalid file update'},400);
   let result;
   if(b.revision===0){const count=await db.prepare('SELECT count(*) AS n FROM files WHERE room=? AND deleted=0').bind(id).first();if(count.n>=70)return reply({error:'Room file limit reached'},400);result=await db.prepare('INSERT OR IGNORE INTO files(room,path,content,revision) VALUES (?,?,?,1)').bind(id,b.path,b.content).run();}
   else {
     const restore=b.restore===true?1:0;
     if(restore){const count=await db.prepare('SELECT count(*) AS n FROM files WHERE room=? AND deleted=0').bind(id).first();if(count.n>=70)return reply({error:'Room file limit reached'},400);}
     result=await db.prepare('UPDATE files SET content=?,deleted=0,revision=revision+1 WHERE room=? AND path=? AND revision=? AND (deleted=0 OR ?=1)').bind(b.content,id,b.path,b.revision,restore).run();
   }
   const item=await db.prepare('SELECT path,content,revision,deleted FROM files WHERE room=? AND path=?').bind(id,b.path).first();
   if(!result.meta.changes)return reply({error:'File changed on another device',file:item},409);
   await db.prepare('UPDATE rooms SET updated=? WHERE id=?').bind(Date.now(),id).run();return reply({file:item});
 }
 if(path==='/api/delete-many'){
   const expected=b.files;
   if(!Array.isArray(expected)||!expected.length||expected.length>70||expected.some(f=>!f||!validPath(f.path)||!Number.isSafeInteger(f.revision)||f.revision<=0)||new Set(expected.map(f=>f.path)).size!==expected.length)return reply({error:'Invalid bulk deletion'},400);
   const encoded=JSON.stringify(expected);
   // Match every requested revision before deleting anything. The check and
   // all tombstones belong to one atomic SQLite statement.
   const result=await db.prepare("WITH expected(path,revision) AS MATERIALIZED (SELECT json_extract(value,'$.path'),json_extract(value,'$.revision') FROM json_each(?)), verified(ok) AS MATERIALIZED (SELECT count(*)=(SELECT count(*) FROM expected) FROM files f JOIN expected e ON f.path=e.path AND f.revision=e.revision WHERE f.room=? AND f.deleted=0) UPDATE files SET content='',deleted=1,revision=revision+1 WHERE room=? AND deleted=0 AND path IN (SELECT path FROM expected) AND (SELECT ok FROM verified) RETURNING path,content,revision,deleted").bind(encoded,id,id).all();
   if(result.results.length!==expected.length){
    const current=await db.prepare("SELECT path,content,revision,deleted FROM files WHERE room=? AND path IN (SELECT json_extract(value,'$.path') FROM json_each(?))").bind(id,encoded).all();
    return reply({error:'Files changed on another device. Review the selection and try again.',files:current.results},409);
   }
   await db.prepare('UPDATE rooms SET updated=? WHERE id=?').bind(Date.now(),id).run();return reply({files:result.results});
 }
 if(path==='/api/delete'){
   if(!validPath(b.path)||!Number.isInteger(b.revision)||b.revision<=0)return reply({error:'Invalid file deletion'},400);
   const result=await db.prepare("UPDATE files SET content='',deleted=1,revision=revision+1 WHERE room=? AND path=? AND revision=? AND deleted=0").bind(id,b.path,b.revision).run();
   const item=await db.prepare('SELECT path,content,revision,deleted FROM files WHERE room=? AND path=?').bind(id,b.path).first();
   if(!result.meta.changes)return reply({error:'File changed on another device',file:item},409);
   await db.prepare('UPDATE rooms SET updated=? WHERE id=?').bind(Date.now(),id).run();return reply({file:item});
 }
 return reply({error:'Not found'},404);
 }catch(e){console.error('Room API:',String(e));return reply({error:'Server unavailable. Your local edits are preserved; try again.'},503)}
}
export default {async fetch(req,env){
 const u=new URL(req.url), origin=req.headers.get('origin'), githubAPI=u.pathname.startsWith('/api/')&&origin===githubOrigin;
 const cors={'Access-Control-Allow-Origin':githubOrigin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type, Authorization','Access-Control-Max-Age':'86400','Vary':'Origin'};
 if(githubAPI&&req.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,...cors}});
 const response=await handle(req,env);
 if(!githubAPI)return response;
 const responseHeaders=new Headers(response.headers);for(const [key,value] of Object.entries(cors))responseHeaders.set(key,value);
 return new Response(response.body,{status:response.status,statusText:response.statusText,headers:responseHeaders});
}};
