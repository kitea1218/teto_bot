const test=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {EventEmitter}=require('node:events');
const {Events,MessageFlags}=require('discord.js');
const {createService,callback,install}=require('../membershipAuth');
const person={guild:'111111111111111111',target:'222222222222222222',user:'333333333333333333'};
const redirect='https://example.org/oauth/discord/callback';
function mock({id=person.user,status=200,body={user:{id}},before=()=>{}}={}) {
    let now=1;
    const calls=[];
    const request=async(url,options)=>{
        const route=new URL(url).pathname.replace('/api/v10','');
        calls.push(route);
        if (route==='/oauth2/token') {
            assert.ok(options.body.get('code_verifier'));
            assert.equal(options.body.get('redirect_uri'),redirect);
            return Response.json({access_token:'mock'});
        }
        if (route==='/oauth2/token/revoke') return new Response(null,{status:204});
        assert.equal(options.headers.Authorization,'Bearer mock');
        if (route==='/users/@me') return Response.json({id});
        assert.equal(route,'/users/@me/guilds/'+person.target+'/member');
        before();
        return Response.json(body,{status});
    };
    const service=createService({appId:'100',redirect,secret:'test',request,now:()=>now});
    function params() {
        const u=new URL(service.start(person));
        assert.equal(u.searchParams.get('scope'),'identify guilds.members.read');
        assert.ok(u.searchParams.get('code_challenge'));
        return new URLSearchParams({state:u.searchParams.get('state'),code:'test'});
    }
    return {service,params,calls,advance:ms=>now+=ms,list:()=>service.list(person.guild,person.target)};
}

test('실제 HTTP 콜백에서 한 서버만 확인하고 토큰 폐기, 재사용 차단, 결과 격리 및 만료',async t=>{
    const f=mock();
    const server=http.createServer(callback(f.service));
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    t.after(()=>server.close());
    const url='http://127.0.0.1:'+server.address().port+'/oauth/discord/callback?'+f.params();
    const res=await fetch(url);
    assert.equal(res.status,200);
    assert.equal(res.headers.get('cache-control'),'no-store');
    assert.equal((await fetch(url)).status,400);
    assert.equal(f.calls.at(-1),'/oauth2/token/revoke');
    assert.equal(f.calls.length,4);
    assert.equal(f.list()[0].status,'가입');
    assert.deepEqual(Object.keys(f.list()[0]).sort(),['at','guild','status','target','until','user']);
    assert.deepEqual(f.service.list('another',person.target),[]);
    f.advance(86400000);
    assert.deepEqual(f.list(),[]);
});

test('본인 불일치, 권한 오류, 알 수 없는 서버는 미가입 처리하지 않음',async()=>{
    for (const options of [{id:'wrong'},{status:403,body:{code:50001}},{status:404,body:{code:10004}}]) {
        const f=mock(options);
        assert.notEqual((await f.service.finish(f.params()))[0],200);
        assert.equal(f.calls.at(-1),'/oauth2/token/revoke');
        assert.deepEqual(f.list(),[]);
    }
    const f=mock({status:404,body:{code:10007}});
    await f.service.finish(f.params());
    assert.equal(f.list()[0].status,'미가입');
    f.service.withdraw(person);
    assert.deepEqual(f.list(),[]);
});

test('인증 취소, 5분 만료, 재발급 및 처리 도중 철회',async()=>{
    const f=mock({before:()=>f.service.withdraw(person)});
    const a=f.params(),b=f.params();
    await f.service.finish(a);
    b.set('error','access_denied');
    await f.service.finish(b);
    const c=f.params();
    f.advance(300000);
    await f.service.finish(c);
    assert.deepEqual(f.calls,[]);
    await f.service.finish(f.params());
    assert.deepEqual(f.list(),[]);
});

test('동의 후 현재 서버 관리자만 결과 조회, 본인 철회 가능',async()=>{
    const f=mock();
    const client=new EventEmitter();
    client.guilds={cache:new Map()};
    install(client,f.service,{[person.guild]:{}});
    const send=(name,admin=false)=>client.listeners(Events.InteractionCreate)[0]({
        guild:{id:person.guild},user:{id:person.user},isButton:()=>false,isChatInputCommand:()=>true,
        memberPermissions:{has:()=>admin},commandName:name,options:{getString:()=>person.target,getInteger:()=>1},
        reply:async o=>o
    });
    await f.service.finish(f.params());
    assert.doesNotMatch((await send('인증결과')).content,/333333333333333333/);
    const result=await send('인증결과',true);
    assert.equal(result.flags,MessageFlags.Ephemeral);
    assert.ok(result.content.includes(person.user));
    await send('인증철회');
    assert.deepEqual(f.list(),[]);
});
