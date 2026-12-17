/**
 * Expo config plugin: turn on BuildConfig generation for Android library modules.
 * Newer Android Gradle Plugin versions disable it by default, but
 * react-native-bluetooth-classic still imports its BuildConfig class.
 */
const { withProjectBuildGradle } = require('@expo/config-plugins');

const MARKER = '// unimix: library buildConfig';
const SNIPPET = `
${MARKER}
subprojects { p ->
  p.plugins.withId('com.android.library') {
    p.android.buildFeatures.buildConfig = true
  }
}
`;

module.exports = function withLibraryBuildConfig(config) {
  return withProjectBuildGradle(config, (cfg) => {
    if (!cfg.modResults.contents.includes(MARKER)) cfg.modResults.contents += SNIPPET;
    return cfg;
  });
};
