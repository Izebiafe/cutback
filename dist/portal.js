/* Account boundary and Supabase data adapter. The database, not the selected
   portal, determines what an account may read or change. */
const client = window.supabase.createClient(CUTBACK_CONFIG.url, CUTBACK_CONFIG.publishableKey, {
  auth: {persistSession:true, autoRefreshToken:true, detectSessionInUrl:true, storageKey:'cutback-auth-v1'}
});
const portalRoot = document.getElementById('portalRoot');
const merchantLayout = document.getElementById('merchantLayout');
const queryParams = new URLSearchParams(location.search);
let portalMode = ['merchant','customer'].includes(queryParams.get('portal')) ? queryParams.get('portal') : (sessionStorage.getItem('cutback-portal') || 'merchant');
let joinPrefill = queryParams.get('join') || '';
let currentUser = null, activeShopId = null, activeShop = null, merchantShops = [];
let customerMembers = [], customerShops = [], customerEvents = [], selectedMemberId = null;
let authMode = 'signin', operationBusy = false, loadSequence = 0, currentUserId = '';
let authError = '', authNotice = '';

async function checked(operation) {
  const {data,error} = await operation;
  if(error) throw new Error(error.message || 'The request failed. Try again.');
  return data;
}
async function getRows(table, filters, order='created_at') {
  const output=[];
  for(let start=0; ;start+=1000){
    let query=client.from(table).select('*');
    for(const [key,value] of Object.entries(filters||{})) query=query.eq(key,value);
    const rows=await checked(query.order(order,{ascending:false}).order('id',{ascending:false}).range(start,start+999));
    output.push(...rows);
    if(rows.length<1000) break;
  }
  return output;
}
async function rpc(name,params) { const data=await checked(client.rpc(name,params)); return Array.isArray(data)?data[0]:data; }
const mapProgram = s => ({shop:s.name,title:s.program_title,reward:s.reward,goal:s.stamp_goal,color:s.card_color,terms:s.terms,accent:s.brand_accent,logoPath:s.brand_logo_path,tagline:s.brand_tagline});
const mapMember = m => ({id:m.id,code:m.member_code,name:m.name,contact:m.contact,stamps:m.stamps,total:m.total_stamps,redeemed:m.redeemed,last:m.last_visit,linked:!!m.user_id});
function mapEvents(events,members) {
  const names=Object.fromEntries(members.map(m=>[m.id,m.name]));
  return events.map(e=>({type:e.event_type,customer:names[e.member_id]||'Member',when:e.created_at,delta:e.stamp_delta}));
}
function brand(){return '<div class="portal-brand">'+icon('scissors')+'<span>cutback<span class="logo-dot">.</span></span></div>'}
function portalHeader(action='',shop=null){
  return '<header class="portal-header">'+(shop?shopBrandHeader(shop):brand())+'<div class="portal-actions">'+action+'</div></header>';
}
function setPortal(html,klass=''){
  merchantLayout.hidden=true;
  portalRoot.hidden=false;
  portalRoot.className='portal-shell '+klass;
  portalRoot.innerHTML=html;
}
function loading(message='Loading your workspace…'){
  applyBrandTheme(null);setPortal(portalHeader()+'<div class="portal-loading" role="status">'+esc(message)+'</div>');
}
function showError(error){
  setPortal(portalHeader(currentUser?button('Sign out',null,'signOutCutback()'):'')+
    '<main class="portal-content"><section class="portal-onboarding"><h1>Could not load Cutback.</h1><p>'+esc(error.message||error)+'</p>'+
    button('Try again','activity','bootCutback()','primary')+'</section></main>');
}
function showAuth(){
  const customer=portalMode==='customer',shop=customer?invitedBrand:null;applyBrandTheme(shop);
  setPortal(portalHeader(button(customer?'Merchant sign-in':'Customer sign-in',customer?'users':'card',"chooseAuthPortal('"+(customer?'merchant':'customer')+"')"),shop)+
  '<main class="auth-grid"><section class="auth-intro"><div class="auth-kicker">'+(customer?'CUSTOMER PORTAL':'MERCHANT PORTAL')+'</div>'+
   '<h1>'+(shop?'Join '+esc(shop.name)+' rewards.':customer?'Your next cut just got better.':'Make regulars feel like regulars.')+'</h1>'+
   '<p>'+(shop?esc(shop.brand_tagline||'Collect stamps every visit and see when your next reward is ready.'):customer?'Keep your loyalty cards in one place, earn stamps every visit and see when your next reward is ready.':'Create your shop’s loyalty programme, track visits and reward the people who keep coming back.')+'</p>'+
   '<div class="auth-pass">'+cardMarkup(shop?mapProgram(shop):{shop:'Cutback',title:'The loyalty club',reward:'Your next reward',goal:10,color:'#242321'}, {stamps:shop?0:4})+'</div></section>'+
   '<section class="auth-form-panel"><div class="auth-form-inner"><div class="segmented" role="group" aria-label="Choose portal"><button class="'+(!customer?'selected':'')+'" onclick="chooseAuthPortal(\'merchant\')">Merchant</button><button class="'+(customer?'selected':'')+'" onclick="chooseAuthPortal(\'customer\')">Customer</button></div>'+
   '<h2>'+(authMode==='signup'?'Create your account':'Welcome back.')+'</h2><p class="auth-subtitle">'+(authMode==='signup'?'Use your email to get started.':'Sign in to your Cutback account.')+'</p>'+
   (authError?'<div class="form-error" role="alert">'+esc(authError)+'</div>':'')+(authNotice?'<div class="form-notice" role="status">'+esc(authNotice)+'</div>':'')+
   '<form id="authForm"><div class="field"><label for="authEmail">Email address</label><input id="authEmail" type="email" autocomplete="email" required placeholder="you@example.com"></div>'+
   '<div class="field"><label for="authPassword">Password</label><input id="authPassword" type="password" autocomplete="'+(authMode==='signup'?'new-password':'current-password')+'" '+(authMode==='signup'?'minlength="8"':'')+' required placeholder="'+(authMode==='signup'?'At least 8 characters':'Your password')+'"></div>'+
   '<button class="btn primary auth-submit" type="submit" id="authSubmit">'+(authMode==='signup'?'Create account':'Sign in')+'</button></form>'+
   '<p class="auth-footer">'+(authMode==='signup'?'Already registered? ':'New to Cutback? ')+'<button class="inline-link" onclick="toggleAuthMode()">'+(authMode==='signup'?'Sign in':'Create an account')+'</button></p></div></section></main>','auth-shell');
  document.getElementById('authForm').addEventListener('submit',authenticate);
}
function chooseAuthPortal(mode){
  portalMode=mode; sessionStorage.setItem('cutback-portal',mode);
  authError='';authNotice='';showAuth();
}
function toggleAuthMode(){authMode=authMode==='signin'?'signup':'signin';authError='';authNotice='';showAuth()}
async function authenticate(event){
  event.preventDefault();
  if(operationBusy)return;
  const email=$('#authEmail').value.trim(),password=$('#authPassword').value;
  operationBusy=true;const submit=$('#authSubmit');submit.disabled=true;submit.textContent='Please wait…';
  authError='';authNotice='';
  try{
    if(authMode==='signup'){
      const redirect=new URL(location.origin+'/');redirect.searchParams.set('portal',portalMode);if(joinPrefill)redirect.searchParams.set('join',joinPrefill);
      const data=await checked(client.auth.signUp({email,password,options:{emailRedirectTo:redirect.href}}));
      if(!data.session){
        authMode='signin';authNotice='Check your email to verify your account, then return here and sign in.';showAuth();return;
      }
    }else await checked(client.auth.signInWithPassword({email,password}));
    await bootCutback();
  }catch(e){authError=e.message;showAuth();$('#authEmail').value=email}
  finally{operationBusy=false;if(submit.isConnected){submit.disabled=false;submit.textContent=authMode==='signup'?'Create account':'Sign in'}}
}
async function bootCutback(){
  loading('Checking your account…');
  try{
    const {data,error}=await client.auth.getSession();
    if(error)throw error;
    if(!data.session){clearAccountState();await getInviteBrand();showAuth();return}
    const user=await checked(client.auth.getUser());
    currentUser=user.user;currentUserId=currentUser.id;
    await getInviteBrand();
    await openPortal(portalMode);
  }catch(e){showError(e)}
}
async function switchPortal(mode){
  if(!currentUser){chooseAuthPortal(mode);return}
  closeModal();
  portalMode=mode;sessionStorage.setItem('cutback-portal',mode);
  await openPortal(mode);
}
async function openPortal(mode){
  let seq=++loadSequence;
  loading(mode==='merchant'?'Loading your business…':'Loading your loyalty cards…');
  try{
    if(mode==='merchant'){
      merchantShops=await getRows('cutback_shops',{owner_id:currentUser.id});
      if(seq!==loadSequence)return;
      if(!merchantShops.length){showShopOnboarding();return}
      activeShopId=merchantShops.some(s=>s.id===activeShopId)?activeShopId:merchantShops[0].id;
      await refreshAdmin(seq);
      if(seq!==loadSequence)return;
      showMerchant();
    }else{
      // Explicit own-user filter in addition to the database's RLS.
      customerMembers=await getRows('cutback_members',{user_id:currentUser.id});
      if(seq!==loadSequence)return;
      const ids=[...new Set(customerMembers.map(m=>m.shop_id))];
      customerShops=ids.length?await checked(client.from('cutback_shops').select('id,name,program_title,reward,stamp_goal,card_color,terms,brand_accent,brand_logo_path,brand_tagline').in('id',ids)):[];
      if(seq!==loadSequence)return;
      selectedMemberId=customerMembers.some(m=>m.id===selectedMemberId)?selectedMemberId:customerMembers[0]?.id||null;
      await loadCustomerEvents(seq);
      if(seq===loadSequence)showCustomer();
    }
  }catch(e){if(seq===loadSequence)showError(e)}
}
function showShopOnboarding(){
  setPortal(portalHeader(button('Customer portal','card',"switchPortal('customer')")+button('Sign out',null,'signOutCutback()'))+
    '<main class="portal-content"><section class="portal-onboarding"><div class="auth-kicker">MERCHANT ACCOUNT</div><h1>Set up your shop.</h1>'+
    '<p>Choose a business name. You can personalise your rewards programme after setup.</p><form id="createShopForm">'+
    '<div class="field"><label for="newShopName">Business name</label><input id="newShopName" required maxlength="80" placeholder="e.g. Studio 09 Barbers"></div>'+
    '<button id="createShopBtn" class="btn primary" type="submit">Create loyalty workspace</button></form></section></main>');
  $('#createShopForm').onsubmit=createShop;
}
async function createShop(e){
  e.preventDefault();if(operationBusy)return;
  operationBusy=true;const b=$('#createShopBtn');b.disabled=true;
  try{
    const shop=await rpc('cutback_create_shop',{p_name:$('#newShopName').value.trim()});
    activeShopId=shop.id;page='overview';await openPortal('merchant');toast('Business workspace created.');
  }catch(err){toast(err.message)}finally{operationBusy=false;if(b.isConnected)b.disabled=false}
}
async function refreshAdmin(seq=loadSequence){
  const id=activeShopId;
  const [shops,members,events]=await Promise.all([
    checked(client.from('cutback_shops').select('*').eq('id',id).eq('owner_id',currentUser.id).single()),
    getRows('cutback_members',{shop_id:id}),getRows('cutback_events',{shop_id:id})
  ]);
  if(seq!==loadSequence||id!==activeShopId)return;
  activeShop=shops;
  db={program:mapProgram(shops),customers:members.map(mapMember),events:mapEvents(events,members),reminder:{enabled:shops.reminder_enabled,days:shops.reminder_days,message:shops.reminder_message}};
  editDraft=null;resetBrandDraft();
}
function showMerchant(){
  applyBrandTheme(activeShop);portalRoot.hidden=true;merchantLayout.hidden=false;
  $('#accountEmail').textContent=currentUser.email||'Signed in';
  $('#accountAvatar').textContent=initials(currentUser.email||'CB').slice(0,2);
  const picker=$('#shopPicker');
  picker.innerHTML=merchantShops.length>1?'<label class="shop-label" for="shopSelect">Switch business</label><select id="shopSelect" class="shop-select">'+merchantShops.map(s=>'<option value="'+esc(s.id)+'" '+(s.id===activeShopId?'selected':'')+'>'+esc(s.name)+'</option>').join('')+'</select>':'';
  if($('#shopSelect'))$('#shopSelect').onchange=async e=>{activeShopId=e.target.value;page='overview';await openPortal('merchant')};
  render();hydrate();
}
async function refreshCurrentPortal(){
  if(!currentUser)return;
  try{
    if(portalMode==='merchant'){await refreshAdmin();showMerchant()}
    else await openPortal('customer');
    toast('Data refreshed.');
  }catch(e){toast(e.message)}
}
async function adminMutation(name,params,message,close){
  if(operationBusy||portalMode!=='merchant'||!currentUser)return;
  operationBusy=true;
  const controls=[...document.querySelectorAll('.modal-actions button,#content .heading button')];
  controls.forEach(b=>b.disabled=true);
  try{
    const result=await rpc(name,params);
    if(close)closeModal();
    try{await refreshAdmin();showMerchant();toast(typeof message==='function'?message(result):message)}
    catch(e){toast('Saved successfully. Refresh to load the latest data.')}
  }catch(e){toast(e.message)}
  finally{operationBusy=false;controls.forEach(b=>{if(b.isConnected)b.disabled=false})}
}
function inviteCustomers(){
  if(!activeShop)return;
  const link=new URL(location.origin+'/');link.searchParams.set('portal','customer');link.searchParams.set('join',activeShop.join_code);
  modal('Invite customers','<p>Share this link so customers can sign in and join '+esc(activeShop.name)+'.</p>'+
    '<div class="field" style="margin-top:16px"><label for="inviteLink">Customer registration link</label><input id="inviteLink" readonly value="'+esc(link.href)+'"></div>'+
    '<div class="field"><label for="inviteCode">Shop invitation code</label><input id="inviteCode" class="code" readonly value="'+esc(activeShop.join_code)+'"></div>'+
    '<p>Existing walk-in customers should use a one-time claim code from their customer record instead.</p>',
    button('Copy link','copy',"copyText(document.getElementById('inviteLink').value)",'primary')+button('Done','check','closeModal()'));
}
async function issueClaim(id){
  if(operationBusy)return;
  operationBusy=true;
  try{
    const token=await rpc('cutback_issue_claim',{p_member:id});
    modal('One-time customer claim','<p>Give this confidential code directly to the customer. They can sign in and claim their existing card, including their earned stamps.</p>'+
      '<div class="field" style="margin-top:16px"><label for="claimToken">Claim code · expires in 24 hours</label><textarea id="claimToken" readonly>'+esc(token)+'</textarea></div><p>Do not share this code publicly. It can only be used once.</p>',
      button('Copy claim code','copy',"copyText(document.getElementById('claimToken').value)",'primary')+button('Done','check','closeModal()'));
  }catch(e){toast(e.message)}finally{operationBusy=false}
}
async function loadCustomerEvents(seq=loadSequence){
  const id=selectedMemberId;
  const result=id?await getRows('cutback_events',{member_id:id}):[];
  if(seq===loadSequence&&id===selectedMemberId)customerEvents=result;
}
async function selectCustomerCard(id){
  selectedMemberId=id;
  try{await loadCustomerEvents();showCustomer()}catch(e){toast(e.message)}
}
function showCustomer(){
  const member=customerMembers.find(m=>m.id===selectedMemberId), shop=member&&customerShops.find(s=>s.id===member.shop_id);
  const name=member?.name?.split(' ')[0]||'';const brandShop=shop||invitedBrand;applyBrandTheme(brandShop);
  const actions=button('Merchant portal','users',"switchPortal('merchant')")+button('Sign out',null,'signOutCutback()');
  let content=portalHeader(actions,brandShop)+'<main class="portal-content customer-content"><div class="heading"><div><h1>'+(name?'Hi, '+esc(name)+'.':'Your loyalty cards.')+'</h1><p>'+(brandShop?.brand_tagline?esc(brandShop.brand_tagline):'View rewards, collect stamps in-store, and track your visits.')+'</p></div><div class="btn-group">'+button('Refresh','activity','refreshCurrentPortal()')+'</div></div>';
  if(member&&shop){
    content+='<div class="customer-grid"><section class="panel">'+panelHead('Your rewards','Select a loyalty card')+
      '<div class="panel-body"><label class="sr-only" for="memberSelect">Select loyalty card</label><select id="memberSelect" class="customer-select">'+customerMembers.map(m=>{const s=customerShops.find(x=>x.id===m.shop_id);return '<option value="'+esc(m.id)+'" '+(m.id===selectedMemberId?'selected':'')+'>'+esc(s?.name||'Loyalty card')+'</option>'}).join('')+'</select>'+
      '<div class="customer-pass">'+cardMarkup(mapProgram(shop),mapMember(member))+'</div><div class="member-code"><div><span>Show this code at your next visit</span><strong>'+esc(member.member_code)+'</strong></div>'+button('Copy','copy',"copyText('"+member.member_code+"')")+'</div>'+
      '<div class="customer-detail"><p><b>Rewards redeemed:</b> '+member.redeemed+'</p><p><b>Last visit:</b> '+fmtAgo(member.last_visit)+'</p><p>'+esc(shop.terms)+'</p></div></div></section>'+
      '<section class="panel">'+panelHead('Visit history',customerEvents.length+' recorded events')+activities(mapEvents(customerEvents,[member]))+'</section></div>';
  }else{
    content+='<section class="customer-empty"><div class="empty-icon">'+icon('card')+'</div><h2>No loyalty cards yet.</h2><p>Join a shop with its invitation link or claim an existing card using the one-time code your barber provides.</p></section>';
  }
  content+='<div class="customer-grid join-grid"><section class="panel">'+panelHead('Join a shop','Use the shop’s invitation code')+'<div class="panel-body"><form id="joinShopForm">'+
      '<div class="field"><label for="joinName">Your full name</label><input id="joinName" maxlength="100" required value="'+esc(member?.name||'')+'"></div><div class="field"><label for="joinCode">Invitation code</label><input id="joinCode" required value="'+esc(joinPrefill)+'"></div><button type="submit" class="btn primary">Join loyalty programme</button></form></div></section>'+
      '<section class="panel">'+panelHead('Claim an existing card','Already collecting stamps with your barber?')+'<div class="panel-body"><form id="claimMemberForm"><div class="field"><label for="claimCode">One-time claim code</label><textarea required id="claimCode" placeholder="Enter the code from your barber"></textarea></div><button type="submit" class="btn">Claim my loyalty card</button></form></div></section></div></main>';
  setPortal(content,'customer-shell');
  if($('#memberSelect'))$('#memberSelect').onchange=e=>selectCustomerCard(e.target.value);
  $('#joinShopForm').onsubmit=joinShop;$('#claimMemberForm').onsubmit=claimMember;
}
async function customerMutation(e,name,params,success){
  e.preventDefault();if(operationBusy)return;
  operationBusy=true;const b=e.target.querySelector('button[type="submit"]');b.disabled=true;
  try{
    const row=await rpc(name,params);
    selectedMemberId=row.id;joinPrefill='';invitedBrand=null;
    const clean=new URL(location.href);clean.searchParams.delete('join');history.replaceState(null,'',clean.href);
    await openPortal('customer');toast(success);
  }catch(err){toast(err.message)}finally{operationBusy=false;if(b.isConnected)b.disabled=false}
}
function joinShop(e){return customerMutation(e,'cutback_join_shop',{p_join_code:$('#joinCode').value.trim(),p_name:$('#joinName').value.trim()},'You joined the loyalty programme!')}
function claimMember(e){return customerMutation(e,'cutback_claim_member',{p_token:$('#claimCode').value.trim()},'Your existing loyalty card is now linked.')}
function clearAccountState(){
  loadSequence++;currentUser=null;currentUserId='';activeShopId=null;activeShop=null;merchantShops=[];selectedMemberId=null;customerMembers=[];customerShops=[];customerEvents=[];
  db={program:{shop:'Cutback',title:'Member Pass',reward:'A free haircut',goal:10,color:'#242321',terms:''},customers:[],events:[],reminder:{enabled:true,days:21,message:''}};
  editDraft=null;resetBrandDraft();applyBrandTheme(null);search='';filter='all';page='overview';
  closeModal();
  for(const id of ['content','nav','accountEmail','shopPicker','sideShop','shopInitial','accountAvatar']){const el=document.getElementById(id);if(el)el.textContent=''}
  merchantLayout.hidden=true;
}
async function signOutCutback(){
  try{
    await checked(client.auth.signOut());
    clearAccountState();authMode='signin';authError='';authNotice='';showAuth();
  }catch(e){toast(e.message)}
}
client.auth.onAuthStateChange((event,session)=>{
  // The SDK callback is synchronous. Defer any additional Supabase requests.
  if(event==='SIGNED_OUT'&&currentUser){setTimeout(()=>{clearAccountState();showAuth()},0)}
  else if(event==='SIGNED_IN'&&session?.user?.id!==currentUserId&&!operationBusy){setTimeout(bootCutback,0)}
});
bootCutback();
