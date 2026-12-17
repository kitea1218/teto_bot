const { Events, PermissionFlagsBits, ChannelType } = require('discord.js');
const fs = require('node:fs');
const path = require('node:path');
const guildConfig = require('./guildConfig.json');

// Keep this file on persistent storage; do not commit it to Git.
const statePath = path.resolve(process.env.STARBOARD_STATE_FILE || path.join(__dirname, 'starboard-data.json'));
const emojiKey = emoji => emoji.id || emoji.name;
const publicTextChannel = channel =>
    [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type) &&
    channel.permissionsFor(channel.guild.roles.everyone)?.has([
        PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory
    ]);

module.exports = function setupStarboard(client) {
    let posted;
    try {
        const saved = JSON.parse(fs.readFileSync(statePath, 'utf8'));
        if (!Array.isArray(saved)) throw new Error('Invalid starboard state');
        posted = new Set(saved);
    } catch (error) {
        if (error.code !== 'ENOENT') {
            console.error('[Starboard] Failed to load state; feature disabled:', error);
            return;
        }
        posted = new Set();
    }
    const pending = new Set();
    for (const [guildId, entry] of Object.entries(guildConfig)) {
        if (entry.starboard?.enabled) console.log(`[Starboard] enabled guild=${guildId} channel=${entry.starboard.channelId} emojis=${JSON.stringify(entry.starboard.emojis || [entry.starboard.emoji])} threshold=${entry.starboard.threshold}`);
    }
    console.log('[Starboard] reaction listener registered');
    function save() {
        fs.mkdirSync(path.dirname(statePath), { recursive: true });
        fs.writeFileSync(`${statePath}.tmp`, JSON.stringify([...posted], null, 2));
        fs.renameSync(`${statePath}.tmp`, statePath);
    }

    client.on(Events.MessageReactionAdd, async reaction => {
        const initial = reaction.message;
        const guildId = initial.guildId || initial.guild?.id || initial.channel?.guildId;
        const config = guildConfig[guildId]?.starboard;
        if (!config?.enabled) return;
        const log = reason => console.log(`[Starboard] guild=${guildId} message=${initial.id}: ${reason}`);
        if (!config.channelId || !Number.isInteger(config.threshold) || config.threshold < 1) {
            log('Invalid channelId or threshold'); return;
        }
        const configured = Array.isArray(config.emojis) ? config.emojis : [config.emoji];
        const emojis = new Set(configured.filter(e => typeof e === 'string' && e.trim()).map(e => { const value = e.trim(); return /^<a?:[^:]+:(\d+)>$/.exec(value)?.[1] || value; }));
        const reactedEmoji = emojiKey(reaction.emoji);
        if (!emojis.has(reactedEmoji)) {
            if (config.debug) log(`Emoji mismatch: received=${reactedEmoji}; expected=${[...emojis].join(',')}`);
            return;
        }
        if (config.debug) log(`Matched emoji ${reactedEmoji}`);
        if (initial.channelId === config.channelId) { if (config.debug) log('Target channel excluded'); return; }
        const key = `${guildId}:${initial.id}`;
        if (posted.has(key)) { if (config.debug) log('Already posted'); return; }
        let locked = false;
        try {
            // Always refresh the message, including messages not cached by the bot.
            const message = await initial.channel.messages.fetch({ message: initial.id, force: true });
            if (!message.guild || message.author.bot || message.webhookId) { log('Bot/webhook or non-guild message excluded'); return; }
            // Only ordinary text/announcement channels; restricted sources require explicit opt-in.
            if (![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(message.channel.type)) { log('Unsupported source channel type'); return; }
            const explicitSources = Array.isArray(config.sourceChannelIds);
            if (explicitSources && !config.sourceChannelIds.includes(message.channelId)) { log('Source channel not in sourceChannelIds'); return; }
            if (!publicTextChannel(message.channel) && config.allowRestrictedSources !== true) {
                log('Restricted source: set allowRestrictedSources=true after checking destination privacy'); return;
            }
            const current = message.reactions.cache.find(r => emojiKey(r.emoji) === reactedEmoji);
            if (!current || current.count < config.threshold) { if (config.debug) log(`Count ${current?.count ?? 0}/${config.threshold}`); return; }
            log(`Threshold reached: ${current.count}/${config.threshold}`);
            const target = await message.guild.channels.fetch(config.channelId);
            if (!target || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(target.type)) { log('Invalid target channel'); return; }
            const me = message.guild.members.me;
            if (!me || !target.permissionsFor(me)?.has([
                PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks
            ])) { log('Missing target ViewChannel / SendMessages / EmbedLinks permissions'); return; }
            const attachments = [...message.attachments.values()];
            const preview = attachments.find(a => a.contentType?.startsWith('image/'));
            const embed = {
                color: 0xF1C40F,
                author: { name: message.member?.displayName || message.author.username,
                    icon_url: message.author.displayAvatarURL() },
                description: message.content || '(텍스트 없음)',
                fields: [{ name: '원본 메시지', value: `[바로가기](${message.url})` }],
                footer: { text: `#${message.channel.name} • ${message.id}` },
                timestamp: message.createdAt.toISOString()
            };
            if (preview) embed.image = { url: preview.url };
            if (attachments.length) {
                const links = attachments.map((a, i) => `[첨부파일 ${i + 1}](${a.url})`);
                // Respect Discord's 1024-character embed field limit.
                let value = '';
                for (const link of links) {
                    if (value.length + link.length + 1 > 950) break;
                    value += (value ? '\n' : '') + link;
                }
                if (value.split('\n').filter(Boolean).length < links.length) {
                    value += `${value ? '\n' : ''}나머지 파일은 원본 메시지에서 확인`;
                }
                embed.fields.push({ name: '첨부파일', value });
            }
            if (posted.has(key) || pending.has(key)) return;
            pending.add(key);
            locked = true;
            await target.send({
                content: `${current.emoji.toString()} **${current.count}** | <#${message.channelId}>`,
                embeds: [embed], allowedMentions: { parse: [] }
            });
            posted.add(key);
            save();
            log(`Posted to ${target.id}`);
        } catch (error) {
            console.error(`[Starboard] ${key}:`, error);
        } finally {
            if (locked) pending.delete(key);
        }
    });
};
