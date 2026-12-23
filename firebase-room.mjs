import { CODE_RE, createState, decodeState, stateView, applyAction } from './room-state.mjs';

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
const sessions=new Map();
async function connect(){
 if(!setup)setup=(async()=>{
  const [apps,auths,dbs]=await Promise.all([import(sdk+'firebase-app.js'),import(sdk+'firebase-auth.js'),import(sdk+'firebase-database.js')]);
  const app=apps.initializeApp(config);
  const auth=auths.getAuth(app);
  await auth.authStateReady();
  if(!auth.currentUser)await auths.signInAnonymously(auth);
  const db=dbs.getDatabase(app);
  dbs.onValue(dbs.ref(db,'.info/connected'),snap=>{online=snap.val()===true;});
  return {db,uid:auth.currentUser.uid,...dbs};
 })().catch(e=>{setup=null;throw e;});
 return setup;
}
const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode=()=>Array.from(crypto.getRandomValues(new Uint8Array(12)),n=>alphabet[n&31]).join('');
const failure=(status,error)=>({status,data:{error}});
async function subscribe(f,code){
 if(sessions.has(code))return sessions.get(code);
 const ref=f.ref(f.db,'rooms/'+code+'/state');
 const snapshot=await f.get(ref);
 if(!snapshot.exists())return null;
 const session={ref,state:decodeState(snapshot.val()),error:null,unsubscribe:null};
 // Wait for the listener's first snapshot before doing a transaction. get()
 // alone does not guarantee that the transaction's local cache is hydrated.
 try{
  await new Promise((resolve,reject)=>{
   let first=true;
   const timer=setTimeout(()=>{first=false;reject(Error('Room connection timed out. Try again.'));},15000);
   const ready=(err)=>{if(!first)return;first=false;clearTimeout(timer);err?reject(err):resolve();};
   session.unsubscribe=f.onValue(ref,snap=>{
    try{session.state=snap.exists()?decodeState(snap.val()):null;session.error=null;ready();}
    catch(e){session.error=e;ready(e);}
   },e=>{session.error=e;ready(e);});
  });
 }catch(e){session.unsubscribe?.();throw e;}
 sessions.set(code,session);return session;
}
export function leaveRoom(code){
 const s=sessions.get(code);s?.unsubscribe?.();sessions.delete(code);
}
export async function api(path,body,code){
 try{
  const f=await connect();
  if(path==='create'){
   const state=createState(body.files);
   // One-time permission to create a unique room. No listing/query of rooms.
   for(let attempt=0;attempt<4;attempt++){
    const id=newCode(),ref=f.ref(f.db,'rooms/'+id);
    if((await f.get(ref)).exists())continue;
    const now=Date.now();
    await f.set(ref,{ownerUid:f.uid,createdAt:f.serverTimestamp(),expiresAt:now+23*60*60*1000+59*60*1000,state:JSON.stringify(state)});
    return {status:200,data:{id,...stateView(state,now)}};
   }
   return failure(503,'Unable to create a unique room code. Try again.');
  }
  if(!CODE_RE.test(code||''))return failure(400,'Invalid room code');
  const isFirstJoin=!sessions.has(code);
  const session=await subscribe(f,code);
  if(!session)return failure(404,'Room code not found or expired');
  if(session.error)throw session.error;
  if(!session.state)return failure(404,'Room code not found or expired');
  if(online===false)return failure(503,'Firebase disconnected. Your local edits are preserved.');
  if(path==='state'&&(!body.heartbeat||isFirstJoin))return {status:200,data:stateView(session.state,Date.now())};
  let answer;
  // Firebase retries this handler after concurrent writes: it recomputes all
  // checks from the latest snapshot, preserving version conflicts atomically.
  const transaction=await f.runTransaction(session.ref,raw=>{
   if(raw==null){answer=failure(404,'Room code not found or expired');return;}
   answer=applyAction(decodeState(raw),path,body,Date.now());
   return answer.state?JSON.stringify(answer.state):undefined;
  },{applyLocally:false});
  if(transaction.snapshot.exists())session.state=decodeState(transaction.snapshot.val());
  if(transaction.committed&&answer?.state)return {status:answer.status,data:answer.data};
  if(answer)return {status:answer.status,data:answer.data};
  return failure(503,'Unable to synchronize. Your local edits are preserved.');
 }catch(e){
  const message=e?.code==='auth/operation-not-allowed'?'Enable Anonymous sign-in in the LiveIDE Firebase project.':/permission.denied/i.test(String(e?.code||e?.message))?'Room expired, invalid room code, or Firebase access denied.':e?.message||'Unable to connect to Firebase.';
  return failure(503,message);
 }
}
