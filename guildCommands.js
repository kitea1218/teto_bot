const { Events } = require('discord.js');
const safeError = require('./safeError');

// 다른 기능이 등록한 명령어는 그대로 유지한다.
module.exports = function register(client, specs, configured = require('./guildConfig.json')) {
    async function sync(guild) {
        if (!configured[guild.id]) return;
        try {
            const existing = await guild.commands.fetch();
            // 이전 버전의 서버별 인증 명령어는 코드 삭제 후에도 Discord에 남아 있다.
            for (const old of existing.values()) {
                if (old.type===1 && ['가입인증','인증결과','인증철회'].includes(old.name)) {
                    await guild.commands.delete(old.id).catch(e=>console.warn('[이전 명령어 정리]',safeError(e)));
                }
            }
            for (const spec of specs) {
                const old = existing.find(c => c.type === 1 && c.name === spec.name);
                if (!old) await guild.commands.create(spec);
                else if (!old.equals(spec)) await guild.commands.edit(old.id, spec);
            }
        } catch (error) {
            console.warn('[명령어 등록 실패]', guild.id, specs.map(c=>c.name), safeError(error));
        }
    }
    client.once(Events.ClientReady, () => {
        for (const guild of client.guilds.cache.values()) void sync(guild);
    });
    client.on(Events.GuildCreate, sync);
};
