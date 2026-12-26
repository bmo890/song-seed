const { withAndroidManifest } = require("@expo/config-plugins");

/**
 * SongNook is portrait-only (`orientation` in app.json), and Android reads that
 * as "this app needs a portrait screen": Play then lists
 * `android.hardware.screen.portrait` as a required feature and warns about it
 * before each review (1.0.3, 2026-11-23). The app runs on any screen; saying the
 * feature is optional keeps every device in reach and ends the warning.
 *
 * Lives in the Expo config so every prebuild keeps it.
 */
const PORTRAIT_FEATURE = "android.hardware.screen.portrait";

function withSongNookPortraitOptional(config) {
  return withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;
    const features = (manifest["uses-feature"] ?? []).filter(
      (feature) => feature.$?.["android:name"] !== PORTRAIT_FEATURE
    );
    features.push({ $: { "android:name": PORTRAIT_FEATURE, "android:required": "false" } });
    manifest["uses-feature"] = features;
    return mod;
  });
}

module.exports = withSongNookPortraitOptional;
