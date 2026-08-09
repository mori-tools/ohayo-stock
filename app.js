const DB_NAME='ohayoStockDB';
const STORE='images';
const APP_VERSION=5;
const SUPABASE_BUCKET='ohayo-stock';
const SUPABASE_TABLE='ohayo_items';
const CONFIG_KEY='ohayoStockSupabaseConfig';
let db;
let currentFilter='all';
let editingId=null;
let objectUrls=[];
let sb=null;
let currentUser=null;
let syncRunning=false;
let syncTimer=null;

const $=s=>document.querySelector(s);
const fmtDate=(iso,withTime=false)=>{const d=new Date(iso);return new Intl.DateTimeFormat('ja-JP',{year:'numeric',month:'2-digit',day:'2-digit',...(withTime?{hour:'2-digit',minute:'2-digit'}:{})}).format(d)};
const currentSeason=()=>{const m=new Date().getMonth()+1;return [12,1,2].includes(m)?'冬':[3,4,5].includes(m)?'春':[6,7,8].includes(m)?'夏':'秋'};
const nowIso=()=>new Date().toISOString();
const makeUuid=()=>crypto.randomUUID?crypto.randomUUID():'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{const r=Math.random()*16|0,v=c==='x'?r:(r&3|8);return v.toString(16)});

function openDB(){return new Promise((resolve,reject)=>{const req=indexedDB.open(DB_NAME,1);req.onupgradeneeded=()=>{const d=req.result;if(!d.objectStoreNames.contains(STORE)){const s=d.createObjectStore(STORE,{keyPath:'id',autoIncrement:true});s.createIndex('createdAt','createdAt');s.createIndex('used','used')}};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})}
function tx(mode='readonly'){return db.transaction(STORE,mode).objectStore(STORE)}
function getAllRaw(){return new Promise((res,rej)=>{const r=tx().getAll();r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
async function getAll(){return (await getAllRaw()).filter(x=>!x.deleted)}
function addItem(item){return new Promise((res,rej)=>{const r=tx('readwrite').add(item);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
function putItem(item){return new Promise((res,rej)=>{const r=tx('readwrite').put(item);r.onsuccess=()=>res();r.onerror=()=>rej(r.error)})}
function deleteItemPhysical(id){return new Promise((res,rej)=>{const r=tx('readwrite').delete(id);r.onsuccess=()=>res();r.onerror=()=>rej(r.error)})}
function getItem(id){return new Promise((res,rej)=>{const r=tx().get(id);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}

function toast(msg){const t=$('#toast');t.textContent=msg;t.classList.add('show');clearTimeout(t._timer);t._timer=setTimeout(()=>t.classList.remove('show'),2400)}
function clearUrls(){objectUrls.forEach(URL.revokeObjectURL);objectUrls=[]}
function blobUrl(blob){const u=URL.createObjectURL(blob);objectUrls.push(u);return u}
function escapeHtml(s=''){return String(s).replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]))}

async function ensureLocalSyncFields(){
  const items=await getAllRaw();
  for(const item of items){
    let changed=false;
    if(!item.syncId){item.syncId=makeUuid();changed=true}
    if(!item.updatedAt){item.updatedAt=item.createdAt||nowIso();changed=true}
    if(typeof item.deleted!=='boolean'){item.deleted=false;changed=true}
    if(changed) await putItem(item);
  }
}

async function render(){
  clearUrls();
  let items=await getAll();
  const total=items.length, used=items.filter(x=>x.used).length;
  $('#totalCount').textContent=total;$('#usedCount').textContent=used;$('#unusedCount').textContent=total-used;
  const usedLocations=items.filter(x=>x.used&&x.location).sort((a,b)=>new Date(b.usedAt)-new Date(a.usedAt)).slice(0,8);
  $('#recentLocations').classList.toggle('hidden',usedLocations.length===0);
  $('#locationChips').innerHTML=usedLocations.map(x=>`<span class="chip">${escapeHtml(x.location)} · ${x.usedAt?fmtDate(x.usedAt):''}</span>`).join('');
  if(currentFilter==='unused') items=items.filter(x=>!x.used); if(currentFilter==='used') items=items.filter(x=>x.used);
  const sort=$('#sortSelect').value;
  items.sort((a,b)=>sort==='oldest'?new Date(a.createdAt)-new Date(b.createdAt):sort==='unused-first'?(Number(a.used)-Number(b.used)||new Date(b.createdAt)-new Date(a.createdAt)):new Date(b.createdAt)-new Date(a.createdAt));
  $('#emptyState').classList.toggle('hidden',total>0);
  const grid=$('#grid');grid.innerHTML='';
  const tpl=$('#cardTemplate');
  items.forEach(item=>{
    const node=tpl.content.firstElementChild.cloneNode(true);node.classList.toggle('used',item.used);
    node.querySelector('.thumb').src=blobUrl(item.blob);
    node.querySelector('.status-badge').textContent=item.used?'使用済み':'未使用';
    node.querySelector('.created-at').textContent=`登録 ${fmtDate(item.createdAt)}`;
    node.querySelector('.location').textContent=item.location||'';
    node.querySelector('.toggle-btn').textContent=item.used?'未使用に戻す':'使用済みにする';
    node.querySelector('.image-wrap').onclick=()=>openEditor(item.id);
    node.querySelector('.toggle-btn').onclick=()=>toggleUsed(item.id);
    node.querySelector('.share-btn').onclick=()=>shareImage(item.id);
    node.querySelector('.copy-btn').onclick=()=>copyImage(item.id);
    grid.appendChild(node);
  });
}

async function touchItem(item){
  item.updatedAt=nowIso();
  item.syncId=item.syncId||makeUuid();
  await putItem(item);
  scheduleSync();
}

async function handleFile(file){
  if(!file||!file.type.startsWith('image/'))return;
  const now=nowIso();
  await addItem({blob:file,name:file.name||`ohayo-${Date.now()}.png`,type:file.type||'image/png',createdAt:now,used:false,usedAt:null,location:'',season:currentSeason(),memo:'',syncId:makeUuid(),updatedAt:now,deleted:false});
  toast('未使用ストックに登録しました');await render();scheduleSync();
}
async function toggleUsed(id){const item=await getItem(id);item.used=!item.used;item.usedAt=item.used?nowIso():null;await touchItem(item);await render();toast(item.used?'使用済みにしました':'未使用に戻しました')}
async function openEditor(id){const item=await getItem(id);editingId=id;$('#dialogPreview').src=blobUrl(item.blob);$('#locationInput').value=item.location||'';$('#seasonInput').value=item.season||'';$('#memoInput').value=item.memo||'';$('#dialogMeta').textContent=`登録日：${fmtDate(item.createdAt,true)}${item.usedAt?` ／ 使用日：${fmtDate(item.usedAt,true)}`:''}`;$('#editDialog').showModal()}
async function saveEditor(){if(!editingId)return;const item=await getItem(editingId);item.location=$('#locationInput').value.trim();item.season=$('#seasonInput').value.trim();item.memo=$('#memoInput').value.trim();await touchItem(item);$('#editDialog').close();toast('画像情報を保存しました');await render()}
async function removeEditing(){if(!editingId)return;if(!confirm('この画像を削除しますか？\n他の端末にも削除が同期されます。'))return;const item=await getItem(editingId);item.deleted=true;item.updatedAt=nowIso();item.syncId=item.syncId||makeUuid();await putItem(item);$('#editDialog').close();editingId=null;toast('削除しました');await render();scheduleSync()}
async function shareImage(id){const item=await getItem(id);const ext=(item.type.split('/')[1]||'png').replace('jpeg','jpg');const file=new File([item.blob],item.name||`ohayo.${ext}`,{type:item.type});try{if(navigator.share&&navigator.canShare?.({files:[file]})){await navigator.share({files:[file]});toast('共有画面を開きました');}else{await copyImage(id);toast('共有非対応のため画像をコピーしました');}}catch(e){if(e.name!=='AbortError')toast('共有できませんでした')}}
async function copyImage(id){const item=await getItem(id);try{let blob=item.blob;if(blob.type!=='image/png'){blob=await toPng(blob)}await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);toast('画像をコピーしました');}catch(e){toast('この環境では画像コピーが使えません') }}
function toPng(blob){return new Promise((res,rej)=>{const img=new Image();const u=URL.createObjectURL(blob);img.onload=()=>{const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;c.getContext('2d').drawImage(img,0,0);c.toBlob(b=>{URL.revokeObjectURL(u);b?res(b):rej()},'image/png')};img.onerror=rej;img.src=u})}

function blobToDataURL(blob){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob)})}
async function dataURLToBlob(dataURL){const r=await fetch(dataURL);return await r.blob()}
async function backupAll(){
  try{
    const items=await getAll();
    if(!items.length){toast('バックアップする画像がありません');return}
    const packed=[];
    for(const item of items){packed.push({id:item.id,name:item.name,type:item.type,createdAt:item.createdAt,used:item.used,usedAt:item.usedAt,location:item.location||'',season:item.season||'',memo:item.memo||'',syncId:item.syncId||makeUuid(),updatedAt:item.updatedAt||item.createdAt,image:await blobToDataURL(item.blob)})}
    const payload={app:'おはようSTOCK',version:APP_VERSION,exportedAt:nowIso(),count:packed.length,items:packed};
    const blob=new Blob([JSON.stringify(payload)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');const d=new Date();const stamp=`${d.getFullYear()}${String(d.getMonth()+1).padStart(2,'0')}${String(d.getDate()).padStart(2,'0')}`;a.href=url;a.download=`ohayo-stock-backup-${stamp}.json`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);toast(`${items.length}件をバックアップしました`);
  }catch(e){console.error(e);toast('バックアップに失敗しました')}
}
async function clearAll(){return new Promise((res,rej)=>{const r=tx('readwrite').clear();r.onsuccess=()=>res();r.onerror=()=>rej(r.error)})}
async function restoreAll(file){
  try{
    const payload=JSON.parse(await file.text());if(payload.app!=='おはようSTOCK'||!Array.isArray(payload.items))throw new Error('invalid backup');
    if(!confirm(`バックアップ ${payload.items.length}件を復元します。\n現在のストックはバックアップ内容に置き換わります。`))return;
    await clearAll();
    for(const saved of payload.items){const blob=await dataURLToBlob(saved.image);const now=nowIso();await addItem({blob,name:saved.name||`ohayo-${Date.now()}.png`,type:saved.type||blob.type||'image/png',createdAt:saved.createdAt||now,used:!!saved.used,usedAt:saved.usedAt||null,location:saved.location||'',season:saved.season||'',memo:saved.memo||'',syncId:saved.syncId||makeUuid(),updatedAt:saved.updatedAt||now,deleted:false})}
    await render();toast(`${payload.items.length}件を復元しました`);scheduleSync();
  }catch(e){console.error(e);toast('このバックアップは復元できません')}
}

// ---------- Supabase sync ----------
function getConfig(){try{return JSON.parse(localStorage.getItem(CONFIG_KEY)||'null')}catch{return null}}
function saveConfig(url,key){localStorage.setItem(CONFIG_KEY,JSON.stringify({url:url.trim(),key:key.trim()}))}
function initSupabase(){
  const cfg=getConfig();
  if(!cfg?.url||!cfg?.key||!window.supabase?.createClient){sb=null;currentUser=null;updateSyncUI('local');return false}
  sb=window.supabase.createClient(cfg.url,cfg.key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
  return true;
}
function updateSyncUI(state,msg=''){
  const b=$('#syncBtn'),s=$('#syncStatus');
  if(!b||!s)return;
  const map={local:'ローカルのみ',signedout:'同期：未ログイン',syncing:'同期中…',ok:'同期済み',offline:'オフライン',error:'同期エラー'};
  s.textContent=msg||map[state]||state;
  s.dataset.state=state;
  b.textContent=state==='ok'?'☁︎ 同期設定':'☁︎ 同期';
}
async function refreshSession(){
  if(!sb){updateSyncUI('local');return}
  const {data,error}=await sb.auth.getSession();
  if(error){console.error(error);updateSyncUI('error');return}
  currentUser=data.session?.user||null;
  updateSyncUI(currentUser?'ok':'signedout',currentUser?'同期準備完了':'同期：未ログイン');
}
function storagePathFor(item){
  const safeExt=((item.type||'image/png').split('/')[1]||'png').replace('jpeg','jpg').replace(/[^a-z0-9]/gi,'')||'png';
  return `${currentUser.id}/${item.syncId}.${safeExt}`;
}
async function uploadLocalItem(item){
  const path=storagePathFor(item);
  if(!item.deleted){
    const uploadBody = item.blob instanceof Blob ? await item.blob.arrayBuffer() : item.blob;
    if(!uploadBody || (uploadBody.byteLength !== undefined && uploadBody.byteLength===0)) throw new Error('画像データが空です');
    const {error:upErr}=await sb.storage.from(SUPABASE_BUCKET).upload(path,uploadBody,{contentType:item.type||item.blob?.type||'image/png',upsert:true,cacheControl:'3600'});
    if(upErr)throw upErr;
  }
  const row={id:item.syncId,user_id:currentUser.id,name:item.name||'',type:item.type||item.blob?.type||'image/png',created_at:item.createdAt||nowIso(),used:!!item.used,used_at:item.usedAt||null,location:item.location||'',season:item.season||'',memo:item.memo||'',storage_path:path,updated_at:item.updatedAt||item.createdAt||nowIso(),deleted:!!item.deleted};
  const {error}=await sb.from(SUPABASE_TABLE).upsert(row,{onConflict:'id'});if(error)throw error;
}
async function applyCloudRow(row,local){
  if(row.deleted){
    if(local){local.deleted=true;local.updatedAt=row.updated_at;await putItem(local)}
    return;
  }
  let blob=local?.blob;
  if(!blob){const {data,error}=await sb.storage.from(SUPABASE_BUCKET).download(row.storage_path);if(error)throw error;blob=data}
  const base={blob,name:row.name||`ohayo-${Date.now()}.png`,type:row.type||blob.type||'image/png',createdAt:row.created_at||nowIso(),used:!!row.used,usedAt:row.used_at||null,location:row.location||'',season:row.season||'',memo:row.memo||'',syncId:row.id,updatedAt:row.updated_at||nowIso(),deleted:false};
  if(local){await putItem({...local,...base,id:local.id})}else{await addItem(base)}
}
async function syncNow({silent=false}={}){
  if(syncRunning||!navigator.onLine)return;
  if(!sb||!currentUser){if(!silent)openSyncDialog();return}
  syncRunning=true;updateSyncUI('syncing');
  try{
    await ensureLocalSyncFields();
    const localItems=await getAllRaw();
    const {data:cloudRows,error}=await sb.from(SUPABASE_TABLE).select('*').eq('user_id',currentUser.id);if(error)throw error;
    const localBySync=new Map(localItems.map(x=>[x.syncId,x]));
    const cloudById=new Map((cloudRows||[]).map(x=>[x.id,x]));
    // First resolve records known to cloud using last-write-wins.
    for(const row of cloudRows||[]){
      const local=localBySync.get(row.id);
      if(!local){await applyCloudRow(row,null);continue}
      const lt=new Date(local.updatedAt||local.createdAt||0).getTime();
      const ct=new Date(row.updated_at||0).getTime();
      if(ct>lt+500){await applyCloudRow(row,local)}else if(lt>ct+500){await uploadLocalItem(local)}
    }
    // Then upload local-only records. This is the non-destructive first migration.
    for(const item of localItems){if(!cloudById.has(item.syncId))await uploadLocalItem(item)}
    await render();updateSyncUI('ok',`同期済み ${new Intl.DateTimeFormat('ja-JP',{hour:'2-digit',minute:'2-digit'}).format(new Date())}`);
    if(!silent)toast('iPhone / iPad用クラウドと同期しました');
  }catch(e){console.error('sync failed',e);updateSyncUI('error');if(!silent)toast(`同期できませんでした：${e.message||'設定を確認してください'}`)}finally{syncRunning=false}
}
function scheduleSync(){clearTimeout(syncTimer);syncTimer=setTimeout(()=>syncNow({silent:true}),800)}
async function openSyncDialog(){
  const cfg=getConfig()||{};$('#supabaseUrl').value=cfg.url||'';$('#supabaseKey').value=cfg.key||'';$('#syncPassword').value='';
  if(sb){await refreshSession()}
  $('#authPanel').classList.toggle('hidden',!sb);
  $('#loggedInPanel').classList.toggle('hidden',!currentUser);
  $('#loggedOutPanel').classList.toggle('hidden',!!currentUser);
  $('#loggedInEmail').textContent=currentUser?.email||'';
  $('#syncDialog').showModal();
}
async function applyCloudConfig(){
  const url=$('#supabaseUrl').value.trim(),key=$('#supabaseKey').value.trim();
  if(!url||!key){toast('Project URLとPublishable / anon keyを入力してください');return}
  saveConfig(url,key);if(!initSupabase()){toast('Supabaseライブラリを読み込めませんでした');return}
  await refreshSession();$('#authPanel').classList.remove('hidden');$('#loggedInPanel').classList.toggle('hidden',!currentUser);$('#loggedOutPanel').classList.toggle('hidden',!!currentUser);toast('クラウド設定を保存しました');
}
async function signUp(){
  if(!sb){toast('先にクラウド設定を保存してください');return}
  const email=$('#syncEmail').value.trim(),password=$('#syncPassword').value;
  if(!email||password.length<6){toast('メールアドレスと6文字以上のパスワードを入力してください');return}
  const {data,error}=await sb.auth.signUp({email,password});if(error){toast(error.message);return}
  currentUser=data.session?.user||null;
  if(currentUser){toast('アカウントを作成しました');await refreshSession();await syncNow()}else{toast('確認メールを開いて登録を完了してください')}
}
async function signIn(){
  if(!sb){toast('先にクラウド設定を保存してください');return}
  const email=$('#syncEmail').value.trim(),password=$('#syncPassword').value;
  const {data,error}=await sb.auth.signInWithPassword({email,password});if(error){toast('ログインできませんでした');return}
  currentUser=data.user;toast('ログインしました');$('#syncDialog').close();await syncNow();
}
async function signOut(){if(!sb)return;await sb.auth.signOut();currentUser=null;updateSyncUI('signedout');$('#loggedInPanel').classList.add('hidden');$('#loggedOutPanel').classList.remove('hidden');toast('ログアウトしました')}

$('#addBtn').onclick=()=>$('#fileInput').click();
$('#fileInput').onchange=e=>{handleFile(e.target.files[0]);e.target.value=''};
$('.tabs').onclick=e=>{if(!e.target.matches('.tab'))return;document.querySelectorAll('.tab').forEach(x=>x.classList.remove('active'));e.target.classList.add('active');currentFilter=e.target.dataset.filter;render()};
$('#sortSelect').onchange=render;$('#saveMetaBtn').onclick=saveEditor;$('#deleteBtn').onclick=removeEditing;
window.addEventListener('paste',e=>{for(const item of e.clipboardData?.items||[]){if(item.type.startsWith('image/')){handleFile(item.getAsFile());break}}});
$('#backupBtn').onclick=backupAll;
$('#restoreBtn').onclick=()=>$('#restoreInput').click();
$('#restoreInput').onchange=e=>{const f=e.target.files[0];if(f)restoreAll(f);e.target.value=''};
$('#syncBtn').onclick=openSyncDialog;
$('#saveCloudConfigBtn').onclick=applyCloudConfig;
$('#signUpBtn').onclick=signUp;
$('#signInBtn').onclick=signIn;
$('#signOutBtn').onclick=signOut;
$('#syncNowBtn').onclick=()=>syncNow();
window.addEventListener('online',()=>{updateSyncUI(currentUser?'ok':'signedout');scheduleSync()});
window.addEventListener('offline',()=>updateSyncUI('offline'));
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')scheduleSync()});

(async()=>{
  db=await openDB();
  await ensureLocalSyncFields();
  await render();
  if(initSupabase()){
    await refreshSession();
    sb.auth.onAuthStateChange((_event,session)=>{currentUser=session?.user||null;if(currentUser)scheduleSync();else updateSyncUI('signedout')});
    if(currentUser)scheduleSync();
  }
  if('serviceWorker'in navigator){navigator.serviceWorker.register('sw.js').catch(()=>{})}
})();
