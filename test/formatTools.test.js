const test=require('node:test');
const assert=require('node:assert/strict');
const format=require('../dashboard/formatTools');
function edit(s,a,b,mark,url){
    const change=format(s,a,b,mark,url);
    const value=s.slice(0,change.start)+change.text+s.slice(change.end);
    return [value,value.slice(change.from,change.to)];
}
test('선택 영역의 강조 적용·해제와 이모지 보존',()=>{
    assert.deepEqual(edit('📢 모집',3,5,'**'),['📢 **모집**','모집']);
    assert.deepEqual(edit('📢 **모집**',5,7,'**'),['📢 모집','모집']);
    assert.deepEqual(edit('📢 **모집**',3,9,'**'),['📢 모집','모집']);
});
test('줄 단위 인용과 링크 변환',()=>{
    assert.equal(edit('첫 줄\n둘\n셋',4,7,'> ')[0],'첫 줄\n> 둘\n> 셋');
    assert.equal(edit('공식',0,2,'link','https://discord.com/')[0],'[공식](https://discord.com/)');
});
