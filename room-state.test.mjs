import test from 'node:test';
import assert from 'node:assert/strict';
import { createState, decodeState, applyAction, stateView } from './room-state.mjs';
const now=1750000000000, client='client-12345', other='client-67890', run_id='run-12345678';
const run=(s,path,b,at=now)=>applyAction(s,path,b,at);
const start=s=>run(s,'terminal/start',{client,run_id,name:'Teacher',path:'main.py'}).state;
test('create validates files, decode round trips, state sorted',()=>{
 const s=createState({'z.py':'print(1)','a.py':'x=1'});
 assert.deepEqual(decodeState(JSON.stringify(s)),s);
 assert.equal(stateView(s,now).files[0].path,'a.py');
 assert.throws(()=>createState({'../x.py':'bad'}));
});
test('file revision conflict, delete, restore, atomic bulk delete',()=>{
 let s=createState({'main.py':'x=0','a.py':'a=0'});
 const r=run(s,'edit',{path:'main.py',revision:1,content:'x=1'});
 assert.equal(r.status,200); assert.equal(s.files[0].content,'x=0');s=r.state;
 assert.equal(run(s,'edit',{path:'main.py',revision:1,content:'stale'}).status,409);
 assert.equal(run(s,'delete-many',{files:[{path:'main.py',revision:2},{path:'a.py',revision:2}]}).status,409);
 assert.equal(s.files.every(f=>!f.deleted),true);
 s=run(s,'delete-many',{files:[{path:'main.py',revision:2},{path:'a.py',revision:1}]}).state;
 assert.equal(s.files.every(f=>f.deleted===1),true);
 assert.equal(run(s,'edit',{path:'main.py',revision:3,content:'x=2'}).status,409);
 s=run(s,'edit',{path:'main.py',revision:3,content:'x=2',restore:true}).state;
 assert.equal(s.files[0].deleted,0);
});
test('heartbeats and expiration',()=>{
 let s=createState();
 s=run(s,'state',{client,name:'Tutor',active:'',heartbeat:true}).state;
 assert.equal(stateView(s,now).members.length,1);
 assert.equal(stateView(s,now+23000).members.length,0);
});
test('single runner, lease timeout, terminal revision, first answer wins',()=>{
 let s=start(createState({'main.py':'print(1)'}));
 assert.equal(run(s,'terminal/start',{client:other,run_id:'other-run1',name:'Student',path:'main.py'}).status,409);
 let b={client,run_id,phase:'waiting',status:'Waiting',prompt:1,output:[]};
 s=run(s,'terminal/update',b).state;
 s=run(s,'terminal/input',{run_id,prompt:1,text:'hello'}).state;
 assert.equal(run(s,'terminal/input',{run_id,prompt:1,text:'duplicate'}).status,409);
 s=run(s,'terminal/update',b).state;
 assert.equal(s.terminal.answer,'hello');
 assert.equal(run(s,'terminal/update',{...b,client:other}).status,409);
 s=run(s,'terminal/stop',{run_id}).state;
 assert.equal(s.terminal.stop_requested,1);
 assert.equal(stateView(s,now+31000).terminal.phase,'stopped');
 assert.equal(run(s,'terminal/start',{client:other,run_id:'other-run1',name:'Student',path:'main.py'},now+31000).status,200);
});
test('GUI actions are queued once and acknowledgement clears them',()=>{
 let s=start(createState({'main.py':'print(1)'}));
 const gui={title:'test',version:1,widgets:[{id:'1',kind:'Button',text:'OK',value:'',disabled:false,stamp:0},{id:'2',kind:'Entry',text:'',value:'',disabled:false,stamp:0}]};
 const b={client,run_id,phase:'gui',status:'GUI',prompt:0,output:[],gui};
 s=run(s,'terminal/update',b).state;
 const event={run_id,event_id:'event-123',widget:'1',values:{'2':'hi'}};
 s=run(s,'terminal/gui-event',event).state;
 assert.equal(s.terminal.gui_event.values['2'],'hi');
 assert.equal(run(s,'terminal/gui-event',event).status,200);
 assert.equal(run(s,'terminal/gui-event',{...event,event_id:'event-456'}).status,409);
 s=run(s,'terminal/update',{...b,gui_ack:'event-123'}).state;
 assert.equal(s.terminal.gui_event,null);
});
test('arbitrary safe names, binary payloads, existing and short room codes',async()=>{
 const {CODE_RE}=await import('./room-state.mjs');
 assert.ok(CODE_RE.test('A7K9M'));assert.ok(CODE_RE.test('ABCDEFGHJK23'));assert.ok(!CODE_RE.test('ABCD'));
 const bytes='\u0000liveide-b64:iVBORw0KGgo=';
 const s=createState({'photo.png':bytes,'file with spaces.zip':bytes,'README':'hello','图像.jpg':bytes});
 assert.equal(decodeState(JSON.stringify(s)).files[0].content,bytes);
 assert.equal(run(s,'edit',{path:'icon.ico',content:bytes,revision:0}).status,200);
 assert.throws(()=>createState({'../photo.png':bytes}));
 assert.throws(()=>createState({'constructor':bytes}));
 assert.throws(()=>createState({'huge.bin':'x'.repeat(2800001)}));
});

test('large image files fit the same per-file limit as local uploads; project budget names the cause',()=>{
 const image='\u0000liveide-b64:'+ 'A'.repeat(1900000);
 const s=createState({'cat.jpg':image,'cat1.png':image,'index.html':'<img src="cat.jpg">'});
 assert.equal(s.files.length,3);assert.deepEqual(decodeState(JSON.stringify(s)),s);
 assert.throws(()=>createState({'huge.png':'x'.repeat(2800001)}),/huge\.png/);
 assert.throws(()=>createState({'cat.jpg':image,'cat1.png':image,'cat2.jpg':image}),/Shared project is too large/);
 const r=run(s,'edit',{path:'cat2.jpg',content:image,revision:0}); assert.equal(r.status,413);
});


test('variable snapshot shared with partner, bounded, retained for older clients and reset on new run',()=>{
 let s=start(createState({'main.py':'greeting="hi"'}));
 const b={client,run_id,phase:'running',status:'Running',prompt:0,output:[]};
 const variables={rows:[{name:'greeting',type:'str',value:"'hi'",truncated:false},{name:'long',type:'str',value:'x'.repeat(12000),truncated:false}],limited:false};
 let r=run(s,'terminal/update',{...b,variables});assert.equal(r.status,200);s=r.state;
 assert.deepEqual(stateView(s,now).terminal.variables,variables);
 assert.equal(run(s,'terminal/update',{...b,variables:{rows:Array(121).fill(variables.rows[0]),limited:false}}).status,400);
 assert.equal(run(s,'terminal/update',{...b,variables:{rows:Array(5).fill(variables.rows[1]),limited:false}}).status,400);
 r=run(s,'terminal/update',{...b,phase:'finished'});assert.equal(r.status,200);s=r.state;
 assert.deepEqual(s.terminal.variables,variables);
 r=run(s,'terminal/start',{client:other,run_id:'other-run1',name:'Student',path:'main.py'});assert.equal(r.status,200);assert.equal(r.state.terminal.variables,null);
});

test('shared preview run, refresh, stop, join and entry deletion are room-wide',()=>{
 let s=createState({'index.html':'<h1>First</h1>','style.css':'h1{color:red}','main.py':'print(1)'});
 assert.equal(stateView(s,now).preview,null);
 assert.equal(run(s,'preview/run',{client,path:'main.py'}).status,400);
 let r=run(s,'preview/run',{client,path:'index.html'});assert.equal(r.status,200);s=r.state;
 assert.deepEqual(r.data.preview,{path:'index.html',running:true,auto:true,revision:1,generation:1});
 assert.equal(stateView(s,now).preview.running,true);
 r=run(s,'edit',{path:'index.html',content:'<h1>Second</h1>',revision:1});s=r.state;
 assert.equal(stateView(s,now).files.find(f=>f.path==='index.html').content,'<h1>Second</h1>');
 assert.equal(stateView(s,now).preview.generation,1);
 r=run(s,'preview/auto',{client:other,generation:1,auto:false});assert.equal(r.status,200);s=r.state;
 assert.equal(stateView(s,now).preview.auto,false);
 r=run(s,'preview/run',{client:other,path:'index.html'});assert.equal(r.status,200);s=r.state;
 assert.equal(s.preview.generation,2);assert.equal(s.preview.auto,false);
 assert.equal(run(s,'preview/stop',{client,generation:1}).status,409);
 r=run(s,'preview/stop',{client,generation:2});assert.equal(r.status,200);s=r.state;
 assert.equal(stateView(s,now).preview.running,false);
 r=run(s,'preview/run',{client:other,path:'index.html'});s=r.state;
 r=run(s,'delete',{path:'index.html',revision:2});assert.equal(r.status,200);s=r.state;
 assert.equal(stateView(s,now).preview.running,false);
 assert.equal(run(s,'preview/run',{client,path:'index.html'}).status,400);
});
test('old rooms and Python terminal remain compatible with preview actions',()=>{
 let s=createState({'index.html':'<p>Hi</p>','main.py':'x=1'});delete s.preview;
 s=start(s);assert.equal(stateView(s,now).preview,null);
 let r=run(s,'preview/run',{client:other,path:'index.html'});assert.equal(r.status,200);s=r.state;assert.equal(s.terminal.phase,'starting');
 r=run(s,'terminal/update',{client,run_id,phase:'finished',status:'Finished',prompt:0,output:[],variables:{rows:[],limited:false}});
 assert.equal(r.status,200);assert.equal(r.state.preview.running,true);
});
