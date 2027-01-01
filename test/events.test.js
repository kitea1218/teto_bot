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

const files=require('../eventFiles');
const make=(name,bytes)=>({name,size:bytes.length,url:'https://cdn.discordapp.com/attachments/1/2/'+name,bytes});
const png=Buffer.from('89504e470d0a1a0a','hex');
const gif=Buffer.from('GIF89a');
function parse(list){
    return files.parse(list,async url=>new Response(list.find(a=>a.url===url.href).bytes));
}
test('JSON 순서와 무관한 배너·썸네일 게시 및 재시작 후 첨부 유지',async()=>{
    const e=fixture();
    e.c.imageFile='map.png';e.c.thumbFile='thumbnail.gif';
    const result=await parse([make('thumbnail.gif',gif),make('event.json',JSON.stringify(e.c)),make('map.png',png)]);
    e.media=result.names;
    const first=payload(e,true).embeds[0];
    assert.equal(first.image.url,'attachment://banner.png');
    assert.equal(first.thumbnail.url,'attachment://thumbnail.gif');
    files.retain(e,{attachments:result.files.map((f,i)=>({id:user(i).id,name:f.name,url:'https://cdn.discordapp.com/attachments/3/4/'+f.name+'?secret=test'}))});
    const next=payload(JSON.parse(JSON.stringify(e)));
    assert.equal(next.attachments.length,2);
    assert.equal(next.embeds[0].image.url,'https://cdn.discordapp.com/attachments/3/4/banner.png');
    assert.equal(next.embeds[0].thumbnail.url,'https://cdn.discordapp.com/attachments/3/4/thumbnail.gif');
});
test('기존 JSON과 HTTPS 호환, 파일 누락·중복·형식 오류 차단',async()=>{
    const c=fixture().c;c.image='https://example.org/image.jpg';
    const json=()=>make('event.json',JSON.stringify(c));
    assert.equal((await parse([json()])).c.image,c.image);
    assert.equal((await parse([json(),make('banner.png',png)])).names.image,'banner.png');
    await assert.rejects(parse([json(),json()]));
    await assert.rejects(parse([json(),make('banner.png',gif)]));
    c.thumbFile='thumb.gif';await assert.rejects(parse([json()]));
});

test('슬래시 이벤트 관리자 권한, JSON·배너 게시, 마감·재개와 비공개 명단',async t=>{
    const { Events, ChannelType, MessageFlags }=require('discord.js');
    const { EventEmitter }=require('node:events');
    const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'teto-events-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    const client=new EventEmitter(), e=fixture(), id=user(3).id, sent=[];
    const channel={guildId:e.c.guild,type:ChannelType.GuildText,
        async send(options){
            sent.push(options);
            return {id,url:'https://discord.com/',attachments:[{name:'banner.png',id:user(9).id,url:'https://cdn.discordapp.com/attachments/3/4/banner.png'}]};
        },messages:{edit:async(_,p)=>sent.push(p)}};
    client.channels={fetch:async()=>channel};
    require('../events').setup(client,path.join(dir,'events.json'));
    assert.equal(client.listenerCount(Events.MessageCreate),0);
    const invoke=client.listeners(Events.InteractionCreate)[0];
    e.c.imageFile='map.png';
    const data={json:make('e.json',JSON.stringify(e.c)),배너:make('map.png',png)};
    data.json.url=data.json.url.replace('/attachments/','/ephemeral-attachments/');
    t.mock.method(global,'fetch',async url=>new Response(Object.values(data).find(a=>a.url===url.href).bytes));
    async function run(action,admin=true,guild=e.c.guild,actor='421248835554377738'){
        let response;
        await invoke({user:{id:actor},guild:{id:guild,channels:client.channels},isChatInputCommand:()=>true,commandName:'테토이벤트',
            memberPermissions:{has:()=>admin},options:{getAttachment:n=>data[n],getSubcommand:()=>action,getString:()=>id},
            deferReply:async o=>assert.equal(o.flags,MessageFlags.Ephemeral),editReply:async o=>{response=o;}});
        return response;
    }
    assert.match((await run('게시',false)).content,/관리자/);
    assert.equal(sent.length,0);
    assert.match((await run('게시')).content,/게시했어요/);
    assert.equal(sent[0].files[0].name,'banner.png');
    assert.equal((await run('명단',true,user(5).id)).files,undefined);
    const denied=await run('명단',true,e.c.guild,user(7).id);
    assert.equal(denied.files,undefined);
    assert.match(denied.content,/지정된 계정/);
    assert.equal((await run('명단',false)).files,undefined);
    assert.equal((await run('명단')).files[0].name,'roster.txt');
    await run('마감');
    assert.equal(sent.at(-1).components[0].components[0].disabled,true);
    await run('재개');
    assert.equal(sent.at(-1).components[0].components[0].disabled,false);
});

test('전역 및 서버의 이전 슬래시 명령어를 정리하고 설정된 서버에만 이벤트 유지',async()=>{
    const { Events, Collection }=require('discord.js');
    const client=new (require('node:events').EventEmitter)(), removed=[],created=[];
    function manager(scope,names){
        return {
            fetch:async()=>new Collection(names.map(name=>[name,{name,id:name,type:1,equals:()=>true}])
                .concat([['메뉴',{name:'메뉴',id:'메뉴',type:3}]])),
            delete:async id=>removed.push([scope,id]),
            create:async spec=>created.push([scope,spec.name])
        };
    }
    const names=['가입인증','인증결과','인증철회','중복조회','일괄밴','일괄해제','밴제외','이전명령'];
    client.application={commands:manager('global',['삭제대상'])};
    client.guilds={cache:new Collection([['test',{id:'test',commands:manager('test',[...names,'테토이벤트'])}]])};
    require('../guildCommands')(client,[{name:'테토이벤트'}],{test:{},other:{}});
    await client.listeners(Events.ClientReady)[0]();
    await client.listeners(Events.GuildCreate)[0]({id:'other',commands:manager('other',[])});
    await client.listeners(Events.GuildCreate)[0]({id:'unused',commands:manager('unused',['일괄밴'])});
    assert.deepEqual(removed,[['global','삭제대상'],...names.map(n=>['test',n]),['unused','일괄밴']]);
    assert.deepEqual(created,[['other','테토이벤트']]);
});

test('기존 공지·버튼·개인 응답에서 다른 신청자와 대기자의 ID를 노출하지 않음',()=>{
    const e=fixture();
    e.c.wait=true;
    const group=e.groups[0];
    group.members.push(user(81).id);
    group.queue.push(user(82).id);
    const template='{members} · 대기 {waiting}명';
    Object.assign(e.c.squads[0],{title:template,body:template,label:template});
    e.c.replies.checkWait='{user} {members} {position}';
    const announcement=payload(e);
    assert.equal(announcement.embeds[0].fields[0].value,'신청 1명 · 대기 1명');
    for (const id of [...group.members,...group.queue]) assert.ok(!JSON.stringify(announcement).includes(id));
    assert.equal(M.act(e,'mine',user(82)).text,'<@'+user(82).id+'> 신청 1명 1');
    assert.ok(!M.fill(e,template,0,user(82)).includes(user(81).id));
});
