/* Python runs in an isolated worker; the editor never sends executable code to the server. */
let py=null, currentFiles={}, running=false, gui=false, sab=null, lineQueue=[], buffered='', currentPath='';
const CDN='https://cdn.jsdelivr.net/pyodide/v0.27.7/full/';
const emit=(type,details={})=>postMessage({type,...details});
const write=(text,kind='out')=>emit('output',{text:String(text),kind});
const guiEvent=(action,payload)=>{if(action==='open')gui=true;else if(action==='close')gui=false;emit('gui',{action,payload:JSON.parse(payload)});};
const readInput=()=>{
 if(sab){
   const control=new Int32Array(sab,0,2);const bytes=new Uint8Array(sab,8);
   Atomics.store(control,0,0);emit('input',{});
   Atomics.wait(control,0,0);
   const len=Atomics.load(control,1); if(len<0)return null;
   return new TextDecoder().decode(new Uint8Array(bytes.slice(0,len)));
 }
 if(lineQueue.length)return lineQueue.shift();
 throw Error('Interactive input is unavailable in this browser tab. Open the IDE in a standalone tab, or supply input lines before Run.');
};
async function init(){
 if(py)return;
 emit('status',{text:'Loading Python engine…'});
 importScripts(CDN+'pyodide.js');
 py=await loadPyodide({indexURL:CDN,stdout:s=>write(s+'\n'),stderr:s=>write(s+'\n','err')});
 py.setStdout({batched:s=>write(s+'\n')});
 py.setStderr({batched:s=>write(s+'\n','err')});
 py.setStdin({stdin:readInput});
 emit('status',{text:'Python ready'});
}
const PY_SHIM = `
import sys, types, json, builtins, os
from js import _ide_input, _ide_output, _ide_gui
# input() must print the prompt immediately rather than buffer it until a newline.
def _browser_input(prompt=""):
    _ide_output(str(prompt), "out")
    val = _ide_input()
    if val is None:
        raise EOFError("Input closed")
    _ide_output(str(val) + "\\n", "input")
    return str(val)
builtins.input = _browser_input
# A small web implementation for the widgets used by the supplied lesson.
def _emit(action, **data):
    _ide_gui(action, json.dumps(data))
_tk = types.ModuleType("tkinter")
_st = types.ModuleType("tkinter.scrolledtext")
_tk_state = {}
_tk_id = 0
class _Widget:
    def __init__(self, master=None, **kw):
        global _tk_id
        _tk_id += 1
        self.id = str(_tk_id)
        self.value = ""
        self.command = kw.pop("command", None)
        self.kw = kw
        _tk_state[self.id] = self
        _emit("add", id=self.id, kind=type(self).__name__, options=kw)
    def pack(self, **kw): return None
    def config(self, **kw):
        if "command" in kw: self.command = kw.pop("command")
        self.kw.update(kw)
        _emit("config", id=self.id, options=kw)
    configure = config
    def destroy(self):
        _tk_state.pop(self.id, None)
        _emit("destroy", id=self.id)
class Tk:
    def __init__(self): _emit("open", title="Chatbot")
    def title(self, text): _emit("title", title=str(text))
    def mainloop(self): return None
    def destroy(self): _emit("close")
class Entry(_Widget):
    def get(self): return self.value
    def delete(self, *args):
        self.value = ""
        _emit("value", id=self.id, value=self.value)
    def insert(self, index, text):
        self.value += str(text)
        _emit("value", id=self.id, value=self.value)
class ScrolledText(_Widget):
    def insert(self, index, text):
        self.value += str(text)
        _emit("value", id=self.id, value=self.value)
    def get(self, *args): return self.value
    def delete(self, *args):
        self.value = ""
        _emit("value", id=self.id, value="")
    def see(self, *args): pass
class Button(_Widget): pass
class Label(_Widget): pass
for c in [Tk, Entry, Button, Label, ScrolledText]: setattr(_tk, c.__name__, c)
_tk.END="end"; _tk.DISABLED="disabled"; _tk.NORMAL="normal"
_st.ScrolledText=ScrolledText
_tk.scrolledtext=_st
sys.modules["tkinter"]=_tk
sys.modules["tkinter.scrolledtext"]=_st
def _ide_callback(widget_id, values_json):
    for id, value in json.loads(values_json).items():
        if id in _tk_state: _tk_state[id].value = value
    w = _tk_state.get(widget_id)
    if w and w.command and w.kw.get('state') != 'disabled': w.command()
`;
async function installNltk(){
 if(py.runPython('import sys; "nltk" in sys.modules')) return;
 emit('status',{text:'Preparing NLTK…'});
 try{
  try { await py.loadPackage('nltk'); } catch {
   await py.loadPackage('micropip');
   await py.runPythonAsync('import micropip\nawait micropip.install("nltk==3.9.1")');
  }
  py.runPython(`import nltk
from nltk.tokenize import word_tokenize as _nltk_original_tokenize
def _nltk_browser_tokenize(text, language="english", preserve_line=False):
    return _nltk_original_tokenize(text, language, preserve_line=True)
nltk.word_tokenize = _nltk_browser_tokenize
nltk.tokenize.word_tokenize = _nltk_browser_tokenize
_nltk_download = nltk.download
def _browser_nltk_download(name=None, *a, **kw):
    if name in ("punkt","punkt_tab"): return True
    return _nltk_download(name, *a, **kw)
nltk.download = _browser_nltk_download`);
  write('[NLTK ready: single-line tokenization enabled]\n','system');
 }catch(e){
  // A clearly identified fallback for the beginner chatbot exercises when a mobile network blocks package downloads.
  py.runPython(`import sys, types, re
_nltk = types.ModuleType("nltk")
_tokenize = types.ModuleType("nltk.tokenize")
def _fallback_tokenize(text, *args, **kwargs):
    return re.findall(r"\\w+(?:'\\w+)?|[^\\w\\s]", text, flags=re.UNICODE)
_tokenize.word_tokenize = _fallback_tokenize
_nltk.word_tokenize = _fallback_tokenize
_nltk.tokenize = _tokenize
_nltk.download = lambda *args, **kwargs: True
sys.modules["nltk"] = _nltk
sys.modules["nltk.tokenize"] = _tokenize`);
  write('[NLTK download unavailable; using a basic browser tokenizer for these lessons.]\n','system');
 }
}
function ensureDir(path){const parts=path.split('/').slice(0,-1);let dir='/lesson';for(const p of parts){dir+='/'+p;try{py.FS.mkdir(dir)}catch{}}}
function changedFiles(){let updates={};for(const [p,old] of Object.entries(currentFiles)){if(old.startsWith('\u0000liveide-b64:'))continue;if(!p.endsWith('.json')&&!p.endsWith('.txt')&&!p.endsWith('.csv'))continue;try{const value=py.FS.readFile('/lesson/'+p,{encoding:'utf8'});if(value!==old){updates[p]=value;currentFiles[p]=value;}}catch{}}if(Object.keys(updates).length)emit('files',{updates});}
// Inspect a fresh run's globals without adding helper names to the student's scope.
function collectVariables(scope){
 let ctx;
 try{
  ctx=py.runPython('dict()');ctx.set('student_scope',scope);
  const raw=py.runPython(`
import json, types, reprlib
class _SafeRepr(reprlib.Repr):
    def repr_instance(self, obj, level):
        return '<' + type(obj).__name__ + ' object>'
r = _SafeRepr()
r.maxstring = 12000
r.maxother = 12000
r.maxlong = 1000
r.maxlist = r.maxtuple = r.maxdict = r.maxset = r.maxfrozenset = 100
r.maxlevel = 6
rows = []
limited = False
for name, value in student_scope.items():
    if name.startswith('__') or isinstance(value, (types.ModuleType, types.FunctionType, types.BuiltinFunctionType, type)):
        continue
    if len(rows) >= 120:
        limited = True
        break
    try:
        shown = r.repr(value)
    except BaseException:
        shown = '<value unavailable>'
    clipped = len(shown) > 12000 or '...' in shown
    limited = limited or clipped
    rows.append({'name': name[:180], 'type': type(value).__name__[:180], 'value': shown[:12000], 'truncated': clipped})
json.dumps({'rows': rows, 'limited': limited}, ensure_ascii=True)
`,{globals:ctx});
  const snapshot=JSON.parse(raw);
  // Leave room in the shared Firebase document for files, console and GUI.
  let total=32,rows=[],limited=snapshot.limited;
  for(const v of snapshot.rows){const n=JSON.stringify(v).length+1;if(total+n>48000){limited=true;continue;}rows.push(v);total+=n;}
  emit('variables',{path:currentPath,snapshot:{rows,limited}});
 }catch(e){emit('variables',{path:currentPath,snapshot:{rows:[],limited:true}});}
 finally{ctx?.destroy();}
}
self._ide_input=readInput;
self._ide_output=write;
self._ide_gui=guiEvent;
onmessage=async ev=>{
 const m=ev.data;
 if(m.type==='run'){
  if(running)return; running=true;gui=false;sab=m.sab||null;lineQueue=m.inputs||[];currentFiles={...m.files};currentPath=m.path;
  try{
   await init();
   try{py.FS.mkdir('/lesson')}catch{}
   py.FS.chdir('/lesson');
   for(const [p,c] of Object.entries(currentFiles)){ensureDir(p);py.FS.writeFile('/lesson/'+p,c.startsWith('\u0000liveide-b64:')?Uint8Array.from(atob(c.slice('\u0000liveide-b64:'.length)),x=>x.charCodeAt(0)):c);}
   // Use fresh globals for each run. Shims access the same worker-side state.
   let code=currentFiles[currentPath]||'';
   if(/\b(?:import\s+nltk|from\s+nltk)\b/.test(code))await installNltk();
   // Load packages referenced by user code (e.g. numpy, pandas) when distributed with Pyodide.
   // Don't attempt package loading for the Tkinter and NLTK compatibility modules.
   py.runPython(PY_SHIM);
   if(/\b(?:import|from)\s+(?:numpy|pandas|matplotlib|scipy)\b/.test(code)) await py.loadPackagesFromImports(code);
   emit('status',{text:'Running '+currentPath.split('/').pop()});
   let scope=py.runPython('dict(__name__="__main__", __file__='+JSON.stringify('/lesson/'+currentPath)+')');
   try { await py.runPythonAsync(code,{globals:scope,filename:currentPath}); }
   finally {try{collectVariables(scope);}finally{scope.destroy();}}
   changedFiles();emit('done',{gui});
  }catch(e){write(String(e)+'\n','err');emit('done',{gui:false,error:true});}finally{running=false;}
 }else if(m.type==='guiEvent'){
  try{if(!py||!gui)return;const f=py.globals.get('_ide_callback');try{f(m.id,JSON.stringify(m.values||{}));}finally{f.destroy();}changedFiles();}catch(e){write(String(e)+'\n','err');}finally{emit('guiEventDone',{event_id:m.event_id});}
 }
};

