import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createApp } from '../src/server.js';
import { freeName, kindOf } from '../ui/src/features/new-agent/own-words.ts';
import { quietRunner, testFolder } from './test-desk.js';

test('an agent is made with the face the person picked, and a face the desk does not know is refused', async () => {
  const { dir, remove } = testFolder('new-agent'), app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner });
  const make = data => fetch(`http://127.0.0.1:${app.server.address().port}/api/specialists`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify({ purpose: 'Drafts posts', ...data }) }).then(async answer => ({ ok: answer.ok, ...await answer.json() }));
  try {
    const made = await make({ name: 'Writer', avatar: 'a:18' });
    assert.equal(made.avatar, 'a:18'); assert.equal(app.store.get('specialist', made.id).avatar, 'a:18', 'and it keeps it');
    for (const avatar of ['a:128', 'a:-1', 'smile', 'https://example.com/face.png', '../a:1']) {
      const refused = await make({ name: 'Other', avatar });
      assert.equal(refused.ok, false, avatar); assert.match(refused.error, /Pick one of the avatars/);
    }
    assert.deepEqual(app.store.list('specialist').filter(item => item.kind !== 'main').map(item => item.name), ['Writer'], 'nobody is made with a wrong face');
    assert.match((await make({ name: 'No pick' })).avatar, /^a:\d+$/, 'without a pick the desk gives a free one');
  } finally { await app.close(); remove(); }
});

const ASKED = {
  email: ['Answer my emails every morning', '매일 아침 이메일에 답장해 줘', 'ឆ្លើយអ៊ីមែលខ្ញុំរាល់ព្រឹក'],
  booking: ['Remind people of their appointment', '예약 관리해 줘', 'កត់ការណាត់ជួបរបស់ខ្ញុំ'],
  english: ['Study English with me', '영어 공부 같이 하자', 'រៀនភាសាអង់គ្លេសជាមួយខ្ញុំ'],
  korean: ['Teach me Korean', '한국어 가르쳐 줘', 'បង្រៀនភាសាកូរ៉េ'],
  video: ['Make TikTok clips', '유튜브 영상 만들어 줘', 'ធ្វើវីដេអូខ្លី'],
  money: ['Keep my receipts', '이번 달 지출 정리해 줘', 'កត់ចំណាយប្រចាំខែ'],
  trip: ['Plan our trip to Kampot', '제주도 여행 계획 짜 줘', 'រៀបផែនការដំណើរទៅកំពត'],
  meal: ['What do we eat tonight', '오늘 저녁밥 뭐 먹지', 'ចម្អិនម្ហូបអ្វីថ្ងៃនេះ'],
  page: ['Build a landing page', '홈페이지 만들어 줘', 'បង្កើតគេហទំព័រ'],
  code: ['Fix the bug in my app', '코드 버그 고쳐 줘', 'ដំណើរការកម្មវិធីរបស់ខ្ញុំ'],
  picture: ['Draw a logo', '로고 그려 줘', 'គូររូបភាព'],
  notes: ['Turn meeting notes into to-dos', '회의 메모 정리해 줘', 'កំណត់ចំណាំប្រជុំ'],
  study: ['Help me with my homework', '시험 공부 도와줘', 'ជួយកិច្ចការផ្ទះរបស់កូន'],
  write: ['Write a short story', '블로그 글을 써 줘', 'សរសេររឿងខ្លី'],
  '': ['Water my plants', '화분에 물 주기', 'ខ្ញុំសប្បាយចិត្ត'],
};
test('own words find who fits them in English, Korean and Khmer, and words nobody knows find the general helper', () => {
  for (const [kind, said] of Object.entries(ASKED)) assert.deepEqual(said.map(kindOf), [kind, kind, kind], said.join(' / '));
});

test('a name that is taken gets the next number, also when only its signs differ', () => {
  assert.equal(freeName('Trip Planner', ['Writer']), 'Trip Planner');
  assert.equal(freeName('Trip Planner', ['trip-planner', 'Trip Planner 2']), 'Trip Planner 3');
  assert.equal(freeName('여행 플래너', ['여행 플래너']), '여행 플래너 2');
  assert.ok(freeName('W'.repeat(40), ['W'.repeat(40)]).length <= 40, 'the desk takes no longer name');
});
