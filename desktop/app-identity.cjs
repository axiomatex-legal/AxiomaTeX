'use strict';
const path = require('node:path');
const fs = require('node:fs');

const APPLICATION_NAME = 'AxiomaTeX';
const APPLICATION_ID = 'org.axiomnotes.app';
const LEGACY_DATA_DIRECTORY = 'Axiom Notes';

function configureAppIdentity(app, {isTest = false, testData} = {}) {
  // v1.0–v1.4 call setName('Axiom Notes') before first requesting userData.
  // Keep that exact directory: changing only the visible product name would
  // otherwise create a fresh profile and hide existing vaults and settings.
  // Set both paths before creating sessions or requesting the instance lock.
  const userData = isTest && typeof testData === 'string' && testData
    ? path.resolve(testData)
    : path.join(app.getPath('appData'), LEGACY_DATA_DIRECTORY);
  fs.mkdirSync(userData, {recursive:true, mode:0o700});
  app.setPath('userData', userData);
  app.setPath('sessionData', userData);
  app.setName(APPLICATION_NAME);
  if (process.platform === 'win32') app.setAppUserModelId(APPLICATION_ID);
  return userData;
}

module.exports = {APPLICATION_NAME, APPLICATION_ID, LEGACY_DATA_DIRECTORY, configureAppIdentity};
