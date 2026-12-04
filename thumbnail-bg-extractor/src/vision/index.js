const path = require('node:path');

// config.json 의 vision.provider 이름과 같은 파일(src/vision/<이름>.js)을 불러온다.
// 새 서비스를 쓰려면 grok.js 를 참고해 파일을 하나 추가하고 config.json 만 바꾸면 된다.
function loadProvider(config) {
  const name = config.vision.provider;
  if (!name || name === 'none') return { name: 'none' };
  const cfg = config.providers[name] || {};
  const mod = require(path.join(__dirname, `${name}.js`));
  const apiKey = process.env[cfg.apiKeyEnv] || '';
  const model = (cfg.modelEnv && process.env[cfg.modelEnv]) || cfg.model;
  return { name, hasKey: !!apiKey, score: (args) => mod.score({ ...args, apiKey, baseUrl: cfg.baseUrl, model, timeoutMs: config.vision.timeoutMs }) };
}

module.exports = { loadProvider };
