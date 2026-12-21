const fs = require('node:fs/promises');
const path = require('node:path');
const { Events } = require('discord.js');
const safeError = require('./safeError');
const guilds = require('./guildConfig.json');
const relay = require('./relayConfig.json');

// 운영 서버 내부에만 저장하며 메시지, 사용자 목록, 인증 정보는 포함하지 않는다.
async function collect(client, settings = guilds, route = relay) {
    const profile = {
        format: 'teto-profile-v1',
        updated: new Date().toISOString(),
        avatar: client.user.displayAvatarURL({ size: 128, forceStatic: false }),
        servers: {}, channels: {}, roles: {}, overrides: require('./dashboardSettings').snapshot()
    };
    const ids = new Set([route.sourceChannelId, route.targetChannelId]);
    for (const [id, cfg] of Object.entries(settings)) {
        const guild = client.guilds.cache.get(id);
        if (guild) {
            profile.servers[id] = guild.name;
            const role = guild.roles.cache.get(cfg.verifiedRoleId);
            if (role) profile.roles[role.id] = role.name;
        }
        for (const channel of [cfg.joinChannelId, cfg.leaveChannelId,
            cfg.starboard?.channelId, cfg.voiceLog?.channelId]) ids.add(channel);
    }
    for (const id of ids) {
        if (!id) continue;
        const channel = client.channels.cache.get(id) ||
            await client.channels.fetch(id).catch(() => null);
        if (channel?.guild && channel.name) {
            profile.servers[channel.guild.id] = channel.guild.name;
            profile.channels[id] = { name: channel.name, guild: channel.guild.id };
        }
    }
    for (const c of client.channels.cache.values()) {
        if (c.guild && profile.servers[c.guild.id] && [0,5].includes(c.type) && c.viewable) {
            profile.channels[c.id] = { name: c.name, guild: c.guild.id };
        }
    }
    return profile;
}

function setup(client) {
    const file = path.join(__dirname, 'teto-profile.json');
    let timer, running = false, again = false;
    async function save() {
        if (running) { again = true; return; }
        running = true;
        try {
            const profile = await collect(client);
            await fs.writeFile(file + '.tmp', JSON.stringify(profile), { mode: 0o600 });
            await fs.rename(file + '.tmp', file);
            console.log('[대시보드] teto-profile.json 저장 완료');
        } catch (error) {
            console.warn('[대시보드] 프로필 저장 실패', safeError(error));
        } finally {
            running = false;
            if (again) { again = false; schedule(); }
        }
    }
    function schedule() {
        clearTimeout(timer);
        timer = setTimeout(save, 2000);
        timer.unref();
    }
    client.once(Events.ClientReady, () => {
        save();
        client.on('tetoSettingsUpdated', schedule);
        client.on(Events.ChannelCreate, schedule);
        for (const event of [Events.GuildUpdate, Events.ChannelUpdate, Events.ThreadUpdate,
            Events.GuildRoleUpdate, Events.ChannelDelete, Events.GuildDelete, Events.GuildCreate]) {
            client.on(event, schedule);
        }
        client.on(Events.UserUpdate, (_, user) => {
            if (user.id === client.user.id) schedule();
        });
    });
}
module.exports = { setup, collect };
