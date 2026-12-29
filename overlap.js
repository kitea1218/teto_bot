const { Events, SlashCommandBuilder, PermissionFlagsBits: P, MessageFlags, escapeMarkdown } = require('discord.js');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const safeError = require('./safeError');

const command = (name, description) => new SlashCommandBuilder()
    .setName(name).setDescription(description).setDefaultMemberPermissions(P.Administrator);
const server = o => o.setName('서버id').setDescription('비교할 다른 서버 ID').setRequired(true).setMinLength(17).setMaxLength(20);
const commands = [
    command('중복조회','두 서버에 모두 가입한 차단 후보를 나만 보이게 조회').addStringOption(server),
    command('일괄밴','명단을 확인하고 현재 서버에서만 일괄 차단').addStringOption(server)
        .addStringOption(o=>o.setName('사유').setDescription('감사 로그에 남길 차단 사유').setRequired(true).setMaxLength(100)),
    command('밴제외','일괄 차단 제외 목록 조회 또는 사용자·역할 등록과 해제')
        .addUserOption(o=>o.setName('사용자').setDescription('제외할 사용자'))
        .addRoleOption(o=>o.setName('역할').setDescription('제외할 역할'))
        .addBooleanOption(o=>o.setName('해제').setDescription('제외 목록에서 제거')),
    command('일괄해제','작업번호로 해당 작업의 차단만 해제')
        .addStringOption(o=>o.setName('작업번호').setDescription('일괄밴 결과의 작업번호').setRequired(true))
].map(c=>c.toJSON());
const prefix = 'teto:overlap:';
const ttl = 5 * 60 * 1000;
class Notice extends Error {}
const check = (ok, message) => { if (!ok) throw new Notice(message); };
const label = g => escapeMarkdown(g.name) + ' (' + g.id + ')';

async function admin(g, id) {
    const member = await g.members.fetch({ user:id, force:true }).catch(()=>null);
    check(member?.permissions.has(P.Administrator), '해당 서버의 관리자 권한을 확인할 수 없어.');
    return member;
}

async function candidates(g, other, actor, state, allowed) {
    check(other && other.id !== g.id, '테토봇이 참가한 다른 서버의 ID를 입력해 줘.');
    await other.roles.fetch();
    await admin(other, actor);
    const ids = new Set();
    async function each(guild, visit) {
        let after = '0';
        for (;;) {
            const page = await guild.members.list({ after, limit:1000, cache:false });
            for (const m of page.values()) visit(m);
            if (page.size < 1000) break;
            check(page.lastKey() !== after, '멤버 목록 조회가 중단됐어.');
            after = page.lastKey();
        }
    }
    await each(other, m => { if (!m.user.bot && (!allowed || allowed.has(m.id))) ids.add(m.id); });
    const caller = await admin(g, actor);
    const me = await g.members.fetchMe({force:true});
    check(me.permissions.has([P.BanMembers,P.ManageGuild]), '테토봇에 멤버 차단과 서버 관리 권한이 필요해.');
    const rows = [];
    await each(g, m => {
        if (!ids.has(m.id) || m.user.bot || m.id === actor || m.id === g.ownerId ||
            m.permissions.has(P.Administrator) || !m.bannable ||
            (actor !== g.ownerId && caller.roles.highest.comparePositionTo(m.roles.highest) <= 0) ||
            state.users.includes(m.id) || state.roles.some(id=>m.roles.cache.has(id))) return;
        rows.push({id:m.id, name:m.user.username});
    });
    return rows;
}

function setup(client, directory = path.join(__dirname,'teto-moderation')) {
    const pending = new Map(), busy = new Set();
    const configured = require('./guildConfig.json');
    async function register(g) {
        if (!configured[g.id]) return;
        try {
            const existing = await g.commands.fetch();
            for (const spec of commands) {
                const old = existing.find(c=>c.name===spec.name && c.type===1);
                if (!old) await g.commands.create(spec);
                else if (!old.equals(spec)) await g.commands.edit(old.id,spec);
            }
        } catch (err) { console.error('[일괄밴] 명령어 등록 실패',g.id,safeError(err)); }
    }
    client.once(Events.ClientReady,()=>{ for (const g of client.guilds.cache.values()) void register(g); });
    client.on(Events.GuildCreate,register);

    async function handle(i, button) {
        const g = i.guild, actor = i.user.id;
        const file = path.join(directory,g.id+'.json');
        const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,'utf8')) : {users:[],roles:[],jobs:{}};
        function save() {
            fs.mkdirSync(directory,{recursive:true,mode:0o700});
            fs.writeFileSync(file+'.tmp', JSON.stringify(state),{mode:0o600});
            fs.renameSync(file+'.tmp',file);
        }
        const reply = (content, extra={}) => i.editReply({content,allowedMentions:{parse:[]},...extra});
        await g.roles.fetch();
        await admin(g, actor);
        if (button) {
            const [action,token] = i.customId.slice(prefix.length).split(':');
            const plan = pending.get(token);
            check(plan && plan.guild===g.id && plan.actor===actor && plan.until>Date.now(), '만료되었거나 이미 처리된 요청이야. 다시 조회해 줘.');
            pending.delete(token);
            if (action==='cancel') return reply('취소했어. 변경 사항이 없어.');
            check(action==='confirm','잘못된 요청이야.');
            if (plan.undo) {
                const job = state.jobs[plan.undo];
                check(job && !job.closed,'이미 처리한 작업이야.');
                const me = await g.members.fetchMe({force:true});
                check(me.permissions.has(P.BanMembers),'멤버 차단 권한이 필요해.');
                let removed=0, skipped=0, failed=0;
                for (const id of plan.ids) {
                    try {
                        const ban = await g.bans.fetch({user:id,force:true});
                        if (ban.reason !== job.reason) { skipped++; continue; }
                        await g.bans.remove(id,'일괄해제 '+plan.undo+' / '+actor);
                        removed++;
                    } catch (e) { if (e.code===10026) skipped++; else failed++; }
                }
                job.closed = !failed;
                job.lastUndo = { actor, at:Date.now(), removed, skipped, failed };
                save();
                return reply(`작업 ${plan.undo} · 차단 해제 ${removed}명 / 건너뜀 ${skipped}명 / 실패 ${failed}명. 자동 재가입은 되지 않아.`);
            }
            const other = client.guilds.cache.get(plan.other);
            const rows = await candidates(g,other,actor,state,new Set(plan.ids));
            check(rows.length===plan.ids.length && plan.until>Date.now(),'대상이나 권한이 달라졌거나 시간이 지났어. 차단하지 않았으니 다시 조회해 줘.');
            await Promise.all([admin(other,actor), admin(g,actor)]);
            const reason = '테토봇 '+token+' / '+actor+' / '+plan.reason;
            // 요청 도중 중단되더라도 같은 감사 사유의 차단만 복구할 수 있게 먼저 기록한다.
            const job = state.jobs[token] = { at:Date.now(), actor, reason, ids:plan.ids, status:'pending' };
            save();
            try {
                const result = await g.members.bulkBan(plan.ids,{deleteMessageSeconds:0,reason});
                job.ids = plan.ids.filter(id=>result.bannedUsers.includes(id));
                job.failed = plan.ids.filter(id=>!job.ids.includes(id));
                job.status = 'done';
                save();
            } catch (error) {
                console.warn('[일괄밴] 결과 확인 실패',safeError(error));
                return reply('처리 결과를 확정하지 못했어. 감사 로그 확인 후 필요하면 /일괄해제를 사용해 줘. 작업번호 '+token);
            }
            return reply(`현재 서버에서 차단 ${job.ids.length}명 / 실패 또는 기존 차단 ${plan.ids.length-job.ids.length}명\n작업번호 \`${token}\` · 기존 메시지는 보존했어.`,
                job.failed.length ? {files:[{attachment:Buffer.from(job.failed.join('\n')),name:'failed.txt'}]} : {});
        }

        const o = i.options;
        if (i.commandName==='밴제외') {
            const user=o.getUser('사용자'), role=o.getRole('역할');
            check(!(user && role),'사용자와 역할 중 하나만 선택해 줘.');
            if (!user && !role) {
                const list = [...state.users.map(id=>'사용자 '+id), ...state.roles.map(id=>'역할 '+id)];
                return reply('제외 목록 '+list.length+'건',list.length ? {files:[{attachment:Buffer.from(list.join('\n')),name:'excluded.txt'}]} : {});
            }
            const key=user?'users':'roles', id=(user||role).id, remove=o.getBoolean('해제');
            state[key]=state[key].filter(x=>x!==id);
            if (!remove) state[key].push(id);
            save();
            return reply(id+(remove?' 제외 해제 완료':' 일괄밴 제외 등록 완료'));
        }
        const token = randomBytes(8).toString('hex');
        const plan = { guild:g.id, actor };
        let content, list;
        if (i.commandName==='일괄해제') {
            plan.undo=o.getString('작업번호').trim();
            const job = state.jobs[plan.undo];
            check(/^[0-9a-f]{16}$/.test(plan.undo) && job?.ids?.length && !job.closed,'해제 가능한 작업번호가 없어.');
            plan.ids=job.ids;
            list=plan.ids.join('\n');
            content=`${label(g)} · 작업 ${plan.undo}\n최대 ${plan.ids.length}명 중 차단 사유가 동일한 계정만 해제해. 서버 재가입은 별도야.`;
        } else {
            plan.other=o.getString('서버id').trim();
            const other=client.guilds.cache.get(plan.other);
            const rows=await candidates(g,other,actor,state);
            const onlyList=i.commandName==='중복조회';
            const selected=onlyList?rows:rows.slice(0,200);
            content=`현재 서버 **${label(g)}**\n비교 서버 ${label(other)}\n보호 대상 제외 후 중복 가입자 ${rows.length}명`;
            list=selected.map(m=>m.id+'  '+m.name).join('\n');
            if (!rows.length) return reply(content);
            if (onlyList) return reply(content,{files:[{attachment:Buffer.from(list),name:'members.txt'}]});
            plan.reason=o.getString('사유').trim();
            check(plan.reason,'차단 사유를 입력해 줘.');
            plan.ids=selected.map(m=>m.id);
            content+=`\n**현재 서버에서만 첨부 명단 ${selected.length}명 차단** · 메시지 보존\n사유: ${escapeMarkdown(plan.reason)}`;
            if (rows.length>200) content+='\n남은 대상은 다시 조회해야 해.';
        }
        plan.until=Date.now()+ttl;
        pending.set(token,plan);
        setTimeout(()=>pending.delete(token),ttl).unref();
        return reply(content+'\n첨부 명단을 확인해 줘. 5분 후 만료돼.',{
            files:[{attachment:Buffer.from(list),name:'members.txt'}],
            components:[{type:1,components:[
                {type:2,style:4,label:plan.undo?'차단 해제 확정':plan.ids.length+'명 차단 확정',custom_id:prefix+'confirm:'+token},
                {type:2,style:2,label:'취소',custom_id:prefix+'cancel:'+token}
            ]}]
        });
    }
    client.on(Events.InteractionCreate,async i=>{
        const button=i.isButton() && i.customId.startsWith(prefix);
        if (!i.guild || (!button && !(i.isChatInputCommand() && commands.some(c=>c.name===i.commandName)))) return;
        let locked=false;
        try {
            await i.deferReply({flags:MessageFlags.Ephemeral});
            check(!busy.has(i.guild.id),'이 서버에서 다른 관리 작업이 진행 중이야.');
            busy.add(i.guild.id);
            locked=true;
            await handle(i,button);
        } catch (e) {
            if (!(e instanceof Notice)) console.warn('[일괄밴] 처리 오류',safeError(e));
            if (i.deferred) await i.editReply({content:e instanceof Notice?e.message:'처리 오류가 발생했어. 권한과 감사 로그를 확인해 줘.'}).catch(()=>{});
        } finally { if (locked) busy.delete(i.guild.id); }
    });
}
module.exports = { setup };
