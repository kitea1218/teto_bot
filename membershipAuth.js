const http = require('node:http');
const { randomBytes, createHash } = require('node:crypto');
const { Events, SlashCommandBuilder, PermissionFlagsBits: P, MessageFlags } = require('discord.js');
const safeError = require('./safeError');

const api = 'https://discord.com/api/v10';
const lifetime = 24 * 60 * 60 * 1000;
const linkLifetime = 5 * 60 * 1000;
const random = () => randomBytes(32).toString('base64url');
const validId = id => /^\d{17,20}$/.test(id);
function command(name,description,admin=true) {
    const cmd=new SlashCommandBuilder().setName(name).setDescription(description)
        .addStringOption(o=>o.setName('서버id').setDescription('확인할 외부 서버 ID').setRequired(true)
            .setMinLength(17).setMaxLength(20));
    if (admin) cmd.setDefaultMemberPermissions(P.Administrator);
    return cmd;
}
const commands = [
    command('가입인증','현재 채널에 지정 서버 가입 여부 확인용 동의 버튼 게시'),
    command('인증결과','최근 24시간 동안 동의한 회원의 확인 결과를 관리자 본인만 조회')
        .addIntegerOption(o=>o.setName('페이지').setDescription('20명씩 표시').setMinValue(1)),
    command('인증철회','내가 동의한 지정 서버의 인증 결과와 대기 요청 삭제',false)
].map(c=>c.toJSON());

function createService({appId,secret,redirect,request=fetch,now=Date.now}) {
    const pending = new Map(), results = new Map();
    const key = p => [p.guild,p.target,p.user].join(':');
    function clean() {
        const time = now();
        for (const [id,p] of pending) if (time>=p.until) pending.delete(id);
        for (const [id,p] of results) if (time>=p.until) results.delete(id);
    }
    function cancel(person) {
        for (const [id,p] of pending) if (key(p)===key(person)) pending.delete(id);
    }
    function start(person) {
        clean();
        cancel(person);
        if (pending.size>=2000) return null;
        const state = random(), verifier = random();
        pending.set(state,{...person,verifier,until:now()+linkLifetime});
        const query = new URLSearchParams({
            client_id:appId, redirect_uri:redirect, response_type:'code', prompt:'consent',
            scope:'identify guilds.members.read', state, code_challenge_method:'S256',
            code_challenge:createHash('sha256').update(verifier).digest('base64url')
        });
        return 'https://discord.com/oauth2/authorize?'+query;
    }
    function withdraw(person) {
        cancel(person);
        results.delete(key(person));
    }
    function list(guild,target) {
        clean();
        return [...results.values()].filter(r=>r.guild===guild && r.target===target);
    }
    const call = (route,options) => request(api+route,{...options,redirect:'error',signal:AbortSignal.timeout(8000)});
    const form = (route,data) => call(route,{method:'POST',body:new URLSearchParams({
        client_id:appId,client_secret:secret,...data
    })});
    async function finish(params) {
        const state=params.get('state'), p=pending.get(state);
        if (!p || p.busy || now()>=p.until) return [400,'이미 사용했거나 만료된 링크야. 디스코드에서 다시 시작해 줘.'];
        p.busy=true;
        let token;
        try {
            if (params.has('error')) return [400,'동의가 취소됐어. 새 결과를 저장하지 않았어.'];
            if (!params.get('code') || (params.has('iss') && params.get('iss')!=='https://discord.com'))
                return [400,'잘못된 인증 요청이야.'];
            const exchange=await form('/oauth2/token',{grant_type:'authorization_code',code:params.get('code'),
                redirect_uri:redirect,code_verifier:p.verifier});
            if (!exchange.ok) throw new Error();
            token=(await exchange.json()).access_token;
            if (!token) throw new Error();
            const headers={Authorization:'Bearer '+token};
            const self=await call('/users/@me',{headers});
            if (!self.ok || (await self.json()).id!==p.user)
                return [403,'인증 버튼을 누른 디스코드 계정으로 다시 시도해 줘.'];
            if (pending.get(state)!==p || now()>=p.until) return [400,'인증 요청이 만료되거나 철회됐어.'];
            const member=await call('/users/@me/guilds/'+p.target+'/member',{headers});
            const body=await member.json();
            let status;
            if (member.ok && body.user?.id===p.user) status='가입';
            else if (member.status===404 && body.code===10007) status='미가입';
            else throw new Error();
            if (pending.get(state)!==p || now()>=p.until) return [400,'인증 요청이 만료되거나 철회됐어.'];
            const at=now();
            results.set(key(p),{guild:p.guild,target:p.target,user:p.user,status,at,until:at+lifetime});
            return [200,'확인 완료. 디스코드로 돌아가도 돼. 인증 안내에서 동의를 철회할 수 있어.'];
        } catch {
            return [502,'가입 여부를 확인할 수 없어. 새 결과를 저장하지 않았어.'];
        } finally {
            pending.delete(state);
            if (token) {
                try {
                    const revoked=await form('/oauth2/token/revoke',{token,token_type_hint:'access_token'});
                    if (!revoked.ok) throw new Error();
                } catch { console.warn('[가입인증] 토큰 폐기 요청 실패'); }
            }
        }
    }
    return {start,finish,withdraw,list,clean};
}

function callback(service) {
    return async (req,res)=>{
        res.setHeader('Content-Type','text/plain; charset=utf-8');
        res.setHeader('Cache-Control','no-store');
        res.setHeader('Referrer-Policy','no-referrer');
        res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'");
        res.setHeader('X-Content-Type-Options','nosniff');
        try {
            const url = new URL(req.url,'http://localhost');
            if (req.method!=='GET' || url.pathname!=='/oauth/discord/callback') {
                res.writeHead(404).end('Not Found');
                return;
            }
            const [status,message]=await service.finish(url.searchParams);
            res.writeHead(status).end(message);
        } catch { res.writeHead(400).end('잘못된 요청'); }
    };
}

function setup(client,env=process.env) {
    const secret=env.DISCORD_CLIENT_SECRET, redirect=env.DISCORD_REDIRECT_URI;
    const port=Number(env.TETO_OAUTH_PORT||8787);
    if (!secret && !redirect) return;
    if (!secret || !URL.canParse(redirect) || new URL(redirect).protocol!=='https:' ||
        redirect!==new URL(redirect).origin+'/oauth/discord/callback' ||
        !Number.isInteger(port) || port<1 || port>65535) {
        console.warn('[가입인증] HTTPS 콜백 주소, 포트 또는 비밀키 설정 필요');
        return;
    }
    const configured=require('./guildConfig.json');
    client.once(Events.ClientReady,()=>{
        const service=createService({appId:client.user.id,secret,redirect});
        const server=http.createServer(callback(service));
        server.on('error',e=>console.error('[가입인증] 수신 실패',safeError(e)));
        server.listen(port,env.TETO_OAUTH_HOST||'127.0.0.1',()=>{
            setInterval(service.clean,60000).unref();
            install(client,service,configured);
            console.log('[가입인증] 콜백 준비 완료');
        });
    });
}

function install(client,service,configured) {
    async function register(g) {
        if (!configured[g.id]) return;
        try {
            const existing=await g.commands.fetch();
            for (const spec of commands) {
                const old=existing.find(c=>c.type===1 && c.name===spec.name);
                if (!old) await g.commands.create(spec);
                else if (!old.equals(spec)) await g.commands.edit(old.id,spec);
            }
        } catch(e) { console.warn('[가입인증] 명령어 등록 실패',safeError(e)); }
    }
    for (const g of client.guilds.cache.values()) void register(g);
    client.on(Events.GuildCreate,register);
    client.on(Events.InteractionCreate,async i=>{
        if (!i.guild || !configured[i.guild.id]) return;
        const button=i.isButton() && /^teto:auth:(start|remove):\d{17,20}$/.test(i.customId);
        if (!button && !(i.isChatInputCommand() && commands.some(c=>c.name===i.commandName))) return;
        const privateReply=(content,extra={})=>i.reply({content,flags:MessageFlags.Ephemeral,
            allowedMentions:{parse:[]},...extra});
        try {
            const guild=i.guild.id;
            const target=button?i.customId.split(':')[3]:i.options.getString('서버id').trim();
            if (!validId(target) || target===guild) return await privateReply('다른 서버의 숫자 ID를 입력해 줘.');
            const person={guild,target,user:i.user.id};
            const notice=`확인 대상 서버 ID **${target}**\n동의하면 이 서버 관리자에게 내 사용자 ID와 해당 서버 가입 여부, 확인 시각이 최대 24시간 표시돼. 전체 서버 목록은 조회하지 않아. 자동 차단은 없으며 언제든 철회할 수 있어.`;
            if (i.commandName==='인증철회' || (button && i.customId.startsWith('teto:auth:remove:'))) {
                service.withdraw(person);
                return await privateReply('이 대상의 저장 결과와 진행 중인 요청을 삭제했어. 이미 표시된 결과는 회수되지 않아.');
            }
            if (button) {
                const url=service.start(person);
                if (!url) return await privateReply('요청이 많아. 잠시 후 다시 시도해 줘.');
                return await privateReply(notice+'\n본인 계정으로 5분 안에 인증해 줘. 링크를 공유하지 마.',{
                    components:[{type:1,components:[{type:2,style:5,label:'동의하고 Discord 인증',url}]}]
                });
            }
            if (!i.memberPermissions?.has(P.Administrator)) return await privateReply('서버 관리자만 사용할 수 있어.');
            if (i.commandName==='가입인증') {
                return await i.reply({content:'**테토봇 · 외부 서버 가입 확인**\n'+notice,allowedMentions:{parse:[]},
                    components:[{type:1,components:[
                        {type:2,style:1,label:'인증 안내 보기',custom_id:'teto:auth:start:'+target},
                        {type:2,style:2,label:'동의 철회',custom_id:'teto:auth:remove:'+target}
                    ]}]});
            }
            const rows=service.list(guild,target);
            if (!rows.length) return await privateReply('최근 24시간 내 확인된 결과가 없어. 미인증은 미가입을 의미하지 않아.');
            const page=i.options.getInteger('페이지') || 1;
            const pages=Math.ceil(rows.length/20);
            if (page>pages) return await privateReply('마지막 페이지는 '+pages+'페이지야.');
            const title=`서버 ${target} · 인증 시점 기준 ${rows.length}명 · 미인증 제외 · ${page}/${pages}쪽`;
            return await privateReply(title+'\n'+rows.slice((page-1)*20,page*20).map(r=>
                `<@${r.user}> · ${r.status} · <t:${Math.floor(r.at/1000)}:f>`).join('\n'));
        } catch(e) { console.warn('[가입인증] 요청 처리 실패',safeError(e)); }
    });
}
module.exports={setup,createService,callback,install};
