const fs = require('node:fs');
const path = require('node:path');
const { Events, PermissionFlagsBits: P, ChannelType } = require('discord.js');
const guilds = require('./guildConfig.json');
const relay = require('./relayConfig.json');
const safeError = require('./safeError');
const file = path.join(__dirname, 'teto-settings.json');
const fields = {
    join: 'joinEnabled', leave: 'leaveEnabled', auto: 'autoReply', rover: 'roverEnabled',
    voice: 'voiceLog.enabled', ignore: 'voiceLog.ignoreBots',
    star: 'starboard.enabled', restricted: 'starboard.allowRestrictedSources',
    debug: 'starboard.debug', threshold: 'starboard.threshold',
    joinId: 'joinChannelId', leaveId: 'leaveChannelId',
    starId: 'starboard.channelId', voiceId: 'voiceLog.channelId'
};
const routes = { relay: 'enabled', sourceId: 'sourceChannelId', targetId: 'targetChannelId' };
const valid = id => typeof id === 'string' && /^\d{17,20}$/.test(id);
let saved = {};
function build(scope, changes) {
    const global = scope === 'relay';
    if (!global && (!valid(scope) || !guilds[scope])) throw Error();
    const cfg = structuredClone(global ? relay : guilds[scope]);
    const keys = global ? routes : fields;
    if (!changes || typeof changes !== 'object' || !Object.keys(changes).length) throw Error();
    for (const [key, value] of Object.entries(changes)) {
        if (!Object.hasOwn(keys, key)) throw Error();
        if (key.endsWith('Id') ? !valid(value) : key === 'threshold'
            ? !Number.isInteger(value) || value < 1 || value > 999 : typeof value !== 'boolean') throw Error();
        const [a,b] = keys[key].split('.');
        if (b) (cfg[a] ??= {})[b] = value;
        else cfg[a] = value;
    }
    if (global && cfg.enabled && (!valid(cfg.sourceChannelId) || !valid(cfg.targetChannelId)
        || cfg.sourceChannelId === cfg.targetChannelId || !cfg.allowedUserIds?.some(valid))) throw Error();
    return cfg;
}
function install(scope, cfg) {
    if (scope === 'relay') Object.assign(relay, cfg);
    else guilds[scope] = cfg;
}
async function validate(client, scope, cfg, patch) {
    const check = async (id, read = false) => {
        if (!valid(id)) throw Error();
        const c = await client.channels.fetch(id);
        if (!c?.guild || (scope !== 'relay' && c.guild.id !== scope)
            || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(c.type)) throw Error();
        const perms = [P.ViewChannel];
        if (!read) perms.push(P.SendMessages);
        if (scope !== 'relay') perms.push(P.EmbedLinks);
        if (!c.permissionsFor(c.guild.members.me)?.has(perms)) throw Error();
    };
    if (scope === 'relay') {
        if (cfg.enabled || patch.sourceId) await check(cfg.sourceChannelId, true);
        if (cfg.enabled || patch.targetId) await check(cfg.targetChannelId);
        return;
    }
    if (patch.joinId || patch.join) await check(cfg.joinChannelId);
    if (patch.leaveId || patch.leave) await check(cfg.leaveChannelId);
    if (patch.starId || patch.star) {
        if (cfg.starboard.enabled && !(cfg.starboard.emojis?.length || cfg.starboard.emoji)) throw Error();
        await check(cfg.starboard.channelId);
    }
    if (patch.voiceId || patch.voice) await check(cfg.voiceLog.channelId);
}
function setup(client) {
    let broken = false;
    if (fs.existsSync(file)) {
        try {
            const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
            const entries = Object.entries(raw).map(([scope,p]) => [scope,build(scope,p)]);
            for (const [scope,cfg] of entries) install(scope,cfg);
            saved = raw;
        } catch {
            broken = true;
            console.error('[설정] teto-settings.json 오류로 기본 설정 사용 및 저장 잠금');
        }
    }
    let queue = Promise.resolve();
    client.on(Events.MessageCreate, m => {
        if (!m.guild || m.author.bot || m.webhookId || !m.content?.startsWith('!테토설정 ')) return;
        const reply = content => m.reply({content,allowedMentions:{parse:[],repliedUser:false}});
        queue = queue.then(async () => {
            const [,scope,json] = /^!테토설정 (relay|\d{17,20}) (.+)$/.exec(m.content.trim()) || [];
            if (!scope) return;
            if (scope === 'relay') {
                if (!m.member?.permissions.has(P.Administrator)) return;
                const owner = (await client.application.fetch()).owner;
                if ((owner?.ownerId ?? owner?.id) !== m.author.id) return reply('중계 설정은 봇 소유자만 변경할 수 있어요.');
            } else if (scope !== m.guild.id || !m.member?.permissions.has(P.Administrator)) {
                return reply('대상 서버의 관리자만 해당 서버에서 변경할 수 있어요.');
            }
            if (broken) return reply('저장 파일을 확인해 주세요. 변경하지 않았어요.');
            try {
                const patch = JSON.parse(json);
                const cfg = build(scope,patch);
                await validate(client,scope,cfg,patch);
                const next = {...saved,[scope]:{...saved[scope],...patch}};
                await fs.promises.writeFile(file+'.tmp',JSON.stringify(next),{mode:0o600});
                await fs.promises.rename(file+'.tmp',file);
                saved = next;
                install(scope,cfg);
            } catch (error) {
                console.warn('[설정] 변경 거부',safeError(error));
                return reply('변경 실패. 설정값, 채널 종류와 봇 권한, 저장 경로를 확인하세요.');
            }
            client.emit('tetoSettingsUpdated', scope);
            return reply('테토봇 설정을 저장하고 적용했어요.');
        }).catch(error=>console.error('[설정] 처리 오류',safeError(error)));
    });
}
module.exports = { setup, build, validate, snapshot: () => saved };
