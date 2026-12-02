'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {allowAppFullscreen} = require('../desktop/permissions.cjs');

function setup() {
  const contents = {isDestroyed:()=>false,mainFrame:{url:'axiom://app/index.html'}};
  return {contents,window:{isDestroyed:()=>false,webContents:contents},details:{isMainFrame:true,requestingUrl:'axiom://app/index.html'}};
}

test('fullscreen is granted only to the trusted application main frame', () => {
  const {window,contents,details}=setup();
  assert.equal(allowAppFullscreen(window,contents,'fullscreen',details),true);
  assert.equal(allowAppFullscreen(window,contents,'fullscreen',details,'axiom://app'),true);
  assert.equal(allowAppFullscreen(window,contents,'fullscreen',{...details,isMainFrame:false},'axiom://app'),false);
  assert.equal(allowAppFullscreen(window,{...contents},'fullscreen',details,'axiom://app'),false);
  assert.equal(allowAppFullscreen(window,contents,'fullscreen',undefined,'axiom://app'),false);
  assert.equal(allowAppFullscreen(null,contents,'fullscreen',details,'axiom://app'),false);
});

test('fullscreen rejects foreign, forged, missing and destroyed frame origins', () => {
  const {window,contents,details}=setup();
  for(const url of ['https://app/','axiom://app.example/','axiom://user@app/','axiom://app:80/','about:blank','null','']) {
    assert.equal(allowAppFullscreen(window,contents,'fullscreen',details,url),false,url);
    assert.equal(allowAppFullscreen(window,contents,'fullscreen',{...details,requestingUrl:url}),false,url);
  }
  contents.mainFrame.url='https://example.com/';
  assert.equal(allowAppFullscreen(window,contents,'fullscreen',details),false);
  contents.mainFrame.url='axiom://app/index.html';contents.isDestroyed=()=>true;
  assert.equal(allowAppFullscreen(window,contents,'fullscreen',details),false);
  contents.isDestroyed=()=>false;window.isDestroyed=()=>true;
  assert.equal(allowAppFullscreen(window,contents,'fullscreen',details),false);
});

test('automatic fullscreen and all other browser permissions stay denied', () => {
  const {window,contents,details}=setup();
  for(const permission of ['automatic-fullscreen','media','notifications','clipboard-read','clipboard-sanitized-write','geolocation','local-fonts','keyboardLock','pointerLock','openExternal','window-management','unknown',undefined]) {
    assert.equal(allowAppFullscreen(window,contents,permission,details,'axiom://app'),false,String(permission));
  }
});
