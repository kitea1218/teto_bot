const fs = require('node:fs');
const path = require('node:path');
const { PermissionFlagsBits: P, ChannelType } = require('discord.js');
const guilds = require('./guildConfig.json');
const relay = require('./relayConfig.json');
const file = path.join(__dirname, 'teto-settings.json');
const fields = {
    join: 'joinEnabled', leave: 'leaveEnabled', auto: 'autoReply', rover: 'roverEnabled',
    voice: 'voiceLog.enabled', ignore: 'voiceLog.ignoreBots',
    star: 'starboard.enabled', restricted: 'starboard.allowRestrictedSources',
    threshold: 'starboard.threshold',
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
        // 이전 버전에서 저장된 반응 로그 옵션은 무시한다.
        if (!global && key === 'debug') continue;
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
function setup() {
    if (!fs.existsSync(file)) return;
    try {
        const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
        const entries = Object.entries(raw).map(([scope,p]) => [scope,build(scope,p)]);
        for (const [scope,cfg] of entries) {
            install(scope,cfg);
            delete raw[scope].debug;
            if (!Object.keys(raw[scope]).length) delete raw[scope];
        }
        saved = raw;
    } catch {
        console.error('[설정] teto-settings.json 오류로 기본 설정 사용');
    }
}
module.exports = { setup, build, validate, snapshot: () => saved };
