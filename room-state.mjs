// A deterministic shared-room protocol. Firebase stores the entire state as a
// JSON string so each mutation has one atomic compare-and-set transaction.
export const CODE_RE=/^(?:[A-Z2-9]{5}|[A-Z2-9]{12})$/;
export const MAX_STATE=6000000;
export const MAX_PROJECT=5500000; // Reserve space for terminal, GUI and participants.
export const MAX_FILE=2800000; // A 2 MiB binary upload plus base64 overhead.
const phases=new Set(['starting','running','waiting','gui','finished','error','stopped']);
const running=new Set(['starting','running','waiting','gui']);
const isClient=s=>typeof s==='string'&&/^[a-zA-Z0-9-]{8,80}$/.test(s);
const validPath=p=>typeof p==='string'&&p.length<=140&&p.split('/').every(x=>x&&x!=='.'&&x!=='..'&&x.trim()===x&&!/[\\\x00-\x1f\x7f]/u.test(x))&&!['__proto__','constructor','prototype'].includes(p);
const validContent=s=>typeof s==='string'&&s.length<=MAX_FILE;
const fileSizeError=p=>`File "${p}" exceeds the 2 MiB shared-file limit. Use a smaller file.`;
const widgetID=s=>typeof s==='string'&&/^\d{1,10}$/.test(s);
const plain=x=>x&&typeof x==='object'&&!Array.isArray(x);
const encodedLength=x=>JSON.stringify(x).length;
const result=(status,data,state)=>({status,data,...(state?{state}:{})});
const error=(message,status=400)=>result(status,{error:message});
export function createState(files={}){
 if(!plain(files))throw Error('Invalid project files');
 const entries=Object.entries(files);
 if(entries.length>70)throw Error(`This project has ${entries.length} files; a shared room supports up to 70.`);
 for(const [p,c] of entries){if(!validPath(p))throw Error(`Invalid file name: ${p}`);if(typeof c!=='string')throw Error(`Could not read file: ${p}`);if(!validContent(c))throw Error(fileSizeError(p));}
 const s={files:entries.map(([path,content])=>({path,content,revision:1,deleted:0})),members:[],terminal:null,preview:null};
 if(encodedLength(s)>MAX_PROJECT)throw Error(`Shared project is too large (${(encodedLength(s)/1000000).toFixed(2)} MB encoded; maximum 5.5 MB). Remove or compress some files.`);
 return s;
}
export function decodeState(raw){
 if(typeof raw!=='string'||raw.length>MAX_STATE)throw Error('Invalid shared room state');
 const s=JSON.parse(raw);
 if(!plain(s)||!Array.isArray(s.files)||!Array.isArray(s.members))throw Error('Invalid shared room state');
 return s;
}
function expire(t,now){
 if(t&&running.has(t.phase)&&t.lease_until<now)return {...t,phase:'stopped',status:'Runner disconnected',answer:null,gui:null,gui_event:null,stop_requested:0,revision:t.revision+1};
 return t;
}
function view(s,now){
 return {files:s.files.slice().sort((a,b)=>a.path.localeCompare(b.path)),members:s.members.filter(m=>m.seen>now-22000).sort((a,b)=>b.seen-a.seen).slice(0,10),terminal:expire(s.terminal,now),preview:s.preview??null};
}
export const stateView=view;
function validGUI(g){
 if(g==null)return true;
 if(!plain(g)||typeof g.title!=='string'||g.title.length>200||!Array.isArray(g.widgets)||g.widgets.length>100||!Number.isSafeInteger(g.version)||g.version<1)return false;
 const seen=new Set();
 return g.widgets.every(w=>{if(!w||!widgetID(w.id)||seen.has(w.id)||!['Entry','Button','Label','ScrolledText'].includes(w.kind)||typeof w.text!=='string'||w.text.length>1000||typeof w.value!=='string'||w.value.length>20000||typeof w.disabled!=='boolean'||!Number.isSafeInteger(w.stamp)||w.stamp<0)return false;seen.add(w.id);return true;});
}
function validVariables(v){
 return v==null||(plain(v)&&typeof v.limited==='boolean'&&Array.isArray(v.rows)&&v.rows.length<=120&&v.rows.every(x=>plain(x)&&typeof x.name==='string'&&x.name.length<=360&&typeof x.type==='string'&&x.type.length<=360&&typeof x.value==='string'&&x.value.length<=24000&&typeof x.truncated==='boolean')&&encodedLength(v)<=50000);
}
export function applyAction(input,path,b,now=Date.now()){
 if(!plain(b))return error('Invalid request');
 // Never mutate the current Firebase snapshot in a transaction retry.
 const s=structuredClone(input);
 const commit=(data)=>encodedLength(s)<=MAX_STATE?result(200,data,s):error('Shared workspace limit reached. Remove or compress files before saving.',413);
 const projectCommit=(data)=>encodedLength({...s,members:[],terminal:null,preview:null})<=MAX_PROJECT?commit(data):error('Shared project exceeds 5.5 MB encoded. Remove or compress some files.',413);
 if(path==='state'){
  if(b.heartbeat&&isClient(b.client)&&typeof b.name==='string'&&b.name.length<=40&&typeof b.active==='string'&&b.active.length<=140){
   s.members=s.members.filter(m=>m.client!==b.client&&m.seen>now-22000).slice(0,9);
   s.members.push({client:b.client,name:b.name.trim()||'Partner',active_file:b.active,seen:now});
   s.terminal=expire(s.terminal,now);
   return commit(view(s,now));
  }
  return result(200,view(s,now));
 }
 const find=p=>s.files.find(f=>f.path===p);
 const liveCount=()=>s.files.filter(f=>!f.deleted).length;
 if(path==='edit'){
  if(!validPath(b.path)||typeof b.content!=='string'||!Number.isSafeInteger(b.revision)||b.revision<0)return error('Invalid file update');
  if(!validContent(b.content))return error(fileSizeError(b.path),413);
  const f=find(b.path);
  if(!f&&b.revision===0){
   if(liveCount()>=70||s.files.length>=300)return error('Room file limit reached');
   const file={path:b.path,content:b.content,revision:1,deleted:0};s.files.push(file);return projectCommit({file});
  }
  if(!f||f.revision!==b.revision||(f.deleted&&b.restore!==true))return result(409,{error:'File changed on another device',file:f||null});
  if(f.deleted&&liveCount()>=70)return error('Room file limit reached');
  Object.assign(f,{content:b.content,deleted:0,revision:f.revision+1});return projectCommit({file:f});
 }
 if(path==='delete'||path==='delete-many'){
  const single=path==='delete',items=single?[b]:b.files;
  if(!Array.isArray(items)||!items.length||items.length>70||items.some(f=>!f||!validPath(f.path)||!Number.isSafeInteger(f.revision)||f.revision<=0)||new Set(items.map(f=>f.path)).size!==items.length)return error('Invalid file deletion');
  const current=items.map(f=>find(f.path));
  if(current.some((f,i)=>!f||f.deleted||f.revision!==items[i].revision))return result(409,{error:'Files changed on another device. Review the selection and try again.',...(single?{file:current[0]||null}:{files:current.filter(Boolean)})});
  for(const f of current)Object.assign(f,{content:'',deleted:1,revision:f.revision+1});
  if(s.preview?.running&&current.some(f=>f.path===s.preview.path))s.preview={...s.preview,running:false,revision:s.preview.revision+1};
  return commit(single?{file:current[0]}:{files:current});
 }
 if(path.startsWith('preview/')){
  if(!isClient(b.client))return error('Invalid preview request');
  const previous=s.preview,revision=(previous?.revision||0)+1;
  if(path==='preview/run'){
   const entry=find(b.path);
   if(!validPath(b.path)||!/\.html?$/i.test(b.path)||!entry||entry.deleted||entry.content.startsWith('\u0000liveide-b64:'))return error('Choose a shared HTML file first');
   s.preview={path:b.path,running:true,auto:previous?.auto??true,revision,generation:(previous?.generation||0)+1};
  }else if(path==='preview/stop'||path==='preview/auto'){
   if(!previous?.running||b.generation!==previous.generation)return result(409,{error:'The shared preview changed. Try again.',...view(s,now)});
   if(path==='preview/auto'&&typeof b.auto!=='boolean')return error('Invalid auto refresh setting');
   s.preview={...previous,revision,...(path==='preview/stop'?{running:false}:{auto:b.auto})};
  }else return error('Not found',404);
  return commit(view(s,now));
 }
 if(!path.startsWith('terminal/'))return error('Not found',404);
 let t=s.terminal=expire(s.terminal,now);
 const terminalResult=(message,status=409)=>result(status,{terminal:t,error:message});
 const update=(patch)=>{Object.assign(t,patch,{revision:t.revision+1});return commit({terminal:t});};
 if(path==='terminal/start'){
  if(!isClient(b.client)||!isClient(b.run_id)||!validPath(b.path)||!b.path.toLowerCase().endsWith('.py')||typeof b.name!=='string'||b.name.length>40)return error('Invalid terminal request');
  if(t?.run_id===b.run_id&&t.owner===b.client&&running.has(t.phase))return result(200,{terminal:t});
  if(t&&running.has(t.phase))return terminalResult('A Python program is already running in this room.');
  t=s.terminal={run_id:b.run_id,owner:b.client,owner_name:b.name.trim()||'Partner',path:b.path,phase:'starting',status:'Starting Python…',output:[],variables:null,gui:null,gui_event:null,gui_last_event:null,prompt:0,answer:null,stop_requested:0,clear_requested:0,revision:(t?.revision||0)+1,lease_until:now+30000};
  return commit({terminal:t});
 }
 if(!isClient(b.run_id))return error('Invalid run ID');
 const current=t&&t.run_id===b.run_id;
 if(path==='terminal/update'){
  if(!isClient(b.client)||!phases.has(b.phase)||typeof b.status!=='string'||b.status.length>200||!Number.isSafeInteger(b.prompt)||b.prompt<0||!Array.isArray(b.output)||b.output.length>500||b.output.some(x=>!x||typeof x.text!=='string'||!['out','err','input','system'].includes(x.kind)))return error('Invalid terminal update');
  if(encodedLength(b.output)>120000||!validVariables(b.variables)||!validGUI(b.gui)||encodedLength(b.gui??null)>120000||(b.gui_ack!=null&&!isClient(b.gui_ack)))return error('Terminal or GUI output too large or invalid');
  if(!current||t.owner!==b.client||!running.has(t.phase)||t.prompt>b.prompt)return terminalResult('The shared execution has ended or moved to another device.');
  const active=running.has(b.phase);
  return update({phase:b.phase,status:b.status,output:b.output,variables:b.variables===undefined?t.variables??null:b.variables,gui:active?b.gui??null:null,gui_event:!active||t.gui_event?.id===b.gui_ack?null:t.gui_event,answer:b.phase==='waiting'&&t.prompt===b.prompt?t.answer:null,prompt:b.prompt,stop_requested:active?t.stop_requested:0,lease_until:now+30000});
 }
 if(path==='terminal/input'){
  if(!Number.isSafeInteger(b.prompt)||b.prompt<1||typeof b.text!=='string'||new TextEncoder().encode(b.text).length>65536)return error('Invalid terminal input');
  if(!current||t.phase!=='waiting'||t.prompt!==b.prompt||t.answer!==null)return terminalResult('That prompt has already been answered or closed.');
  return update({answer:b.text});
 }
 if(path==='terminal/gui-event'){
  if(!isClient(b.event_id)||!widgetID(b.widget)||!plain(b.values)||Object.keys(b.values).length>32||Object.entries(b.values).some(([k,v])=>!widgetID(k)||typeof v!=='string'||v.length>4096)||encodedLength(b.values)>32768)return error('Invalid GUI interaction');
  if(!current||t.phase!=='gui'||t.stop_requested)return terminalResult('The GUI is no longer active.');
  if(t.gui_last_event===b.event_id)return result(200,{terminal:t});
  if(t.gui_event)return terminalResult('Another GUI action is processing. Try again.');
  if(!t.gui?.widgets.some(w=>w.id===b.widget&&w.kind==='Button'&&!w.disabled)||Object.keys(b.values).some(k=>!t.gui.widgets.some(w=>w.id===k&&w.kind==='Entry'&&!w.disabled)))return terminalResult('The GUI changed. Try again.');
  return update({gui_event:{id:b.event_id,widget:b.widget,values:b.values},gui_last_event:b.event_id});
 }
 if(path==='terminal/stop'){
  if(!current||!running.has(t.phase))return terminalResult('The program has already ended.');
  return update({stop_requested:1});
 }
 if(path==='terminal/clear'){
  if(!current)return terminalResult('No shared terminal to clear.');
  return update({clear_requested:t.clear_requested+1,output:running.has(t.phase)?t.output:[]});
 }
 return error('Not found',404);
}

