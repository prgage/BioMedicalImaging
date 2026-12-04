import { EXAMS, EXAM_TYPES, TOPICS } from '../public/assets/core.js';

export const MAX_BODY_BYTES = 1024 * 1024;
const topicIds = TOPICS.map(topic => topic.id);
const unsafeKeys = new Set(['__proto__', 'constructor', 'prototype']);
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(value) && !unsafeKeys.has(value);
const integer = (value, minimum = 0, maximum = 1e9) => Number.isSafeInteger(value) && value >= minimum && value <= maximum;
const text = value => typeof value === 'string' && value.length <= 8000;
const date = value => typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value));
const object = value => value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
function requireValue(condition) { if (!condition) throw new Error('Invalid progress data. Refresh the page and try again.'); }
function list(value, choices, maximum = choices.length) {
  requireValue(Array.isArray(value) && value.length <= maximum && new Set(value).size === value.length && value.every(item => choices.includes(item)));
  return [...value];
}
function record(value, validate, maximum = 5000) {
  requireValue(object(value) && Object.keys(value).length <= maximum);
  return Object.fromEntries(Object.entries(value).map(([id, item]) => {
    requireValue(validId(id));
    return [id, validate(item, id)];
  }));
}
function normalizeProgress(value) {
  requireValue(object(value) && value.version === 1);
  const questions = record(value.questions, item => {
    requireValue(object(item) && integer(item.attempts) && integer(item.correct, 0, item.attempts) && typeof item.lastCorrect === 'boolean' && date(item.lastSeen));
    return { attempts: item.attempts, correct: item.correct, lastCorrect: item.lastCorrect, lastSeen: item.lastSeen };
  });
  requireValue(Array.isArray(value.sessions) && value.sessions.length <= 100);
  const sessions = value.sessions.map(item => {
    requireValue(object(item) && validId(item.id) && ['practice', 'study', 'exam'].includes(item.mode) && integer(item.total, 1, 5000) && integer(item.correct, 0, item.total) && date(item.date));
    return { id: item.id, mode: item.mode, total: item.total, correct: item.correct, topics: list(item.topics, topicIds), date: item.date };
  });
  requireValue(Array.isArray(value.days) && value.days.length <= 10000 && value.days.every(day => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && new Date(day).toISOString().slice(0, 10) === day));
  return { version: 1, questions, sessions, days: [...new Set(value.days)] };
}
function normalizeSession(value) {
  if (value === null) return null;
  requireValue(object(value) && validId(value.id) && ['practice', 'exam'].includes(value.mode));
  requireValue(Array.isArray(value.ids) && value.ids.length > 0 && value.ids.length <= 5000 && value.ids.every(validId) && new Set(value.ids).size === value.ids.length);
  requireValue(integer(value.position, 0, value.ids.length - 1) && integer(value.started, 0, 8640000000000000));
  requireValue(value.deadline === null || integer(value.deadline, value.started, 8640000000000000));
  requireValue(value.mode === 'exam' ? value.deadline !== null : value.deadline === null);
  const ids = new Set(value.ids);
  const checkId = id => requireValue(ids.has(id));
  const strings = item => {
    requireValue(Array.isArray(item) && item.length <= 100 && item.every(text));
    return [...item];
  };
  const responses = record(value.responses, (item, id) => { checkId(id); requireValue(text(item) || Array.isArray(item)); return Array.isArray(item) ? strings(item) : item; });
  const checked = record(value.checked, (item, id) => { checkId(id); requireValue(typeof item === 'boolean'); return item; });
  const orders = record(value.orders, (item, id) => { checkId(id); return strings(item); });
  const options = record(value.options, (item, id) => { checkId(id); return strings(item); });
  return { id: value.id, mode: value.mode, ids: [...value.ids], topics: list(value.topics, topicIds), position: value.position, responses, checked, orders, options, started: value.started, deadline: value.deadline };
}
function normalizePreferences(value, exam) {
  requireValue(object(value));
  requireValue(['10', '20', 'all'].includes(value.count) && ['10', '20', '40'].includes(value.examCount) && ['15', '30', '60'].includes(value.duration));
  const topics = TOPICS.filter(topic => topic.exam === exam).map(topic => topic.id);
  return { topics: list(value.topics, topics), types: list(value.types, EXAM_TYPES[exam]), count: value.count, examCount: value.examCount, duration: value.duration };
}
function normalizeSettings(value) {
  const settings = normalizePreferences(value, 'midterm');
  if (Object.hasOwn(value, 'exam')) {
    requireValue(Object.keys(EXAMS).includes(value.exam));
    settings.exam = value.exam;
  }
  if (Object.hasOwn(value, 'final')) settings.final = normalizePreferences(value.final, 'final');
  return settings;
}
export function normalizeSnapshot(value) {
  requireValue(object(value));
  return { progress: normalizeProgress(value.progress), session: normalizeSession(value.session), settings: normalizeSettings(value.settings) };
}
