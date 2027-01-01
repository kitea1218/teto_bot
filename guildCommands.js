const { Events, ApplicationCommandType } = require('discord.js');
const safeError = require('./safeError');

// 테토봇의 슬래시 명령어만 동기화한다. 다른 앱과 메시지 버튼은 건드리지 않는다.
module.exports = function register(client, specs, configured = require('./guildConfig.json')) {
    async function sync(manager, scope, desired) {
        try {
            const commands = await manager.fetch();
            const slash = commands.filter(c => c.type === ApplicationCommandType.ChatInput);
            for (const old of slash.values()) {
                if (!desired.some(spec => spec.name === old.name)) {
                    await manager.delete(old.id).catch(e => console.warn('[명령어 삭제 실패]',scope,old.name,safeError(e)));
                }
            }
            for (const spec of desired) {
                const old = slash.find(c => c.name === spec.name);
                if (!old) await manager.create(spec);
                else if (!old.equals(spec)) await manager.edit(old.id, spec);
            }
        } catch (error) {
            console.warn('[명령어 동기화 실패]',scope,safeError(error));
        }
    }
    const guildSync = guild => sync(guild.commands,guild.id,configured[guild.id] ? specs : []);
    client.once(Events.ClientReady, async () => {
        // 이벤트는 서버별로만 등록하므로 중복되는 전역 명령어도 정리한다.
        await sync(client.application.commands,'global',[]);
        for (const guild of client.guilds.cache.values()) await guildSync(guild);
    });
    client.on(Events.GuildCreate, guildSync);
};
