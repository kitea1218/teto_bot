const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const discord = require('discord.js');
const { Events, ChannelType } = discord;
const safeError = require('../safeError');
// 운영 설정이 변경되어도 실제 서버 ID나 토큰 없이 동일한 테스트가 실행되도록 고정 설정 사용
const guildId = '100000000000000001';
const settings = {
    verifiedRoleId: '100000000000000002', roverApiKeyEnv: 'TEST_ROVER_KEY',
    joinChannelId: '100000000000000003', leaveChannelId: '100000000000000004',
    starboard: {
        enabled: true, channelId: '100000000000000005',
        emojis: ['100000000000000006', '100000000000000007'], threshold: 10,
        allowRestrictedSources: true
    },
    voiceLog: { enabled: true, channelId: '100000000000000008', ignoreBots: true }
};
const relayConfig = {
    enabled: true, sourceChannelId: '100000000000000009',
    targetChannelId: '100000000000000010', allowedUserIds: ['100000000000000011']
};
require('../guildConfig.json');
require('../relayConfig.json');
require.cache[require.resolve('../guildConfig.json')].exports = { [guildId]: settings };
require.cache[require.resolve('../relayConfig.json')].exports = relayConfig;
const avatar = 'https://cdn.discordapp.com/embed/avatars/0.png';
const quiet = { log() {}, warn() {}, error() {} };
const tick = () => new Promise(resolve => setImmediate(resolve));
const settle = async () => { for (let i = 0; i < 5; i++) await tick(); };

class FakeClient extends EventEmitter {
    constructor() {
        super();
        this.ws = new EventEmitter();
        this.guilds = { cache: new Map() };
    }
    async login() {}
}

test('오류 로그에서 요청 헤더, 토큰 및 응답 본문 제거', () => {
    assert.deepEqual(safeError({
        code: 'ERR_BAD_REQUEST', message: '비밀 토큰',
        config: { headers: { Authorization: '비밀 토큰' } },
        response: { status: 403, data: '비밀 토큰' }
    }), { status: 403, code: 'ERR_BAD_REQUEST' });
    assert.deepEqual(safeError({ code: '비밀 토큰' }), {});
    assert.deepEqual(safeError(null), {});
});

test('테토/태토 응답, 인증 닉네임 및 전송 오류 처리', async () => {
    let client;
    let lookups = 0;
    class Client extends FakeClient { constructor() { super(); client = this; } }
    const filename = path.resolve(__dirname, '../index.js');
    const realRequire = createRequire(filename);
    const sandbox = {
        console: quiet,
        process: { env: { DISCORD_TOKEN: 'test', [settings.roverApiKeyEnv]: 'test-key' }, exit() { assert.fail('예상치 않은 종료'); } },
        require(id) {
            if (id === 'discord.js') return { ...discord, Client };
            if (id === 'dotenv') return { config() {} };
            if (id === 'axios') return { async get() { lookups++; return { data: { cachedUsername: 'RobloxUser' } }; } };
            if (id === './events' || id === './dashboardSettings' || id === './dashboardProfile') return { setup() {} };
            if (id === './thunderStats') return { createLookup: () => async () => 'F-16AM' };
            if (id === './chatRelay') return () => () => false;
            if (['./starboard', './joinLeave', './voiceLog'].includes(id)) return () => {};
            return realRequire(id);
        }
    };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), sandbox, { filename });
    const replies = [];
    const message = { guild: { id: guildId }, channel: { id: 'channel' }, author: { id: 'user' },
        content: '테토', async reply(content) { replies.push(content); } };
    const onMessage = client.listeners(Events.MessageCreate)[0];
    await onMessage(message); await onMessage(message); await onMessage(message);
    assert.deepEqual(replies.slice(0, 2), ['테토!', '테토!']);
    assert.ok(['테토테토테토!', 'Teto!', '테토다요!', '테토리스!', '테토x3'].includes(replies[2]));
    await onMessage({ ...message, content: '태토' });
    assert.equal(replies[3], '태토?');
    await onMessage({ ...message, async reply() { throw new Error('실패'); } });
    client.emit(Events.ChannelDelete, { guildId, id: 'channel' });
    await onMessage(message);
    assert.equal(replies.at(-1), '테토!');
    await onMessage({ ...message, content: ' 직시 ' });
    assert.equal(replies.at(-1), 'F-16AM');
    const total = replies.length;
    await onMessage({ ...message, content: '직시해' });
    await onMessage({ ...message, content: '직시', author: { bot: true } });
    assert.equal(replies.length, total);
    await onMessage({ ...message, content: '!테토설정 '+guildId+' {"auto":false}' });
    assert.equal(replies.length,total);
    const nicknames = [];
    const oldMember = { roles: { cache: new Set() } };
    const member = { guild: { id: guildId, name: '테스트' }, user: { tag: 'tester' }, id: 'user',
        displayName: 'Tester [Old]', roles: { cache: new Set([settings.verifiedRoleId]) },
        async setNickname(name) { nicknames.push(name); } };
    const onUpdate = client.listeners(Events.GuildMemberUpdate)[0];
    await onUpdate(oldMember, member);
    await onUpdate(member, member);
    assert.deepEqual(nicknames, ['Tester [RobloxUser]']);
    assert.equal(lookups, 1);
});

test('채팅 중계 허용 사용자, 전송 순서, 멘션 차단 및 권한 확인', async () => {
    const client = new FakeClient();
    const sent = [], replies = [];
    let permitted = true;
    const target = { id: relayConfig.targetChannelId, guild: { members: { me: {} } },
        isSendable: () => true, isThread: () => false,
        permissionsFor: () => ({ has: () => permitted }),
        async send(data) { sent.push(data); } };
    client.channels = { async fetch() { return target; } };
    const isSource = require('../chatRelay')(client);
    assert.equal(isSource(relayConfig.sourceChannelId), true);
    const message = { id: 'message', guildId, channelId: relayConfig.sourceChannelId,
        author: { id: relayConfig.allowedUserIds[0], bot: false }, content: '@everyone',
        async reply(data) { replies.push(data); } };
    client.emit(Events.MessageCreate, { ...message, author: { id: 'unauthorized' } });
    client.emit(Events.MessageCreate, { ...message, webhookId: 'webhook' });
    client.emit(Events.MessageCreate, message);
    client.emit(Events.MessageCreate, { ...message, content: '두번째' });
    await settle();
    assert.deepEqual(sent.map(s => s.content), ['@everyone', '두번째']);
    assert.deepEqual(sent[0].allowedMentions, { parse: [], repliedUser: false });
    permitted = false;
    client.emit(Events.MessageCreate, message);
    await settle();
    assert.equal(sent.length, 2);
    assert.equal(replies.length, 1);
});

function starboardFixture(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'teto-test-'));
    const stateFile = path.join(dir, 'state.json');
    const previous = process.env.STARBOARD_STATE_FILE;
    process.env.STARBOARD_STATE_FILE = stateFile;
    const modulePath = require.resolve('../starboard');
    delete require.cache[modulePath];
    const setup = require(modulePath);
    if (previous === undefined) delete process.env.STARBOARD_STATE_FILE;
    else process.env.STARBOARD_STATE_FILE = previous;
    t.after(() => { delete require.cache[modulePath]; fs.rmSync(dir, { recursive: true, force: true }); });
    const client = new FakeClient(), sent = [];
    const permissions = { has: () => true };
    const channelId = '123456789012345678', messageId = '223456789012345678';
    const [emojiId, secondEmojiId] = settings.starboard.emojis;
    const target = { id: settings.starboard.channelId, type: ChannelType.GuildText,
        permissionsFor: () => permissions, async send(data) { sent.push(data); } };
    const guild = { id: guildId, roles: { everyone: {} }, members: { me: {}, cache: new Map() },
        channels: { async fetch() { return target; } } };
    const source = { guildId, guild, name: '테스트', type: ChannelType.GuildText,
        isTextBased: () => true, messages: {}, permissionsFor: () => permissions };
    client.channels = { async fetch() { return source; } };
    let reads = 0;
    const response = count => ({ author: { id: 'user', username: 'Tester' }, content: '메시지',
        timestamp: new Date().toISOString(), reactions: [
            { emoji: { id: emojiId, name: 'star' }, count },
            { emoji: { id: secondEmojiId, name: 'star2' }, count: settings.starboard.threshold }
        ] });
    client.rest = { async get() { reads++; return response(settings.starboard.threshold); } };
    setup(client);
    const gateway = (id = emojiId) => client.ws.emit('MESSAGE_REACTION_ADD', {
        guild_id: guildId, channel_id: channelId, message_id: messageId, emoji: { id }
    });
    const highLevel = () => client.emit(Events.MessageReactionAdd, {
        message: { guildId, channelId, id: messageId }, emoji: { id: emojiId }
    });
    return { client, sent, stateFile, messageId, gateway, highLevel, response, secondEmojiId, readCount: () => reads };
}

test('별보드 반응 9개는 제외하고 10개에서 게시', async t => {
    const f = starboardFixture(t);
    const log = t.mock.method(console, 'log', () => {});
    f.gateway('999999999999999999');
    await settle();
    let count = 9;
    f.client.rest.get = async () => f.response(count);
    f.gateway(); await settle();
    assert.equal(f.sent.length, 0);
    count = 10;
    f.gateway(); await settle();
    assert.equal(f.sent.length, 1);
    f.gateway(); await settle();
    assert.equal(log.mock.callCount(), 0);
});

test('별보드 중복 이벤트를 합쳐 1회 조회 및 게시, 상태 저장', async t => {
    const f = starboardFixture(t);
    f.gateway(); f.highLevel(); f.gateway();
    await settle();
    assert.equal(f.readCount(), 1);
    assert.equal(f.sent.length, 1);
    assert.deepEqual(f.sent[0].allowedMentions, { parse: [] });
    assert.deepEqual(JSON.parse(fs.readFileSync(f.stateFile)), [guildId + ':' + f.messageId]);
    f.gateway(); await settle();
    assert.equal(f.readCount(), 1);
});

test('별보드 조회가 진행 중일 때 도착한 다른 이모지 반응을 누락하지 않음', async t => {
    const f = starboardFixture(t);
    let resolveFirst, reads = 0;
    f.client.rest.get = async () => {
        reads++;
        if (reads === 1) return new Promise(resolve => { resolveFirst = resolve; });
        return f.response(0);
    };
    f.gateway(); await tick();
    assert.equal(reads, 1);
    f.gateway(f.secondEmojiId);
    resolveFirst(f.response(0));
    await settle();
    assert.equal(reads, 2);
    assert.equal(f.sent.length, 1);
});

test('음성방 입장, 이동, 퇴장 로그 및 동일 채널 상태 변경 무시', async () => {
    const client = new FakeClient(), sent = [];
    const channel = { type: ChannelType.GuildText, async send(data) { sent.push(data); } };
    const guild = { id: guildId, channels: { async fetch() { return channel; } } };
    const user = { id: 'user', username: 'Tester', displayAvatarURL: () => avatar };
    const state = channelId => ({ channelId, guild, member: { user } });
    require('../voiceLog')(client);
    const handle = client.listeners(Events.VoiceStateUpdate)[0];
    await handle(state(null), state('a'));
    await handle(state('a'), state('b'));
    await handle(state('b'), state(null));
    await handle(state('a'), state('a'));
    assert.equal(sent.length, 3);
    assert.match(sent[0].embeds[0].toJSON().description, /입장/);
    assert.match(sent[1].embeds[0].toJSON().description, /이동/);
    assert.match(sent[2].embeds[0].toJSON().description, /퇴장/);
});

test('입퇴장 임베드와 초대자 정보 유지', async () => {
    const client = new FakeClient(), sent = [];
    let uses = 0;
    const channel = { isTextBased: () => true, async send(data) { sent.push(data); } };
    const guild = { id: guildId, name: '테스트', memberCount: 2, channels: { async fetch() { return channel; } },
        invites: { async fetch() { return [{ code: 'invite', uses, inviterId: '123456789012345678' }]; } } };
    client.guilds.cache.set(guildId, guild);
    const user = { tag: 'Tester', username: 'Tester', createdAt: new Date(),
        displayAvatarURL: () => avatar, async fetch() { return { bannerURL: () => null }; } };
    const member = { guild, id: '123456789012345679', user, joinedAt: new Date() };
    require('../joinLeave')(client);
    await client.listeners(Events.ClientReady)[0]();
    uses++;
    await client.listeners(Events.GuildMemberAdd)[0](member);
    await client.listeners(Events.GuildMemberRemove)[0](member);
    assert.equal(sent.length, 2);
    assert.equal(sent[0].embeds[0].toJSON().fields.find(f => f.name === '초대자').value, '<@123456789012345678>');
    assert.match(sent[1].embeds[0].toJSON().title, /퇴장/);
});

test('대시보드는 지정된 채널과 서버 이름, 인증 역할, 봇 사진만 수집', async () => {
    const guild = { id: guildId, name: '테스트 서버', roles: { cache: new Map() } };
    const channel = { guild, name: '입장', topic: '비공개 주제' };
    const client = { user: { displayAvatarURL: () => avatar }, guilds: { cache: new Map([[guildId,guild]]) },
        channels: { cache: new Map([[settings.joinChannelId,channel]]), async fetch() { throw Error(); } } };
    const p = await require('../dashboardProfile').collect(client, { [guildId]: settings }, relayConfig);
    assert.equal(p.servers[guildId],guild.name);
    assert.equal(p.avatar, avatar);
    assert.deepEqual(p.channels, { [settings.joinChannelId]: { guild: guildId, name: '입장' } });
    assert.ok(!JSON.stringify(p).includes(relayConfig.allowedUserIds[0]));
});

test('관리자 설정 변경 범위 및 채널 권한 검증', async () => {
    const { build,validate } = require('../dashboardSettings');
    const patch = {join:false,voice:true,threshold:7,auto:false,starId:'123456789012345678'};
    const cfg = build(guildId,{...patch,debug:true});
    assert.equal(cfg.starboard.debug,undefined);
    const clientWithoutCommands=new FakeClient();
    require('../dashboardSettings').setup(clientWithoutCommands);
    assert.equal(clientWithoutCommands.listenerCount(Events.MessageCreate),0);
    assert.equal(cfg.starboard.threshold,7);
    assert.equal(cfg.joinEnabled,false);
    assert.equal(cfg.autoReply,false);
    assert.equal(settings.starboard.threshold,10);
    assert.throws(()=>build(guildId,{threshold:0}));
    assert.throws(()=>build(guildId,{allowedUserIds:[]}));
    assert.throws(()=>build(guildId,{sourceId:patch.starId}));
    assert.throws(()=>build('relay',{targetId:relayConfig.sourceChannelId}));
    const channel = {guild:{id:guildId,members:{me:{}}},type:ChannelType.GuildText,permissionsFor:()=>({has:()=>true})};
    const client={channels:{fetch:async()=>channel}};
    await validate(client,guildId,cfg,patch);
    channel.guild.id='123456789012345679';
    await assert.rejects(validate(client,guildId,cfg,patch));
    channel.guild.id=guildId;
    channel.permissionsFor=()=>({has:()=>false});
    await assert.rejects(validate(client,guildId,cfg,patch));
});
