import test from 'node:test';
import assert from 'node:assert/strict';
import { hourText, minutesAround, readTime, saidTime, spanOf, stepTime, timeText } from '../ui/src/design/clock.ts';

test('a time is written in the picked language', () => {
  assert.equal(timeText('22:00', 'en-US'), '10:00 PM'); assert.equal(timeText('22:00', 'ko-KR'), '오후 10:00');
  assert.equal(timeText('00:05', 'en-US'), '12:05 AM'); assert.equal(hourText(22, 'en-US'), '10 PM'); assert.equal(hourText(9, 'ko-KR'), '오전 9시');
  assert.equal(saidTime('09:00', 'en-US'), '9:00 AM'); assert.equal(saidTime('09:00', 'ko-KR'), '오전 9:00'); assert.equal(saidTime('16:05', 'km-KH'), '4:05 PM');
});

test('every time reads back as it was written, in each language', () => {
  for (const place of ['en-US', 'ko-KR', 'km-KH']) for (let minute = 0; minute < 24 * 60; minute += 7) {
    const value = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
    for (const before of ['09:00', '21:00']) assert.equal(readTime(timeText(value, place), before), value, `${place} ${value}`);
  }
});

test('a time is understood however it is typed', () => {
  const typed = { '22': '22:00', '2230': '22:30', '930': '09:30', '10pm': '22:00', '10:00 PM': '22:00', '10 p.m.': '22:00', '7a': '07:00', '12am': '00:00', '12 pm': '12:00', '0800': '08:00',
    '8.15': '08:15', '오후 10': '22:00', '오전 9시 30분': '09:30', '២២:៣០': '22:30', '0': '00:00' };
  for (const [text, value] of Object.entries(typed)) assert.equal(readTime(text, '09:00'), value, text);
  assert.equal(readTime('8', '22:00'), '20:00', 'the half of the day stays'); assert.equal(readTime('08:00', '22:00'), '08:00');
  for (const wrong of ['', 'soon', '25', '10:75', '22am', '1 2 3', '10:00 am pm']) assert.equal(readTime(wrong, '09:00'), null, wrong);
});

test('stepping goes round, and the minutes leave the hour alone', () => {
  assert.equal(stepTime('23:10', 'hour', 1), '00:10'); assert.equal(stepTime('00:00', 'hour', -1), '23:00'); assert.equal(stepTime('10:59', 'minute', 1), '10:00');
  assert.equal('오후 10:05'.slice(...spanOf('오후 10:05', 'hour')), '10'); assert.equal('10:05 PM'.slice(...spanOf('10:05 PM', 'minute')), '05');
  assert.equal(minutesAround('10:07').length, 13); assert.equal(minutesAround('10:05').length, 12);
});
