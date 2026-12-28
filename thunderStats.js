const axios = require('axios');
const safeError = require('./safeError');
const url = 'https://thunderskill.com/en/stat/google%20com/vehicles/r';
const title = 'google com · F-16AM';

// 장비 카드마다 요약과 상세 수치가 반복된다. 다른 기체의 값은 섞지 않는다.
function parseVehicles(html) {
    const text = html.replace(/<(script|style|sup)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ')
        .replace(/&#(?:x[\da-f]+|\d+);/gi, ' ').replace(/\s+/g, ' ');
    const records = new Map();
    const cards = text.split(/More Vehicle Parameters/i);
    for (let i = 1; i < cards.length; i++) {
        const card = cards[i];
        const end = card.match(/Vehicle Stats\s*:?\s*[^a-z0-9]{0,12}F-16AM(?![\w-])/i);
        if (!end) continue;
        const details = card.slice(0, end.index);
        const count = label => {
            const value = details.match(new RegExp('\\b' + label + '\\s*:?\\s*([0-9,]+)', 'i'))?.[1];
            return value ? Number(value.replaceAll(',', '')) : null;
        };
        const battles = count('Battles'), wins = count('Victories'), deaths = count('Deaths');
        const kd = details.match(/\bK\s*\/\s*D\s*:?\s*(\d+(?:\.\d+)?|n\/a)/i)?.[1];
        if (!Number.isSafeInteger(battles) || battles <= 0 || !Number.isSafeInteger(wins) ||
            wins > battles || !Number.isSafeInteger(deaths) || !kd) continue;
        const country = cards[i-1].match(/Country\s*:?\s*([A-Za-z ]{2,32})\s*$/i)?.[1]?.trim();
        const key = country || 'F-16AM';
        records.set(key, { name: key, value: [
            `전투 **${battles}회** · 승리 **${wins}회** · 승률 **${(100*wins/battles).toFixed(2)}%**`,
            `K/D **${kd}** · 사망 **${deaths}회**`
        ].join('\n') });
    }
    return [...records.values()];
}

function createLookup(get = axios.get.bind(axios)) {
    let pending, expires = 0;
    async function request() {
        const embed = { title, url, color: 0x568dcc, footer: { text: 'ThunderSkill · 리얼리스틱 · 마지막 저장 기록' } };
        try {
            const { data } = await get(url, { timeout: 8000, responseType: 'text', maxContentLength: 16*1024*1024, maxRedirects: 3 });
            const fields = parseVehicles(data);
            if (fields.length) {
                embed.fields = fields;
                expires = Date.now() + 600000;
            } else {
                embed.description = 'F-16AM 기록을 확인하지 못했어. 제목을 눌러 원본을 확인해 줘.';
            }
        } catch (error) {
            console.warn('[직시] 썬더스킬 조회 실패', safeError(error));
            embed.description = '썬더스킬에 연결하지 못했어. 잠시 후 다시 시도해 줘.';
        }
        return { embeds: [embed], allowedMentions: { parse: [], repliedUser: false } };
    }
    return () => {
        if (!pending || Date.now() >= expires) {
            expires = Date.now() + 30000;
            pending = request();
        }
        return pending;
    };
}
module.exports = { createLookup, parseVehicles };
