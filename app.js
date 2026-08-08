const DB_NAME='ohayoStockDB';
const STORE='images';
let db;
let currentFilter='all';
let editingId=null;
let objectUrls=[];

const $=s=>document.querySelector(s);
const fmtDate=(iso,withTime=false)=>{const d=new Date(iso);return new Intl.DateTimeFormat('ja-JP',{year:'numeric',month:'2-digit',day:'2-digit',...(withTime?{hour:'2-digit',minute:'2-digit'}:{})}).format(d)};
const currentSeason=()=>{const m=new Date().getMonth()+1;return [12,1,2].includes(m)?'冬':[3,4,5].includes(m)?'春':[6,7,8].includes(m)?'夏':'秋'};

function openDB(){return new Promise((resolve,reject)=>{const req=indexedDB.open(DB_NAME,1);req.onupgradeneeded=()=>{const d=req.result;if(!d.objectStoreNames.contains(STORE)){const s=d.createObjectStore(STORE,{keyPath:'id',autoIncrement:true});s.createIndex('createdAt','createdAt');s.createIndex('used','used')}};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})}
function tx(mode='readonly'){return db.transaction(STORE,mode).objectStore(STORE)}
function getAll(){return new Promise((res,rej)=>{const r=tx().getAll();r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
function addItem(item){return new Promise((res,rej)=>{const r=tx('readwrite').add(item);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
function putItem(item){return new Promise((res,rej)=>{const r=tx('readwrite').put(item);r.onsuccess=()=>res();r.onerror=()=>rej(r.error)})}
function deleteItem(id){return new Promise((res,rej)=>{const r=tx('readwrite').delete(id);r.onsuccess=()=>res();r.onerror=()=>rej(r.error)})}
function getItem(id){return new Promise((res,rej)=>{const r=tx().get(id);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}

function toast(msg){const t=$('#toast');t.textContent=msg;t.classList.add('show');clearTimeout(t._timer);t._timer=setTimeout(()=>t.classList.remove('show'),2200)}
function clearUrls(){objectUrls.forEach(URL.revokeObjectURL);objectUrls=[]}
function blobUrl(blob){const u=URL.createObjectURL(blob);objectUrls.push(u);return u}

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
function escapeHtml(s=''){return s.replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]))}

async function handleFile(file){
  if(!file||!file.type.startsWith('image/'))return;
  await addItem({blob:file,name:file.name||`ohayo-${Date.now()}.png`,type:file.type||'image/png',createdAt:new Date().toISOString(),used:false,usedAt:null,location:'',season:currentSeason(),memo:''});
  toast('未使用ストックに登録しました');await render();
}
async function toggleUsed(id){const item=await getItem(id);item.used=!item.used;item.usedAt=item.used?new Date().toISOString():null;await putItem(item);await render();toast(item.used?'使用済みにしました':'未使用に戻しました')}
async function openEditor(id){const item=await getItem(id);editingId=id;$('#dialogPreview').src=blobUrl(item.blob);$('#locationInput').value=item.location||'';$('#seasonInput').value=item.season||'';$('#memoInput').value=item.memo||'';$('#dialogMeta').textContent=`登録日：${fmtDate(item.createdAt,true)}${item.usedAt?` ／ 使用日：${fmtDate(item.usedAt,true)}`:''}`;$('#editDialog').showModal()}
async function saveEditor(){if(!editingId)return;const item=await getItem(editingId);item.location=$('#locationInput').value.trim();item.season=$('#seasonInput').value.trim();item.memo=$('#memoInput').value.trim();await putItem(item);$('#editDialog').close();toast('画像情報を保存しました');await render()}
async function removeEditing(){if(!editingId)return;if(!confirm('この画像を削除しますか？'))return;await deleteItem(editingId);$('#editDialog').close();editingId=null;toast('削除しました');await render()}
async function shareImage(id){const item=await getItem(id);const ext=(item.type.split('/')[1]||'png').replace('jpeg','jpg');const file=new File([item.blob],item.name||`ohayo.${ext}`,{type:item.type});try{if(navigator.share&&navigator.canShare?.({files:[file]})){await navigator.share({files:[file]});toast('共有画面を開きました');}else{await copyImage(id);toast('共有非対応のため画像をコピーしました');}}catch(e){if(e.name!=='AbortError')toast('共有できませんでした')}}
async function copyImage(id){const item=await getItem(id);try{let blob=item.blob;if(blob.type!=='image/png'){blob=await toPng(blob)}await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);toast('画像をコピーしました');}catch(e){toast('この環境では画像コピーが使えません') }}
function toPng(blob){return new Promise((res,rej)=>{const img=new Image();const u=URL.createObjectURL(blob);img.onload=()=>{const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;c.getContext('2d').drawImage(img,0,0);c.toBlob(b=>{URL.revokeObjectURL(u);b?res(b):rej()},'image/png')};img.onerror=rej;img.src=u})}

$('#addBtn').onclick=()=>$('#fileInput').click();
$('#fileInput').onchange=e=>{handleFile(e.target.files[0]);e.target.value=''};
$('.tabs').onclick=e=>{if(!e.target.matches('.tab'))return;document.querySelectorAll('.tab').forEach(x=>x.classList.remove('active'));e.target.classList.add('active');currentFilter=e.target.dataset.filter;render()};
$('#sortSelect').onchange=render;$('#saveMetaBtn').onclick=saveEditor;$('#deleteBtn').onclick=removeEditing;

// PC/iPadの一部ブラウザでは、ページへ画像を貼り付けても登録できる
window.addEventListener('paste',e=>{for(const item of e.clipboardData?.items||[]){if(item.type.startsWith('image/')){handleFile(item.getAsFile());break}}});


function blobToDataURL(blob){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
async function dataURLToBlob(dataURL){
  const r=await fetch(dataURL);
  return await r.blob();
}
async function backupAll(){
  try{
    const items=await getAll();
    if(!items.length){toast('バックアップする画像がありません');return}
    const packed=[];
    for(const item of items){
      packed.push({
        id:item.id,
        name:item.name,
        type:item.type,
        createdAt:item.createdAt,
        used:item.used,
        usedAt:item.usedAt,
        location:item.location||'',
        season:item.season||'',
        memo:item.memo||'',
        image:await blobToDataURL(item.blob)
      });
    }
    const payload={
      app:'おはようSTOCK',
      version:4,
      exportedAt:new Date().toISOString(),
      count:packed.length,
      items:packed
    };
    const blob=new Blob([JSON.stringify(payload)],{type:'application/json'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    const d=new Date();
    const stamp=`${d.getFullYear()}${String(d.getMonth()+1).padStart(2,'0')}${String(d.getDate()).padStart(2,'0')}`;
    a.href=url;
    a.download=`ohayo-stock-backup-${stamp}.json`;
    document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    toast(`${items.length}件をバックアップしました`);
  }catch(e){
    console.error(e);toast('バックアップに失敗しました');
  }
}
async function clearAll(){
  return new Promise((res,rej)=>{
    const r=tx('readwrite').clear();
    r.onsuccess=()=>res();r.onerror=()=>rej(r.error);
  });
}
async function restoreAll(file){
  try{
    const payload=JSON.parse(await file.text());
    if(payload.app!=='おはようSTOCK'||!Array.isArray(payload.items))throw new Error('invalid backup');
    if(!confirm(`バックアップ ${payload.items.length}件を復元します。\n現在のストックはバックアップ内容に置き換わります。`))return;
    await clearAll();
    for(const saved of payload.items){
      const blob=await dataURLToBlob(saved.image);
      await addItem({
        blob,
        name:saved.name||`ohayo-${Date.now()}.png`,
        type:saved.type||blob.type||'image/png',
        createdAt:saved.createdAt||new Date().toISOString(),
        used:!!saved.used,
        usedAt:saved.usedAt||null,
        location:saved.location||'',
        season:saved.season||'',
        memo:saved.memo||''
      });
    }
    await render();
    toast(`${payload.items.length}件を復元しました`);
  }catch(e){
    console.error(e);toast('このバックアップは復元できません');
  }
}
$('#backupBtn').onclick=backupAll;
$('#restoreBtn').onclick=()=>$('#restoreInput').click();
$('#restoreInput').onchange=e=>{const f=e.target.files[0];if(f)restoreAll(f);e.target.value=''};

(async()=>{db=await openDB();await render();if('serviceWorker'in navigator){navigator.serviceWorker.register('sw.js').catch(()=>{})}})();
