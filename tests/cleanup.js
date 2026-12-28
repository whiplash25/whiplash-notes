// Runs once after the suite: removes temp folders that Windows still had locked when their test ended.
const fs = require('fs'), os = require('os'), path = require('path');
module.exports = () => {
  for (const d of fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('otter-test-'))) {
    try { fs.rmSync(path.join(os.tmpdir(), d), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* still in use */ }
  }
};
