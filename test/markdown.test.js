const test=require('node:test');
const assert=require('node:assert/strict');
const render=require('../dashboard/markdown');
class Node {
    constructor(tag){this.tag=tag;this.children=[];this.style={};this.classList=new Set();this.classList.toggle=k=>this.classList.has(k)?this.classList.delete(k):this.classList.add(k);this.classList.contains=k=>this.classList.has(k)}
    append(x){this.children.push(x)}
    setAttribute(k,v){this[k]=v}
    find(tag){return [this,...this.children.flatMap(n=>typeof n==='string'?[]:n.find('*'))].filter(n=>tag==='*'||n.tag===tag)}
}
function show(str,raw=false){
    const root=new Node('root');
    global.document={createElement:t=>new Node(t)};
    try{render(root,str,raw);return root}finally{delete global.document}
}
test('디스코드 중첩 강조, 제목, 목록, 인용 및 작은 글씨',()=>{
    const n=show('# __***MBT***__\n- ~~모집~~\n> 인용\n-# 시간');
    for(const tag of ['u','b','em','s'])assert.equal(n.find(tag).length,1);
    ['mdH1','mdList','mdQuote','mdSub'].forEach((k,i)=>assert.ok(n.children[i].classList.has(k)));
});
test('코드·원문 및 이스케이프는 강조 문법 보존',()=>{
    const src='`**1**`\n```js\n**2**\n```\n\\*3\\*';
    const n=show(src);assert.equal(n.find('b').length,0);
    assert.equal(n.find('pre')[0].textContent,'**2**');assert.equal(n.find('code')[0].textContent,'**1**');
    assert.equal(show(src,true).textContent,src);
});
test('스포일러 전환 및 안전한 링크만 허용',()=>{
    const n=show('||비밀|| [링크](https://discord.com) [차단](javascript:alert) <img onerror=x>');
    assert.equal(n.find('img').length,0);assert.equal(n.find('a').length,1);
    const span=n.find('span')[0];span.onclick();assert.ok(span.classList.has('shown'));
});
test('줄바꿈을 감싼 굵은 글씨와 중첩 끝 기호를 처리',()=>{
    const n=show('**1소대\n2소대**\n**신청 *필수***\n__역할__');
    assert.equal(n.find('b').length,3);
    assert.equal(n.find('em')[0].children.join(''),'필수');
    assert.equal(n.find('u')[0].children.join(''),'역할');
    assert.equal(n.find('*').flatMap(x=>x.children).filter(x=>typeof x==='string').join(''),'1소대2소대신청 필수역할');
});
