// Config plugin: allow plain-HTTP to the local demo services (API :8790, notifier :8791 on the dev PC) in the preview
// APK too. Debug builds already allow it; release/preview Android builds block cleartext by default. Devnet only demo:
// set EXPO_PUBLIC_PASAJE_API to an https URL for anything public and drop this plugin.
const { withAndroidManifest } = require('expo/config-plugins')

module.exports = function withCleartextTraffic(config) {
  return withAndroidManifest(config, (cfg) => {
    const app = cfg.modResults.manifest.application?.[0]
    if (app) app.$['android:usesCleartextTraffic'] = 'true'
    return cfg
  })
}
