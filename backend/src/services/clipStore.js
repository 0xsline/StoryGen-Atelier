const Database = require('better-sqlite3');
const fs = require('node:fs');
const path = require('node:path');
const { dataDir, videoDir } = require('./assets');

const db = new Database(path.join(dataDir, 'gallery.db'));
db.exec('CREATE TABLE IF NOT EXISTS clips (key TEXT PRIMARY KEY, taskId TEXT, file TEXT, prompt TEXT NOT NULL)');
const read = db.prepare('SELECT * FROM clips WHERE key = ?');
const write = db.prepare('INSERT OR REPLACE INTO clips (key, taskId, file, prompt) VALUES (@key, @taskId, @file, @prompt)');

exports.get = key => {
  const row = read.get(key);
  if (row?.file && !fs.existsSync(path.join(videoDir, row.file))) row.file = null;
  return row;
};

exports.save = (plan, taskId = null, file = null) =>
  write.run({ key: plan.key, taskId, file, prompt: plan.prompt });
