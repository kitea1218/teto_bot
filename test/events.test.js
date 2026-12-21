const test=require('node:test');
const assert=require('node:assert/strict');
const M=require('../dashboard/eventModel');
const {payload,promote}=require('../events');
const user=n=>({id:String(100000000000000000n+BigInt(n)),username:'사용자'+n});
function fixture(){
    const c=M.create();c.guild=user(1).id;c.channel=user(2).id;c.squads[0].limit=1;
    return M.init(M.validate(c));
}
test('마지막 한 자리와 중복, 취소 및 명단 복원',()=>{
    let e=fixture();
    const results=Array.from({length:50},(_,i)=>M.act(e,'0',user(i),()=>true));
    assert.equal(results.filter(x=>x.changed).length,1);
    assert.equal(results[1].key,'full');
    assert.equal(M.act(e,'1',user(0)).key,'duplicate');
    assert.equal(payload(e).components[0].components[0].disabled,true);
    e=JSON.parse(JSON.stringify(e));
    assert.equal(M.act(e,'mine',user(0)).key,'mine');
    assert.equal(M.act(e,'cancel',user(0)).key,'cancel');
    assert.equal(M.act(e,'0',user(1)).key,'success');
});
test('역할 제한, 대기열 등록·취소 및 승급 시 역할 재검증',async()=>{
    const e=fixture();e.c.wait=true;e.c.squads[0].role=user(90).id;
    assert.equal(M.act(e,'0',user(1),()=>false).key,'denied');
    for(let i=1;i<=4;i++)M.act(e,'0',user(i),()=>true);
    assert.equal(M.act(e,'mine',user(2)).key,'checkWait');
    M.act(e,'cancel',user(3));M.act(e,'cancel',user(1));
    const member=await promote(e,0,{members:{fetch:async({user:id})=>({id,roles:{cache:{has:()=>id===user(4).id}}})}});
    assert.equal(member.id,user(4).id);assert.deepEqual(e.groups[0].members,[member.id]);
});
test('모집 기간·마감 및 사용자 입력 치환',()=>{
    const e=fixture();e.c.start='2099-01-01T00:00:00+09:00';
    assert.equal(M.act(e,'0',user(1)).key,'early');
    e.c.start='';e.c.replies.success='{username} {squad} {remaining} {total}';
    assert.equal(M.act(e,'0',user(1)).text,'사용자1 MBT 1소대 0 1');
    e.closed=true;assert.equal(M.act(e,'cancel',user(1)).key,'closed');
    assert.equal(M.act(e,'mine',user(1)).key,'mine');
});
test('버튼 25개 제한 및 멘션 억제',()=>{
    const e=fixture();e.c.squads=Array.from({length:23},(_,i)=>M.squad('보직'+i));
    e.c.ping=user(30).id;
    const event=M.init(M.validate(e.c));
    assert.equal(payload(event).components.length,5);
    assert.deepEqual(payload(event).allowedMentions.parse,[]);
    assert.deepEqual(payload(event,true).allowedMentions.roles,[e.c.ping]);
    e.c.squads.push(M.squad('초과'));assert.throws(()=>M.validate(e.c));
});
