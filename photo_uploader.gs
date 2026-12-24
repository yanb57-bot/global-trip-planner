/**
 * 全球旅遊互動行程規劃地圖 — Google Drive 照片自動分類上傳後端 (photo_uploader.gs)
 * 部署步驟：
 * 1. 建立 Google Drive 根資料夾，複製網址尾端的 ID。
 * 2. https://script.google.com/ 新增專案並貼上本檔。
 * 3. 專案設定 → 指令碼屬性 新增：ROOT_FOLDER_ID、UPLOAD_TOKEN；選填 ALLOWED_START、ALLOWED_END、DAILY_LIMIT。
 * 4. 部署為網頁應用程式（執行身分：我；誰可以存取：所有人）。
 */
function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function sanitizeName(name) {
  return String(name || '未分類').replace(/[\\/:*?"<>|\r\n]/g, '_').trim().slice(0, 60) || '未分類';
}
function getOrCreateSubFolder(parent, name) {
  var safe = sanitizeName(name);
  var it = parent.getFoldersByName(safe);
  return it.hasNext() ? it.next() : parent.createFolder(safe);
}
function checkMagicBytes(bytes, mime) {
  if (!bytes || bytes.length < 12) return false;
  var b0 = bytes[0] & 0xFF, b1 = bytes[1] & 0xFF, b2 = bytes[2] & 0xFF, b3 = bytes[3] & 0xFF;
  if (mime === 'image/jpeg') return b0 === 0xFF && b1 === 0xD8 && b2 === 0xFF;
  if (mime === 'image/png') return b0 === 0x89 && b1 === 0x50 && b2 === 0x4E && b3 === 0x47;
  if (mime === 'image/webp') {
    var r = String.fromCharCode(b0, b1, b2, b3);
    var w = String.fromCharCode(bytes[8] & 0xFF, bytes[9] & 0xFF, bytes[10] & 0xFF, bytes[11] & 0xFF);
    return r === 'RIFF' && w === 'WEBP';
  }
  return false;
}
function checkDateWindow(props) {
  var startStr = (props.getProperty('ALLOWED_START') || '').trim();
  var endStr = (props.getProperty('ALLOWED_END') || '').trim();
  if (!startStr && !endStr) return { ok: true };
  var today = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
  if (startStr && today < startStr) return { ok: false, msg: '尚未進入允許上傳日期（' + startStr + ' 起）' };
  if (endStr && today > endStr) return { ok: false, msg: '已超過允許上傳日期（' + endStr + ' 止）' };
  return { ok: true };
}
function doGet() {
  return jsonOut({ ok: true, service: 'global-trip-photo-uploader', version: '2.0' });
}
function doPost(e) {
  try {
    var props = PropertiesService.getScriptProperties();
    var rootId = (props.getProperty('ROOT_FOLDER_ID') || '').trim();
    var expectedToken = (props.getProperty('UPLOAD_TOKEN') || '').trim();
    if (!rootId || !expectedToken) return jsonOut({ ok: false, error: '尚未設定 ROOT_FOLDER_ID 或 UPLOAD_TOKEN' });
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (String(body.token || '') !== expectedToken) return jsonOut({ ok: false, error: '上傳密碼錯誤' });
    if (body.action === 'ping') {
      var testRoot = DriveApp.getFolderById(rootId);
      return jsonOut({ ok: true, folderName: testRoot.getName(), folderUrl: testRoot.getUrl(), dateCheck: checkDateWindow(props) });
    }
    var win = checkDateWindow(props);
    if (!win.ok) return jsonOut({ ok: false, error: win.msg });
    var today = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
    var key = 'COUNT_' + today;
    var cur = Number(props.getProperty(key) || '0');
    var dailyMax = Math.max(10, Number(props.getProperty('DAILY_LIMIT') || '200'));
    if (cur >= dailyMax) return jsonOut({ ok: false, error: '已達今日上傳上限（' + dailyMax + ' 張）' });
    var mime = String(body.mimeType || 'image/jpeg').toLowerCase();
    var allowed = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
    if (!allowed[mime]) return jsonOut({ ok: false, error: '不支援的圖片格式：' + mime });
    var b64 = String(body.dataBase64 || '');
    if (!b64 || b64.length > 8.5 * 1024 * 1024) return jsonOut({ ok: false, error: '圖片缺失或超過 6 MB' });
    var bytes = Utilities.base64Decode(b64);
    if (bytes.length > 6 * 1024 * 1024 || !checkMagicBytes(bytes, mime)) return jsonOut({ ok: false, error: '檔案驗證失敗' });
    var rootFolder = DriveApp.getFolderById(rootId);
    var tripFolder = body.tripName ? getOrCreateSubFolder(rootFolder, body.tripName) : rootFolder;
    var dayLabel = sanitizeName('D' + (body.day || 1) + '_' + (body.dayTitle || '行程'));
    var spotLabel = sanitizeName(body.spotName || '未分類景點');
    var spotFolder = getOrCreateSubFolder(getOrCreateSubFolder(tripFolder, dayLabel), spotLabel);
    var ts = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyyMMdd_HHmmss');
    var file = spotFolder.createFile(Utilities.newBlob(bytes, mime, ts + '_' + Math.floor(Math.random() * 900 + 100) + allowed[mime]));
    props.setProperty(key, String(cur + 1));
    return jsonOut({ ok: true, fileName: file.getName(), fileUrl: file.getUrl(), folderUrl: spotFolder.getUrl(), folderName: dayLabel + ' / ' + spotLabel, todayCount: cur + 1 });
  } catch (err) {
    return jsonOut({ ok: false, error: String((err && err.message) || err) });
  }
}
