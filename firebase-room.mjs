import { CODE_RE, createState, decodeState, stateView, applyAction } from './room-state.mjs?v=20261223-6';

const config={
 apiKey:"AIzaSyD2jXpDRxlno0oAy7jsBcE0OJUxmhuaCh4",
 authDomain:"liveide-4f6ca.firebaseapp.com",
 databaseURL:"https://liveide-4f6ca-default-rtdb.asia-southeast1.firebasedatabase.app",
 projectId:"liveide-4f6ca",
 storageBucket:"liveide-4f6ca.firebasestorage.app",
 messagingSenderId:"436408334183",
 appId:"1:436408334183:web:d6b3c7b1d9a72437d0e1c2"
};
const sdk='https://www.gstatic.com/firebasejs/10.14.1/';
let setup,online=null;
function bounded(p,ms=10000){let t;return Promise.race([p,new Promise((_,reject)=>{t=setTimeout(()=>reject(Error('Firebase connection timed out. Check your internet connection and try again.')),ms);})]).finally(()=>clearTimeout(t));}
const sessions=new Map();
async function connect(){
 if(!setup)setup=(async()=>{
  const [apps,auths,dbs]=await bounded(Promise.all([import(sdk+'firebase-app.js'),import(sdk+'firebase-auth.js'),import(sdk+'firebase-database.js')]));
  const app=apps.initializeApp(config);
  const auth=auths.getAuth(app);
  await bounded(auth.authStateReady());
  if(!auth.currentUser)await bounded(auths.signInAnonymously(auth));
  const db=dbs.getDatabase(app);
  dbs.onValue(dbs.ref(db,'.info/connected'),snap=>{online=snap.val()===true;});
  return {db,auth,uid:auth.currentUser.uid,...dbs};
 })().catch(e=>{setup=null;throw e;});
 return setup;
}
const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode=()=>Array.from(crypto.getRandomValues(new Uint8Array(5)),n=>alphabet[n&31]).join('');
const failure=(status,error)=>({status,data:{error}});
// Use HTTPS for room creation rather than waiting indefinitely for a socket.
async function rest(f,path,options={}){
 const token=await bounded(f.auth.currentUser.getIdToken(),6000);
 const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),8000);
 try{
  const response=await fetch(config.databaseURL+'/'+path+'.json?auth='+encodeURIComponent(token),{...options,signal:ctrl.signal,cache:'no-store'});
  const data=await response.json();
  return {status:response.status,data,etag:response.headers.get('etag')};
 }catch(e){if(e.name==='AbortError')throw Error('Firebase request timed out. Try again.');throw e;}
 finally{clearTimeout(timer);}
}
async function restState(f,code,path,body){
 const key='rooms/'+code+'/state';
 let read=await rest(f,key,{headers:{'X-Firebase-ETag':'true'}});
 for(let attempt=0;attempt<4;attempt++){
  if(read.status!==200&&read.status!==412)return failure(read.status,'Room code not found, expired, or Firebase rules denied access.');
  if(read.data==null)return failure(404,'Room code not found or expired');
  const state=decodeState(read.data),answer=applyAction(state,path,body,Date.now());
  if(!answer.state)return answer;
  if(!read.etag)return failure(503,'Firebase could not verify the shared state. Try again.');
  const write=await rest(f,key,{method:'PUT',headers:{'Content-Type':'application/json','If-Match':read.etag,'X-Firebase-ETag':'true'},body:JSON.stringify(JSON.stringify(answer.state))});
  if(write.status===200)return answer;
  if(write.status!==412)return failure(write.status,'Firebase could not save the shared state.');
  read=write;
 }
 return failure(409,'Room changed while saving. Try again.');
}
async function subscribe(f,code){
 if(sessions.has(code))return sessions.get(code);
 const ref=f.ref(f.db,'rooms/'+code+'/state');
 const snapshot=await rest(f,'rooms/'+code+'/state');
 if(snapshot.status!==200)throw Error('Room code not found, expired, or Firebase rules denied access.');
 if(snapshot.data==null)return null;
 const session={ref,state:decodeState(snapshot.data),error:null,unsubscribe:null,restOnly:false};
 // Wait for the listener's first snapshot before doing a transaction. get()
 // alone does not guarantee that the transaction's local cache is hydrated.
 try{
  await new Promise((resolve,reject)=>{
   let first=true;
   const timer=setTimeout(()=>{first=false;reject(Error('Room connection timed out. Try again.'));},3500);
   const ready=(err)=>{if(!first)return;first=false;clearTimeout(timer);err?reject(err):resolve();};
   session.unsubscribe=f.onValue(ref,snap=>{
    try{session.state=snap.exists()?decodeState(snap.val()):null;session.error=null;ready();}
    catch(e){session.error=e;ready(e);}
   },e=>{session.error=e;ready(e);});
  });
 }catch(e){session.unsubscribe?.();session.restOnly=true;session.error=null;}
 sessions.set(code,session);return session;
}
export function leaveRoom(code){
 const s=sessions.get(code);s?.unsubscribe?.();sessions.delete(code);
}
export async function api(path,body,code){
 try{
  const state=path==='create'?createState(body.files):null;
  const f=await bounded(connect(),16000);
  if(path==='create'){
   // Creating a room is one conditional HTTPS write; no preliminary read.
   for(let attempt=0;attempt<4;attempt++){
    const id=newCode(),now=Date.now();
    const record={ownerUid:f.uid,createdAt:{'.sv':'timestamp'},expiresAt:now+23*60*60*1000+59*60*1000,state:JSON.stringify(state)};
    const write=await rest(f,'rooms/'+id,{method:'PUT',headers:{'Content-Type':'application/json','If-Match':'null_etag'},body:JSON.stringify(record)});
    if(write.status===200)return {status:200,data:{id,...stateView(state,now)}};
    if(write.status===412)continue;
    if(write.status===401||write.status===403)return failure(403,JSON.stringify(state).length>1500000?'Firebase rejected the larger project. Publish the updated LiveIDE database rules (6 MB state limit) and try again.':'Firebase rules rejected the room. Check the published LiveIDE database rules and anonymous authentication.');
    return failure(write.status,'Firebase could not create a room. Try again.');
   }
   return failure(503,'Unable to create a unique room code. Try again.');
  }
  if(!CODE_RE.test(code||''))return failure(400,'Invalid room code');
  const isFirstJoin=!sessions.has(code);
  const session=await subscribe(f,code);
  if(!session)return failure(404,'Room code not found or expired');
  if(session.error)throw session.error;
  if(!session.state)return failure(404,'Room code not found or expired');
  if(session.restOnly||online===false){return restState(f,code,path,body);}
  if(path==='state'&&(!body.heartbeat||isFirstJoin))return {status:200,data:stateView(session.state,Date.now())};
  let answer;
  // Firebase retries this handler after concurrent writes: it recomputes all
  // checks from the latest snapshot, preserving version conflicts atomically.
  const transaction=await bounded(f.runTransaction(session.ref,raw=>{
   if(raw==null){answer=failure(404,'Room code not found or expired');return;}
   answer=applyAction(decodeState(raw),path,body,Date.now());
   return answer.state?JSON.stringify(answer.state):undefined;
  },{applyLocally:false}),10000);
  if(transaction.snapshot.exists())session.state=decodeState(transaction.snapshot.val());
  if(transaction.committed&&answer?.state)return {status:answer.status,data:answer.data};
  if(answer)return {status:answer.status,data:answer.data};
  return failure(503,'Unable to synchronize. Your local edits are preserved.');
 }catch(e){
  const message=e?.code==='auth/operation-not-allowed'?'Enable Anonymous sign-in in the LiveIDE Firebase project.':/permission.denied/i.test(String(e?.code||e?.message))?'Room expired, invalid room code, or Firebase access denied.':e?.message||'Unable to connect to Firebase.';
  return failure(503,message);
 }
}

