// Requires two disposable, pre-confirmed QA accounts, provided on stdin.
// Never run against a merchant/customer account. This creates test data.
const {createClient}=require('@supabase/supabase-js');
const readline=require('node:readline');
global.window={};require('../dist/config.js');
const cfg=window.CUTBACK_CONFIG;
const assert=require('node:assert/strict');
const input=readline.createInterface({input:process.stdin,terminal:false});
input.once('line',async line=>{
  input.close();const qa=JSON.parse(line);
  const create=()=>createClient(cfg.url,cfg.publishableKey,{auth:{persistSession:false,autoRefreshToken:false}});
  const owner=create(),customer=create();
  const ok=async q=>{const{data,error}=await q;if(error)throw error;return Array.isArray(data)?data:data};
  const rpc=async(c,name,args)=>{const d=await ok(c.rpc(name,args));return Array.isArray(d)?d[0]:d};
  try{
    for(const [c,u] of [[owner,qa[0]],[customer,qa[1]]])await ok(c.auth.signInWithPassword({email:u.email,password:u.password}));
    const shop=await rpc(owner,'cutback_create_shop',{p_name:'Cutback QA — temporary'});
    assert.ok(shop.id);assert.ok(shop.join_code);
    await rpc(owner,'cutback_save_program',{p_shop:shop.id,p_name:shop.name,p_title:'QA Loyalty',p_reward:'Free cut',p_goal:2,p_color:'#242321',p_terms:'Two visits.'});
    const member=await rpc(customer,'cutback_join_shop',{p_join_code:shop.join_code,p_name:'QA Customer'});
    const walkin=await rpc(owner,'cutback_enroll_member',{p_shop:shop.id,p_name:'QA Walk-in',p_contact:''});
    const mine=await ok(customer.from('cutback_members').select('*').eq('shop_id',shop.id));
    assert.equal(mine.length,1);assert.equal(mine[0].id,member.id);
    const all=await ok(owner.from('cutback_members').select('*').eq('shop_id',shop.id));
    assert.equal(all.length,2);
    const denied=await customer.rpc('cutback_record_action',{p_member:member.id,p_action:'stamp',p_request_id:crypto.randomUUID()});
    assert.ok(denied.error);
    const req=crypto.randomUUID();
    let result=await rpc(owner,'cutback_record_action',{p_member:member.id,p_action:'stamp',p_request_id:req});
    assert.equal(result.stamps,1);
    result=await rpc(owner,'cutback_record_action',{p_member:member.id,p_action:'stamp',p_request_id:req});
    assert.equal(result.stamps,1);
    result=await rpc(owner,'cutback_record_action',{p_member:member.id,p_action:'stamp',p_request_id:crypto.randomUUID()});
    assert.equal(result.stamps,2);
    let card=await ok(customer.from('cutback_members').select('*').eq('id',member.id).single());
    assert.equal(card.stamps,2);
    result=await rpc(owner,'cutback_record_action',{p_member:member.id,p_action:'redeem',p_request_id:crypto.randomUUID()});
    assert.equal(result.stamps,0);assert.equal(result.redeemed,1);
    card=await ok(customer.from('cutback_members').select('*').eq('id',member.id).single());
    assert.equal(card.redeemed,1);
    const other=await ok(customer.from('cutback_members').select('*').eq('id',walkin.id));
    assert.equal(other.length,0);
    const second=await rpc(owner,'cutback_create_shop',{p_name:'Cutback QA Claim'});
    const existing=await rpc(owner,'cutback_enroll_member',{p_shop:second.id,p_name:'QA Existing Member',p_contact:''});
    await rpc(owner,'cutback_record_action',{p_member:existing.id,p_action:'stamp',p_request_id:crypto.randomUUID()});
    const token=await rpc(owner,'cutback_issue_claim',{p_member:existing.id});
    const claimed=await rpc(customer,'cutback_claim_member',{p_token:token});
    assert.equal(claimed.id,existing.id);assert.equal(claimed.stamps,1);
    const replay=await customer.rpc('cutback_claim_member',{p_token:token});
    assert.ok(replay.error);
    console.log('PASS: email/password authentication, merchant creation, customer join, walk-in enrollment, RLS, duplicate-safe stamps, customer balance sync, redemption, one-time claim.');
  }catch(e){console.error('FAIL',e.message);process.exitCode=1}
  finally{await owner.auth.signOut();await customer.auth.signOut()}
});
