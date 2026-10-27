module.exports = function (api) {
  // Keyed on NODE_ENV so Jest (NODE_ENV=test) gets its own cached config.
  api.cache.using(() => process.env.NODE_ENV);
  const isTest = process.env.NODE_ENV === 'test';
  return {
    presets: ['babel-preset-expo'],
    plugins: [
      [
        'react-native-worklets/plugin',
        {
          // SDK 57 / Hermes V1 workaround: compile worklets into the bundle
          // instead of serializing and evaluating each worklet string.
          // Off under Jest: bundle mode writes generated modules into
          // node_modules/react-native-worklets/.worklets during transform, and
          // parallel Jest workers can require a file another worker is still
          // writing ("require(...).default is not a function").
          bundleMode: !isTest,
          strictGlobal: true,
        },
      ],
    ],
  };
};
