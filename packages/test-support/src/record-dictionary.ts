import { utf8 } from '@ensydo/kernel';

/**
 * The preset dictionary of record format 3 (record-crypto.ts, payload schema 4): text that records share (their
 * JSON skeleton, field names, common values), so even a small record compresses well. Part of
 * the format: changing it means a new format version, or records written with it can't be read.
 * Deflate looks back at most 32 KiB, and the end of the dictionary is the cheapest to refer to,
 * so the most common text comes last.
 */
const TEXT = [
  // Rarer record types and fields first.
  '{"type":"calendar","schema":4,"t":"0mv","fields":{"name":"","color":"","source":{"kind":"ics","url":"https://"},"inToday":true,"order":"a0"}}',
  '{"type":"filter","schema":4,"t":"0mv","fields":{"name":"","order":"a0","rules":{"tags":[],"lists":[],"priorities":[],"status":"open"}}}',
  '{"type":"habit","schema":4,"t":"0mv","fields":{"name":"","goal":{"per":"day","count":1,"days":[1,2,3,4,5]},"order":"a0","startDate":"2026-',
  '"checkins":{"2026-10-18":{"t":"0mv","fields":{"count":1}}}',
  '{"type":"profile","schema":4,"t":"0mv","fields":{"name":"","initials":"","avatar":"data:image/webp;base64,","nameFromOidc":true,"avatarFromOidc":true,"avatarHash":""}}',
  '{"type":"contact","schema":4,"t":"0mv","fields":{"userId":"","email":"","publicKey":"","verified":true,"profile":""}}',
  '{"type":"settings","schema":4,"t":"0mv","fields":{"accent":"violet","tagColors":{},"timeFormat":"24","weekStart":"mon"}}',
  '{"type":"placement","schema":4,"t":"0mv","fields":{"list":"","parent":""}}',
  '{"type":"read","schema":4,"t":"0mv","fields":{"item":"","at":"2026-10-18T',
  '{"type":"key","schema":4,"spaceId":"","version":1,"key":"","t":"0mv',
  '"attachments":{"":{"t":"0mv","fields":{"name":"","type":"image/jpeg","size":0,"key":"","addedAt":"2026-10-18T"}}}',
  '{"type":"comment","schema":4,"t":"0mv","fields":{"item":"","body":"","author":"","createdAt":"2026-10-18T","editedAt":"2026-10-18T',
  '{"type":"list","schema":4,"t":"0mv","fields":{"name":"Inbox","order":"a0","inbox":true,"color":"blue","tint":"blue","icon":"lucide:list","layout":"board","view":{"group":"section","sort":"manual","dir":"asc"},"description":""}}',
  '{"type":"section","schema":4,"t":"0mv","fields":{"name":"","order":"a0","deletedAt":"2026-10-18T',
  // Items: by far the most records.
  '"checklistMode":true,"checklist":{"":{"t":"0mv","fields":{"text":"","order":"a0","done":"2026-10-18T',
  '"repeat":{"freq":"weekly","interval":1,"days":[1]},"repeatEnd":{"left":1},"reminders":[0],"snoozedUntil":"2026-10-18T',
  '"deadline":{"date":"2026-10-18","time":null},"deadlineReminders":[0],"someday":true,"duration":30,"evening":true,"formerIds":[""]',
  '"pinnedAt":"2026-10-18T","assignee":"","section":"","parent":"","kind":"note","body":"","deletedAt":"2026-10-18T',
  ',"ts":{"completedAt":"0mv","title":"0mv',
  '"completedAt":"2026-10-18T","priority":3,"tags":["work"],"due":{"date":"2026-10-18","time":null}',
  '{"type":"item","schema":4,"t":"0mv","fields":{"title":"","order":"a0',
].join('');

export const RECORD_DICTIONARY = utf8(TEXT);
