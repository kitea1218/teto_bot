const { Events, PermissionFlagsBits, ChannelType, Routes } = require('discord.js');
const fs = require('node:fs');
const path = require('node:path');
const guildConfig = require('./guildConfig.json');

// Keep this file on persistent storage; do not commit it to Git.
const statePath = path.resolve(process.env.STARBOARD_STATE_FILE || path.join(__dirname, 'starboard-data.json'));
const emojiKey = emoji => emoji?.id || emoji?.name;
// A private thread is restricted even when its parent is visible to @everyone.
const publicTextChannel = channel =>
    channel.type !== ChannelType.PrivateThread &&
    channel.permissionsFor?.(channel.guild.roles.everyone)?.has([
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
    console.log('[Starboard] v4: all message-capable guild channels supported');
    function save() {
        fs.mkdirSync(path.dirname(statePath), { recursive: true });
        fs.writeFileSync(`${statePath}.tmp`, JSON.stringify([...posted], null, 2));
        fs.renameSync(`${statePath}.tmp`, statePath);
    }

    // Both gateway and high-level events use the same handler; pending prevents duplicate posts.
    async function handleReaction(data, eventSource) {
        const { guild_id: guildId, channel_id: channelId, message_id: messageId, emoji } = data;
        if (!guildId) return;
        const config = guildConfig[guildId]?.starboard;
        const log = reason => console.log(`[Starboard] guild=${guildId} channel=${channelId} message=${messageId}: ${reason}`);
        if (!config?.enabled) {
            log('No enabled configuration for this guild');
            return;
        }
        if (config.debug) log(`${eventSource} reaction received: ${emojiKey(emoji)}`);
        if (!config.channelId || !Number.isInteger(config.threshold) || config.threshold < 1) {
            log('Invalid channelId or threshold'); return;
        }
        const configured = Array.isArray(config.emojis) ? config.emojis : [config.emoji];
        const emojis = new Set(configured.filter(e => typeof e === 'string' && e.trim()).map(e => { const value = e.trim(); return /^<a?:[^:]+:(\d+)>$/.exec(value)?.[1] || value; }));
        const reactedEmoji = emojiKey(emoji);
        if (!emojis.has(reactedEmoji)) {
            if (config.debug) log(`Emoji mismatch: received=${reactedEmoji}; expected=${[...emojis].join(',')}`);
            return;
        }
        if (config.debug) log(`Matched emoji ${reactedEmoji}`);
        if (channelId === config.channelId) { if (config.debug) log('Target channel excluded'); return; }
        const key = `${guildId}:${messageId}`;
        if (posted.has(key)) { if (config.debug) log('Already posted'); return; }
        let locked = false;
        try {
            const source = await client.channels.fetch(channelId);
            if (!source || source.guildId !== guildId) { log('Invalid source channel'); return; }
            // Accept every guild channel capable of holding messages, including forum/media
            // post threads, ordinary threads and text chat in voice/stage channels.
            if (!source.isTextBased() || !source.messages) {
                log(`Unsupported source channel type: ${ChannelType[source.type] || source.type}`); return;
            }
            if (config.debug) log(`Source channel: ${source.name} (type=${ChannelType[source.type] || source.type})`);
            if (Array.isArray(config.sourceChannelIds) && !config.sourceChannelIds.includes(channelId)) { log('Source channel not in sourceChannelIds'); return; }
            if (!publicTextChannel(source) && config.allowRestrictedSources !== true) {
                log('Restricted source: set allowRestrictedSources=true after checking destination privacy'); return;
            }
            // Query Discord REST directly: the API response contains the actual reaction count.
            const message = await client.rest.get(Routes.channelMessage(channelId, messageId));
            if (!message.author || message.author.bot || message.webhook_id) { log('Bot/webhook message excluded'); return; }
            const current = (message.reactions || []).find(r => emojiKey(r.emoji) === reactedEmoji);
            if (!current || current.count < config.threshold) { if (config.debug) log(`Count ${current?.count ?? 0}/${config.threshold}`); return; }
            log(`Threshold reached: ${current.count}/${config.threshold}`);
            const target = await source.guild.channels.fetch(config.channelId);
            if (!target || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(target.type)) { log('Invalid target channel'); return; }
            const me = source.guild.members.me || await source.guild.members.fetchMe();
            if (!target.permissionsFor(me)?.has([
                PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks
            ])) { log('Missing target ViewChannel / SendMessages / EmbedLinks permissions'); return; }
            const attachments = message.attachments || [];
            const preview = attachments.find(a => a.content_type?.startsWith('image/') || (a.width && a.height));
            const author = message.author;
            const authorName = source.guild.members.cache.get(author.id)?.displayName || author.global_name || author.username;
            const embed = {
                color: 0xF1C40F,
                author: { name: authorName },
                description: (message.content || '(텍스트 없음)').slice(0, 4096),
                fields: [{ name: '원본 메시지', value: `[바로가기](https://discord.com/channels/${guildId}/${channelId}/${messageId})` }],
                footer: { text: `#${source.name} • ${messageId}` },
                timestamp: message.timestamp
            };
            if (author.avatar) embed.author.icon_url = `https://cdn.discordapp.com/avatars/${author.id}/${author.avatar}.png`;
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
            const emojiLabel = current.emoji.id
                ? `<${current.emoji.animated ? 'a' : ''}:${current.emoji.name || 'emoji'}:${current.emoji.id}>`
                : current.emoji.name;
            await target.send({
                content: `${emojiLabel} **${current.count}** | <#${channelId}>`,
                embeds: [embed], allowedMentions: { parse: [] }
            });
            posted.add(key);
            log(`Posted to ${target.id}`);
            try { save(); } catch (error) { console.error('[Starboard] Posted, but failed to persist state:', error); }
        } catch (error) {
            console.error(`[Starboard] ${key}:`, error);
        } finally {
            if (locked) pending.delete(key);
        }
    }

    client.ws.on('MESSAGE_REACTION_ADD', data => {
        handleReaction(data, 'Gateway').catch(error => console.error('[Starboard] gateway handler:', error));
    });
    client.on(Events.MessageReactionAdd, reaction => {
        const message = reaction.message;
        handleReaction({
            guild_id: message.guildId || message.guild?.id || message.channel?.guildId,
            channel_id: message.channelId,
            message_id: message.id,
            emoji: { id: reaction.emoji.id, name: reaction.emoji.name }
        }, 'Client').catch(error => console.error('[Starboard] client handler:', error));
    });

    client.once(Events.ClientReady, async () => {
        console.log('[Starboard] v4: bot ready; checking settings');
        for (const [guildId, entry] of Object.entries(guildConfig)) {
            const config = entry.starboard;
            if (!config?.enabled) continue;
            try {
                const guild = await client.guilds.fetch(guildId);
                const target = await guild.channels.fetch(config.channelId);
                if (!target?.isSendable()) {
                    console.error('[Starboard] Destination is not sendable:', config.channelId);
                    continue;
                }
                const me = guild.members.me || await guild.members.fetchMe();
                const permissions = target.permissionsFor(me);
                console.log('[Starboard] destination check:', {
                    guild: guild.name,
                    channel: target.name,
                    view: permissions?.has(PermissionFlagsBits.ViewChannel),
                    send: permissions?.has(PermissionFlagsBits.SendMessages),
                    embed: permissions?.has(PermissionFlagsBits.EmbedLinks),
                    threshold: config.threshold
                });
                const emojis = await guild.emojis.fetch();
                for (const input of config.emojis || [config.emoji]) {
                    const id = /^<a?:[^:]+:(\d+)>$/.exec(String(input))?.[1] || String(input);
                    if (/^\d+$/.test(id)) {
                        console.log('[Starboard] emoji check:', id, emojis.get(id)?.name || 'Not found in this guild (may be external)');
                    }
                }
            } catch (error) {
                console.error('[Starboard] startup check failed for guild', guildId, error);
            }
        }
    });
};
