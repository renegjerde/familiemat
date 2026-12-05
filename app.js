const KEY='familiemat-v1-data';
const FAMILY_KEY='familiemat-family-id';
const SUPABASE_URL='https://bukqjuyedqzyribzkcui.supabase.co';
const SUPABASE_PUBLISHABLE_KEY='sb_publishable_SHpVB28p0wKiWYg4HGt8eg_F_WZigNC';
const cloud=window.supabase?.createClient(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY);
let authSession=null;
let familyId=localStorage.getItem(FAMILY_KEY)||'';
let realtimeChannel=null;
let cloudBusy=false;
let cloudReady=false;
let fixedTableReady=false;
let checkSyncBusy=false;
let checkSyncTimer=null;
let checkRetryCount=0;
let checkSyncStatus='local';
let checkStateTableReady=false;
let remoteRefreshQueued=false;
let lastCheckTimestamp=0;
const CHECK_DEVICE_KEY='familiemat-device-id';
let checkDeviceId=localStorage.getItem(CHECK_DEVICE_KEY)||'';
if(!checkDeviceId){checkDeviceId=newId();localStorage.setItem(CHECK_DEVICE_KEY,checkDeviceId);}

const days=['Mandag','Tirsdag','Onsdag','Torsdag','Fredag','Lørdag','Søndag'];
const recipeCategories=['Fisk','Kylling','Kjøtt','Vegetar','Pasta','Tex-Mex','Suppe','Lett middag','Pizza','Gryte','Annet'];
const starterPantry=[];
// Tidligere automatisk opprettede startvarer fjernes én gang ved innlasting.
const unwantedStarterPantryNames=new Set(['Mel','Sukker','Salt','Pepper','Olje','Smør','Kaffe','Ris','Pasta','Havregryn','Ketchup','Oppvaskmiddel','Toalettpapir','Bleier','Kjøkkenpapir']);
let data=load(); let page='week'; let showWeekHistory=false;
function pantryNameKey(value){return String(value||'').trim().replace(/\\s+/g,' ').toLocaleLowerCase('nb-NO');}
function deduplicatePantryRows(rows,pendingDeletes){
 const groups=new Map();
 for(const row of (rows||[])){
  if(!row)continue;
  const key=pantryNameKey(row.name);
  if(!key)continue;
  const existing=groups.get(key);
  if(!existing){groups.set(key,{...row});continue;}
  existing.low=!!existing.low||!!row.low;
  if(!existing.category&&row.category)existing.category=row.category;
  if(existing.id&&row.id&&existing.id!==row.id){
   pendingDeletes.pantry=pendingDeletes.pantry||[];
   if(!pendingDeletes.pantry.includes(row.id))pendingDeletes.pantry.push(row.id);
  }else if(!existing.id&&row.id){existing.id=row.id;}
 }
 return [...groups.values()];
}
function load(){
 try{
  let x=JSON.parse(localStorage.getItem(KEY));
  if(x){
   x.week=Array.isArray(x.week)?x.week:Array(7).fill(null);
   x.recipes=Array.isArray(x.recipes)?x.recipes:[];
   x.pantry=Array.isArray(x.pantry)?x.pantry:starterPantry;
   x.shopping=Array.isArray(x.shopping)?x.shopping:[];
   x.shoppingHidden=Array.isArray(x.shoppingHidden)?x.shoppingHidden:[];
   x.weekHistory=Array.isArray(x.weekHistory)?x.weekHistory:[];
   x.fixedShopping=Array.isArray(x.fixedShopping)?x.fixedShopping:[];
   x.pendingDeletes=x.pendingDeletes||{recipes:[],pantry:[],fixedShopping:[]};
   x.pendingDeletes.recipes=Array.isArray(x.pendingDeletes.recipes)?x.pendingDeletes.recipes:[];
   x.pendingDeletes.pantry=Array.isArray(x.pendingDeletes.pantry)?x.pendingDeletes.pantry:[];
   x.pendingDeletes.fixedShopping=Array.isArray(x.pendingDeletes.fixedShopping)?x.pendingDeletes.fixedShopping:[];
   x.deletedPantryNames=Array.isArray(x.deletedPantryNames)?x.deletedPantryNames:[];
   x.categoryOverrides=x.categoryOverrides&&typeof x.categoryOverrides==='object'?x.categoryOverrides:{};
   x.checkStates=x.checkStates&&typeof x.checkStates==='object'?x.checkStates:{};
   x.pendingCheckStates=x.pendingCheckStates&&typeof x.pendingCheckStates==='object'?x.pendingCheckStates:{};
   // Fjern gamle standardvarer som appen la inn automatisk, men behold brukerens egne varer med annen skrivemåte.
   x.pantry=x.pantry.filter(p=>{
    if(!p)return false;
    const key=String(p.name||'').trim().toLocaleLowerCase('nb-NO');
    const legacy=unwantedStarterPantryNames.has(String(p.name||''));
    const deleted=(x.deletedPantryNames||[]).some(n=>String(n).trim().toLocaleLowerCase('nb-NO')===key);
    if(!legacy&&!deleted)return true;
    if(key&&!x.deletedPantryNames.some(n=>String(n).trim().toLocaleLowerCase('nb-NO')===key))x.deletedPantryNames.push(String(p.name||'').trim());
    if(p.id&&!x.pendingDeletes.pantry.includes(p.id))x.pendingDeletes.pantry.push(p.id);
    return false;
   });
   x.pantry=deduplicatePantryRows(x.pantry,x.pendingDeletes);
   x.fixedShoppingUpdatedAt=Number(x.fixedShoppingUpdatedAt)||0;
   x.recipes=x.recipes.map(r=>({...r,days:Array.isArray(r.days)?r.days:[],categories:Array.isArray(r.categories)?r.categories:[]}));
   return x;
  }
 }catch(e){}
 return{week:Array(7).fill(null),recipes:[],pantry:starterPantry,shopping:[],shoppingHidden:[],weekHistory:[],fixedShopping:[],fixedShoppingDeleted:[],fixedShoppingUpdatedAt:0,categoryOverrides:{},checkStates:{},pendingCheckStates:{},pendingDeletes:{recipes:[],pantry:[],fixedShopping:[]}}
}
function save(){localStorage.setItem(KEY,JSON.stringify(data))}
function saveAndSync(){save();queueCloudSync()}
async function openAccount(){
 if(!cloud){return alert('Skyfunksjonene er ikke tilgjengelige akkurat nå.');}
 if(authSession){
   const {data:member}=await cloud.from('family_members').select('family_id').eq('user_id',authSession.user.id).maybeSingle();
   const fid=member?.family_id||familyId;
   if(fid) await showFamilyModal(fid); else showFamilySetup();
 } else showAuthModal('login');
}
function showAuthModal(mode='login'){
 closeModal();
 const signup=mode==='signup';
 modal(`<h2>☁️ Familiemat i skyen</h2><p class="small">Logg inn for å dele oppskrifter, ukeplan, basisvarer og handleliste med familien.</p><form id="authForm" onsubmit="event.preventDefault(); ${signup?'signUp()':'signIn()'}"><div class="field"><label for="authEmail">E-post</label><input id="authEmail" type="email" name="email" autocomplete="email" inputmode="email" autocapitalize="none" spellcheck="false" placeholder="navn@epost.no" required></div><div class="field"><label for="authPass">Passord</label><input id="authPass" type="password" name="password" autocomplete="${signup?'new-password':'current-password'}" minlength="6" placeholder="Minst 6 tegn" required></div><button id="authSubmit" type="button" class="btn full" onclick="${signup?'signUp()':'signIn()'}">${signup?'Opprett konto':'Logg inn'}</button></form><button class="btn full secondary" onclick="showAuthModal('${signup?'login':'signup'}')">${signup?'Jeg har allerede konto':'Opprett ny konto'}</button>`);
}
function authValues(){const form=document.getElementById('authForm');const email=(form?.elements?.email?.value||'').trim();const password=form?.elements?.password?.value||'';return {email,password};}
async function signUp(){const {email,password}=authValues();if(!email)return alert('Skriv inn e-postadressen din.');if(password.length<6){document.getElementById('authPass')?.focus();return alert(`Passordet må være minst 6 tegn. Det som er skrevet inn er ${password.length} tegn.`);}if(!cloud?.auth)return alert('Tilkoblingen til kontotjenesten er ikke klar. Last siden på nytt og prøv igjen.');const button=document.getElementById('authSubmit');if(button){button.disabled=true;button.textContent='Oppretter konto…';}try{const {data,error}=await cloud.auth.signUp({email,password});if(error){alert('Kunne ikke opprette konto: '+error.message);return;}if(data.session){authSession=data.session;closeModal();showFamilySetup();}else alert('Kontoforespørselen er mottatt. Sjekk e-posten din for bekreftelse før du logger inn.');}catch(err){alert('Registreringen kunne ikke fullføres. Kontroller internettforbindelsen og prøv igjen. Detaljer: '+(err?.message||String(err)));}finally{if(button&&document.body.contains(button)){button.disabled=false;button.textContent='Opprett konto';}}}
async function signIn(){const {email,password}=authValues();if(!email||!password)return alert('Fyll inn e-post og passord.');if(!cloud?.auth)return alert('Tilkoblingen til kontotjenesten er ikke klar. Last siden på nytt og prøv igjen.');const button=document.getElementById('authSubmit');if(button){button.disabled=true;button.textContent='Logger inn…';}try{const {data,error}=await cloud.auth.signInWithPassword({email,password});if(error){alert('Kunne ikke logge inn: '+error.message);return;}authSession=data.session;closeModal();await afterSignedIn();}catch(err){alert('Innloggingen kunne ikke fullføres. Kontroller internettforbindelsen og prøv igjen. Detaljer: '+(err?.message||String(err)));}finally{if(button&&document.body.contains(button)){button.disabled=false;button.textContent='Logg inn';}}}
async function signOut(){await cloud.auth.signOut();authSession=null;familyId='';localStorage.removeItem(FAMILY_KEY);if(realtimeChannel){cloud.removeChannel(realtimeChannel);realtimeChannel=null;}render();}
function showFamilySetup(){modal(`<h2>👨‍👩‍👧 Koble familien</h2><p class="small">Opprett en ny familie på denne telefonen, eller bli med i en familie som allerede er opprettet.</p><button class="btn full" onclick="createFamily()">＋ Opprett familie</button><button class="btn full secondary" onclick="joinFamilyPrompt()">🔑 Bli med med familiekode</button>`)}
function joinFamilyPrompt(){modal(`<h2>🔑 Bli med i familien</h2><p class="small">Skriv inn familiekoden du får fra den andre telefonen.</p><div class="field"><label>Familiekode</label><input id="joinCode" autocapitalize="characters" placeholder="F.eks. A1B2C3D4"></div><button class="btn full" onclick="joinFamily()">Bli med</button>`)}
async function createFamily(){const {data,error}=await cloud.rpc('create_family',{p_name:'Familiemat'});if(error)return alert(error.message);familyId=data?.[0]?.family_id;if(!familyId)return alert('Kunne ikke opprette familien.');localStorage.setItem(FAMILY_KEY,familyId);await migrateLocalToCloud();closeModal();await refreshRemote();await subscribeRealtime();alert(`Familien er opprettet. Familiekoden er ${data[0].join_code}. Del denne koden med samboeren din.`);render();}
async function joinFamily(){const code=document.getElementById('joinCode')?.value.trim();if(!code)return alert('Skriv inn familiekoden.');const {data,error}=await cloud.rpc('join_family',{p_join_code:code});if(error)return alert(error.message);familyId=data;localStorage.setItem(FAMILY_KEY,familyId);closeModal();await refreshRemote();await subscribeRealtime();alert('Du er nå koblet til familien.');render();}
async function showFamilyModal(fid){const {data:family}=await cloud.from('families').select('name,join_code').eq('id',fid).maybeSingle();const code=family?.join_code||'—';modal(`<h2>☁️ ${esc(family?.name||'Familiemat')}</h2><p class="small">Familiekode: <strong>${esc(code)}</strong></p><p class="small">Avkryssinger synkroniseres separat og vises med status øverst i appen.</p><button class="btn full secondary" onclick="syncAllNow().then(()=>{closeModal();render()})">🔄 Synkroniser nå</button><button class="btn full secondary" onclick="signOut().then(()=>closeModal())">Logg ut</button>`)}
function isoWeekInfo(date=new Date()){
 const d=new Date(date.getFullYear(),date.getMonth(),date.getDate());
 const day=(d.getDay()+6)%7;
 const monday=new Date(d); monday.setDate(d.getDate()-day);
 const sunday=new Date(monday); sunday.setDate(monday.getDate()+6);
 const thursday=new Date(monday); thursday.setDate(monday.getDate()+3);
 const year=thursday.getFullYear();
 const jan4=new Date(year,0,4);
 const firstMonday=new Date(jan4); firstMonday.setDate(jan4.getDate()-((jan4.getDay()+6)%7));
 // Use calendar-day arithmetic in UTC so daylight-saving transitions cannot shift the week number.
 const mondayUTC=Date.UTC(monday.getFullYear(),monday.getMonth(),monday.getDate());
 const firstMondayUTC=Date.UTC(firstMonday.getFullYear(),firstMonday.getMonth(),firstMonday.getDate());
 const week=Math.floor((mondayUTC-firstMondayUTC)/604800000)+1;
 const fmt=x=>x.toLocaleDateString('nb-NO',{day:'numeric',month:'short'});
 return {key:`${year}-W${String(week).padStart(2,'0')}`,label:`Uke ${week} · ${fmt(monday)}–${fmt(sunday)}`};
}
function currentWeekKey(){const d=new Date();const date=new Date(Date.UTC(d.getFullYear(),d.getMonth(),d.getDate()));const day=date.getUTCDay()||7;date.setUTCDate(date.getUTCDate()+4-day);const year=date.getUTCFullYear();const yearStart=new Date(Date.UTC(year,0,1));const week=Math.ceil((((date-yearStart)/86400000)+1)/7);return `${year}-W${String(week).padStart(2,'0')}`;}
function checkNameKey(value){return String(value||'').trim().replace(/\s+/g,' ').toLocaleLowerCase('nb-NO');}
function pantryCheckKey(name){return `pantry:${checkNameKey(name)}`;}
function shoppingCheckKey(name,weekKey=currentWeekKey()){return `shopping:${weekKey}:${checkNameKey(name)}`;}
function fixedCheckKey(id){return `fixed:${String(id||'')}`;}
function checkEntryFromRow(row){if(!row)return null;const updatedAt=Date.parse(row.updated_at)||Number(row.updatedAt)||0;return {checked:!!row.checked,updatedAt,deviceId:String(row.device_id||row.deviceId||'')};}
function compareCheckEntries(a,b){if(!a)return -1;if(!b)return 1;const at=Number(a.updatedAt)||0,bt=Number(b.updatedAt)||0;if(at!==bt)return at>bt?1:-1;const ad=String(a.deviceId||''),bd=String(b.deviceId||'');return ad===bd?0:(ad>bd?1:-1);}
function mergeCheckEntry(key,incoming){if(!key||!incoming)return false;data.checkStates=data.checkStates||{};lastCheckTimestamp=Math.max(lastCheckTimestamp,Number(incoming.updatedAt)||0);const current=data.checkStates[key];if(compareCheckEntries(incoming,current)>0){data.checkStates[key]=incoming;applyCheckEntry(key,incoming);return true;}return false;}
function applyCheckEntry(key,entry){
 if(!key||!entry)return;
 if(key.startsWith('pantry:')){const name=key.slice(7);for(const p of (data.pantry||[])){if(checkNameKey(p.name)===name)p.low=!!entry.checked;}return;}
 if(key.startsWith('shopping:')){const rest=key.slice(9),sep=rest.indexOf(':');if(sep<0)return;const week=rest.slice(0,sep),name=rest.slice(sep+1);if(week!==currentWeekKey())return;for(const item of (data.shopping||[])){if(checkNameKey(item.name)===name)item.done=!!entry.checked;}return;}
 if(key.startsWith('fixed:')){const id=key.slice(6);const item=(data.fixedShopping||[]).find(x=>String(x.id||'')===id);if(item){item.active=!!entry.checked;item.activeUpdatedAt=Number(entry.updatedAt)||0;}}
}
function shoppingCheckValue(name,fallback=false){const entry=data.checkStates?.[shoppingCheckKey(name)];return entry?!!entry.checked:!!fallback;}
function recordCheckChange(key,checked){
 const knownMax=Math.max(0,...Object.values(data.checkStates||{}).map(x=>Number(x?.updatedAt)||0),...Object.values(data.pendingCheckStates||{}).map(x=>Number(x?.updatedAt)||0));const stamp=Math.max(Date.now(),lastCheckTimestamp+1,knownMax+1);lastCheckTimestamp=stamp;
 const entry={checked:!!checked,updatedAt:stamp,deviceId:checkDeviceId};
 data.checkStates=data.checkStates||{};data.pendingCheckStates=data.pendingCheckStates||{};
 data.checkStates[key]=entry;data.pendingCheckStates[key]=entry;applyCheckEntry(key,entry);
 checkSyncStatus=checkSyncStatus==='setup'&&!checkStateTableReady?'setup':(navigator.onLine===false?'offline':'pending');save();queueCheckSync();
}
function isCheckSchemaMissing(error){const code=String(error?.code||'');const msg=String(error?.message||error||'');return ['PGRST202','PGRST205','42P01','42883'].includes(code)||/family_item_checks|set_family_item_check|schema cache|does not exist/i.test(msg);}
async function fetchFamilyCheckStates(){
 if(!familyId||!authSession||!cloud)return false;
 try{
  const res=await cloud.from('family_item_checks').select('*').eq('family_id',familyId);
  if(res.error)throw res.error;
  checkStateTableReady=true;
  const remoteByKey=new Map();
  for(const row of (res.data||[])){
   const incoming=checkEntryFromRow(row);if(!incoming)continue;
   remoteByKey.set(row.state_key,incoming);
   mergeCheckEntry(row.state_key,incoming);
   const pending=data.pendingCheckStates?.[row.state_key];
   if(pending&&compareCheckEntries(incoming,pending)>=0)delete data.pendingCheckStates[row.state_key];
  }
  data.pendingCheckStates=data.pendingCheckStates||{};
  for(const [key,local] of Object.entries(data.checkStates||{})){
   const remote=remoteByKey.get(key);
   if(!remote||compareCheckEntries(local,remote)>0){
    const pending=data.pendingCheckStates[key];
    if(!pending||compareCheckEntries(local,pending)>0)data.pendingCheckStates[key]=local;
   }
  }
  checkRetryCount=0;
  checkSyncStatus=Object.keys(data.pendingCheckStates||{}).length?'pending':'synced';
  syncShopping();save();
  if(Object.keys(data.pendingCheckStates||{}).length)queueCheckSync(100);
  return true;
 }catch(error){
  if(isCheckSchemaMissing(error)){checkStateTableReady=false;checkSyncStatus='setup';console.warn('Avkrysningssynkronisering krever check-state.sql',error);save();return false;}
  checkSyncStatus=navigator.onLine===false?'offline':'error';console.warn('Kunne ikke hente avkryssinger',error);save();return false;
 }
}
function queueCheckSync(delay=400){
 if(!familyId||!authSession||checkSyncStatus==='setup')return;
 clearTimeout(checkSyncTimer);
 if(navigator.onLine===false){checkSyncStatus='offline';save();return;}
 checkSyncStatus=checkSyncBusy?'syncing':'pending';
 checkSyncTimer=setTimeout(()=>syncPendingCheckStates(),delay);
}
async function syncPendingCheckStates(){
 if(!familyId||!authSession||!cloud)return;
 if(checkSyncStatus==='setup')return;
 if(checkSyncBusy)return;
 if(navigator.onLine===false){checkSyncStatus='offline';save();return;}
 const pending=data.pendingCheckStates||{};
 const keys=Object.keys(pending);
 if(!keys.length){if(checkStateTableReady)checkSyncStatus='synced';save();return;}
 checkSyncBusy=true;checkSyncStatus='syncing';save();
 let failed=false;
 try{
  for(const key of keys){
   const sent=pending[key];if(!sent)continue;
   const {data:rpcData,error}=await cloud.rpc('set_family_item_check',{
    p_family_id:familyId,p_state_key:key,p_checked:!!sent.checked,
    p_updated_at:new Date(sent.updatedAt).toISOString(),p_device_id:sent.deviceId||checkDeviceId
   });
   if(error)throw error;
   let row=Array.isArray(rpcData)?rpcData[0]:rpcData;
   if(!row){
    const read=await cloud.from('family_item_checks').select('*').eq('family_id',familyId).eq('state_key',key).maybeSingle();
    if(read.error)throw read.error;row=read.data;
   }
   if(row){
    const canonical=checkEntryFromRow(row);mergeCheckEntry(key,canonical);
    const stillPending=data.pendingCheckStates?.[key];
    if(stillPending&&compareCheckEntries(canonical,stillPending)>=0)delete data.pendingCheckStates[key];
   }
  }
 }catch(error){
  failed=true;
  if(isCheckSchemaMissing(error)){checkStateTableReady=false;checkSyncStatus='setup';console.warn('Avkrysningssynkronisering krever check-state.sql',error);}
  else {checkSyncStatus=navigator.onLine===false?'offline':'error';console.warn('Avkryssing kunne ikke synkroniseres ennå',error);}
 }finally{
  checkSyncBusy=false;save();
  const remaining=Object.keys(data.pendingCheckStates||{}).length;
  if(!failed&&!remaining){checkRetryCount=0;checkSyncStatus='synced';}
  else if(remaining&&checkSyncStatus!=='setup'&&navigator.onLine!==false){
   checkRetryCount=Math.min(checkRetryCount+1,6);
   queueCheckSync(Math.min(1000*(2**checkRetryCount),30000));
  }
  if(typeof render==='function')render();
 }
}
async function syncAllNow(){checkSyncStatus='pending';await refreshRemote();await fetchFamilyCheckStates();if(checkStateTableReady)await subscribeRealtime();await syncPendingCheckStates();render();}
function onRealtimeCheckChange(row){
 if(!row||!row.state_key)return;
 const incoming=checkEntryFromRow(row);
 const changed=mergeCheckEntry(row.state_key,incoming);
 const pending=data.pendingCheckStates?.[row.state_key];
 if(pending&&compareCheckEntries(incoming,pending)>=0)delete data.pendingCheckStates[row.state_key];
 if(changed)syncShopping();
 const remaining=Object.keys(data.pendingCheckStates||{}).length;
 if(remaining)queueCheckSync(150);
 else if(checkStateTableReady)checkSyncStatus='synced';
 save();render();
}

function newId(){return (crypto&&crypto.randomUUID)?crypto.randomUUID():'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{const r=Math.random()*16|0,v=c==='x'?r:(r&3)|8;return v.toString(16)});}

function mergeFixedRow(remote, local){const remoteTime=Date.parse(remote.updated_at||'')||0;const localTime=Number(local?.activeUpdatedAt)||0;return {id:remote.id,name:remote.name,qty:Number(remote.qty)||1,unit:remote.unit||'stk',category:remote.category||local?.category||categorizeIngredient(remote.name),active:local&&localTime>remoteTime?local.active!==false:remote.active!==false,updated_at:remote.updated_at||local?.updated_at,activeUpdatedAt:localTime};}
function isMissingFixedTableError(err){const msg=String(err?.message||err||'');return err?.code==='PGRST205'||/fixed_shopping.*schema cache|Could not find the table.*fixed_shopping/i.test(msg);}
async function fetchFixedShopping(){if(!familyId||!authSession||fixedTableReady)return {data:[],error:null};const res=await cloud.from('fixed_shopping').select('*').eq('family_id',familyId);if(res.error){if(isMissingFixedTableError(res.error)){fixedTableReady=false;return {data:[],error:null,missing:true};}return res;}fixedTableReady=true;return res;}
async function migrateLocalToCloud(){if(!familyId||!authSession||cloudBusy)return;cloudBusy=true;try{
 data.recipes=data.recipes.map(r=>r.id?r:{...r,id:newId()});
 const recipeRows=data.recipes.map(r=>({id:r.id,family_id:familyId,name:r.name,servings:r.servings,ingredients:r.ingredients,instructions:r.instructions,url:r.url||'',days:r.days||[],categories:r.categories||[]}));
 const ins=await cloud.from('recipes').insert(recipeRows).select();if(ins.error)throw ins.error;
 data.recipes=ins.data.map((r,i)=>({...recipeRows[i],id:r.id,created_at:r.created_at,updated_at:r.updated_at}));
 data.pantry=data.pantry.map(p=>p.id?p:{...p,id:newId()});
 const pantryRows=data.pantry.map(p=>({id:p.id,family_id:familyId,name:p.name,low:!!p.low}));
 if(pantryRows.length){const pi=await cloud.from('pantry').insert(pantryRows).select();if(pi.error)throw pi.error;data.pantry=pi.data.map((p,i)=>({...pantryRows[i],id:p.id,category:data.pantry[i]?.category||categorizeIngredient(p.name)}));}
 data.fixedShopping=(data.fixedShopping||[]).map(x=>x.id?x:{...x,id:newId()});
 const frows=data.fixedShopping.map(x=>({id:x.id,family_id:familyId,name:x.name,qty:Number(x.qty)||1,unit:x.unit||'stk',category:x.category||'Annet',active:x.active!==false,...(x.updated_at?{updated_at:x.updated_at}:{})}));
 if(frows.length){const fr=await cloud.from('fixed_shopping').upsert(frows).select();if(fr.error){if(!isMissingFixedTableError(fr.error))throw fr.error;fixedTableReady=false;}else fixedTableReady=true;}
 data.fixedShoppingUpdatedAt=Date.now();
 await cloud.from('week_plans').upsert({family_id:familyId,week_key:currentWeekKey(),days:{meals:data.week,shopping:data.shopping,categoryOverrides:data.categoryOverrides||{}}},{onConflict:'family_id,week_key'});
 save();
 }catch(e){console.error(e);alert('Kunne ikke flytte de lokale dataene til skyen: '+(e.message||e));}finally{cloudBusy=false;if((data.pendingDeletes?.pantry||[]).length){save();queueCloudSync();}}}
async function refreshRemote(){
 if(!familyId||!authSession)return;
 if(cloudBusy){remoteRefreshQueued=true;return;}
 cloudBusy=true;
 try{
  const [rr,pp,ww]=await Promise.all([
   cloud.from('recipes').select('*').eq('family_id',familyId),
   cloud.from('pantry').select('*').eq('family_id',familyId),
   cloud.from('week_plans').select('*').eq('family_id',familyId).eq('week_key',currentWeekKey()).maybeSingle()
  ]);
  if(rr.error)throw rr.error;if(pp.error)throw pp.error;if(ww.error&&ww.error.code!=='PGRST116')throw ww.error;
  const ff=await fetchFixedShopping();
  const pending=data.pendingDeletes||{recipes:[],pantry:[]};
  data.pantry=deduplicatePantryRows(data.pantry,pending);
  const localById=new Map(data.recipes.filter(r=>r.id).map(r=>[r.id,r]));
  for(const r of (rr.data||[])){
   if(pending.recipes.includes(r.id))continue;
   localById.set(r.id,{id:r.id,name:r.name,servings:r.servings,ingredients:r.ingredients||[],instructions:r.instructions||'',url:r.url||'',days:r.days||[],categories:r.categories||[]});
  }
  data.recipes=[...localById.values(),...data.recipes.filter(r=>!r.id)];
  const deletedPantryNames=new Set((data.deletedPantryNames||[]).map(n=>String(n).trim().toLocaleLowerCase('nb-NO')));
  const pantryById=new Map(data.pantry.filter(p=>p.id).map(p=>[p.id,p]));
  for(const p of (pp.data||[])){
   if(pending.pantry.includes(p.id)||deletedPantryNames.has(String(p.name||'').trim().toLocaleLowerCase('nb-NO')))continue;
   // The canonical checkbox table is applied after this merge; don't prefer stale local low values here.
   pantryById.set(p.id,{id:p.id,name:p.name,low:!!p.low,category:pantryById.get(p.id)?.category||categorizeIngredient(p.name)});
  }
  const pantryWithoutId=data.pantry.filter(p=>!p.id);
  data.pantry=deduplicatePantryRows([...pantryById.values(),...pantryWithoutId],data.pendingDeletes);
  const plan=ww.data?.days;
  if(plan){
   data.categoryOverrides=mergeCategoryOverrideMaps(plan.categoryOverrides,data.categoryOverrides);
   if(Array.isArray(plan))data.week=plan.length===7?plan:data.week;
   else{
    data.week=Array.isArray(plan.meals)?plan.meals:data.week;
    data.shopping=Array.isArray(plan.shopping)?plan.shopping:data.shopping;
    data.shoppingHidden=Array.isArray(plan.shoppingHidden)?plan.shoppingHidden:(data.shoppingHidden||[]);
    const remoteDeleted=new Set(Array.isArray(plan.fixedShoppingDeleted)?plan.fixedShoppingDeleted:[]);
    const localMap=new Map((data.fixedShopping||[]).map(x=>[x.id,x]));
    for(const f of (Array.isArray(plan.fixedShopping)?plan.fixedShopping:[])){
     if(f.id&&!remoteDeleted.has(f.id))localMap.set(f.id,{id:f.id,name:f.name,qty:f.qty??1,unit:f.unit||'stk',category:f.category||categorizeIngredient(f.name),active:f.active!==false});
    }
    data.fixedShopping=[...localMap.values()].filter(x=>!remoteDeleted.has(x.id));
    data.fixedShoppingDeleted=[...new Set([...(data.fixedShoppingDeleted||[]),...remoteDeleted])];
    applyPantryCategories(plan.pantryCategories);
   }
  }
  const fixedMap=new Map((data.fixedShopping||[]).map(x=>[x.id,x]));
  for(const f of (ff.data||[]))fixedMap.set(f.id,mergeFixedRow(f,fixedMap.get(f.id)));
  data.fixedShopping=[...fixedMap.values()];fixedTableReady=true;
  await fetchFamilyCheckStates();
  applyAllCheckStates();
  syncShopping();save();cloudReady=true;
 }catch(e){console.error(e);checkSyncStatus='error';alert('Kunne ikke hente Familiemat-data fra skyen: '+(e.message||e));}
 finally{
  cloudBusy=false;
  if((data.pendingDeletes?.pantry||[]).length){save();queueCloudSync();}
  if(Object.keys(data.pendingCheckStates||{}).length&&checkSyncStatus!=='setup')queueCheckSync(200);
  if(remoteRefreshQueued){remoteRefreshQueued=false;setTimeout(()=>refreshRemote().then(()=>render()),150);}
 }
}

function pantryCategoriesPayload(){return (data.pantry||[]).filter(p=>p.category).map(p=>({id:p.id||null,name:p.name,category:p.category}));}
function applyPantryCategories(entries){if(!Array.isArray(entries))return;const byId=new Map(entries.filter(x=>x.id).map(x=>[x.id,x.category]));const byName=new Map(entries.filter(x=>x.name).map(x=>[String(x.name).trim().toLowerCase(),x.category]));for(const p of (data.pantry||[])){const cat=(p.id&&byId.get(p.id))||byName.get(String(p.name||'').trim().toLowerCase());if(cat)p.category=cat;}}
async function pushWeek(){if(!familyId||!authSession)return;data.fixedShopping=(data.fixedShopping||[]).map(x=>x.id?x:{...x,id:newId()});const res=await cloud.from('week_plans').upsert({family_id:familyId,week_key:currentWeekKey(),days:{meals:data.week,shopping:data.shopping,shoppingHidden:data.shoppingHidden||[],fixedShopping:data.fixedShopping,fixedShoppingDeleted:data.fixedShoppingDeleted||[],pantryCategories:pantryCategoriesPayload(),categoryOverrides:data.categoryOverrides||{}}},{onConflict:'family_id,week_key'});if(res.error)console.error(res.error);}
let syncTimer=null;function queueCloudSync(){if(!familyId||!authSession)return;clearTimeout(syncTimer);syncTimer=setTimeout(()=>syncLocalChanges(),250);}
async function syncLocalChanges(){if(!familyId||!authSession)return;if(cloudBusy){clearTimeout(syncTimer);syncTimer=setTimeout(()=>syncLocalChanges(),500);return;}cloudBusy=true;try{
 const pending=data.pendingDeletes||{recipes:[],pantry:[]};
 // First remove items explicitly deleted on this device. We never infer deletions from a missing local item.
 for(const id of pending.recipes){const res=await cloud.from('recipes').delete().eq('id',id).eq('family_id',familyId);if(res.error)throw res.error;}
 for(const id of pending.pantry){const res=await cloud.from('pantry').delete().eq('id',id).eq('family_id',familyId);if(res.error)throw res.error;}
 if(fixedTableReady){for(const id of pending.fixedShopping){const res=await cloud.from('fixed_shopping').delete().eq('id',id).eq('family_id',familyId);if(res.error&&!isMissingFixedTableError(res.error))throw res.error;}}
 data.fixedShoppingDeleted=[...new Set([...(data.fixedShoppingDeleted||[]),...(pending.fixedShopping||[])])];
 pending.recipes=[];pending.pantry=[];pending.fixedShopping=[];data.pendingDeletes=pending;
 // Push local recipes, including brand-new recipes. Never delete remote recipes merely because they are absent locally.
 data.recipes=data.recipes.map(r=>r.id?r:{...r,id:newId()});
 const newRecipeRows=data.recipes.map(r=>({id:r.id,family_id:familyId,name:r.name,servings:r.servings,ingredients:r.ingredients,instructions:r.instructions,url:r.url||'',days:r.days||[],categories:r.categories||[]}));
 if(newRecipeRows.length){const up=await cloud.from('recipes').upsert(newRecipeRows).select();if(up.error)throw up.error;data.recipes=up.data.map(r=>({...r,ingredients:r.ingredients||[],days:r.days||[],categories:r.categories||[]}));}
 data.pantry=data.pantry.map(p=>p.id?p:{...p,id:newId()});
 data.fixedShopping=(data.fixedShopping||[]).map(x=>x.id?x:{...x,id:newId()});
 const prows=data.pantry.map(p=>({id:p.id,family_id:familyId,name:p.name,low:!!p.low}));
 if(prows.length){const categoryById=new Map(data.pantry.map(p=>[p.id,p.category]));const pu=await cloud.from('pantry').upsert(prows).select();if(pu.error)throw pu.error;data.pantry=pu.data.map(p=>({...p,category:categoryById.get(p.id)||categorizeIngredient(p.name)}));}
 data.fixedShopping=(data.fixedShopping||[]).map(x=>x.id?x:{...x,id:newId()});
 const frows2=data.fixedShopping.map(x=>({id:x.id,family_id:familyId,name:x.name,qty:Number(x.qty)||1,unit:x.unit||'stk',category:x.category||'Annet',active:x.active!==false,...(x.updated_at?{updated_at:x.updated_at}:{})}));
 if(frows2.length){const fu=await cloud.from('fixed_shopping').upsert(frows2).select();if(fu.error){if(!isMissingFixedTableError(fu.error))throw fu.error;fixedTableReady=false;}else{fixedTableReady=true;const localFixedById=new Map(data.fixedShopping.map(x=>[x.id,x]));data.fixedShopping=fu.data.map(x=>({...x,qty:Number(x.qty)||1,activeUpdatedAt:localFixedById.get(x.id)?.activeUpdatedAt||0}));}}
 data.fixedShoppingUpdatedAt=Date.now();
 await pushWeek();
 // Pull remote additions/changes after pushing local changes, merging instead of replacing local data.
 const [rr,pp,ww]=await Promise.all([cloud.from('recipes').select('*').eq('family_id',familyId),cloud.from('pantry').select('*').eq('family_id',familyId),cloud.from('week_plans').select('*').eq('family_id',familyId).eq('week_key',currentWeekKey()).maybeSingle()]);
 if(rr.error)throw rr.error;if(pp.error)throw pp.error;if(ww.error&&ww.error.code!=='PGRST116')throw ww.error;
 const ff=await fetchFixedShopping();
 const recipeMap=new Map(data.recipes.map(r=>[r.id,r]));for(const r of (rr.data||[])){recipeMap.set(r.id,{id:r.id,name:r.name,servings:r.servings,ingredients:r.ingredients||[],instructions:r.instructions||'',url:r.url||'',days:r.days||[],categories:r.categories||[]});}data.recipes=[...recipeMap.values()];
 const deletedPantryNames=new Set((data.deletedPantryNames||[]).map(n=>String(n).trim().toLocaleLowerCase('nb-NO')));
 const pantryMap=new Map(data.pantry.map(p=>[p.id,p]));for(const p of (pp.data||[])){if(deletedPantryNames.has(String(p.name||'').trim().toLocaleLowerCase('nb-NO')))continue;const local=pantryMap.get(p.id);pantryMap.set(p.id,{id:p.id,name:p.name,low:!!p.low,category:local?.category||categorizeIngredient(p.name)});}data.pantry=deduplicatePantryRows([...pantryMap.values()],data.pendingDeletes);
 const fixedMap2=new Map((data.fixedShopping||[]).map(x=>[x.id,x])); for(const f of (ff.data||[])){fixedMap2.set(f.id,mergeFixedRow(f,fixedMap2.get(f.id)));} data.fixedShopping=[...fixedMap2.values()]; fixedTableReady=true;
 if(ww.data?.days){const plan=ww.data.days;data.categoryOverrides=mergeCategoryOverrideMaps(plan.categoryOverrides,data.categoryOverrides);applyPantryCategories(plan.pantryCategories);const remoteDeleted=new Set(Array.isArray(plan.fixedShoppingDeleted)?plan.fixedShoppingDeleted:[]);const fixedMap=new Map((data.fixedShopping||[]).map(x=>[x.id,x]));for(const f of (Array.isArray(plan.fixedShopping)?plan.fixedShopping:[])){if(f.id&&!remoteDeleted.has(f.id)&&!fixedMap.has(f.id))fixedMap.set(f.id,mergeFixedRow(f,null));}data.fixedShopping=[...fixedMap.values()].filter(x=>!remoteDeleted.has(x.id));}
 await fetchFamilyCheckStates();applyAllCheckStates();syncShopping();save();
 }catch(e){console.error(e);checkSyncStatus='error';alert('Synkronisering feilet: '+(e.message||e));}finally{cloudBusy=false;if(remoteRefreshQueued){remoteRefreshQueued=false;setTimeout(()=>refreshRemote().then(()=>render()),150);}if(Object.keys(data.pendingCheckStates||{}).length&&checkSyncStatus!=='setup')queueCheckSync(200);}}

async function subscribeRealtime(){if(!familyId||!authSession)return;if(realtimeChannel)await cloud.removeChannel(realtimeChannel);let ch=cloud.channel('familiemat-'+familyId).on('postgres_changes',{event:'*',schema:'public',table:'recipes',filter:`family_id=eq.${familyId}`},async()=>{await refreshRemote();render();}).on('postgres_changes',{event:'*',schema:'public',table:'pantry',filter:`family_id=eq.${familyId}`},async()=>{await refreshRemote();render();}).on('postgres_changes',{event:'*',schema:'public',table:'week_plans',filter:`family_id=eq.${familyId}`},async()=>{await refreshRemote();render();});if(fixedTableReady){ch=ch.on('postgres_changes',{event:'*',schema:'public',table:'fixed_shopping',filter:`family_id=eq.${familyId}`},async()=>{await refreshRemote();render();});}if(checkStateTableReady){ch=ch.on('postgres_changes',{event:'*',schema:'public',table:'family_item_checks',filter:`family_id=eq.${familyId}`},payload=>{if(payload.eventType==='DELETE')return;onRealtimeCheckChange(payload.new);});}
 realtimeChannel=ch.subscribe();}
async function afterSignedIn(){const {data:m}=await cloud.from('family_members').select('family_id').eq('user_id',authSession.user.id).maybeSingle();if(m?.family_id){familyId=m.family_id;localStorage.setItem(FAMILY_KEY,familyId);await refreshRemote();await subscribeRealtime();render();}else{showFamilySetup();render();}}

const categoryOrder=['Frukt og grønt','Meieri og egg','Kjøtt og fisk','Pålegg','Brød og bakervarer','Tørrvarer','Hermetikk og sauser','Frysevarer','Drikke','Husholdning','Personlig pleie','Snacks og godteri','Annet'];
// Dropdowns are alphabetic for easier scanning; the shopping list keeps its practical store order.
const categoryDropdownOrder=[...categoryOrder].sort((a,b)=>a.localeCompare(b,'nb',{sensitivity:'base'}));
function sortShopping(){data.shopping=(data.shopping||[]).map(x=>({...x,category:resolveIngredientCategory(x.name,x.category)})).sort((a,b)=>{const ca=categoryOrder.indexOf(a.category),cb=categoryOrder.indexOf(b.category);return (ca-cb)||String(a.name).localeCompare(String(b.name),'nb',{sensitivity:'base'})});}
sortShopping();
syncShopping();
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c]))}

function syncStatusMarkup(){
 if(!familyId||!authSession)return '';
 const labels={local:'Lokal lagring',synced:'Synkronisert',pending:'Venter på synkronisering',syncing:'Synkroniserer…',offline:'Frakoblet – lagrer lokalt',setup:'Databaseoppdatering kreves for avkryssingssynkronisering',error:'Synkronisering feilet – prøver igjen'};
 const status=checkSyncStatus||'pending';
 return `<div class="sync-status sync-${status}"><span class="sync-status-dot"></span>${labels[status]||labels.pending}</div>`;
}
function applyAllCheckStates(){for(const [key,entry] of Object.entries(data.checkStates||{}))applyCheckEntry(key,entry);}

function render(){document.getElementById('app').innerHTML=`<div class="app"><header class="top"><span class="app-version">v92</span><div><div class="brand">🍲 Familiemat</div><div class="subtitle">Middag, basisvarer og handleliste samlet.</div>${syncStatusMarkup()}</div><button class="account-btn" onclick="openAccount()">${authSession?'☁️ Familie':'☁️ Logg inn'}</button></header><main class="content">${page==='week'?weekView():page==='recipes'?recipesView():page==='shopping'?shoppingView():page==='fixed'?fixedShoppingView():pantryView()}</main><nav class="nav"><div class="navinner">${nav('week','week','Uke')}${nav('recipes','recipes','Oppskrifter')}${nav('shopping','shopping','Handleliste')}${nav('fixed','fixed','Fast handel')}${nav('pantry','pantry','Basisvarer')}</div></nav></div>`}
function nav(p,i,t){const paths={week:'<path d="M2.5 10.5 12 2.8l9.5 7.7"/><path d="M5.5 9v12h13V9M9 21v-7h6v7"/>',recipes:'<path d="M12 6.2C9.8 3.8 6.7 3 3.5 3.8v15.7c3.2-.8 6.3 0 8.5 2.2 2.2-2.2 5.3-3 8.5-2.2V3.8c-3.2-.8-6.3 0-8.5 2.4Z"/><path d="M12 6.2v15.5M6.5 8.2c1.5 0 2.8.3 4 1M17.5 8.2c-1.5 0-2.8.3-4 1M6.5 12c1.5 0 2.8.3 4 1M17.5 12c-1.5 0-2.8.3-4 1"/>',shopping:'<path d="M5 3.5h14v17H5z"/><path d="m7.5 8 1.2 1.2L11 7m2 1h3.5M7.5 13l1.2 1.2L11 12m2 1h3.5M7.5 18h8"/>',fixed:'<path d="M3 8h18l-1.8 12H4.8L3 8Z"/><path d="M8 8 9.5 3h5L16 8M3 8l-1-3h4M21 8l1-3h-4"/><circle cx="8" cy="12.5" r=".7"/><circle cx="12" cy="12.5" r=".7"/><circle cx="16" cy="12.5" r=".7"/>',pantry:'<path d="M7 3h10v3l2 2v11.5A1.5 1.5 0 0 1 17.5 21h-11A1.5 1.5 0 0 1 5 19.5V8l2-2V3Z"/><path d="M7 6h10M5.5 10h13M8 14h8M9 17h6"/>'};return `<button type="button" class="${page===p?'active':''}" onclick="go('${p}')"><span class="ico"><svg viewBox="0 0 24 24" aria-hidden="true">${paths[p]}</svg></span>${t}</button>`}
function go(p){page=p;render();window.scrollTo(0,0)}
function weekView(){
 const info=isoWeekInfo();
 const historyButton=`<button class="btn history-toggle" onclick="toggleWeekHistory()">${showWeekHistory?'Skjul historikk':'📚 Tidligere uker'}</button>`;
 return `<div class="week-heading"><div><h2>Denne uka</h2><div class="week-date">${info.label}</div></div><button class="btn secondary new-week-btn" onclick="newWeek()">＋ Ny uke</button></div>
 <div class="week-tools">${historyButton}</div>
 ${showWeekHistory?`<section class="card history-panel"><h3>Ukehistorikk</h3>${renderWeekHistory()}</section>`:''}
 <div class="actions" style="margin-bottom:12px"><button class="btn full" onclick="suggestWeek()">✨ Foreslå ukemeny</button></div>
 ${[1,2,3,4,5,6,0].map(i=>{const r=data.week[i];const ri=r?data.recipes.findIndex(x=>x.name===r):-1;return `<div class="card day"><div class="dayname">${days[i]}</div>${r?`<div class="meal"><button type="button" class="meal-recipe-link" onclick="showRecipeDetails(${ri})" aria-label="Åpne oppskriften ${esc(r)}"><strong>${esc(r)}</strong><small>${esc(data.recipes.find(x=>x.name===r)?.servings||4)} porsjoner</small></button></div><div class="day-actions"><details class="pantry-more week-more"><summary aria-label="Flere valg for ${days[i]}" title="Flere valg"><span></span><span></span><span></span></summary><div class="pantry-more-menu"><button type="button" onclick="choose(${i})">Bytt middag</button><button type="button" class="delete-action" onclick="removeFromWeek(${i})">Fjern fra ukemenyen</button></div></details></div>`:`<div class="meal"><strong>Ingen middag valgt</strong><small>Hva skal dere spise?</small></div><button class="btn" onclick="choose(${i})">Velg</button>`}</div>`}).join('')}
 <div class="card"><strong>Tips</strong><p class="small">Handlelisten slår sammen like ingredienser fra alle middagene. Basisvarer du markerer som «går tom» blir også lagt til.</p></div>`;
}
function renderWeekHistory(){
 const entries=[...(data.weekHistory||[])].sort((a,b)=>String(b.archivedAt||'').localeCompare(String(a.archivedAt||'')));
 if(!entries.length)return '<p class="small">Ingen arkiverte uker ennå. Når du starter en ny uke, lagres den forrige her.</p>';
 return entries.map((h,i)=>{const names=(h.meals||[]).map((m,j)=>m?`${days[j]}: ${esc(m)}`:null).filter(Boolean);return `<div class="history-entry"><div><strong>${esc(h.weekLabel||h.weekKey||'Tidligere uke')}</strong><p class="small">${names.length?names.join(' · '):'Ingen middager registrert'}</p></div><button class="btn secondary" onclick="restoreArchivedWeek(${i})">Bruk uke</button></div>`}).join('');
}
async function toggleWeekHistory(){
 showWeekHistory=!showWeekHistory;render();
 if(!showWeekHistory||!familyId||!authSession||!cloud)return;
 try{
  const res=await cloud.from('week_plans').select('week_key,days,updated_at').eq('family_id',familyId).order('updated_at',{ascending:false}).limit(100);
  if(res.error)throw res.error;
  const known=new Set((data.weekHistory||[]).map(h=>h.archivedAt||`${h.weekKey}:${(h.meals||[]).join('|')}`));
  for(const row of (res.data||[])){
   const payload=row.days||{};
   if(!payload.archivedWeek||!Array.isArray(payload.meals))continue;
   const archivedAt=payload.archivedAt||row.updated_at;
   const dedupe=archivedAt||`${payload.archivedWeek}:${payload.meals.join('|')}`;
   if(known.has(dedupe))continue;
   data.weekHistory.push({weekKey:payload.archivedWeek,weekLabel:payload.archivedWeek,archivedAt,meals:payload.meals});
   known.add(dedupe);
  }
  data.weekHistory.sort((a,b)=>String(b.archivedAt||'').localeCompare(String(a.archivedAt||'')));
  data.weekHistory=data.weekHistory.slice(0,100);save();render();
 }catch(e){console.warn('Kunne ikke hente ukehistorikk fra skyen',e)}
}
async function restoreArchivedWeek(i){
 const entries=[...(data.weekHistory||[])].sort((a,b)=>String(b.archivedAt||'').localeCompare(String(a.archivedAt||'')));
 const item=entries[i]; if(!item)return;
 if(!confirm('Erstatte den aktive ukeplanen med denne arkiverte uken? Den aktive planen arkiveres ikke automatisk.'))return;
 data.week=[...(item.meals||Array(7).fill(null))].slice(0,7);
 while(data.week.length<7)data.week.push(null);
 syncShopping();saveAndSync();showWeekHistory=false;render();
}


async function archiveCurrentWeek(){
 const meals=[...data.week];
 if(!meals.some(Boolean))return;
 const archiveDate=new Date();
 archiveDate.setDate(archiveDate.getDate()-7);
 const info=isoWeekInfo(archiveDate);
 const key=info.key;
 const archivedAt=new Date().toISOString();
 if(!Array.isArray(data.weekHistory))data.weekHistory=[];
 const localKey=`${key}-${archivedAt}`;
 data.weekHistory.unshift({weekKey:key,weekLabel:info.label,archivedAt,meals});
 data.weekHistory=data.weekHistory.slice(0,24);
 if(familyId&&authSession&&!cloudBusy){
   const archiveKey=`${key}__archive__${Date.now()}`;
   const res=await cloud.from('week_plans').insert({family_id:familyId,week_key:archiveKey,days:{meals,archivedWeek:key,archivedAt}});
   if(res.error)console.error('Kunne ikke arkivere uke i skyen:',res.error);
 }
}
async function newWeek(){
 if(!data.week.some(Boolean))return;
 if(confirm('Starte en ny uke nå? Den aktive ukeplanen arkiveres, og middagsplanen tømmes. Dette skjer bare når du bekrefter. Oppskrifter og basisvarer beholdes.')){
   // Ny uke skal bare nullstille ukeplanen/handlelistens kjøpt-status. Behold statusen
   // «går tom» for hver basisvare uendret gjennom oppbyggingen av handlelisten.
   const pantryLowSnapshot=data.pantry.map(item=>({item,low:!!item.low}));
   await archiveCurrentWeek();
   // A new menu is a new shopping round, even if it is created within the same
   // calendar week. Reset every persisted bought-state for this round so
   // shoppingCheckKey() cannot reapply last menu's checked items.
   // A new shopping round must never inherit a checked state from any
   // previous round/calendar week. Reset every known shopping key (including
   // pending/offline writes), then explicitly clear the in-memory list before
   // rebuilding it. Keep pantry.low untouched.
   const shoppingStateKeys=new Set([
     ...Object.keys(data.checkStates||{}).filter(key=>key.startsWith('shopping:')),
     ...Object.keys(data.pendingCheckStates||{}).filter(key=>key.startsWith('shopping:')),
     ...(data.shopping||[]).map(item=>shoppingCheckKey(item.name))
   ]);
   for(const key of shoppingStateKeys)recordCheckChange(key,false);
   data.week=Array(7).fill(null);
   data.shoppingHidden=[];
   data.shopping=(data.shopping||[]).map(item=>({...item,done:false}));
   syncShopping();
   pantryLowSnapshot.forEach(({item,low})=>{item.low=low;});
   saveAndSync();
   render();
 }
}
function shuffle(a){return [...a].sort(()=>Math.random()-0.5)}
function eligibleRecipes(day){return data.recipes.filter(r=>{const ds=Array.isArray(r.days)?r.days:[];return !ds.length||ds.includes(day)})}
async function recentMealNames(){
 const names=new Set();
 const cutoff=Date.now()-28*86400000;
 for(const h of (data.weekHistory||[])){
   const t=Date.parse(h.archivedAt||'');
   if(!t||t>=cutoff) for(const n of (h.meals||[]))if(n)names.add(n);
 }
 if(familyId&&authSession&&cloud){
   try{
     const res=await cloud.from('week_plans').select('week_key,days,updated_at').eq('family_id',familyId).order('updated_at',{ascending:false}).limit(30);
     if(!res.error){
       for(const row of (res.data||[])){
         if(row.week_key===currentWeekKey())continue;
         const meals=Array.isArray(row.days)?row.days:(row.days?.meals||[]);
         for(const n of meals)if(n)names.add(n);
       }
     }
   }catch(e){console.warn('Historikk kunne ikke hentes',e)}
 }
 return names;
}
async function suggestWeek(){
 const recipes=data.recipes.filter(r=>r&&r.name);
 const fish=recipes.filter(r=>(r.categories||[]).includes('Fisk'));
 const mondayFish=eligibleRecipes(0).filter(r=>fish.includes(r));
 const midweekFishDays=[2,3]; // Onsdag eller torsdag
 const midweekFish=midweekFishDays.filter(d=>eligibleRecipes(d).some(r=>fish.includes(r)));
 if(!mondayFish.length||!midweekFish.length)return alert('For å foreslå ukemeny med to fiskemiddager trenger du minst én fiskerett som passer på mandag og én som passer onsdag eller torsdag. Sjekk «Aktuelle dager» på fiskerettene.');
 const recent=await recentMealNames();
 const freshScore=r=>recent.has(r.name)?1:0;
 let best=null;
 for(let tries=0;tries<500&&!best;tries++){
   const midweekDay=shuffle(midweekFish)[0];
   const plan=Array(7).fill(null); const used=new Set();
   const mondayChoices=shuffle(mondayFish).sort((a,b)=>freshScore(a)-freshScore(b));
   const midweekChoices=shuffle(eligibleRecipes(midweekDay).filter(r=>fish.includes(r))).sort((a,b)=>freshScore(a)-freshScore(b));
   const monday=mondayChoices.find(r=>!midweekChoices.includes(r))||mondayChoices[0];
   const midweek=midweekChoices.find(r=>r!==monday);
   if(!monday||!midweek)continue;
   plan[0]=monday;plan[midweekDay]=midweek;used.add(monday);used.add(midweek);
   let ok=true;
   for(let d=0;d<7;d++){
     if(plan[d])continue;
     const choices=shuffle(eligibleRecipes(d).filter(r=>!fish.includes(r)&&!used.has(r))).sort((a,b)=>freshScore(a)-freshScore(b));
     if(!choices.length){ok=false;break;}
     plan[d]=choices[0];used.add(choices[0]);
   }
   if(ok&&plan.every(Boolean))best=plan;
 }
 if(!best)return alert('Jeg klarte ikke å lage en komplett ukemeny med fisk på mandag og enten onsdag eller torsdag. Sjekk at du har nok oppskrifter og «Aktuelle dager» satt riktig.');
 data.week=best.map(r=>r?r.name:null);syncShopping();saveAndSync();render();
}
function showRecipeDetails(recipeIndex){const r=data.recipes[recipeIndex];if(!r)return;const ingredients=(r.ingredients||[]).map(x=>`<li>${esc(x[1])} ${esc(x[2])} ${esc(x[0])}</li>`).join('');const instructions=String(r.instructions||'').trim();modal(`<h2>🍽️ ${esc(r.name)}</h2><p class="small">${esc(r.servings||4)} porsjoner</p><h3>Ingredienser</h3><ul class="ingredients">${ingredients||'<li>Ingen ingredienser lagt inn ennå.</li>'}</ul><h3>Fremgangsmåte</h3><p class="recipe-instructions">${instructions?esc(instructions).replace(/\n/g,'<br>'):'Ingen fremgangsmåte lagt inn ennå.'}</p>${r.url?`<a class="btn full secondary recipe-original-link" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">Åpne originaloppskrift ↗</a>`:''}`)}
function recipeSort(a,b){return String(a.name).localeCompare(String(b.name),'nb',{sensitivity:'base'})}
function recipeBadges(r){const cats=(r.categories||[]).map(c=>`<span class="pill">${esc(c)}</span>`).join('');const ds=(r.days||[]).sort((a,b)=>a-b).map(i=>days[i]).join(', ');return `${cats}${ds?`<span class="pill">📅 ${esc(ds)}</span>`:'<span class="pill">📅 Alle dager</span>'}`}
function recipesView(){const recipes=[...data.recipes].sort(recipeSort);return `<div class="section-title">Oppskrifter</div><button class="btn full" onclick="newRecipe()">＋ Ny oppskrift</button><button class="btn full secondary" onclick="webRecipe()">🌐 Oppskrift fra nett</button><button class="btn full secondary" onclick="imageRecipe()">📷 Oppskrift fra bilde</button>${recipes.map(r=>{const i=data.recipes.indexOf(r);return `<div class="card"><div class="recipe-head"><div><div class="recipe-title">${esc(r.name)}</div><div class="small">${r.servings} porsjoner</div><div class="pills">${recipeBadges(r)}</div></div>${r.url?`<a class="recipe-link" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer" title="Åpne originaloppskriften" aria-label="Åpne originaloppskriften"><span class="recipe-link-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><circle cx="12" cy="12" r="8.5"></circle><path d="M3.8 12h16.4M12 3.5c2.2 2.3 3.2 5.1 3.2 8.5S14.2 18.2 12 20.5c-2.2-2.3-3.2-5.1-3.2-8.5S9.8 5.8 12 3.5z"></path><path d="M16.5 7.5h4v4"></path><path d="M20.5 7.5l-5.2 5.2"></path></svg></span></a>`:''}</div><details class="ingredient-details"><summary>Ingredienser · ${r.ingredients.length}</summary><ul class="ingredients">${r.ingredients.map(x=>`<li>${esc(x[1])} ${esc(x[2])} ${esc(x[0])}</li>`).join('')}</ul></details><div class="recipe-actions"><button class="btn add-action" onclick="addRecipeToWeek(${i})">＋ Legg til i uka</button><button class="btn edit-action" onclick="editRecipe(${i})">Rediger</button><details class="recipe-more"><summary aria-label="Flere valg">⋯</summary><div class="recipe-menu"><button type="button" onclick="this.closest('details').removeAttribute('open');copyRecipe(${i})">Bruk som utgangspunkt</button><button type="button" class="delete-action" onclick="this.closest('details').removeAttribute('open');deleteRecipe(${i})">Slett oppskrift</button></div></details></div></div>`}).join('')}`}
function shoppingView(){sortShopping();save();const items=data.shopping;const boughtItems=items.map((x,i)=>({...x,index:i})).filter(x=>x.done).sort((a,b)=>categoryOrder.indexOf(a.category)-categoryOrder.indexOf(b.category)||String(a.name).localeCompare(String(b.name),'nb',{sensitivity:'base'}));const remaining=items.map((x,i)=>({...x,index:i})).filter(x=>!x.done);const groups={};remaining.forEach(x=>{const cat=x.category||categorizeIngredient(x.name);if(!groups[cat])groups[cat]=[];groups[cat].push(x)});const ordered=Object.keys(groups).sort((a,b)=>categoryOrder.indexOf(a)-categoryOrder.indexOf(b));const row=x=>`<div class="row shop-row ${x.done?'done':''}"><input type="checkbox" ${x.done?'checked':''} onchange="toggleShop(${x.index})"><span class="shop-item-name">${esc(x.name)}</span><span class="qty">${esc(formatQty(x.qty))} ${esc(x.unit)}</span><details class="pantry-more shop-more"><summary aria-label="Flere valg for ${esc(x.name)}" title="Flere valg"><span></span><span></span><span></span></summary><div class="pantry-more-menu"><button type="button" onclick="showShoppingSources(${x.index})">Se kilder og juster mengde</button><button type="button" onclick="editShoppingCategory(${x.index})">Endre kategori</button></div></details></div>`;return `<div class="section-title">Handleliste</div>${(data.shoppingExcluded||[]).length?`<button type="button" class="btn full secondary excluded-open" onclick="showExcludedShoppingSources()">↶ Utelatte varer og ingredienser (${data.shoppingExcluded.length})</button>`:``}<div class="card"><strong>${boughtItems.length} av ${items.length} varer kjøpt</strong><div class="progress" style="margin-top:10px"><div style="width:${items.length?boughtItems.length/items.length*100:0}%"></div></div><p class="small" style="margin-bottom:0">Ukjøpte varer øverst. Avkryssede varer samles nederst.</p></div>${remaining.length?ordered.map(cat=>`<div class="shop-category"><h3>${esc(cat)}</h3><div class="list">${groups[cat].map(row).join('')}</div></div>`).join(''):''}${boughtItems.length?`<div class="shop-category bought-category"><h3>✓ Kjøpt (${boughtItems.length})</h3><div class="list">${boughtItems.map(row).join('')}</div></div>`:''}${!items.length?`<div class="empty">Handlelisten er tom.<br>Legg til middager eller marker basisvarer som «går tom».</div>`:''}`}
function editShoppingCategory(i){const item=data.shopping?.[i];if(!item)return;const selected=item.category||categorizeIngredient(item.name);const cats=categoryDropdownOrder.map(c=>`<option value="${esc(c)}" ${selected===c?'selected':''}>${esc(c)}</option>`).join('');modal(`<h2>Endre varekategori</h2><p class="small">${esc(item.name)}</p><div class="field"><label>Ny kategori</label><select id="shopcat">${cats}</select></div><button class="btn full" onclick="saveShoppingCategory(${i})">Lagre kategori</button>`)}
function saveShoppingCategory(i){const item=data.shopping?.[i];const category=document.getElementById('shopcat')?.value;if(!item||!setIngredientCategory(item.name,category))return;syncShopping();saveAndSync();closeModal();render()}
function categorizeIngredient(name){const n=String(name||'').trim().toLowerCase();const exact={'syltetøy':'Hermetikk og sauser','sellerirot':'Frukt og grønt','lasagne familiepakke':'Tørrvarer','sjokolade':'Snacks og godteri','smårettskinke':'Pålegg','tannkrem til barna':'Personlig pleie','squash':'Frukt og grønt','courgette':'Frukt og grønt','potetbåter':'Frukt og grønt','potetbåt':'Frukt og grønt','olivenolje':'Tørrvarer','rapsolje':'Tørrvarer','solsikkeolje':'Tørrvarer','bakeark':'Husholdning','bakepapir':'Husholdning','kålrabi':'Frukt og grønt','kålrot':'Frukt og grønt','poteter':'Frukt og grønt','gulrøtter':'Frukt og grønt','gulrot':'Frukt og grønt','pastinakk':'Frukt og grønt','pastinakker':'Frukt og grønt','løk':'Frukt og grønt','rødløk':'Frukt og grønt','sjalottløk':'Frukt og grønt','vårløk':'Frukt og grønt','purre':'Frukt og grønt','paprika':'Frukt og grønt','sitron':'Frukt og grønt','lime':'Frukt og grønt','tomat':'Frukt og grønt','cherrytomater':'Frukt og grønt','agurk':'Frukt og grønt','salat':'Frukt og grønt','ruccola':'Frukt og grønt','spinat':'Frukt og grønt','brokkoli':'Frukt og grønt','blomkål':'Frukt og grønt','sopp':'Frukt og grønt','champignon':'Frukt og grønt','eple':'Frukt og grønt','epler':'Frukt og grønt','banan':'Frukt og grønt','bananer':'Frukt og grønt','pære':'Frukt og grønt','pærer':'Frukt og grønt','appelsin':'Frukt og grønt','appelsiner':'Frukt og grønt','mandarin':'Frukt og grønt','mandariner':'Frukt og grønt','druer':'Frukt og grønt','jordbær':'Frukt og grønt','blåbær':'Frukt og grønt','bringebær':'Frukt og grønt','avokado':'Frukt og grønt','hvitløk':'Frukt og grønt','ingefær':'Frukt og grønt','basilikum':'Frukt og grønt','persille':'Frukt og grønt','koriander':'Frukt og grønt','mynte':'Frukt og grønt','timian':'Frukt og grønt','rosmarin':'Frukt og grønt','gressløk':'Frukt og grønt','laks':'Kjøtt og fisk','fiskekaker':'Kjøtt og fisk','fiskekake':'Kjøtt og fisk','torsk':'Kjøtt og fisk','sei':'Kjøtt og fisk','ørret':'Kjøtt og fisk','fisk':'Kjøtt og fisk','kjøttdeig':'Kjøtt og fisk','kylling':'Kjøtt og fisk','skinke':'Pålegg','bacon':'Kjøtt og fisk','fårepølse':'Pålegg','faarepolse':'Pålegg','leverpostei':'Pålegg','salami':'Pålegg','servelat':'Pålegg','postei':'Pålegg','pålegg':'Pålegg','spekeskinke':'Pålegg','mortadella':'Pålegg','pølse':'Kjøtt og fisk','karbonade':'Kjøtt og fisk','koteletter':'Kjøtt og fisk','hakkasteik':'Kjøtt og fisk','vossakorv':'Kjøtt og fisk','hamburger':'Kjøtt og fisk','rømme':'Meieri og egg','ost':'Meieri og egg','smør':'Meieri og egg','melk':'Meieri og egg','yoghurt':'Meieri og egg','fløte':'Meieri og egg','egg':'Meieri og egg','kremost':'Meieri og egg','parmesan':'Meieri og egg','mozzarella':'Meieri og egg','feta':'Meieri og egg','miniost':'Meieri og egg','cottage cheese':'Meieri og egg','pasta':'Tørrvarer','spaghetti':'Tørrvarer','ris':'Tørrvarer','havregryn':'Tørrvarer','mel':'Tørrvarer','sukker':'Tørrvarer','salt':'Tørrvarer','pepper':'Tørrvarer','olje':'Tørrvarer','kaffe':'Tørrvarer','te':'Tørrvarer','tacokrydder':'Tørrvarer','tacoskjell':'Tørrvarer','tacoskjell':'Tørrvarer','krydder':'Tørrvarer','melis':'Tørrvarer','bakepulver':'Tørrvarer','nøtter':'Tørrvarer','mandler':'Tørrvarer','brød':'Brød og bakervarer','brødskiver':'Brød og bakervarer','rundstykker':'Brød og bakervarer','rundstykke':'Brød og bakervarer','knekkebrød':'Brød og bakervarer','baguette':'Brød og bakervarer','pizzabunn':'Brød og bakervarer','lefser':'Brød og bakervarer','lefse':'Brød og bakervarer','pitabrød':'Brød og bakervarer','hamburgerbrød':'Brød og bakervarer','pølsebrød':'Brød og bakervarer','tortilla':'Brød og bakervarer','tørrgjær':'Brød og bakervarer','iskrem':'Frysevarer','frosne grønnsaker':'Frysevarer','frosne bær':'Frysevarer','juice':'Drikke','god drikke til andrine':'Drikke','god drikke til mor og far':'Drikke','brus':'Drikke','vann':'Drikke','saft':'Drikke','hakkede tomater':'Hermetikk og sauser','hermetiske tomater':'Hermetikk og sauser','kokosmelk':'Hermetikk og sauser','mais':'Hermetikk og sauser','salsa':'Hermetikk og sauser','bønner':'Hermetikk og sauser','pizzasaus':'Hermetikk og sauser','tomatpuré':'Hermetikk og sauser','tomatpure':'Hermetikk og sauser','pesto':'Hermetikk og sauser','ketchup':'Hermetikk og sauser','sennep':'Hermetikk og sauser','soyasaus':'Hermetikk og sauser','sylteagurk':'Hermetikk og sauser','hamburgerdressing':'Hermetikk og sauser','toalettpapir':'Husholdning','oppvaskmiddel':'Husholdning','såpe':'Husholdning','vaskemiddel':'Husholdning','tørkepapir':'Husholdning','servietter':'Husholdning','kjøkkenpapir':'Husholdning','søppelposer':'Husholdning','fryseposer':'Husholdning','avfallsposer':'Husholdning','aluminiumsfolie':'Husholdning','plastfolie':'Husholdning','matpapir':'Husholdning','bakepapir':'Husholdning','stålull':'Husholdning','svamp':'Husholdning'};if(exact[n])return exact[n];if(/pommes frites|pommesfrites|frossen|fryse|iskrem/.test(n))return 'Frysevarer';if(/god drikke/.test(n))return 'Drikke';if(/fårepølse|faarepolse|leverpostei|salami|servelat|postei|spekeskinke|mortadella|pålegg/.test(n))return 'Pålegg';if(/pepperoni|salsiccia|hakkasteik|hamburger|biff/.test(n))return 'Kjøtt og fisk';if(/sylteagurk|hamburgerdressing/.test(n))return 'Hermetikk og sauser';if(/tørrgjær|torrgjær/.test(n))return 'Brød og bakervarer';if(/kålrabi|kålrot/.test(n))return 'Frukt og grønt';if(/tannkrem|tannbørste|deodorant|sjampo|shampoo|dusjsåpe|hudkrem/.test(n))return 'Personlig pleie';if(/bleie|våtserviett|bakeark|bakepapir|fryseposer|toalett|dopapir|oppvask|såpe|vask|tørkepapir|kjøkkenpapir|søppelpose|avfallspos|aluminiumsfolie|plastfolie|matpapir|bakepapir|stålull|svamp|serviett/.test(n))return 'Husholdning';if(/sjokolade|godteri|drops|potetgull|chips/.test(n))return 'Snacks og godteri';if(/olivenolje|rapsolje|solsikkeolje|matolje|olje/.test(n))return 'Tørrvarer';if(/juice|brus|vann|saft/.test(n))return 'Drikke';if(/syltetøy|syltetoi|kokosmelk|mais|salsa|bønne|hakkede tomater|hermet|tomatpur|pizzasaus|pesto|ketchup|sennep|soyasaus|suppe|buljong|fond/.test(n))return 'Hermetikk og sauser';if(/brød|rundstykke|knekkebrød|baguette|pizzabunn|lefse|pitabrød|hamburgerbrød|pølsebrød/.test(n))return 'Brød og bakervarer';if(/smårettskinke|skinke/.test(n))return 'Pålegg';if(/kjøtt|kjøttdeig|kylling|bacon|pølse|laks|fisk|fiskekake|torsk|sei|ørret|karbonade|kotelett/.test(n))return 'Kjøtt og fisk';if(/melk|rømme|ost|smør|yoghurt|fløte|egg|kremost|parmesan|mozzarella|feta|cottage cheese|miniost/.test(n))return 'Meieri og egg';if(/spaghetti|pasta|ris|havre|mel|sukker|salt|pepper|olje|kaffe|te|tacokrydder|tacoskjell|krydder|melis|bakepulver|nøtt|mandel/.test(n))return 'Tørrvarer';if(/squash|courgette|potet|løk|paprika|gulrot|sitron|lime|tomat|agurk|salat|ruccola|spinat|brokkoli|blomkål|sopp|champignon|eple|banan|pære|appelsin|mandarin|drue|jordbær|blåbær|bringebær|avokado|hvitløk|ingefær|basilikum|persille|koriander|mynte|timian|rosmarin|gressløk/.test(n))return 'Frukt og grønt';return 'Annet'}
function fixedShoppingView(){const items=[...(data.fixedShopping||[])].sort((a,b)=>String(a.name).localeCompare(String(b.name),'nb',{sensitivity:'base'}));return `<div class="section-title">Fast handel</div><p class="small">Varer dere ofte vil ha med på handlelisten, men som ikke er basisvarer og ikke nødvendigvis hører til en middag.</p><button class="btn full" onclick="addFixedShopping()">＋ Legg til fast handlevare</button><div class="list" style="margin-top:10px">${items.length?items.map(x=>{const i=data.fixedShopping.indexOf(x);return `<div class="row fixed-item ${x.active===false?'inactive':''}"><div style="display:flex;align-items:flex-start;gap:10px"><input type="checkbox" class="fixed-toggle" ${x.active!==false?'checked':''} onchange="toggleFixedShoppingById('${encodeURIComponent(x.id?'id:'+String(x.id):'name:'+String(x.name||'').trim().toLowerCase())}')"><div style="flex:1"><strong>${esc(x.name)}</strong><div class="small">${esc(formatQty(Number(x.qty)||1))} ${esc(x.unit||'stk')} · ${esc(x.category||'Annet')}</div></div><details class="pantry-more"><summary aria-label="Flere valg for ${esc(x.name)}" title="Flere valg"><span></span><span></span><span></span></summary><div class="pantry-more-menu"><button type="button" onclick="editFixedShopping(${i})">Rediger vare</button><button type="button" onclick="moveFixedToPantry(${i})">Flytt til Basisvarer</button><button type="button" class="delete-action" onclick="deleteFixedShopping(${i})">Slett fra Fast handel</button></div></details></div></div>`}).join(''):`<div class="empty">Ingen faste handlevarer ennå.<br>Legg for eksempel til epler, bananer eller miniost.</div>`}</div>`}
function addFixedShopping(){showFixedShoppingEditor(null)}
function editFixedShopping(i){const item=data.fixedShopping?.[i];if(item)showFixedShoppingEditor(item.id)}
function showFixedShoppingEditor(id){
 const item=id?(data.fixedShopping||[]).find(x=>x.id===id):null;
 const cats=categoryDropdownOrder.map(c=>`<option value="${esc(c)}" ${(item?.category||'Annet')===c?'selected':''}>${esc(c)}</option>`).join('');
 modal(`<h2>${item?'Rediger fast handlevare':'Ny fast handlevare'}</h2><input type="hidden" id="feditid" value="${esc(item?.id||'')}"><div class="field"><label>Navn</label><input id="fname" placeholder="F.eks. miniost" value="${esc(item?.name||'')}"></div><div class="field"><label>Mengde</label><input id="fqty" type="number" min="0.01" step="0.01" value="${esc(item?.qty??1)}"></div><div class="field"><label>Enhet</label><input id="funit" value="${esc(item?.unit||'stk')}" placeholder="stk, pk, kg…"></div><div class="field"><label>Kategori</label><select id="fcat">${cats}</select></div><button class="btn full" onclick="saveFixedShopping()">${item?'Lagre endringer':'Legg til'}</button>`)
}
function saveFixedShopping(){
 const name=document.getElementById('fname')?.value.trim();
 if(!name)return alert('Skriv inn varenavn.');
 const qty=Number(document.getElementById('fqty')?.value)||1;
 const unit=document.getElementById('funit')?.value.trim()||'stk';
 const category=document.getElementById('fcat')?.value||categorizeIngredient(name);
 const editId=document.getElementById('feditid')?.value;
 data.fixedShopping=data.fixedShopping||[];
 data.fixedShoppingUpdatedAt=Date.now();
 if(editId){
  const item=data.fixedShopping.find(x=>x.id===editId);
  if(!item)return alert('Fant ikke varen. Lukk vinduet og prøv igjen.');
  const previousName=item.name;
  Object.assign(item,{name,qty,unit,category});
  if(previousName&&ingredientCategoryKey(previousName)===ingredientCategoryKey(name))setIngredientCategory(name,category);
 }else{
  const newItem={id:newId(),name,qty,unit,category,active:true};
  data.fixedShopping.push(newItem);
  setIngredientCategory(name,category);
  recordCheckChange(fixedCheckKey(newItem.id),true);
 }
 syncShopping();saveAndSync();closeModal();render();
}
function toggleFixedShoppingById(encodedId){const key=decodeURIComponent(encodedId||'');const x=key.startsWith('id:')?data.fixedShopping?.find(item=>String(item.id||'')===key.slice(3)):data.fixedShopping?.find(item=>checkNameKey(item.name)===key.slice(5));if(!x)return;x.active=x.active===false;const stamp=Date.now();x.activeUpdatedAt=stamp;x.updated_at=new Date(stamp).toISOString();recordCheckChange(fixedCheckKey(x.id),x.active);syncShopping();save();render()}
function toggleFixedShopping(i){const x=data.fixedShopping?.[i];if(x)toggleFixedShoppingById(encodeURIComponent(x.id?'id:'+String(x.id):'name:'+String(x.name||'').trim().toLowerCase()))}
function moveFixedToPantry(i){const item=data.fixedShopping?.[i];if(!item)return;const name=String(item.name||'').trim();if(!name)return;data.pantry=data.pantry||[];const key=checkNameKey(name);const exists=data.pantry.some(x=>checkNameKey(x.name)===key);if(!exists){data.pantry.push({name,low:false,category:item.category||categorizeIngredient(name)});}recordCheckChange(pantryCheckKey(name),false);data.deletedPantryNames=(data.deletedPantryNames||[]).filter(n=>checkNameKey(n)!==key);data.pendingDeletes=data.pendingDeletes||{recipes:[],pantry:[],fixedShopping:[]};data.pendingDeletes.fixedShopping=data.pendingDeletes.fixedShopping||[];if(item.id&&!data.pendingDeletes.fixedShopping.includes(item.id))data.pendingDeletes.fixedShopping.push(item.id);data.fixedShopping.splice(i,1);data.fixedShoppingUpdatedAt=Date.now();syncShopping();saveAndSync();render();}
function deleteFixedShopping(i){data.fixedShoppingUpdatedAt=Date.now();const x=data.fixedShopping?.[i];if(!x)return;if(confirm(`Vil du slette ${x.name} fra faste handlevarer?`)){data.pendingDeletes=data.pendingDeletes||{recipes:[],pantry:[],fixedShopping:[]};data.pendingDeletes.fixedShopping=data.pendingDeletes.fixedShopping||[];if(x.id)data.pendingDeletes.fixedShopping.push(x.id);data.fixedShopping.splice(i,1);syncShopping();saveAndSync();render()}}
function pantryView(){const items=[...data.pantry].sort((a,b)=>String(a.name).localeCompare(String(b.name),'nb',{sensitivity:'base'}));return `<div class="section-title">Basisvarer</div><p class="small">Marker det dere begynner å gå tom for. Da havner varen automatisk på handlelisten.</p><div class="pantry-search-wrap"><input id="pantrySearch" class="pantry-search" type="search" placeholder="🔎 Søk etter basisvare…" autocomplete="off" oninput="filterPantry(this.value)" aria-label="Søk etter basisvare"></div><button class="btn full" onclick="addPantry()">＋ Legg til basisvare</button><div class="list pantry-list" style="margin-top:10px">${items.map(x=>{const i=data.pantry.indexOf(x);return `<div class="row fixed-item pantry-item" data-pantry-search="${esc(String(x.name||'').toLocaleLowerCase('nb-NO'))} ${esc(String(x.category||categorizeIngredient(x.name)).toLocaleLowerCase('nb-NO'))}"><div class="pantry-item-main"><input type="checkbox" class="fixed-toggle" ${x.low?'checked':''} onchange="togglePantryByName('${encodeURIComponent(String(x.name||'').trim().toLowerCase()).replace(/'/g, '%27')}')"><div class="pantry-item-name"><strong>${esc(x.name)}</strong><div class="small">${esc(x.category||categorizeIngredient(x.name))} · ${x.low?'Går tom':'Har hjemme'}</div></div><details class="pantry-more"><summary aria-label="Flere valg for ${esc(x.name)}" title="Flere valg"><span></span><span></span><span></span></summary><div class="pantry-more-menu"><button type="button" onclick="editPantryCategory(${i})">Rediger kategori</button><button type="button" onclick="movePantryToFixed(${i})">Flytt til Fast handel</button><button type="button" class="delete-action" onclick="deletePantry(${i})">Slett basisvare</button></div></details></div></div>`}).join('')}</div>`}
function filterPantry(value){const normalize=v=>String(v||'').trim().toLocaleLowerCase('nb-NO').normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').replace(/ø/g,'o').replace(/æ/g,'ae').replace(/å/g,'a');const query=normalize(value);document.querySelectorAll('.pantry-item').forEach(row=>{const haystack=normalize(row.dataset.pantrySearch||'');row.hidden=!!query&&!haystack.includes(query);});}
function choose(day){modal(`<h2>Velg middag – ${days[day]}</h2><p class="small">Trykk på en oppskrift for å legge den direkte inn på ${days[day].toLowerCase()}.</p><div class="list">${[...data.recipes].sort(recipeSort).map(r=>{const i=data.recipes.indexOf(r);return `<button type="button" class="row recipe-choice" onclick="setDay(${day},${i})"><span>🍽️</span><span style="flex:1;text-align:left"><strong>${esc(r.name)}</strong><small style="display:block;color:var(--muted)">${esc(r.servings)} porsjoner</small></span><span>›</span></button>`}).join('')}</div><button type="button" class="btn full secondary" onclick="newRecipeForDay(${day})">＋ Lag ny oppskrift</button>`)}
function setDay(d,recipeIndex){const r=data.recipes[recipeIndex];if(!r)return;data.week[d]=r.name;syncShopping();saveAndSync();closeModal();render()}
function removeFromWeek(day){if(day<0||day>=data.week.length||!data.week[day])return;data.week[day]=null;syncShopping();saveAndSync();render()}
function addRecipeToWeek(recipeIndex){const r=data.recipes[recipeIndex];if(!r)return;modal(`<h2>Legg «${esc(r.name)}» til i uka</h2><p class="small">Velg hvilken dag middagen skal være.</p><div class="list">${days.map((d,i)=>`<button type="button" class="row" style="text-align:left" onclick="setDay(${i},${recipeIndex})"><span>📅</span><strong>${d}</strong>${data.week[i]===r.name?'<span class="qty">Valgt</span>':''}</button>`).join('')}</div>`)}
function newRecipeForDay(day){closeModal();recipeForm(-1,day)}
function ingredientCategoryKey(name){return String(name||'').trim().replace(/\\s+/g,' ').toLocaleLowerCase('nb-NO');}
function categoryOverrideValue(value){return typeof value==='string'?{category:value,updatedAt:0}:(value&&typeof value==='object'?{category:value.category,updatedAt:Number(value.updatedAt)||0}:null);}
function mergeCategoryOverrideMaps(remote={},local={}){const merged={...(remote||{})};for(const [key,value] of Object.entries(local||{})){const l=categoryOverrideValue(value),r=categoryOverrideValue(merged[key]);if(l&&(!r||l.updatedAt>=r.updatedAt))merged[key]=l;}return merged;}
function setIngredientCategory(name,category){if(!name||!category||!categoryOrder.includes(category))return false;const key=ingredientCategoryKey(name);const stamp=Date.now();data.categoryOverrides=data.categoryOverrides||{};data.categoryOverrides[key]={category,updatedAt:stamp};for(const p of (data.pantry||[])){if(ingredientCategoryKey(p.name)===key)p.category=category;}for(const f of (data.fixedShopping||[])){if(ingredientCategoryKey(f.name)===key)f.category=category;}for(const r of (data.recipes||[])){for(const ing of (r.ingredients||[])){if(ingredientCategoryKey(ing?.[0])===key)ing[3]=category;}}for(const s of (data.shopping||[])){if(ingredientCategoryKey(s.name)===key)s.category=category;}return true;}
function resolveIngredientCategory(name,storedCategory){const key=ingredientCategoryKey(name);const override=categoryOverrideValue(data.categoryOverrides?.[key]);if(override&&categoryOrder.includes(override.category))return override.category;const automatic=categorizeIngredient(name);return automatic!=='Annet'?automatic:(storedCategory||automatic);}
function shoppingSourceKey(kind,identity){return `${kind}:${encodeURIComponent(String(identity))}`;}
function syncShopping(){
 const old=new Map((data.shopping||[]).map(x=>[checkNameKey(x.name),x]));
 const map=new Map();
 const hidden=new Set(Array.isArray(data.shoppingHidden)?data.shoppingHidden:[]);
 const add=(name,qty,unit,category,source)=>{
  const k=checkNameKey(name);if(!k)return;
  if(!map.has(k))map.set(k,{name,qty:0,unit,category:resolveIngredientCategory(name,category),done:shoppingCheckValue(name,old.get(k)?.done||false),sources:[],includedQty:0});
  const x=map.get(k);x.category=resolveIngredientCategory(x.name,category);
  const included=!hidden.has(source.key);
  x.sources.push({...source,qty,unit,included});
  if(included){
   if(x.includedQty===0){x.qty=qty;x.unit=unit;x.includedQty=1;}
   else if(x.unit===unit&&typeof qty==='number'){x.qty+=qty;x.includedQty++;}
   else{x.includedQty++;}
  }
 };
 for(let day=0;day<(data.week||[]).length;day++){
  const name=data.week[day];if(!name)continue;
  const r=data.recipes.find(x=>x.name===name);if(!r)continue;
  (r.ingredients||[]).forEach(([ing,q,u,ingredientCategory],idx)=>{
   const category=resolveIngredientCategory(ing,ingredientCategory||categorizeIngredient(ing));
   const key=shoppingSourceKey('recipe',`${day}|${r.id||r.name}|${idx}`);
   add(ing,Number(q)||0,u||'stk',category,{key,kind:'recipe',label:r.name,detail:`${days[day]} · ${formatQty(Number(q)||0)} ${u||'stk'}`});
  });
 }
 for(const f of (data.fixedShopping||[]).filter(x=>x.active!==false)){
  const name=String(f.name||'').trim();if(!name)continue;
  const qty=Number(f.qty)||1,unit=f.unit||'stk',category=resolveIngredientCategory(name,f.category);f.category=category;
  const key=shoppingSourceKey('fixed',f.id||name);
  add(name,qty,unit,category,{key,kind:'fixed',label:'Fast handel',detail:`${formatQty(qty)} ${unit}`});
 }
 for(const p of (data.pantry||[])){
  const name=String(p.name||'').trim();if(!name||!p.low)continue;
  p.category=resolveIngredientCategory(name,p.category);
  const key=shoppingSourceKey('pantry',checkNameKey(name));
  add(name,1,'stk',p.category,{key,kind:'pantry',label:'Basisvarer',detail:'1 stk · Går tom'});
 }
 const next=[];
 data.shoppingExcluded=[];
 for(const [k,x] of map){
  for(const source of x.sources.filter(s=>!s.included)){
   data.shoppingExcluded.push({
    name:x.name,category:resolveIngredientCategory(x.name,x.category),
    key:source.key,kind:source.kind,label:source.label,
    detail:source.detail,qty:source.qty,unit:source.unit
   });
  }
  if(x.includedQty>0){
   delete x.includedQty;
   next.push({...x,category:resolveIngredientCategory(x.name,x.category)});
  }
 }
 // Keep already-bought orphan rows as before, but do not resurrect an item
 // whose every source was intentionally excluded.
 for(const [k,x] of old){
  if(x.done&&!map.has(k))next.push({...x,category:resolveIngredientCategory(x.name,x.category),sources:[]});
  else if(x.done&&map.has(k)&&!map.get(k).sources.length)next.push({...x,category:resolveIngredientCategory(x.name,x.category),sources:[]});
 }
 data.shopping=next.map(x=>({...x,done:shoppingCheckValue(x.name,x.done)})).sort((a,b)=>{
  const ca=categoryOrder.indexOf(a.category),cb=categoryOrder.indexOf(b.category);
  return (ca-cb)||String(a.name).localeCompare(String(b.name),'nb',{sensitivity:'base'});
 });
 save();
}
function showShoppingSources(index){
 const item=data.shopping?.[index];if(!item)return;
 const sources=item.sources||[];
 const rows=sources.map((s,i)=>`<label class="source-option"><input type="checkbox" ${s.included?'checked':''} onchange="toggleShoppingSource('${encodeURIComponent(s.key)}',this.checked,'${encodeURIComponent(item.name)}')"><span class="source-option-text"><strong>${esc(s.label)}</strong><small>${esc(s.detail||`${formatQty(s.qty)} ${s.unit}`)}</small></span></label>`).join('');
 modal(`<h2>Hvor kommer «${esc(item.name)}» fra?</h2><p class="small">Slå av kilder dere ikke trenger å kjøpe fra. Mengden i handlelisten oppdateres automatisk.</p><div class="source-options">${rows||'<p class="small">Ingen aktive kilder funnet.</p>'}</div><p class="small source-help">Når du fjerner en kilde, beholdes varen dersom den fortsatt finnes i en annen kilde.</p>`);
}
function showExcludedShoppingSources(){
 const entries=data.shoppingExcluded||[];
 const rows=entries.map((s,i)=>`<div class="excluded-source-row"><div class="source-option-text"><strong>${esc(s.name)}</strong><small>${esc(s.label)} · ${esc(s.detail||`${formatQty(s.qty)} ${s.unit}`)}</small></div><button type="button" class="btn small-btn" onclick="restoreShoppingSource('${encodeURIComponent(s.key)}')">Gjenopprett</button></div>`).join('');
 modal(`<h2>Utelatte varer og ingredienser (${entries.length})</h2><p class="small">Her finner du bidrag du tidligere har slått av i kildemenyen. Gjenopprett bare det du trenger.</p><div class="excluded-source-list">${rows||'<p class="small">Ingen utelatte bidrag akkurat nå.</p>'}</div>`);
}
function restoreShoppingSource(encodedKey){
 const key=decodeURIComponent(encodedKey||'');
 data.shoppingHidden=Array.isArray(data.shoppingHidden)?data.shoppingHidden:[];
 data.shoppingHidden=data.shoppingHidden.filter(x=>x!==key);
 syncShopping();saveAndSync();closeModal();render();
}
function toggleShoppingSource(encodedKey,included,encodedName){
 const key=decodeURIComponent(encodedKey||'');
 const name=decodeURIComponent(encodedName||'');
 data.shoppingHidden=Array.isArray(data.shoppingHidden)?data.shoppingHidden:[];
 if(included)data.shoppingHidden=data.shoppingHidden.filter(x=>x!==key);
 else if(!data.shoppingHidden.includes(key))data.shoppingHidden.push(key);
 syncShopping();saveAndSync();
 const idx=data.shopping.findIndex(x=>checkNameKey(x.name)===checkNameKey(name));
 if(idx>=0){closeModal();showShoppingSources(idx);render();}
 else{closeModal();render();}
}
function buildShopping(){try{syncShopping();page='shopping';render();window.scrollTo(0,0)}catch(e){console.error('Handleliste kunne ikke bygges',e);alert('Handlelisten kunne ikke åpnes. Prøv å laste appen på nytt.')}}
function formatQty(q){return Number.isInteger(q)?q:String(Math.round(q*100)/100)}
function toggleShop(i){const item=data.shopping[i];if(!item)return;item.done=!item.done;recordCheckChange(shoppingCheckKey(item.name),item.done);const key=checkNameKey(item.name);const pantry=data.pantry.find(p=>checkNameKey(p.name)===key);if(pantry){pantry.low=!item.done;recordCheckChange(pantryCheckKey(pantry.name),pantry.low);}syncShopping();save();render()}
function togglePantryByName(encodedName){const key=checkNameKey(decodeURIComponent(encodedName||''));const item=data.pantry.find(p=>checkNameKey(p.name)===key);if(!item)return;item.low=!item.low;recordCheckChange(pantryCheckKey(item.name),item.low);syncShopping();save();render()}
function addPantry(){modal(`<h2>Ny basisvare</h2><div class="field"><label>Navn</label><input id="pname" placeholder="F.eks. melk"></div><button class="btn full" onclick="savePantry()">Legg til</button>`)}
function savePantry(){let n=document.getElementById('pname').value.trim();if(!n)return;const key=pantryNameKey(n);if(data.pantry.some(p=>pantryNameKey(p.name)===key)){alert('Denne basisvaren finnes allerede.');return;}data.deletedPantryNames=(data.deletedPantryNames||[]).filter(x=>String(x).trim().toLocaleLowerCase('nb-NO')!==key);data.pantry.push({name:n,low:false,category:categorizeIngredient(n)});recordCheckChange(pantryCheckKey(n),false);saveAndSync();closeModal();render()}
function movePantryToFixed(i){const item=data.pantry[i];if(!item)return;data.fixedShopping=data.fixedShopping||[];const name=String(item.name||'').trim();if(!name)return;let fixed=data.fixedShopping.find(x=>checkNameKey(x.name)===checkNameKey(name));if(!fixed){fixed={id:newId(),name,qty:1,unit:'stk',category:item.category||categorizeIngredient(name),active:true};data.fixedShopping.push(fixed);data.fixedShoppingUpdatedAt=Date.now();}recordCheckChange(pantryCheckKey(name),false);recordCheckChange(fixedCheckKey(fixed.id),true);data.deletedPantryNames=data.deletedPantryNames||[];const key=name.toLocaleLowerCase('nb-NO');if(!data.deletedPantryNames.some(n=>String(n).trim().toLocaleLowerCase('nb-NO')===key))data.deletedPantryNames.push(name);if(item.id){data.pendingDeletes=data.pendingDeletes||{recipes:[],pantry:[],fixedShopping:[]};data.pendingDeletes.pantry=data.pendingDeletes.pantry||[];if(!data.pendingDeletes.pantry.includes(item.id))data.pendingDeletes.pantry.push(item.id);}data.pantry.splice(i,1);syncShopping();saveAndSync();render();}
function editPantryCategory(i){const item=data.pantry[i];if(!item)return;const selected=item.category||categorizeIngredient(item.name);const cats=categoryDropdownOrder.map(c=>`<option value="${esc(c)}" ${selected===c?'selected':''}>${esc(c)}</option>`).join('');modal(`<h2>Rediger kategori</h2><p class="small">${esc(item.name)}</p><div class="field"><label>Kategori</label><select id="pantrycat">${cats}</select></div><button class="btn full" onclick="savePantryCategory(${i})">Lagre kategori</button>`)}
function savePantryCategory(i){const item=data.pantry[i];const category=document.getElementById('pantrycat')?.value;if(!item||!setIngredientCategory(item.name,category))return;syncShopping();saveAndSync();closeModal();render()}
async function deletePantry(i){const item=data.pantry[i];if(!item)return;if(confirm(`Vil du slette ${item.name} fra basisvarene?`)){data.deletedPantryNames=data.deletedPantryNames||[];const deletedKey=String(item.name||'').trim().toLocaleLowerCase('nb-NO');if(deletedKey&&!data.deletedPantryNames.some(n=>String(n).trim().toLocaleLowerCase('nb-NO')===deletedKey))data.deletedPantryNames.push(String(item.name||'').trim());if(item.id){data.pendingDeletes=data.pendingDeletes||{recipes:[],pantry:[]};if(!data.pendingDeletes.pantry.includes(item.id))data.pendingDeletes.pantry.push(item.id);}recordCheckChange(pantryCheckKey(item.name),false);data.pantry.splice(i,1);syncShopping();saveAndSync();render()}}
function recipeForm(i=-1,day=null,prefill=null){
 const r=prefill||(i>=0?data.recipes[i]:{name:'',servings:4,ingredients:[['',1,'stk']],instructions:'',url:'',days:[],categories:[]});
 const selectedDays=new Set(r.days||[]), selectedCats=new Set(r.categories||[]);
 modal(`<h2>${i>=0?'Rediger oppskrift':(prefill?(prefill._variantCopy?'Ny variant av oppskrift':'Importer oppskrift'):'Ny oppskrift')}</h2>${prefill?(prefill._variantCopy?'<p class="small">Du lager en ny oppskrift basert på en eksisterende. Endringene påvirker ikke originalen.</p>':'<p class="small">Vi har hentet innholdet. Gå gjennom navn, mengder og kategorier før du lagrer.</p>'):''}
 <div class="field"><label>Navn</label><input id="rname" value="${esc(r.name)}"></div>
 <div class="field"><label>Porsjoner</label><input id="rserv" type="number" value="${r.servings}"></div>
 <div class="field"><label>Aktuelle dager</label><p class="small">Ingen avkrysning = retten kan foreslås alle dager.</p><div class="checkgrid">${days.map((d,j)=>`<label class="checkitem"><input type="checkbox" class="rday" value="${j}" ${selectedDays.has(j)?'checked':''}>${d}</label>`).join('')}</div></div>
 <div class="field"><label>Kategorier</label><p class="small">Velg én eller flere. Dette brukes senere når Familiemat skal lage balanserte ukemenyer.</p><div class="checkgrid">${recipeCategories.map(c=>`<label class="checkitem"><input type="checkbox" class="rcat" value="${esc(c)}" ${selectedCats.has(c)?'checked':''}>${esc(c)}</label>`).join('')}</div></div>
 <div class="field"><label>Ingredienser</label><div id="ings">${r.ingredients.map((x,j)=>ingRow(x,j)).join('')}</div><button class="btn secondary" onclick="addIng()">＋ Ingrediens</button></div>
 <div class="field"><label>Fremgangsmåte</label><textarea id="rinst" rows="5">${esc(r.instructions)}</textarea></div>
 <div class="field"><label>Lenke (valgfritt)</label><input id="rurl" type="url" value="${esc(r.url)}" placeholder="https://..."></div>
 <button class="btn full" onclick="saveRecipe(${i},${day===null?'null':day})">Lagre oppskrift</button>`)}
function ingRow(x,j){const selected=x[3]||categorizeIngredient(x[0]);const cats=categoryDropdownOrder.map(c=>`<option value="${esc(c)}" ${selected===c?'selected':''}>${esc(c)}</option>`).join('');return `<div class="ingredient-edit" data-i="${j}"><input class="in" value="${esc(x[0])}" placeholder="Vare"><input class="iq" type="number" step="0.01" value="${x[1]}"><input class="iu" value="${esc(x[2])}" placeholder="enhet"><button class="btn danger" onclick="this.parentElement.remove()">×</button><label class="ingredient-category-field">Kategori<select class="icat">${cats}</select></label></div>`}
function addIng(){document.getElementById('ings').insertAdjacentHTML('beforeend',ingRow(['',1,'stk'],Date.now()))}
function saveRecipe(i,day=null){
 const ings=[...document.querySelectorAll('#ings .ingredient-edit')].map(el=>[el.querySelector('.in').value.trim(),Number(el.querySelector('.iq').value)||0,el.querySelector('.iu').value.trim(),el.querySelector('.icat')?.value||categorizeIngredient(el.querySelector('.in').value)]).filter(x=>x[0]);
 const daysSelected=[...document.querySelectorAll('.rday:checked')].map(x=>Number(x.value));
 const catsSelected=[...document.querySelectorAll('.rcat:checked')].map(x=>x.value);
 const r={name:document.getElementById('rname').value.trim(),servings:Number(document.getElementById('rserv').value)||4,ingredients:ings,instructions:document.getElementById('rinst').value,url:document.getElementById('rurl').value.trim(),days:daysSelected,categories:catsSelected};
 if(!r.name||!ings.length)return alert('Fyll inn navn og minst én ingrediens.');
 try{
  if(i<0){data.recipes.push(r);if(day!==null)data.week[day]=r.name}else data.recipes[i]={...data.recipes[i],...r};
  syncShopping();
  saveAndSync();
  page='recipes';
  closeModal();
  render();
  window.scrollTo(0,0);
 }catch(err){
  console.error('Kunne ikke lagre oppskriften',err);
  alert('Oppskriften kunne ikke lagres. Kontroller lagringsplassen i nettleseren og prøv igjen.');
 }
}
function newRecipe(){recipeForm()};function editRecipe(i){recipeForm(i)}
function copyRecipe(i){
 const source=data.recipes[i];
 if(!source)return;
 const variant={
  name:`${source.name} (variant)`,
  servings:source.servings||4,
  ingredients:(source.ingredients||[]).map(x=>Array.isArray(x)?[...x]:x),
  instructions:source.instructions||'',
  url:source.url||'',
  days:[...(source.days||[])],
  categories:[...(source.categories||[])],
  _variantCopy:true
 };
 recipeForm(-1,null,variant);
}
function deleteRecipe(i){const item=data.recipes[i];if(!item)return;if(confirm('Slette oppskriften?')){if(item.id){data.pendingDeletes=data.pendingDeletes||{recipes:[],pantry:[]};data.pendingDeletes.recipes.push(item.id);}data.recipes.splice(i,1);data.week=data.week.map(x=>data.recipes.some(r=>r.name===x)?x:null);syncShopping();saveAndSync();render()}}
function webRecipe(){modal(`<h2>🌐 Oppskrift fra nett</h2><p class="small">Lim inn lenken til en oppskrift. Familiemat prøver å hente navn, porsjoner, ingredienser og fremgangsmåte automatisk. Du får redigere alt før du lagrer.</p><div class="field"><label>Lenke til oppskrift</label><input id="weburl" type="url" inputmode="url" placeholder="https://..."></div><button class="btn full" onclick="importWebRecipe()">Hent oppskrift</button><p class="small">Tips: Oppskrifter som bruker standarden Schema.org/Recipe gir som regel best resultat.</p>`)}

function parseImportedIngredient(line){let t=String(line||'').replace(/^[-*•]\s*/,'').replace(/\s+/g,' ').trim();if(!t)return null; t=t.replace(/^\d+\.\s*/, '');
 const m=t.match(/^(?:ca\.?\s*)?([0-9]+(?:[,.][0-9]+)?|[½¼¾⅓⅔⅛⅜⅝⅞])\s*(stk\.?|kg|g|mg|l|dl|cl|ml|ss|ts|pk|pose|poser|boks|bokser|glass|beger|pakke|pakker|skive|skiver|fedd|båt|båter|potte|krukke|flaske|liter|kg\b)?\s*(.*)$/i);
 if(m){let q=m[1].replace(',','.');const fractions={'½':.5,'¼':.25,'¾':.75,'⅓':1/3,'⅔':2/3,'⅛':.125,'⅜':.375,'⅝':.625,'⅞':.875};q=fractions[q]??Number(q);let unit=(m[2]||'stk').replace('.','');let name=m[3].trim().replace(/^av\s+/i,'');if(name)return [name,q,unit];}
 return [t,1,'stk'];}

function parseRecipeMarkdown(text){const lines=String(text||'').split(/\r?\n/);let title='',servings=4,ingredients=[],instructions=[];const heading=(s)=>s.replace(/^#+\s*/,'').trim().toLowerCase();
 for(const line of lines){const h=heading(line);if(!title&&line.trim()&&!/^#/.test(line)&&line.trim().length<120){/* title is normally supplied by Reader JSON */}}
 let start=-1,end=lines.length;for(let i=0;i<lines.length;i++){const h=heading(lines[i]);if(/^(ingredienser|ingredients|du trenger|dette trenger du|you will need)$/.test(h)){start=i+1;break;}}if(start>=0){for(let i=start;i<lines.length;i++){const h=heading(lines[i]);if(/^#{1,6}\s*/.test(lines[i])&&i>start){end=i;break;}if(/^(næringsinnhold|nutrition|slik gjør du|fremgangsmåte|tilberedning|instructions|method)$/.test(h)){end=i;break;}const raw=lines[i].trim();if(!raw||/^porsjoner$/i.test(raw)||/^porsjoner/i.test(raw))continue;if(/^[-*•]/.test(raw)||/^(?:ca\.?\s*)?(?:\d|[½¼¾⅓⅔⅛⅜⅝⅞])/.test(raw))ingredients.push(parseImportedIngredient(raw));}}
 let istart=-1;for(let i=0;i<lines.length;i++){const h=heading(lines[i]);if(/^(slik gjør du|fremgangsmåte|tilberedning|instructions|method)$/.test(h)){istart=i+1;break;}}if(istart>=0){for(let i=istart;i<lines.length;i++){if(/^#{1,6}\s*/.test(lines[i]))break;const raw=lines[i].trim();if(raw)instructions.push(raw.replace(/^\d+[.)]\s*/,''));}}
 const servingsMatch=String(text).match(/(?:porsjoner|servings?)\s*[:|]?\s*(\d+)/i);if(servingsMatch)servings=Number(servingsMatch[1])||4;return {servings,ingredients:ingredients.filter(Boolean),instructions:instructions.join('\n')};}

async function importWebRecipe(){const input=document.getElementById('weburl');const url=(input?.value||'').trim();if(!/^https?:\/\//i.test(url))return alert('Lim inn en gyldig nettadresse som starter med https:// eller http://.');const btn=document.querySelector('#modal .sheet .btn.full');if(btn){btn.disabled=true;btn.textContent='Henter oppskrift…';}try{const reader='https://r.jina.ai/'+url;const res=await fetch(reader,{headers:{Accept:'application/json'}});if(!res.ok)throw new Error('Reader HTTP '+res.status);const raw=await res.text();let payload;try{payload=JSON.parse(raw)}catch{payload={data:{content:raw}}}const d=payload.data||payload;const content=d.content||raw;const parsed=parseRecipeMarkdown(content);let name=d.title||'';if(!name){const m=content.match(/^#\s+(.+)$/m);name=m?m[1].trim():''}if(!parsed.ingredients.length)throw new Error('Fant ingen ingredienser på siden.');closeModal();recipeForm(-1,null,{name:name||'Importert oppskrift',servings:parsed.servings||4,ingredients:parsed.ingredients,instructions:parsed.instructions,url});}catch(err){console.error(err);alert('Jeg klarte ikke å hente ingrediensene automatisk fra denne siden. Nettstedet kan blokkere import, eller oppskriften kan bruke en struktur Familiemat ikke kjenner igjen ennå. Du kan fortsatt legge inn oppskriften manuelt.');}finally{if(btn){btn.disabled=false;btn.textContent='Hent oppskrift';}}}

function imageRecipe(){
 modal(`<h2>📷 Oppskrift fra bilde</h2>
 <p class="small">Velg et bilde eller skjermbilde fra telefonen. Familiemat leser teksten og fyller ut et redigerbart oppskriftsskjema. Kontroller alltid resultatet før du lagrer.</p>
 <div class="field"><label for="recipeImageFile">Bilde eller skjermbilde</label><input id="recipeImageFile" type="file" accept="image/*"></div>
 <img id="recipeImagePreview" alt="Forhåndsvisning av valgt oppskriftsbilde" style="display:none;width:100%;max-height:260px;object-fit:contain;border-radius:12px;margin:8px 0">
 <p id="ocrStatus" class="small" aria-live="polite">Bildebehandlingen skjer i nettleseren. Første gang lastes tekstgjenkjenningen ned.</p>
 <button id="ocrButton" type="button" class="btn full" onclick="importImageRecipe()">Les oppskrift fra bilde</button>`);
 const input=document.getElementById('recipeImageFile');
 input?.addEventListener('change',()=>{
   const file=input.files?.[0],preview=document.getElementById('recipeImagePreview');
   if(!file||!preview)return;
   if(!file.type.startsWith('image/')){alert('Velg en bildefil.');input.value='';return;}
   preview.src=URL.createObjectURL(file);preview.style.display='block';
   const status=document.getElementById('ocrStatus');
   if(status)status.textContent=`Valgt bilde: ${file.name}`;
 });
}

async function ensureTesseract(){
 if(window.Tesseract?.createWorker)return window.Tesseract;
 await new Promise((resolve,reject)=>{
   let script=document.getElementById('tesseractOcrScript');
   if(script){
     if(script.dataset.loaded==='true')return resolve();
     script.addEventListener('load',resolve,{once:true});
     script.addEventListener('error',reject,{once:true});
     return;
   }
   script=document.createElement('script');
   script.id='tesseractOcrScript';
   script.src='https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js';
   script.onload=()=>{script.dataset.loaded='true';resolve();};
   script.onerror=()=>reject(new Error('Klarte ikke å laste tekstgjenkjenningen.'));
   document.head.appendChild(script);
 });
 if(!window.Tesseract?.createWorker)throw new Error('Tekstgjenkjenningen ble ikke lastet inn.');
 return window.Tesseract;
}

function parseRecipeOCR(rawText){
 const lines=String(rawText||'').split(/\r?\n/).map(x=>x.replace(/[|]/g,' ').replace(/\s+/g,' ').trim()).filter(Boolean);
 const norm=x=>String(x||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9 ]/g,'').trim();
 const isIngredientHeading=x=>/^(ingredienser|ingredients|du trenger|dette trenger du|you will need|handleliste)$/.test(norm(x));
 const isMethodHeading=x=>/^(fremgangsmate|slik gjor du|tilberedning|instruksjoner|instructions|method|preparation)$/.test(norm(x));
 const headingIndex=lines.findIndex(isIngredientHeading);
 const methodIndex=lines.findIndex((x,i)=>i>(headingIndex>=0?headingIndex:-1)&&isMethodHeading(x));
 const servingMatch=String(rawText||'').match(/(\d+)\s*(?:-|–|til\s*)?\s*(?:\d+\s*)?(?:porsjoner|personer|servings?)/i);
 const servings=servingMatch?Math.max(1,Number(servingMatch[1])||4):4;
 let candidates=[];
 if(headingIndex>=0){
   const end=methodIndex>=0?methodIndex:lines.length;
   candidates=lines.slice(headingIndex+1,end).filter(x=>!isMethodHeading(x)&&!/^(\d+\s*)?(porsjoner|personer)$/i.test(x));
 }else{
   candidates=lines.filter(x=>/^(?:[-*•]\s*)?(?:ca\.?\s*)?(?:\d|[½¼¾⅓⅔⅛⅜⅝⅞])/.test(x));
 }
 const ingredients=candidates.map(x=>parseImportedIngredient(x)).filter(x=>x&&x[0]&&String(x[0]).length<100);
 const unique=[],seen=new Set();
 for(const item of ingredients){const key=item[0].toLowerCase();if(!seen.has(key)){seen.add(key);unique.push(item);}}
 const titleLines=lines.slice(0,headingIndex>=0?headingIndex:Math.min(4,lines.length));
 const name=titleLines.find(x=>x.length>=3&&x.length<=90&&!/^\d+\s*(min|timer|porsjoner|personer)/i.test(x)&&!/^https?:\/\//i.test(x))||'Importert oppskrift';
 let instructions='';
 if(methodIndex>=0){
   const tail=lines.slice(methodIndex+1);
   const stop=tail.findIndex(x=>/^(næringsinnhold|nutrition|tips|notater)$/i.test(norm(x)));
   instructions=(stop>=0?tail.slice(0,stop):tail).map(x=>x.replace(/^\d+[.)]\s*/,'' )).join('\n');
 }
 return {name,servings,ingredients:unique,instructions};
}

async function importImageRecipe(){
 const input=document.getElementById('recipeImageFile'),file=input?.files?.[0];
 if(!file)return alert('Velg et bilde eller skjermbilde først.');
 if(!file.type.startsWith('image/'))return alert('Filen må være et bilde.');
 if(file.size>15*1024*1024)return alert('Bildet er større enn 15 MB. Velg et mindre bilde eller skjermbilde.');
 const button=document.getElementById('ocrButton'),status=document.getElementById('ocrStatus');
 if(button){button.disabled=true;button.textContent='Leser bildet…';}
 if(status)status.textContent='Starter tekstgjenkjenning…';
 let worker=null;
 try{
   const Tesseract=await ensureTesseract();
   worker=await Tesseract.createWorker(['nor','eng'],1,{logger:m=>{
     if(!status)return;
     if(m.status==='recognizing text')status.textContent=`Leser tekst i bildet… ${Math.round((m.progress||0)*100)} %`;
     else if(m.status)status.textContent=`Forbereder tekstgjenkjenning: ${m.status}`;
   }});
   const result=await worker.recognize(file);
   const text=result?.data?.text||'';
   const parsed=parseRecipeOCR(text);
   if(!parsed.ingredients.length){
     throw new Error('Fant teksten i bildet, men ingen tydelig ingrediensliste. Prøv et skarpere bilde der ingrediensoverskriften og hele listen vises.');
   }
   closeModal();recipeForm(-1,null,{name:parsed.name,servings:parsed.servings,ingredients:parsed.ingredients,instructions:parsed.instructions,url:''});
 }catch(err){
   console.error('Bildeimport feilet',err);
   alert(err?.message||'Jeg klarte ikke å lese bildet. Prøv et skarpere bilde med god kontrast og hele ingredienslisten synlig.');
 }finally{
   if(worker){try{await worker.terminate();}catch(e){console.warn('OCR-worker kunne ikke avsluttes',e);}}
   if(button){button.disabled=false;button.textContent='Les oppskrift fra bilde';}
   if(status&&!document.getElementById('modal')?.contains(status))status.textContent='';
 }
}

function modal(inner){document.body.insertAdjacentHTML('beforeend',`<div class="modal" id="modal" onclick="if(event.target.id==='modal')closeModal()"><div class="sheet">${inner}<button class="btn full secondary" onclick="closeModal()">Avbryt</button></div></div>`)}
function closeModal(){document.getElementById('modal')?.remove()}
window.showShoppingSources=showShoppingSources;window.toggleShoppingSource=toggleShoppingSource;window.showExcludedShoppingSources=showExcludedShoppingSources;window.restoreShoppingSource=restoreShoppingSource;window.showRecipeDetails=showRecipeDetails;window.go=go;window.newWeek=newWeek;window.toggleWeekHistory=toggleWeekHistory;window.restoreArchivedWeek=restoreArchivedWeek;window.addFixedShopping=addFixedShopping;window.saveFixedShopping=saveFixedShopping;window.toggleFixedShopping=toggleFixedShopping;window.toggleFixedShoppingById=toggleFixedShoppingById;window.deleteFixedShopping=deleteFixedShopping;window.moveFixedToPantry=moveFixedToPantry;window.addFixedShopping=addFixedShopping;window.saveFixedShopping=saveFixedShopping;window.toggleFixedShopping=toggleFixedShopping;window.toggleFixedShoppingById=toggleFixedShoppingById;window.deleteFixedShopping=deleteFixedShopping;window.moveFixedToPantry=moveFixedToPantry;window.suggestWeek=suggestWeek;window.choose=choose;window.setDay=setDay;window.removeFromWeek=removeFromWeek;window.addRecipeToWeek=addRecipeToWeek;window.newRecipeForDay=newRecipeForDay;window.buildShopping=buildShopping;window.togglePantryByName=togglePantryByName;window.addPantry=addPantry;window.savePantry=savePantry;window.deletePantry=deletePantry;window.movePantryToFixed=movePantryToFixed;window.newRecipe=newRecipe;window.editRecipe=editRecipe;window.copyRecipe=copyRecipe;window.deleteRecipe=deleteRecipe;window.webRecipe=webRecipe;window.importWebRecipe=importWebRecipe;window.imageRecipe=imageRecipe;window.importImageRecipe=importImageRecipe;window.recipeForm=recipeForm;window.addIng=addIng;window.saveRecipe=saveRecipe;window.closeModal=closeModal;window.openAccount=openAccount;window.showAuthModal=showAuthModal;window.signUp=signUp;window.signIn=signIn;window.signOut=signOut;window.createFamily=createFamily;window.joinFamilyPrompt=joinFamilyPrompt;window.joinFamily=joinFamily;window.refreshRemote=refreshRemote;window.syncAllNow=syncAllNow;window.syncPendingCheckStates=syncPendingCheckStates;
window.addEventListener('online',async()=>{if(!familyId||!authSession)return;checkSyncStatus='pending';await fetchFamilyCheckStates();queueCheckSync(100);render();});
window.addEventListener('offline',()=>{if(!familyId||!authSession)return;checkSyncStatus='offline';save();render();});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&familyId&&authSession){refreshRemote().then(()=>fetchFamilyCheckStates()).then(()=>syncPendingCheckStates()).then(()=>render());}});

if('serviceWorker' in navigator)navigator.serviceWorker.register('service-worker.js').catch(()=>{});
(async()=>{render();if(cloud){const {data:{session}}=await cloud.auth.getSession();authSession=session;if(session){await afterSignedIn();}render();cloud.auth.onAuthStateChange(async(_e,s)=>{authSession=s;if(s&&!familyId)await afterSignedIn();render();});}})();
