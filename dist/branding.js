/* Per-shop branding. CSS variables provide a scoped, contrast-safe UI theme. */
const DEFAULT_ACCENT='#b63827', DEFAULT_CARD='#242321';
let brandDraft=null, brandObjectUrl=null, invitedBrand=null, inviteBrandLoaded=false;
const logoBucket='cutback-branding';
function validHex(v,fallback=DEFAULT_ACCENT){
  return /^#[0-9a-f]{6}$/i.test(String(v))?String(v).toLowerCase():fallback;
}
function luminance(hex){
  const v=validHex(hex).slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);
  return .2126*v[0]+.7152*v[1]+.0722*v[2];
}
function mixHex(a,b,t){
  const x=validHex(a).slice(1).match(/../g),y=validHex(b).slice(1).match(/../g);
  return '#'+x.map((v,i)=>Math.round(parseInt(v,16)*(1-t)+parseInt(y[i],16)*t).toString(16).padStart(2,'0')).join('');
}
function accessibleAccent(value){
  let c=validHex(value);
  while((1.05/(luminance(c)+.05))<4.5)c=mixHex(c,'#000000',.08);
  return c;
}
function themeVars(value){
  const original=validHex(value),accent=accessibleAccent(original);
  return {'--brand-accent':original,'--accent':accent,'--accent-hover':mixHex(accent,'#000000',.15),'--accent-soft':mixHex(original,'#faf9f6',.89)};
}
function applyBrandTheme(shop){
  const values=themeVars(shop?.brand_accent||shop?.accent);
  for(const [key,value] of Object.entries(values))document.documentElement.style.setProperty(key,value);
}
function themeStyle(value){return Object.entries(themeVars(value)).map(([k,v])=>k+':'+v).join(';')}
function safeLogoPath(path){
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/logo-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$/.test(String(path||''))?path:null;
}
function logoUrl(path){
  return safeLogoPath(path)?client.storage.from(logoBucket).getPublicUrl(path).data.publicUrl:'';
}
function logoMarkup(shop,klass='brand-logo',fallback=icon('scissors')){
  const src=shop?.previewLogo===brandObjectUrl&&brandObjectUrl?brandObjectUrl:logoUrl(shop?.brand_logo_path||shop?.logoPath);
  return '<span class="'+klass+'">'+(src?'<img src="'+esc(src)+'" alt="" loading="eager" onerror="this.hidden=true;this.nextElementSibling.hidden=false"><span class="logo-fallback" hidden>'+fallback+'</span>':fallback)+'</span>';
}
function shopBrandHeader(shop){
  return '<div class="shop-portal-brand">'+logoMarkup(shop)+'<span class="brand-heading"><strong>'+esc(shop.name||shop.shop)+'</strong><small>Powered by Cutback</small></span></div>';
}
function resetBrandDraft(){
  if(brandObjectUrl)URL.revokeObjectURL(brandObjectUrl);
  brandObjectUrl=null;brandDraft=null;
}
function deriveBrandDraft(){
  return {accent:validHex(activeShop?.brand_accent),tagline:activeShop?.brand_tagline||'',logoPath:activeShop?.brand_logo_path||null,file:null,previewLogo:null,remove:false};
}
function renderBranding(){
  if(!brandDraft)brandDraft=deriveBrandDraft();
  const d=brandDraft;
  $('#content').innerHTML=heading('Your shop, your brand.','Give every customer a loyalty experience that looks like your business.',button('Save branding','check','saveBranding()','primary'))+
  '<div class="branding-grid"><section class="panel">'+panelHead('Brand identity','Used across your dashboard, invitations and member cards.')+
  '<div class="panel-body"><div class="brand-logo-edit"><div id="brandLogoPreview"></div><div><b>Business logo</b><p>PNG, JPG or WebP. Up to 2 MB.</p><label for="brandLogoInput" class="btn brand-file-label">'+icon('plus')+'Upload logo</label><input id="brandLogoInput" type="file" accept="image/png,image/jpeg,image/webp" class="sr-only"><button class="inline-link brand-remove" id="removeBrandLogo" type="button">Remove logo</button></div></div>'+
  '<div class="field"><label for="brandAccent">Brand accent</label><div class="brand-color-row"><input id="brandAccent" type="color" value="'+d.accent+'"><input id="brandHex" maxlength="7" aria-label="Brand accent hex code" value="'+d.accent+'" pattern="#[0-9a-fA-F]{6}"></div><small>Used on buttons, navigation and progress indicators. Contrast is adjusted for readability.</small></div>'+
  '<div class="field"><label for="brandTagline">Shop tagline</label><input id="brandTagline" maxlength="100" placeholder="e.g. Good cuts. Good company." value="'+esc(d.tagline)+'"><small>Optional. Shown on your branded invitation and customer portal.</small></div>'+
  '<div class="brand-swatch-row">'+['#b63827','#1e755b','#254c87','#6f472e','#433c70','#272727'].map(x=>'<button type="button" aria-label="Set accent '+x+'" data-accent="'+x+'" class="brand-swatch" style="background:'+x+'"></button>').join('')+'</div>'+
  '<div class="brand-note"><strong>Business name and reward</strong><p>Edit your shop name, card colour, stamp goal and rewards on the Loyalty card page.</p>'+button('Edit loyalty card','card',"go('cards')")+'</div></div></section>'+
  '<section class="panel branding-preview"><div class="panel-head"><div><h2>Customer preview</h2><p>See your brand in the customer experience.</p></div></div><div class="brand-preview-content" id="brandCustomerPreview"></div></section></div>';
  $('#brandAccent').oninput=e=>{d.accent=validHex(e.target.value);$('#brandHex').value=d.accent;updateBrandPreview()};
  $('#brandHex').oninput=e=>{if(/^#[0-9a-f]{6}$/i.test(e.target.value)){d.accent=validHex(e.target.value);$('#brandAccent').value=d.accent;updateBrandPreview()}};
  $('#brandTagline').oninput=e=>{d.tagline=e.target.value;updateBrandPreview()};
  $('#brandLogoInput').onchange=e=>{const file=e.target.files?.[0];if(!file)return;if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>2097152){toast('Choose a PNG, JPEG or WebP image under 2 MB.');e.target.value='';return}
    if(brandObjectUrl)URL.revokeObjectURL(brandObjectUrl);
    brandObjectUrl=URL.createObjectURL(file);d.file=file;d.previewLogo=brandObjectUrl;d.remove=false;updateBrandPreview()};
  $('#removeBrandLogo').onclick=()=>{if(brandObjectUrl)URL.revokeObjectURL(brandObjectUrl);brandObjectUrl=null;d.file=null;d.previewLogo=null;d.logoPath=null;d.remove=true;$('#brandLogoInput').value='';updateBrandPreview()};
  document.querySelectorAll('[data-accent]').forEach(b=>b.onclick=()=>{d.accent=b.dataset.accent;$('#brandAccent').value=d.accent;$('#brandHex').value=d.accent;updateBrandPreview()});
  updateBrandPreview();
}
function updateBrandPreview(){
  const d=brandDraft;if(!d||!$('#brandCustomerPreview'))return;
  const p={...db.program,accent:d.accent,logoPath:d.logoPath,previewLogo:d.previewLogo,tagline:d.tagline};
  const brand={...p,name:p.shop,brand_accent:d.accent,brand_tagline:d.tagline};
  $('#brandLogoPreview').innerHTML=logoMarkup(brand,'brand-upload-preview',esc(initials(p.shop).slice(0,2)));
  $('#removeBrandLogo').hidden=!(d.logoPath||d.previewLogo);
  document.querySelectorAll('[data-accent]').forEach(b=>b.classList.toggle('chosen',b.dataset.accent===d.accent));
  $('#brandCustomerPreview').innerHTML='<div class="brand-preview-frame" style="'+themeStyle(d.accent)+'"><div class="brand-preview-header">'+shopBrandHeader(brand)+'</div><div class="brand-preview-body"><h3>Your rewards.</h3>'+(d.tagline?'<p>'+esc(d.tagline)+'</p>':'<p>Collect stamps every visit.</p>')+cardMarkup(p,{stamps:4})+
  '<div class="brand-preview-detail"><span>Next visit</span><strong>Show your customer code</strong></div><span class="brand-preview-action">View loyalty card '+icon('card')+'</span></div></div>';
}
async function saveBranding(){
  if(operationBusy||portalMode!=='merchant'||!activeShop||!brandDraft)return;
  if(!/^#[0-9a-f]{6}$/i.test($('#brandHex').value)){toast('Enter a valid hex colour, like #b63827.');return}
  const d=brandDraft,shopId=activeShopId,oldPath=activeShop.brand_logo_path;
  const tag=d.tagline.trim();operationBusy=true;
  const controls=[...document.querySelectorAll('#content button,#content input,#shopSelect')];
  controls.forEach(e=>e.disabled=true);
  let path=d.logoPath,uploaded=null,saved=false;
  try{
    if(d.file){
      const ext={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}[d.file.type];
      path=shopId+'/logo-'+crypto.randomUUID()+'.'+ext;
      await checked(client.storage.from(logoBucket).upload(path,d.file,{contentType:d.file.type,cacheControl:'3600',upsert:false}));uploaded=path;
    }
    const updated=await rpc('cutback_save_brand',{p_shop:shopId,p_accent:d.accent,p_tagline:tag,p_logo_path:path});
    saved=true;
    if(oldPath&&oldPath!==path)await client.storage.from(logoBucket).remove([oldPath]).catch(()=>{});
    resetBrandDraft();
    if(activeShopId===shopId&&portalMode==='merchant'){
      await refreshAdmin();showMerchant();
    }
    toast('Branding saved. Customers will see your new look.');
  }catch(e){
    if(!saved&&uploaded)await client.storage.from(logoBucket).remove([uploaded]).catch(()=>{});
    toast(saved?'Branding saved. Refresh to see the changes.':e.message);
  }finally{operationBusy=false;controls.forEach(e=>{if(e.isConnected)e.disabled=false})}
}
async function getInviteBrand(){
  if(inviteBrandLoaded)return invitedBrand;
  inviteBrandLoaded=true;
  if(!/^[0-9a-f]{32}$/i.test(joinPrefill))return null;
  try{invitedBrand=await rpc('cutback_invite_brand',{p_join_code:joinPrefill})||null;}catch{invitedBrand=null}
  return invitedBrand;
}
