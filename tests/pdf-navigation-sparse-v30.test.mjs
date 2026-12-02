import test from 'node:test';
import assert from 'node:assert/strict';
import {bindNavigationWords} from '../app/src/main/assets/pdf-navigation.mjs';

const word=(text,page,y,left,right)=>({text,page,y,left,right,fontHeight:10});
const region=(expected,page=10,x=50,y=700,followingFont=false)=>({
  entry:{id:1,start:100,end:100+expected.length,kind:'text',expected,endOnly:true,followingFont},
  start:{page,x,y},end:{page,x,y},endOnly:true
});

test('a virtual page gap cannot join unrelated words into one source word',()=>{
  const target=region('hyphenation');
  bindNavigationWords([target],[word('hyphe-',1,50,0,20),word('nation',10,700,20,50)]);
  assert.equal(target.boxes,undefined);
});

test('adjacent page hyphenation still binds to the exact source word',()=>{
  const target=region('hyphenation');
  bindNavigationWords([target],[word('hyphe-',9,50,0,20),word('nation',10,700,20,50)]);
  assert.deepEqual(target.boxes.map(value=>value.page),[9,10]);
});

test('a following-font endpoint cannot use a predecessor across absent pages',()=>{
  const target=region('italic',10,0,700,true);
  bindNavigationWords([target],[word('italic',1,50,0,20),word('bold',10,700,0,20)]);
  assert.equal(target.boxes,undefined);
});

test('an adjacent-page following-font endpoint retains its exact predecessor',()=>{
  const target=region('italic',10,0,700,true);
  bindNavigationWords([target],[word('italic',9,50,0,20),word('bold',10,700,0,20)]);
  assert.deepEqual(target.boxes.map(value=>value.page),[9]);
});

test('loading a missing neighbor restores a previously unavailable split word',()=>{
  const target=region('hyphenation'),suffix=word('nation',10,700,20,50);
  bindNavigationWords([target],[suffix]);assert.equal(target.boxes,undefined);
  bindNavigationWords([target],[word('hyphe-',9,50,0,20),suffix]);
  assert.deepEqual(target.boxes.map(value=>value.text),['hyphe-','nation']);
});
