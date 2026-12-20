const headers = {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp','Cross-Origin-Resource-Policy':'same-origin','Permissions-Policy':'cross-origin-isolated=(self)'};
const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{...headers,'Content-Type':'application/json; charset=utf-8'}});
const validPath=p=>typeof p==='string' && p.length<=140 && /^[\w .-]+(?:\/[\w .-]+)*$/.test(p)&&p.split('/').every(x=>x!=='.'&&x!=='..'&&x.trim()===x)&&/\.(py|json|txt|csv|md)$/i.test(p);
const validContent=s=>typeof s==='string' && s.length<=125000;
const key=()=>Array.from(crypto.getRandomValues(new Uint8Array(24)),n=>n.toString(16).padStart(2,'0')).join('');
async function getState(db,id){const files=(await db.prepare('SELECT path,content,revision FROM files WHERE room=? ORDER BY path').bind(id).all()).results; const members=(await db.prepare('SELECT client,name,active_file,seen FROM members WHERE room=? AND seen>? ORDER BY seen DESC LIMIT 10').bind(id,Date.now()-22000).all()).results;return {files,members};}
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
 if(path==='/api/state'){
  if(typeof b.client==='string'&&/^[a-zA-Z0-9-]{8,80}$/.test(b.client)&&typeof b.name==='string'&&b.name.length<=40&&typeof b.active==='string'&&b.active.length<=140&&b.heartbeat){
    await db.prepare('INSERT INTO members VALUES (?,?,?,?,?) ON CONFLICT(room,client) DO UPDATE SET name=excluded.name,active_file=excluded.active_file,seen=excluded.seen').bind(id,b.client,b.name.trim()||'Partner',b.active,Date.now()).run();
  }
  return reply(await getState(db,id));
 }
 if(path==='/api/edit'){
   if(!validPath(b.path)||!validContent(b.content)||!Number.isInteger(b.revision)||b.revision<0)return reply({error:'Invalid file update'},400);
   let result;
   if(b.revision===0){const count=await db.prepare('SELECT count(*) AS n FROM files WHERE room=?').bind(id).first();if(count.n>=70)return reply({error:'Room file limit reached'},400);result=await db.prepare('INSERT OR IGNORE INTO files(room,path,content,revision) VALUES (?,?,?,1)').bind(id,b.path,b.content).run();}
   else result=await db.prepare('UPDATE files SET content=?,revision=revision+1 WHERE room=? AND path=? AND revision=?').bind(b.content,id,b.path,b.revision).run();
   const item=await db.prepare('SELECT path,content,revision FROM files WHERE room=? AND path=?').bind(id,b.path).first();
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
