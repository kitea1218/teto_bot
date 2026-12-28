const test = require('node:test');
const assert = require('node:assert/strict');
const { createLookup, parseVehicles } = require('../thunderStats');

function card(name, country, wins) {
    return `<h3>${name}</h3>Country:<b>${country}</b>
    <button>More Vehicle Parameters</button>
    <li>Battles <span>100</span><sup>+2</sup></li>
    <li>K/D 2.45</li><li>Victories ${wins}</li><li>Deaths 40</li>
    <a>Vehicle Stats: ${name}</a>`;
}

test('직시에서 F-16AM만 국가별로 추출하고 중복 카드와 증감 수치를 제외', () => {
    const a = card('◢F-16AM', 'Sweden', 63);
    const fields = parseVehicles(card('F-16A','USA',1) + a + a + card('F-16AM','France',45));
    assert.deepEqual(fields.map(f => f.name), ['Sweden','France']);
    assert.match(fields[0].value, /63.00%/);
    assert.match(fields[1].value, /45.00%/);
    assert.deepEqual(parseVehicles(card('F-16AMX','France',2)), []);
    assert.deepEqual(parseVehicles(a.replace('Deaths 40','')), []);
});

test('직시 동시 요청과 재조회는 캐시를 사용하고 잘못된 페이지는 안내만 표시', async () => {
    let count = 0;
    const lookup = createLookup(async url => {
        assert.equal(url, 'https://thunderskill.com/en/stat/google%20com/vehicles/r');
        count++;
        return { data: card('F-16AM','France',50) };
    });
    await Promise.all([lookup(),lookup()]);
    assert.equal((await lookup()).embeds[0].fields.length,1);
    assert.equal(count,1);
    const missing = createLookup(async () => ({data:'<html>Unavailable</html>'}));
    assert.match((await missing()).embeds[0].description,/확인하지 못했어/);
});
