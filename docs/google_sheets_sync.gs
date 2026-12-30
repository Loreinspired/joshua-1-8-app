/**
 * Joshua 1:8 Command v2.0.0 - Permanent Google Sheets Sync Endpoint
 *
 * Setup (takes ~60 seconds):
 * 1. Open your Google Sheet: "Joshua 1:8 Permanent Accountability Ledger".
 * 2. Go to Extensions -> Apps Script.
 * 3. Replace the default code with this entire file and click Save.
 * 4. Click Deploy -> New deployment -> Select type: Web app.
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 5. Copy the Web app URL (ends in /exec) and paste it into the Ledger tab
 *    inside Joshua 1:8 Command on your Redmi A3.
 */

var SYNC_TOKEN = 'j18_sync_2027';

function doGet(e) {
  return jsonOut({ ok: true, service: 'Joshua 1:8 Permanent Accountability Ledger' });
}

function doPost(e) {
  try {
    var payload = JSON.parse(e.postData.contents || '{}');
    if (payload.token !== SYNC_TOKEN) {
      return jsonOut({ ok: false, error: 'Unauthorized' });
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var syncedIds = [];

    // 1. Prayer_Sessions
    if (Array.isArray(payload.prayer_sessions) && payload.prayer_sessions.length > 0) {
      var shP = ss.getSheetByName('Prayer_Sessions');
      var existingP = getColASet(shP);
      payload.prayer_sessions.forEach(function (r) {
        if (!r.id) return;
        var row = [
          r.id,
          r.date || '',
          r.start_wat || '',
          r.end_wat || '',
          Number(r.duration_min || 0),
          r.mode || 'strict',
          Number(r.longest_focus_sec || 0),
          Number(r.first_sway_sec || 0),
          Number(r.avg_focus_sec || 0),
          Number(r.nudges || 0),
          Number(r.resets || 0),
          r.voice_matched ? 'Yes' : 'Standard',
          r.focus_spans || ''
        ];
        upsertById(shP, existingP, r.id, row);
        syncedIds.push(r.id);
      });
    }

    // 2. Word_Activity
    if (Array.isArray(payload.word_activity) && payload.word_activity.length > 0) {
      var shW = ss.getSheetByName('Word_Activity');
      var existingW = getColASet(shW);
      payload.word_activity.forEach(function (r) {
        if (!r.id) return;
        var row = [
          r.id,
          r.date || '',
          r.time_wat || '',
          r.activity || '',
          r.title || '',
          Number(r.minutes || 0),
          r.source || 'Auto'
        ];
        upsertById(shW, existingW, r.id, row);
        syncedIds.push(r.id);
      });
    }

    // 3. Craft_Reading
    if (Array.isArray(payload.craft_reading) && payload.craft_reading.length > 0) {
      var shC = ss.getSheetByName('Craft_Reading');
      var existingC = getColASet(shC);
      payload.craft_reading.forEach(function (r) {
        if (!r.id) return;
        var row = [
          r.id,
          r.date || '',
          r.time_wat || '',
          r.book_title || '',
          Number(r.minutes || 0),
          r.note || ''
        ];
        upsertById(shC, existingC, r.id, row);
        syncedIds.push(r.id);
      });
    }

    // 4. Daily_Direction
    if (Array.isArray(payload.daily_direction) && payload.daily_direction.length > 0) {
      var shD = ss.getSheetByName('Daily_Direction');
      var existingD = getColASet(shD);
      payload.daily_direction.forEach(function (r) {
        if (!r.date) return;
        var row = [
          r.date,
          Number(r.tongues_min || 0),
          Number(r.word_min || 0),
          Number(r.craft_min || 0),
          Number(r.total_min || 0),
          Number(r.target_min || 180),
          Number(r.completion_pct || 0),
          r.carryover_next_day || '',
          r.direction_status || ''
        ];
        upsertById(shD, existingD, r.date, row);
      });
    }

    return jsonOut({ ok: true, syncedIds: syncedIds, count: syncedIds.length });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}

function getColASet(sheet) {
  var map = {};
  if (!sheet) return map;
  var last = sheet.getLastRow();
  if (last < 2) return map;
  var vals = sheet.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < vals.length; i++) {
    var key = String(vals[i][0] || '');
    if (key) map[key] = i + 2;
  }
  return map;
}

function upsertById(sheet, existingMap, id, row) {
  if (!sheet) return;
  if (existingMap[id]) {
    sheet.getRange(existingMap[id], 1, 1, row.length).setValues([row]);
  } else {
    sheet.appendRow(row);
    existingMap[id] = sheet.getLastRow();
  }
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
