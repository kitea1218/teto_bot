const { EmbedBuilder, Events, ChannelType, escapeMarkdown } = require("discord.js");
const guildConfig = require("./guildConfig.json");

module.exports = function setupVoiceLog(client) {
    client.once(Events.ClientReady, () => {
        console.log("[VoiceLog] 음성방 로그 기능 활성화");
    });

    client.on(Events.VoiceStateUpdate, async (oldState, newState) => {
        const before = oldState.channelId;
        const after = newState.channelId;
        // 음소거, 화면 공유 등 채널 이동이 아닌 변경은 기록하지 않음
        if (before === after) return;

        const guild = newState.guild;
        const config = guildConfig[guild.id]?.voiceLog;
        if (!config?.enabled || !config.channelId) return;
        const timestamp = Date.now();

        try {
            const member = newState.member || oldState.member;
            const user = member?.user || await client.users.fetch(newState.id);
            if (user.bot && config.ignoreBots !== false) return;

            const channel = await guild.channels.fetch(config.channelId);
            if (!channel || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) {
                console.warn("[VoiceLog] 유효하지 않은 로그 채널:", config.channelId);
                return;
            }

            const name = escapeMarkdown(user.username);
            const who = `<@${user.id}> [${name}]`;
            let description;
            let color;

            if (!before && after) {
                color = 0x43B581;
                description = `${who} **joined voice channel** <#${after}>`;
            } else if (before && !after) {
                color = 0xF04747;
                description = `${who} **left voice channel** <#${before}>`;
            } else {
                color = 0xFAA61A;
                description = `${who} **moved voice channel** <#${before}> → <#${after}>`;
            }

            const embed = new EmbedBuilder()
                .setColor(color)
                .setAuthor({ name: user.username, iconURL: user.displayAvatarURL() })
                .setDescription(description)
                .setFooter({ text: `ID: ${user.id}` })
                .setTimestamp(timestamp);

            await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
        } catch (error) {
            console.error(`[VoiceLog] ${guild.id} 로그 전송 실패:`, error);
        }
    });
};
