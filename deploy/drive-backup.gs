/**
 * Keeps AutoTrader's encrypted backup in Google Drive. Paste into a new project at script.google.com.
 * It runs as you, so no other service gets access to your Drive. It cannot open the files it stores.
 * Fill in the two lines, then run setup() once and approve.
 */
const SERVER = 'PASTE THE Server ADDRESS HERE';
const TOKEN = 'PASTE THE DRIVE SCRIPT KEY HERE';
const FOLDER = 'AutoTrader PRO Backup';

function setup() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'nightly').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('nightly').timeBased().everyDays(1).atHour(4).inTimezone('Asia/Jerusalem').create();
  save(true);
}
/** Every night without prices and strategy scores, which can be rebuilt; on Saturdays everything. */
function nightly() { save(new Date().getDay() === 6); }

function save(all) {
  const r = UrlFetchApp.fetch(SERVER.replace(/\/$/, '') + '/api/backup' + (all ? '?all=1' : ''), { headers: { 'x-backup-token': TOKEN }, muteHttpExceptions: true });
  const bytes = r.getContent();
  if (r.getResponseCode() !== 200 || bytes.length < 100000 || Utilities.newBlob(bytes.slice(0, 4)).getDataAsString() !== 'ATB1') throw new Error('Backup failed: HTTP ' + r.getResponseCode());
  const found = DriveApp.getFoldersByName(FOLDER), folder = found.hasNext() ? found.next() : DriveApp.createFolder(FOLDER);
  const kind = all ? 'autotrader-full-' : 'autotrader-daily-';
  folder.createFile(Utilities.newBlob(bytes, 'application/octet-stream', kind + Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'yyyy-MM-dd-HHmm') + '.atb'));
  // keep the newest 14 daily and 6 full files; only files with these names are ever moved to the trash
  const mine = []; for (const it = folder.getFiles(); it.hasNext();) { const f = it.next(); if (f.getName().indexOf(kind) === 0) mine.push(f); }
  mine.sort((a, b) => (a.getName() < b.getName() ? 1 : -1)).slice(all ? 6 : 14).forEach(f => f.setTrashed(true));
}
