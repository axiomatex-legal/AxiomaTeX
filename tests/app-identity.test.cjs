'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const {configureAppIdentity} = require('../desktop/app-identity.cjs');

function mockApp(t) {
  const appData=fs.mkdtempSync(path.join(os.tmpdir(),'axiom-identity-'));
  t.after(()=>fs.rmSync(appData,{recursive:true,force:true}));
  const calls = [], paths = {appData};
  return {calls, paths, getPath:key=>paths[key], setPath:(key,value)=>{assert.ok(fs.statSync(value).isDirectory());calls.push(['path',key,value]);paths[key]=value;},
    setName:value=>calls.push(['name',value]), setAppUserModelId:value=>calls.push(['id',value])};
}

test('rebranding preserves the legacy user-data and Chromium profile location before setting the name', t => {
  const app = mockApp(t);
  const legacy = path.join(app.paths.appData, 'Axiom Notes');
  assert.equal(configureAppIdentity(app), legacy);
  assert.equal(app.paths.userData, legacy);
  assert.equal(app.paths.sessionData, legacy);
  assert.deepEqual(app.calls.slice(0,3), [['path','userData',legacy],['path','sessionData',legacy],['name','AxiomaTeX']]);
});

test('only the explicit self-test mode can redirect the profile', t => {
  const app = mockApp(t), target=path.join(app.paths.appData,'isolated-test-profile');
  configureAppIdentity(app, {isTest:false,testData:target});
  assert.notEqual(app.paths.userData,target);
  configureAppIdentity(app, {isTest:true,testData:target});
  assert.equal(app.paths.userData,target);
  assert.equal(app.paths.sessionData,target);
});
