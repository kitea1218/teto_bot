const safeError = require("./safeError");
const { Events, PermissionFlagsBits } = require("discord.js");
const config = require("./relayConfig.json");

const isId = value => typeof value === "string" && /^\d{17,20}$/.test(value);

module.exports = function setupChatRelay(client) {
    const users = new Set(Array.isArray(config.allowedUserIds)
        ? config.allowedUserIds.filter(isId)
        : []);
    const active = () => config.enabled === true
        && isId(config.sourceChannelId)
        && isId(config.targetChannelId)
        && config.sourceChannelId !== config.targetChannelId
        && users.size > 0;
    const isSource = channelId => active() && channelId === config.sourceChannelId;

    if (!active()) {
        console.log("[ChatRelay] " + (config.enabled ? "Invalid configuration; disabled" : "Disabled"));
    }

    client.once(Events.ClientReady, async () => {
        if (!active()) return;
        try {
            const [source, target] = await Promise.all([
                client.channels.fetch(config.sourceChannelId),
                client.channels.fetch(config.targetChannelId)
            ]);
            if (!source?.guild || !source.isTextBased() || !target?.guild || !target.isSendable()) {
                throw Object.assign(new Error("Invalid source or destination channel"), { code: "RELAY_CONFIG_INVALID" });
            }
            const sourceMe = source.guild.members.me || await source.guild.members.fetchMe();
            const targetMe = target.guild.members.me || await target.guild.members.fetchMe();
            const canRead = source.permissionsFor(sourceMe)?.has(PermissionFlagsBits.ViewChannel);
            const canSend = target.permissionsFor(targetMe)?.has([
                PermissionFlagsBits.ViewChannel,
                target.isThread() ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages
            ]);
            console.log("[ChatRelay] Ready check:", {
                source: source.name, target: target.name,
                canRead, canSend, allowedUsers: users.size
            });
        } catch (error) {
            console.error("[ChatRelay] Ready check failed:", safeError(error));
        }
    });

    // Preserve the order of messages from the operator.
    let queue = Promise.resolve();
    client.on(Events.MessageCreate, message => {
        if (!message.guildId || message.author.bot || message.webhookId
            || !isSource(message.channelId) || !users.has(message.author.id)) return;

        const content = message.content;
        if (!content?.trim() || /^!테토(설정|이벤트)/.test(content.trimStart())) return;
        const destination = config.targetChannelId;

        queue = queue.then(async () => {
            const target = await client.channels.fetch(destination);
            if (!target?.guild || !target.isSendable()) {
                throw Object.assign(new Error("Destination channel is unavailable"), { code: "RELAY_TARGET_UNAVAILABLE" });
            }
            const me = target.guild.members.me || await target.guild.members.fetchMe();
            if (!target.permissionsFor(me)?.has([
                PermissionFlagsBits.ViewChannel,
                target.isThread() ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages
            ])) {
                throw Object.assign(new Error("Destination permissions missing"), { code: "RELAY_PERMISSION_MISSING" });
            }
            if (!isSource(message.channelId) || destination !== config.targetChannelId) return;
            await target.send({
                content,
                allowedMentions: { parse: [], repliedUser: false }
            });
            console.log("[ChatRelay] Sent:", message.id, "->", target.id);
        }).catch(async error => {
            console.error("[ChatRelay] Send failed:", safeError(error));
            try {
                await message.reply({
                    content: "메시지 전달 실패: 대상 채널 및 봇 권한을 확인하세요.",
                    allowedMentions: { parse: [], repliedUser: false }
                });
            } catch (replyError) {
                console.error("[ChatRelay] Error reply failed:", safeError(replyError));
            }
        });
    });

    console.log("[ChatRelay] Listener registered");
    return isSource;
};
