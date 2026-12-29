const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Events, MessageFlags, Collection } = require('discord.js');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setup } = require('../overlap');

function fixture(t) {
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'overlap-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    const client=new EventEmitter();
    function member(id, level=1, admin=false) {
        return {id,user:{username:'user'+id},bannable:true,permissions:{has:()=>admin},
            roles:{cache:new Set(),highest:{level,comparePositionTo:r=>level-r.level}}};
    }
    const caller=member('actor',8,true);
    const admin=member('admin',1,true);
    const rows=[caller,admin,member('owner'),member('equal',8),member('higher',9),
        {...member('bot'),user:{bot:true}}, {...member('protected'),bannable:false},
        member('1'),member('2'),member('3'),member('4')];
    const common=new Collection(rows.map(m=>[m.id,m]));
    const here=common.clone();
    here.set('here',member('here'));
    const calls=[],removed=[],bans=new Map();
    const guild={id:'100000000000000001',name:'현재',ownerId:'owner',roles:{fetch:async()=>{}},
        members:{fetch:async()=>caller,fetchMe:async()=>admin,list:async()=>here,
            async bulkBan(ids,options){
                calls.push({ids,options});
                const bannedUsers=ids.filter(id=>id!=='4');
                for(const id of bannedUsers) bans.set(id,{reason:options.reason});
                return {bannedUsers,failedUsers:['4']};
            }},
        bans:{fetch:async({user})=>bans.get(user),remove:async id=>removed.push(id)}};
    const other={id:'100000000000000002',name:'비교',roles:guild.roles,members:{fetch:async()=>caller,list:async()=>common}};
    client.guilds={cache:new Map([[guild.id,guild],[other.id,other]])};
    setup(client,dir);
    async function run(cmd,opts={},actor='actor') {
        const button=cmd.startsWith('teto:');
        const values={서버id:other.id,사유:'테스트',...opts};
        let result;
        await client.listeners(Events.InteractionCreate)[0]({
            guild,user:{id:actor},isButton:()=>button,isChatInputCommand:()=>!button,
            commandName:cmd,customId:cmd,options:{getString:k=>values[k],getUser:k=>values[k],
                getRole:k=>values[k],getBoolean:k=>values[k]},
            async deferReply(o){assert.equal(o.flags,MessageFlags.Ephemeral);this.deferred=true;},
            async editReply(o){result=o;}
        });
        return result;
    }
    return {run,guild,other,here,common,calls,bans,removed,member};
}
function button(reply,n=0){return reply.components[0].components[n].custom_id;}

test('조회와 제외, 요청자 확인, 취소 및 재사용 차단',async t=>{
    const f=fixture(t);
    f.here.get('2').roles.cache.add('r');
    await f.run('밴제외',{사용자:{id:'1'}});
    await f.run('밴제외',{역할:{id:'r'}});
    const preview=await f.run('중복조회');
    assert.equal(preview.files[0].attachment.toString(),'3  user3\n4  user4');
    const p=await f.run('일괄밴');
    await f.run(button(p),{},'admin');
    assert.match((await f.run(button(p,1))).content,/취소/);
    await f.run(button(p));
    assert.equal(f.calls.length,0);
});

test('양쪽 관리자 권한과 같은 서버 ID 거부, 실행 직전 이탈 및 신규 가입 검사',async t=>{
    const f=fixture(t);
    assert.equal((await f.run('일괄밴',{서버id:f.guild.id})).components,undefined);
    const p=await f.run('일괄밴');
    f.common.delete('1');
    assert.match((await f.run(button(p))).content,/달라졌/);
    const p2=await f.run('일괄밴');
    f.other.members.fetch=async()=>f.member('actor');
    assert.match((await f.run(button(p2))).content,/관리자/);
    f.guild.members.fetch=f.other.members.fetch;
    assert.match((await f.run('밴제외')).content,/관리자/);
    assert.equal(f.calls.length,0);
});

test('확정 명단만 차단하며 일부 실패와 이후 별도 차단은 해제에서 제외',async t=>{
    const f=fixture(t);
    const key=button(await f.run('일괄밴'));
    f.common.set('here',f.here.get('here'));
    const result=await f.run(key);
    await f.run(key);
    assert.equal(f.calls.length,1);
    assert.deepEqual(f.calls[0].ids,['1','2','3','4']);
    assert.equal(f.calls[0].options.deleteMessageSeconds,0);
    assert.match(result.content,/차단 3명/);
    f.bans.set('2',{reason:'다른 차단'});
    const 작업번호=key.split(':').at(-1);
    const undo=await f.run('일괄해제',{작업번호});
    assert.equal(f.removed.length,0);
    await f.run(button(undo));
    assert.deepEqual(f.removed,['1','3']);
});

test('200명 한도와 명단 검토 이후의 제외 설정을 적용',async t=>{
    const f=fixture(t);
    for(let n=10;n<220;n++){
        const m=f.member(String(n));
        f.here.set(m.id,m); f.common.set(m.id,m);
    }
    const p=await f.run('일괄밴');
    assert.equal(p.files[0].attachment.toString().split('\n').length,200);
    await f.run('밴제외',{사용자:{id:'1'}});
    await f.run(button(p));
    assert.equal(f.calls.length,0);
    await f.run(button(await f.run('일괄밴')));
    assert.equal(f.calls[0].ids.length,200);
    assert.ok(!f.calls[0].ids.includes('1'));
});
