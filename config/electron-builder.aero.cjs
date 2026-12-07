// Packaged identity of the fork: installs next to upstream Orca and can never read its release feed.
const base = require('./electron-builder.config.cjs')

module.exports = {
  ...base,
  appId: 'com.lucasrgt.aero-orca',
  productName: 'Aero Orca',
  // The orca:// scheme belongs to upstream Orca.
  protocols: [],
  // No publish target means electron-builder writes no app-update.yml, so no feed can be configured.
  publish: null,
  win: {
    ...base.win,
    // The bundled CLI launcher (resources/bin/orca.exe) only looks for Orca.exe, so the fork keeps that name;
    // the identity is the appId, AUMID, profile, install folder and shortcut instead.
    executableName: 'Orca',
    extraResources: [
      ...base.win.extraResources,
      // The running app builds its own updates with these scripts; the build script copies nothing else.
      { from: 'config/scripts/aero', to: 'aero-update', filter: ['*.mjs', '!*.test.mjs'] }
    ]
  }
}
