'use strict';

function isAppURL(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'axiom:' && url.host === 'app' && !url.username && !url.password;
  } catch { return false; }
}

// Chromium still requires a user gesture for ordinary fullscreen. Never grant
// automatic-fullscreen, and never share this exception with another frame.
function allowAppFullscreen(window, webContents, permission, details, requestingOrigin) {
  if (permission !== 'fullscreen' || !window || window.isDestroyed() ||
      !webContents || webContents !== window.webContents || webContents.isDestroyed() ||
      details?.isMainFrame !== true) return false;
  if (!isAppURL(webContents.mainFrame?.url) || !isAppURL(details.requestingUrl)) return false;
  return requestingOrigin === undefined || isAppURL(requestingOrigin);
}

module.exports = {allowAppFullscreen};
