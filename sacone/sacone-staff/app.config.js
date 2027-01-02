/**
 * app.json plus what a self-hosted (GitHub Actions + Gradle) release needs, as for SAC-POS:
 * - the Android versionCode from STAFF_VERSION_CODE (rises with every build)
 * - signing with the shop's own key (plugins/withReleaseSigning.js)
 */
module.exports = ({ config }) => {
  const code = Number.parseInt(process.env.STAFF_VERSION_CODE || '', 10);
  return {
    ...config,
    version: process.env.STAFF_VERSION_NAME || config.version,
    android: {
      ...config.android,
      ...(Number.isInteger(code) && code > 0 ? { versionCode: code } : {}),
    },
    plugins: [...(config.plugins || []), './plugins/withReleaseSigning'],
  };
};
