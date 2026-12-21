const eventFiles=require('./eventFiles');
const fs=require('node:fs');
const path=require('node:path');
const {Events,PermissionFlagsBits:P,MessageFlags,ChannelType}=require('discord.js');
const M=require('./dashboard/eventModel');
const safeError=require('./safeError');
const file=path.join(__dirname,'teto-events.json');
const noPing={parse:[],repliedUser:false};
function payload(e,initial=false){
    const {c}=e,closed=M.phase(e)==='closed';
    const cut=(v,n)=>v.length>n?v.slice(0,n-1)+'…':v;
    const embed={title:cut(M.fill(e,c.title),256),color:parseInt(c.color.slice(1),16),fields:[]};
    if(c.body)embed.description=cut(M.fill(e,c.body),4096);
    if(c.footer)embed.footer={text:cut(M.fill(e,c.footer),2048)};
    if(c.thumb)embed.thumbnail={url:c.thumb};
    if(c.image)embed.image={url:c.image};
    for(const [key,value] of Object.entries(e.media||{})){
        embed[key==='thumb'?'thumbnail':'image']={url:value.startsWith('https://')?value:'attachment://'+value};
    }
    let left=6000-embed.title.length-(embed.description?.length||0)-(embed.footer?.text.length||0);
    const fields=[...c.fields,...c.squads];
    const names=fields.map((f,j)=>cut(M.fill(e,f.title,j-c.fields.length),256));
    left-=names.reduce((sum,n)=>sum+n.length,0);
    if(left<fields.length)throw Error('임베드 글자 수 초과');
    fields.forEach((f,j)=>{
        const i=j-c.fields.length;
        const name=names[j];
        const available=Math.min(1024,left-(fields.length-j-1));
        if(available<1||!name.trim())throw Error('임베드 글자 수 초과');
        const value=cut(M.fill(e,f.body,i)||'—',available);
        left-=value.length;
        embed.fields.push({name,value,inline:false});
    });
    const button=(key,label,style,disabled=false)=>({type:2,custom_id:'teto:event:'+key,label:cut(label,80),style,disabled});
    const buttons=c.squads.map((s,i)=>button(i,M.fill(e,s.label,i),s.style,
        closed||(!c.wait&&e.groups[i].members.length>=s.limit)));
    buttons.push(button('cancel',c.cancel,c.cancelStyle,closed),button('mine',c.mine,c.mineStyle));
    const components=[];
    while(buttons.length)components.push({type:1,components:buttons.splice(0,5)});
    return {...(e.retained?.length?{attachments:e.retained.map(a=>({...a}))}:{}),content:cut((c.ping?'<@&'+c.ping+'> ':'')+M.fill(e,c.content),2000)||null,
        embeds:[embed],components,allowedMentions:initial&&c.ping?{parse:[],roles:[c.ping]}:noPing};
}
async function promote(e,i,guild){
    const group=e.groups[i],role=e.c.squads[i].role;
    while(group.queue.length){
        const id=group.queue[0];
        let member;
        try{member=await guild.members.fetch({user:id,force:true})}
        catch(err){if(err.code!==10007)throw err}
        group.queue.shift();
        if(!member||(role&&!member.roles.cache.has(role)))continue;
        group.members.push(id);
        return member;
    }
}
function setup(client){
    let state={},queue=Promise.resolve();
    try{
        if(fs.existsSync(file))state=JSON.parse(fs.readFileSync(file,'utf8'));
        for(const [id,e] of Object.entries(state)){
            if(!M.id(id)||!Array.isArray(e.groups))throw Error();
            M.validate(e.c);
        }
    }catch{console.error('[이벤트] 저장 파일 오류로 기능 중지');return}
    const log=err=>console.error('[이벤트]',safeError(err));
    const run=fn=>{queue=queue.then(fn).catch(log)};
    async function save(id,e){
        const next={...state,[id]:e};
        await fs.promises.writeFile(file+'.tmp',JSON.stringify(next),{mode:0o600});
        await fs.promises.rename(file+'.tmp',file);
        state=next;
    }
    const dirty=new Set(),phases=new Map();
    async function refresh(id,e){
        try{
            const channel=await client.channels.fetch(e.c.channel);
            await channel.messages.edit(id,payload(e));
            phases.set(id,M.phase(e));dirty.delete(id);
        }catch(err){log(err);dirty.add(id)}
    }
    client.once(Events.ClientReady,()=>{
        const check=()=>{for(const [id,e] of Object.entries(state)){
            if(dirty.has(id)||phases.get(id)!==M.phase(e))run(()=>refresh(id,state[id]));
        }};
        check();setInterval(check,30000).unref();
    });
    client.on(Events.MessageCreate,m=>{
        if(!m.guild||m.author.bot||m.webhookId||!m.content?.startsWith('!테토이벤트')||
            !m.member?.permissions.has(P.Administrator))return;
        const reply=content=>m.reply({content,allowedMentions:noPing});
        run(async()=>{
            const [,action,id]=m.content.trim().split(/\s+/);
            if(action){
                const e=structuredClone(state[id]);
                if(!M.id(id)||!e||e.c.guild!==m.guild.id)return reply('공지 메시지 ID를 확인하세요.');
                if(action==='명단'){
                    const rows=e.groups.map((g,i)=>e.c.squads[i].name+'\n신청 '+g.members.join(', ')+'\n대기 '+g.queue.join(', '));
                    return m.author.send({files:[{attachment:Buffer.from(rows.join('\n\n')),name:'roster.txt'}]})
                        .catch(()=>reply('DM 수신을 허용하세요.'));
                }
                if(!['마감','재개'].includes(action))return reply('마감, 재개, 명단 중 하나를 입력하세요.');
                e.closed=action==='마감';
                if(!e.closed)e.c.end='';
                await save(id,e);await refresh(id,e);
                return reply('모집 상태를 저장했어요.');
            }
            try{
                const {c,files,names}=await eventFiles.parse(m.attachments);
                M.validate(c);
                if(c.guild!==m.guild.id)throw Error();
                const channel=await m.guild.channels.fetch(c.channel);
                if(channel.guildId!==m.guild.id||![ChannelType.GuildText,ChannelType.GuildAnnouncement].includes(channel.type))throw Error();
                if(c.ping&&!m.guild.roles.cache.get(c.ping)?.mentionable) return reply('멘션 가능한 역할을 선택하세요.');
                for(const s of c.squads)if(s.role&&!m.guild.roles.cache.has(s.role))return reply('필요 역할 ID를 확인하세요.');
                const e=M.init(c);
                e.media=names;
                const options=payload(e,true);
                if(files.length)options.files=files;
                const msg=await channel.send(options);
                eventFiles.retain(e,msg);
                try{await save(msg.id,e)}catch(err){await msg.delete().catch(log);throw err}
                phases.set(msg.id,M.phase(e));
                return reply('모집 공지를 게시했어요. '+msg.url+' · 메시지 ID '+msg.id);
            }catch(err){if(err instanceof eventFiles.FileError)return reply(err.message);log(err);return reply('게시 실패. 이벤트 JSON, 서버·채널, 권한, 문구 길이와 저장 경로를 확인하세요.')}
        });
    });
    client.on(Events.InteractionCreate,i=>{
        if(!i.isButton()||!i.customId.startsWith('teto:event:'))return;
        const id=i.message.id,action=i.customId.slice('teto:event:'.length);
        const ack=i.deferReply({flags:MessageFlags.Ephemeral}).then(()=>true,()=>false);
        // 클릭 순서대로 처리하며 디스코드 응답 지연이 순서를 바꾸지 않게 한다.
        run(async()=>{
            if(!await ack)return;
            const e=structuredClone(state[id]);
            const reply=content=>i.editReply({content,allowedMentions:noPing}).catch(log);
            if(!e||i.guildId!==e.c.guild||i.channelId!==e.c.channel)return reply('이벤트 정보를 찾을 수 없어요.');
            try{
                const result=M.act(e,action,i.user,r=>i.member.roles.cache.has(r));
                if(!result.changed)return reply(result.text);
                const member=result.promote!=null?await promote(e,result.promote,i.guild):null;
                payload(e);
                await save(id,e);
                await reply(result.text);
                if(member)member.send({content:M.fill(e,e.c.replies.promoted,result.promote,member.user).slice(0,2000),allowedMentions:noPing}).catch(log);
                dirty.add(id);
                schedule(id);
            }catch(err){log(err);await reply(M.fill(e,e.c.replies.error,-1,i.user).slice(0,2000))}
        });
    });
    const timers=new Set();
    function schedule(id){
        if(timers.has(id))return;
        timers.add(id);
        setTimeout(()=>{timers.delete(id);run(()=>refresh(id,state[id]))},700).unref();
    }
}
module.exports={setup,payload,promote};
