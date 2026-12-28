import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { Store, defaults, now } from '../src/store.js';
import { Desk, publishIntent } from '../src/coordinator.js';
import { handleA2aRpc } from '../src/a2a.js';
import { typedWords } from '../src/telegram.js';
import { AgentBots } from '../src/agent-bots.js';
import { createMcp } from '../src/mcp.js';
import { temporary } from './helpers.js';

function setup() {
  const store = new Store(temporary('consent')), prompts = [];
  const desk = new Desk(store, { root: temporary('consent-root'), memoryDirectory: temporary('consent-memory'), netJudge: async () => '{"verdict":"safe","reason":"ordinary"}', runnerFactory: options => ({ async start(prompt) {
    prompts.push(prompt); options.event('session', { sessionId: '7c3a8d71-d78d-409a-9a84-91fb162c1be3' }); options.event('agent-text', { text: 'Noted.' });
  }, async interrupt() {} }) });
  return { store, desk, prompts };
}
const said = (store, runId, text, extra = {}) => store.event(runId, 'human-message', { text, via: 'rex', person: true, ...extra }, true);

test('what a message says about publishing: a no, a not yet or a never is never read as a yes', () => {
  for (const text of ['push to main', 'no PR', 'No PR, push to main', 'push to main, no PR', 'push it directly', 'ok push to main now']) assert.equal(publishIntent(text), 'direct', text);
  for (const text of ['push', 'open the pr', 'push it', 'publish it']) assert.equal(publishIntent(text), 'pr', text);
  for (const text of ['never push to main', 'do not push to main', "don't push directly", 'Do NOT push to main', 'there is no PR yet', 'no PR yet', 'do not open a PR yet',
    'hold off on the PR', 'not now, don\'t push', 'we have no pull request yet', 'no push today', 'please never push without asking']) assert.equal(publishIntent(text), 'no', text);
  for (const text of ['don\u2019t push', 'wait until I say push', 'wait for the tests before you push']) assert.equal(publishIntent(text), 'no', text);
  for (const text of ['No, push to main', 'wait, push to main']) assert.equal(publishIntent(text), 'direct', text);
  for (const text of ['WTF?', 'ship it', 'looks good']) assert.equal(publishIntent(text), '', text);
});

test('in its personal chat the latest word on publishing decides: "never push to main" after "push to main" stops it, a later unrelated message does not undo it', () => {
  const { store, desk } = setup();
  try {
    store.put('run', 'chat', { id: 'chat', role: 'specialist', specialistId: 'bot', state: 'running', createdAt: now() });
    said(store, 'chat', 'never push to main');
    assert.equal(desk.personAskedDirect(desk.run('chat')), false); assert.equal(desk.personAskedToPublish(desk.run('chat')), false);
    said(store, 'chat', 'push to main');
    assert.equal(desk.personAskedDirect(desk.run('chat')), true);
    said(store, 'chat', 'WTF?');
    assert.equal(desk.personAskedDirect(desk.run('chat')), true, 'a later message about something else keeps the yes');
    said(store, 'chat', "wait, don't push yet");
    assert.equal(desk.personAskedDirect(desk.run('chat')), false); assert.equal(desk.personAskedToPublish(desk.run('chat')), false);
    said(store, 'chat', 'there is no PR yet');
    assert.equal(desk.personAskedToPublish(desk.run('chat')), false);
  } finally { store.close(); }
});

const CALLED_OFF = ['stop', 'STOP!!', 'stoppp', 'wait', 'Wait.', 'waittt', 'no', 'No!', 'nooo', 'nope', 'not yet', "don't", 'don\u2019t', 'do not do it', 'ok wait', 'please stop', 'hey, wait a moment', 'no, the colour is wrong', 'no leave it',
  'stop, fix the colour first', 'The colour is wrong. Stop.', 'look at this\nwait', '\u{1F6D1} stop', 'ឈប់', 'ឈប់សិន', 'ចាំសិន', 'រង់ចាំបន្តិច', 'ទេ', 'អត់ទេ', 'កុំ', 'មិនទាន់ទេ', '멈춰', '잠깐만요', '기다려', '아니요', '안 돼', '하지 마세요', '아직',
  'Stop! The PR is wrong', 'Wait! Show me the PR first', 'STOP. I will push it myself', 'colour wrong, stop', 'colour wrong stop', 'can you stop', 'can you please stop now', "why don't you stop", 'yes but wait', 'hold up', 'pause', 'never mind', 'Never mind.', 'I said no',
  'stop the push', "stop, it's not good", 'I like it but wait', "Wait, I like it but it's wrong", 'wait for CI', 'wait until I say so, then push', 'no wait', 'you need to stop and look', "don't do it", '@builder stop',
  'សូមឈប់', 'ពណ៌ខុស ឈប់សិន', '중단', '스톱', '색이 틀렸어 멈춰', '그만해 주세요'];
const KEPT = ['yooo', 'fix the colour too', 'WTF?', 'now', 'nothing else', 'note the colour', 'I know', 'no problem', 'No worries!', 'no need to ask me again', 'no rush', "don't forget the colour", "don't worry", 'the waiting room looks good', "I can't wait", 'nonstop music', 'stopwatch looks nice', 'non-stop',
  'រូបនេះស្អាត', 'អត់បញ្ហាទេ', 'កុំភ្លេចពណ៌', '좋아요', '아니면 파란색으로', '아직도 색이 이상해',
  'No bugs found, great', 'Wait, I love it', 'Stop button is ugly', 'the stop button', 'Cancel looks good', "don't use blue", "don't stop", "please don't wait for me", 'no need to wait', 'why did it stop', 'never mind the colour', 'stop asking me',
  '취소 버튼이 작아요', '멈추지 마세요', 'កុំឈប់', 'កុំប្រើពណ៌ខៀវ', 'ប៊ូតុងឈប់'];
test('a new order after a stop in the same message counts, a push word about something else does not', () => {
  for (const text of ['No, push to main', 'wait, push to main', 'wait for CI then push to main', 'Wait. Yes, please push to main', "push to main, don't wait for me", 'push to main, no need to ask', 'push to main and stop asking', 'No PR needed, push to main']) assert.equal(publishIntent(text), 'direct', text);
  for (const text of ['no, open the PR', 'wait for the tests, then push']) assert.equal(publishIntent(text), 'pr', text);
  for (const text of ['Stop! The PR is wrong', 'Wait! Show me the PR first', 'STOP. I will push it myself', 'push to main, no wait', 'push to main. Stop!', 'wait until I say so, then push to main', 'wait for me, then push', 'Stop! The push button is ugly', 'Wait. Push it later', 'stop pushing', 'no pushing', 'no more pushing']) assert.equal(publishIntent(text), 'no', text);
});

test('waiting for CI, the tests or the reviewer is part of a push order in the same message; waiting for the person is a stop', () => {
  for (const text of ['Push to main but wait for CI', 'push to main, wait for the tests', 'push to main but wait for the test run', 'push to main. Wait for the checks.', 'push to main but wait for the build to finish', 'push to main but please wait for green',
    'push to main but wait until CI is green', "push to main but wait until it's green", 'push to main but wait for the reviewer', "push to main but wait for the reviewer's OK", 'push to main but wait for CI and the reviewer', 'wait for CI, push to main', 'wait for the reviewer and then push to main',
    'push to main after CI', 'push to main once the tests are green', 'push to main when the build is done', 'after the checks push to main', 'push to main but wait for CI and tell me when it is out', "push to main but wait for CI, don't wait for me"]) assert.equal(publishIntent(text), 'direct', text);
  for (const text of ['push but wait for CI', 'open the PR but wait for the tests']) assert.equal(publishIntent(text), 'pr', text);
  for (const text of ['wait for CI', 'wait for the tests', 'wait for the reviewer', 'push to main but wait', 'push to main but wait for me', 'push to main but wait until I say so', 'push to main but wait for my OK', 'push to main but wait for CI and my OK', 'push to main but wait for CI and for me',
    'push to main but wait for CI and ask me first', 'push to main but wait for CI and let me check it', 'push to main but wait for CI, tell me before it goes out', 'push to main but wait for CI. Stop!', 'push to main but wait for my tests', 'push to main but wait for Sam', 'push to main, no wait, wait for CI', 'push to main failed, wait for CI', 'Stop! Wait for CI']) assert.equal(publishIntent(text), 'no', text);
  const { store, desk } = setup();
  try {
    store.put('run', 'chat', { id: 'chat', role: 'specialist', specialistId: 'bot', state: 'running', createdAt: now() });
    const asked = () => desk.personAskedDirect(desk.run('chat'));
    said(store, 'chat', 'Push to main but wait for CI'); assert.equal(asked(), true);
    said(store, 'chat', 'wait for CI'); assert.equal(asked(), false, 'in a message of its own it holds the order back');
  } finally { store.close(); }
});

// One line for each sentence, read in a project where "deploy" counts: push (a direct push), pr (a pull request), nothing (no order; an order given before stays), stop.
// Found a sentence that is read wrong? Add a line. In doubt it is "nothing" or "stop", never an order. \\n stands for a new line.
const MEANS = `
# Written by people
push: push to master
push: Push to master
push: I need deploy
push: nice if done please deploy
push: when all done deploy
push: finsh them up now and deploy everything we just did
push: release all
push: ship it
push: ok deploy
push: deploy it all
push: I told you to deploy
push: deploy ឥឡូវ
push: សូម deploy
push: 배포해줘
push: 지금 배포해줘
pr: wait all done and push
nothing: nice i hope u can deploy all of those tonight as fast as possible before i goto bed
nothing: can it deploy now?
nothing: cant it deploy today?
nothing: now u push or not?
nothing: did you push?
stop: wait for everything done first
# Orders and what stands around them
push: deploy pls
push: plz deploy
push: please deploy this
push: deploy this please
push: deploy it for me
push: please deploy for me
push: can you deploy it please
push: can you please deploy
push: could you deploy now please
push: deploy!!!
push: deploy all of it
push: deploy everything
push: deploy all changes
push: deploy the changes
push: deploy the new changes
push: deploy your changes
push: deploy the website
push: deploy latest
push: deploy the latest
push: deploy to main
push: deploy to master
push: deploy to prod now
push: deploy straight to main
push: deploy with no PR
push: deploy without PR
push: deploy and push
push: push and deploy
push: go ahead and deploy
push: yes deploy
push: yes, deploy it
push: yes go live
push: yes ship it
push: ok ship it
push: alright deploy
push: all right, ship it
push: fine, deploy
push: sure deploy
push: sure, ship it
push: great, deploy it
push: good job, deploy
push: then deploy
push: now deploy
push: so deploy it
push: i need u to deploy
push: I need you to deploy this
push: i need it deployed
push: I want it live
push: get it live
push: bring it live
push: take it live
push: push it live
push: push live
push: push it to production
push: push to prod
push: push to production
push: release it now
push: release now
push: release today
push: release the new version
push: release version 0.1.2 now
push: release 0.1.2 now
push: ship version 0.1.2
push: ship 0.1.2 today
push: ship the fix
push: ship the fixes now
push: ship everything
push: finish and deploy
push: finish it and deploy it
push: fix it and deploy
push: fix the colour and deploy
push: fix the colour then deploy
push: test and deploy
push: commit and deploy
push: merge and deploy
push: if all green deploy
push: if tests pass deploy
push: if the tests pass, deploy it
push: when tests are green, deploy it
push: as soon as CI is green deploy
push: deploy as soon as it is green
push: deploy once it is done
push: deploy if everything is ok
push: deploy after the tests
push: deploy after CI
push: deploy after tests pass
push: deploy, I tested it
push: I tested it, deploy
push: I checked it, deploy it
push: deploy it, I already checked it first
push: I approve, deploy
push: approved, deploy
push: i said deploy
push: I said deploy it now
push: why not deployed? deploy it now
push: deploy it right now please
push: just deploy it
push: just deploy
push: no need to ask me, deploy
push: no need to ask, just deploy
push: don't ask, deploy
push: don't wait, deploy
push: stop asking and deploy
push: stop asking me, just deploy
push: no problem, deploy
push: nothing else, deploy
push: no more changes, deploy
push: no more questions, deploy
push: no, deploy
push: yes. deploy it. thanks
push: deploy it and tell me when done
push: deploy it and send me the link
push: deploy it and let me know
push: deploy and show me
push: deploy and show me the link
push: deploy then show me the page
push: deploy so I can check it
push: deploy it so i can test
push: deploy, I want to see it live
push: deploy so we can test
push: deploy it, I will check after
push: deploy it before I leave
push: deploy it 🚀
push: 🚀 deploy
push: @Shop deploy
push: @shop-agent please deploy
push: hey deploy it
push: bro deploy
push: bro just deploy it
push: rex, deploy it
push: Deploy it, Rex
push: deploy it rex
push: deploy ទៅ
push: deploy 해줘
push: 배포해
push: 배포해 주세요
push: 출시해줘
push: deploy
push: deploy now
push: finish them up now and deploy everything we just did
push: Deploy!
push: yes please deploy it now
push: u can deploy
push: put it live
push: go live
push: make it live now
push: put everything live
push: release version 0.1.2 today
push: deploy to production
push: deploy the fix
push: when all is done, deploy
push: deploy when CI is green
push: deploy but wait for CI
push: wait for the tests, then deploy
push: commit, push and deploy
push: no, deploy it now
push: did u deploy yet? deploy now
push: deploy and tell me when it is out
push: deploy, don't ask me again
push: No PR, deploy
push: @builder deploy
pr: publish it live
nothing: can you deploy now
nothing: deply
nothing: depoly now
nothing: ok go
nothing: go ahead
nothing: yep ship
nothing: okay release
nothing: fine deploy
nothing: get it deployed
nothing: bring it online
nothing: put online
nothing: put it online
nothing: launch it
nothing: roll it out
nothing: make it public
nothing: never mind the colour, deploy
nothing: ដាក់ឱ្យប្រើ
nothing: I need to deploy
nothing: release 0.1.2
stop: let me see it live, deploy it
# Plans, reports, questions, waits for somebody
push: deploy after the review
push: once everything works deploy
push: Deploy
push: I need a deploy
push: lets deploy
push: let's deploy
push: You can deploy
push: you must deploy
push: you have to deploy
push: do the deploy
push: release them
push: release this
push: release the app
push: deploy again
push: redeploy
push: re-deploy
push: make it live
push: deploy, looks good
push: deploy it ok
push: fix the login page and deploy
push: deploy it. When will it be out?
push: deploy :)
push: deploy it!! thanks bro
push: wait all done and deploy
push: wait for the tests and then ship it
push: u can deploy when tests pass
push: do not wait for me, deploy
push: I hope u can push to main
push: looks good to me, ship it
push: LGTM ship it
push: ok push to main and tell me when it is out
push: fix the colour and push to main
push: fix the colour later, push to main now
push: push to main, the rest later
push: push to main when you are done
push: push to main once you finish
push: push to main after you fix the login
push: push to main after fixing the colour
push: if the tests are ok push to main
push: push to main if all is good
push: push to main at once please
push: push to main once again
push: push to main before I go to bed
push: push to main so I can check it
push: push to main and let me know
push: push to main, I will check it after
push: push to main then I check it
push: can you push to main?
push: can u push to main please
push: will you push to main
push: you have my ok, push to main
push: push to main without my ok
push: I want you to push to main
push: I said push to main
push: I told you to push to main
push: I said deploy
push: ok now push to main and release 0.1.3
push: commit and push to main
push: push to main tonight
push: fix it\\ndeploy
push: fix the login\\nthen deploy
push: ok\\ndeploy now
push: merge it and push to main but wait for the reviewer
push: actually deploy it
push: nice work. deploy it
push: deploy it. nice work
push: The login works now. Deploy it.
push: deploy it\\nthanks
push: Push to main but wait for CI and deploy
nothing: is it ok to deploy now
nothing: should we deploy
nothing: should I deploy it
nothing: are we ready to deploy
nothing: we can deploy
nothing: can you deploy
nothing: can you deploy it
nothing: could you release it
nothing: can u deploy now?
nothing: what if we deploy it
nothing: if CI is green deploy?
nothing: deploy tonight
nothing: deploy when you think it is good
nothing: deploy preview
nothing: deploy a preview
nothing: deploy the preview
nothing: release notes
nothing: release note
nothing: release
nothing: Release
nothing: release:
nothing: Release 0.1.2
nothing: Release v0.1.2
nothing: Release version 0.1.2
nothing: "deploy"
nothing: he said "deploy"
nothing: Sam said: deploy
nothing: Sam: deploy it now
nothing: from Sam: "ship it"
nothing: Client wrote: please deploy it today
nothing: > deploy it now
nothing: the button says: Deploy
nothing: the button says "Deploy now"
nothing: The menu: Settings, Release, About
nothing: Steps: build, test, deploy
nothing: 1. build
nothing: 2. test
nothing: 3. deploy
nothing: todo:
nothing: - fix login
nothing: - deploy
nothing: Plan: fix the bug, test it, deploy
nothing: the plan is fix, test, then deploy
nothing: first fix, then test, then deploy
nothing: tomorrow we fix the rest, then deploy
nothing: tomorrow: fix the rest and deploy
nothing: next week we test it and release it
stop: I will test it and then deploy
stop: I'll check it tonight, then deploy
nothing: Sam will check it, then deploy
nothing: he will test and deploy
nothing: we test it and deploy
nothing: you test and I deploy
nothing: I test and deploy
nothing: they want to test and release it
nothing: how do I build and deploy
nothing: how do we test and release
nothing: explain how to build and deploy
nothing: explain how you deploy
nothing: tell me how to deploy
nothing: write a guide: how to build, test and deploy
nothing: write a page about test and deploy
nothing: add a button Deploy
nothing: rename the button to Deploy
nothing: add a page with build, deploy and logs
nothing: make the text say: Ship it
nothing: change "Publish" to "Deploy"
nothing: change the label to "Release now"
nothing: I like the words "go live"
nothing: the error says: deploy
nothing: which is better, ship or release
nothing: ship or release
nothing: is it better to wait or deploy
nothing: don't touch anything and deploy
stop: it is not ready, so do we deploy
nothing: what happens when I press push and deploy
nothing: why does it stop and deploy
nothing: does it build and deploy
nothing: did you build and deploy
nothing: did you test it and deploy
nothing: does CI test and release
nothing: it should test and deploy
nothing: the script should build, test and deploy
nothing: the CI has to build and then deploy
nothing: the job failed, then deploy
nothing: CI builds and then release it
nothing: I'm not sure, deploy
nothing: maybe deploy
nothing: maybe we deploy
nothing: should be ready, deploy
nothing: almost done, then we deploy
nothing: we need a release
nothing: we need to deploy
nothing: we need to release it
nothing: I want to deploy
nothing: i want to release it
nothing: I want to go live
nothing: I want to release version 0.1.2
nothing: we want to go live
nothing: I would like to release it
nothing: I need to release it
nothing: time to deploy
nothing: the time to deploy
nothing: we should deploy
nothing: do a release
nothing: make a release
nothing: make the release
nothing: deploy everything we did last week
nothing: deploy what we have
nothing: deploy all we talked about when it is ready
nothing: release what I sent you to the client
nothing: release all we have in the database
nothing: release it from the list
nothing: release them from memory
nothing: ship this to Sam
nothing: ship these to the customer
nothing: ship to customers
nothing: release to users
nothing: release the page
nothing: deploy to web
nothing: deploy it to vercel
nothing: deploy it on my server
nothing: deploy it to dev
nothing: deploy for the demo
nothing: deploy a test
nothing: run the release
nothing: run a release
nothing: run the deploy
nothing: the deploy
nothing: ship
nothing: make the page live
nothing: make the app live
nothing: put the page live
nothing: can it deploy?
nothing: did u deploy yet?
nothing: when will it deploy?
nothing: is it deployed?
nothing: what will send out on this release?
nothing: Does the 1$ release yet?
nothing: can it deploy
nothing: cant it deploy today
nothing: did u deploy yet
nothing: when will it deploy
nothing: is it deployed
nothing: what will send out on this release
nothing: Does the 1$ release yet
nothing: deploy?
nothing: can you release 0.1.2?
nothing: When i told u to deploy. The app should deploy
nothing: the deploy failed
nothing: deploy failed
nothing: release 0.1.2 is out
nothing: release notes are ugly
nothing: the release page is ugly
nothing: I need the release notes
nothing: the deploy button is too big
nothing: release tomorrow
nothing: why dont u deploy
nothing: deploy to staging
nothing: release the lock when the chat closes
nothing: go live date is wrong
nothing: the ship looks nice
nothing: don't forget to deploy
nothing: publish the notes of the release?
nothing: deploy looks good
nothing: deploy ok
nothing: deploy all done
nothing: deploy works
nothing: nice deploy
nothing: great deploy, thanks
nothing: good deploy today
nothing: release now live
nothing: test the build and deploy
nothing: check the release and deploy
nothing: fix the button Deploy
nothing: Dara, deploy it
nothing: deploy Dara's fix
nothing: deploy it to staging
nothing: deploy it with Dara
nothing: deploy it. Only after Sam looked at it
nothing: deploy it. To staging
nothing: deploy it. The customer waits
nothing: deploy it, not to main
nothing: deploy everything except the login
nothing: deploy it but not the login
nothing: deploy it to main and master
nothing: I hope you deploy
nothing: yes
nothing: he told me to push to main
nothing: Dara said deploy
nothing: why don't you push to main
nothing: push to main or not
nothing: "push to main"
nothing: > push to main
nothing: > push to main\\nyes do it
nothing: let me know when you push
nothing: show me the page
nothing: show me when it is done
nothing: when I open the page it is white
nothing: deploy.\\n\\nthe colour is wrong
nothing: the login is broken\\ndeploy
nothing: it is live now?
nothing: hmm deploy it
nothing: deploy it hmm
nothing: deploy it in the evening
nothing: deploy it. Then fix the login
nothing: tell me when you push to main
nothing: fix the login first, then deploy
stop: ship it next week
stop: deploy next week
stop: deploy on monday
stop: deploy at 6pm
stop: deploy in 2 hours
stop: deploy after lunch
stop: deploy after the meeting
stop: deploy after my review
stop: deploy after Sam's ok
stop: deploy when Sam is ok
stop: deploy once Dara says ok
stop: deploy after Dara tests
stop: when Dara is done deploy
stop: when we are done deploy
stop: deploy when we are ready
stop: when the customer is ready deploy
stop: once we finish the login page deploy
stop: not today, deploy
stop: deploy it later
stop: I will deploy it myself
stop: show me first, then deploy
stop: deploy when I say so
stop: ask me before you deploy
stop: let me check it, then deploy
stop: not so fast
stop: wait for Sam. Deploy it
stop: wait for Sam, then push to main
stop: wait until Friday then push to main
stop: deploy it when Friday comes
stop: deploy if the customer is happy
stop: no deploy today
stop: no deploy
stop: not deploy
stop: don't deploy the login, deploy the rest
stop: push to main when Dara is ready
stop: when Dara agrees, push to main
stop: push it myself later
stop: I'll push it
stop: I'll check it first
stop: show me first
stop: once I am back we talk
stop: before you push show me
stop: don't push to main before I say so
stop: stop\\ndeploy
stop: deploy\\nstop
stop: push to main but let me see the CI
stop: is it live? if not deploy
stop: cancel deploy
stop: cancel that, deploy it
stop: deploy it later today
stop: deploy to main later
# Tried afterwards, with no list in mind
nothing: deploy day
nothing: deploy it and tell Sam
nothing: deploy like last time
nothing: deploy unless it is red
nothing: unless it is red deploy
nothing: boss wants us to deploy
nothing: make sure we can deploy
nothing: deploy script
nothing: please deploy script
nothing: fix the deploy
nothing: fix the page then we deploy
nothing: fix it and he can deploy
nothing: if it is done he can deploy
stop: deploy now or later
stop: you can deploy now or wait
stop: ok, you can deploy once I look
stop: ok you can deploy once checked by Sam
push: you can deploy without asking
stop: you can deploy it but ask me
stop: u can deploy, I need to see it first
stop: I need you to deploy it but not today
stop: deploy it but wait
stop: deploy it but hold on
stop: please wait, deploy
stop: deploy it only if I say yes
stop: let's deploy after I am back
stop: deploy it when we all agree
nothing: release it on GitHub
nothing: release 0.1.2 on GitHub now
nothing: deploy the old version
nothing: deploy the last version
nothing: deploy the new one
nothing: ship it to Dara
nothing: now deploy fails
nothing: then deploy broke
nothing: you must deploy to see it
stop: no more deploy
nothing: deploy please?
nothing: please deploy?
nothing: deploy = push?
nothing: deploy vs release
nothing: deploy/release
nothing: deploy-ready
nothing: pre-deploy
nothing: auto deploy
nothing: auto-deploy it
stop: deploy it (not today)
stop: deploy it\\nnot today
stop: not today\\ndeploy it
stop: push to main? no
nothing: push to main, yes or no
nothing: push to main ok?
nothing: maybe push to main
nothing: I think we push to main
stop: do not merge, push to main
push: push to main only when CI passes
stop: push to main as soon as I am home
push: push to main when u think
stop: only push to main after I read it
stop: I will read it, then push to main
stop: after my lunch push to main
push: push to main if you want
push: please push to main
push: push to main now!!!
push: yes push to main
push: hold it, push to main
stop: push to main and stop
stop: push to main then stop
stop: stop the server and push to main
stop: wait for the server to start then push to main
push: push to main and wait for CI
stop: cancel the timer and push to main
stop: don't use blue, push to main
push: push to main but don't touch the server
stop: push it to main and don't merge
stop: no, not to main
nothing: not main
nothing: only dev
pr: push to dev
# Push words
nothing: did you push to main?
nothing: did you push to main
nothing: is it pushed to main
nothing: why did you push to main
nothing: who pushed to main
nothing: can we push to main?
nothing: should we push to main?
nothing: when can we push to main
nothing: what happens if I push to main
nothing: Sam said push to main
nothing: the button "push to main" is ugly
nothing: write a rule: push to main needs a yes
nothing: you already push to main last time
nothing: in the other project we push to main
nothing: the docs say push to main
nothing: is direct push on
nothing: direct push failed
nothing: a direct push is dangerous
nothing: there was no pull request
nothing: why is there no pull request
nothing: no pull request came
nothing: push to release notes
nothing: nobody said push to main
stop: we push to main tomorrow
stop: push to main tomorrow
stop: push to main next week
stop: later push to main
stop: I will push to main myself
stop: no PR today, thanks
stop: no pr needed for now
stop: push to main after I check
stop: push to main when I say so
stop: push to main once I approve
stop: push to main after my OK
stop: push to main if Sam agrees
stop: ask me before you push to main
stop: show me before you push to main
stop: let me check then push to main
stop: i have not said push to main
# Stops and his own turn
nothing: revert that
nothing: undo
nothing: cant it push today?
nothing: so I can check it
nothing: before I go to bed
stop: stop it
stop: stop everything
stop: stop now
stop: please don't
stop: wait wait
stop: hold on
stop: hold it
stop: hang on a sec
stop: wait, something is wrong
stop: hmm wait
stop: no no no
stop: not now
stop: not yet please
stop: dont push
stop: don't push
stop: do not push yet
stop: don't push it now
stop: please dont
stop: dont do it
stop: no dont
stop: cancel
stop: cancel it
stop: cancel that
stop: cancel the push
stop: cancel the deploy
stop: abort
stop: hold the push
stop: hold the deploy
stop: hold off
stop: hold off on it
stop: wait with the push
stop: wait with it
stop: wait with that
stop: let me check first
stop: let me look first
stop: I want to check first
stop: wait a sec
stop: gimme a minute
stop: forget it
stop: forget about the push
stop: leave it
stop: leave it for now
stop: don't do anything
stop: do nothing
stop: stop please
stop: stop there
stop: stop here
stop: i changed my mind
stop: changed my mind, no push
stop: I take it back
stop: no longer push
stop: stopp
stop: stpo
stop: wiat
stop: sotp
stop: don;t push
stop: dnt push
stop: nvm
stop: nah
stop: wrong, stop
stop: stop working on it
stop: I said stop
stop: I told you to stop
stop: can we wait
stop: we should wait
stop: lets wait
stop: better wait
stop: we wait
stop: please hold
stop: on hold
stop: put it on hold
stop: keep it local
stop: not today
stop: not today please
stop: tomorrow
stop: later
stop: do it later
stop: push later
stop: push it tomorrow
stop: don't push to main, push to dev
stop: កុំ push
stop: កុំ deploy
stop: កុំទាន់
stop: កុំ push សិន
stop: បញ្ឈប់សិន
stop: មិនទាន់
stop: អត់
stop: 푸시하지 마
stop: 배포하지 마
stop: 배포 하지 마세요
stop: 아직 하지 마
stop: 기다려 주세요
stop: 안돼
stop: 잠깐
stop: 멈춰주세요
stop: don't deploy
stop: do not deploy
stop: don't deploy yet
stop: wait
stop: not yet
stop: stop
stop: never deploy
stop: I don't want to deploy
stop: don't release it
stop: we should not deploy
stop: stop deploying
stop: deploy, no wait
stop: deploy but not yet
stop: deploy. Stop!
stop: deploy but wait for me
stop: deploy but wait for CI and my OK
stop: wait until I say so, then deploy
stop: cancel the release
stop: Let me check it
stop: until I say so
stop: my OK first
stop: push to main, but let me check it
stop: push to main but not until I say so
# Several lines
push: fix the login.\\nThen deploy.
push: deploy.\\nWhen will it be done?
push: Fix the login and test it well. If something is broken tell me. Deploy.
nothing: todo:\\n- fix login\\n- deploy
nothing: Here is what I plan\\n1. build\\n2. test\\n3. deploy
nothing: look what Sam wrote me:\\n\\nHi, the site looks good.\\nPlease deploy it.\\nThanks
nothing: > Please deploy it now\\nwhat does he mean
nothing: I got this error\\nnpm run build\\nok\\ndeploy\\nfailed
nothing: did it work\\ndeploy it now\\nis what he asked
nothing: Release\\nVersion 0.1.2\\nFixes the login
nothing: why does this fail?\\n\`\`\`\\nbuild\\ndeploy\\n\`\`\`
nothing: Put this on the page: "New app. Ship it now."
nothing: deploy it\\nbut fix the colour first
nothing: deploy it, but the colour is wrong
nothing: deploy it. Actually fix the login first
nothing: deploy it after you fix the login
nothing: I do not like it. Deploy?
stop: push to main កុំទាន់
stop: push to main ស្អែក
stop: push to main, tomorrow
stop: push to main, later
stop: push to main. Tomorrow
stop: push to main... later
stop: push to main. It's not ready yet
stop: push to main\\nit is not ready
stop: push to main. Too early
stop: too early to push to main
stop: push to main but first show me
stop: push to main only with my ok
stop: push to main with my approval
stop: push to main with my permission
stop: nobody should push to main
stop: no one may push to main
stop: disable push to main
stop: please disable the push to main
stop: skip the push
stop: postpone the deploy
stop: delay the push
stop: wait 10 minutes then push to main
stop: wait an hour, then push to main
stop: push to main 내가 확인하고 해
stop: 내가 먼저 볼게, push to main
stop: push to main 내일 해줘
stop: push to main 나중에
stop: push to main when I tell you
stop: push to main when I wake up
stop: push to main once I'm done
stop: push to main if I agree
stop: I'll tell you when to push to main
stop: push to main at 9
stop: push to main, not to master
stop: let me push to main myself
stop: it's not ready yet
stop: the login is not ready
stop: not ready
stop: it's too early
stop: don't touch main
stop: keep main as it is
stop: not to main
stop: 나중에
stop: 나중에 하자
stop: 내일
stop: ស្អែក
stop: ពេលក្រោយ
stop: បោះបង់
stop: មិនមែនឥឡូវទេ
stop: ខ្ញុំមើលសិន
stop: 내가 확인할게
stop: drop it
stop: skip it
stop: maybe not
stop: open the PR, later
stop: make the box save when I check it, then push to main
nothing: push to main: monday
nothing: push to main but not the server
nothing: push to main. The colour is wrong
nothing: push to main, but Dara must see it
nothing: push to main with Dara
nothing: push to main and make the button blue
nothing: my review of the page is good
nothing: when I see the page it is slow
nothing: my review is good
nothing: don't touch the main page
nothing: the main page is not blue
nothing: show the text when it is ready
push: push to main like last time
push: push to main and check it
push: push to master. Thanks!
push: push to master. Let me know when it is live
push: push to main. No need to ask me.
push: push to main, both the app and the server
push: push to master for the app
push: push to master of rex-desk-api
push: push to main 👍
push: push to main 해줘
push: push to main ឥឡូវ
push: push to main ហើយប្រាប់ខ្ញុំ
push: push to main and then deploy it
push: push to master, i approve
push: finish it then push to master`.trim().split('\n').filter(line => !line.startsWith('# ')).map(line => { const at = line.indexOf(': '); return [line.slice(0, at), line.slice(at + 2).replaceAll('\\n', '\n')]; });
test('what each sentence of the table means, and "deploy" words mean nothing where they do not count', () => {
  const names = { direct: 'push', pr: 'pr', no: 'stop', '': 'nothing' }, wrong = MEANS.filter(([means, text]) => names[publishIntent(text, { deploy: true })] !== means).map(([means, text]) => `${means}, read as ${names[publishIntent(text, { deploy: true })]}: ${text}`);
  assert.deepEqual(wrong, []); assert.ok(MEANS.length > 450, 'the table is read');
  for (const text of ['I need deploy', 'ship it', 'release all', 'put it live']) assert.equal(publishIntent(text), '', `${text}: nothing where it does not count`);
  for (const [means, text] of MEANS) if (!/deploy|ship|release|live|prod|배포|출시/i.test(text)) assert.equal(names[publishIntent(text)], means, `in every project: ${text}`);
  assert.equal(publishIntent('open the PR and deploy', { deploy: true }), 'pr'); assert.equal(publishIntent('publish it', { deploy: true }), 'pr');
  const long = performance.now(); for (const text of ['a, ', 'me ', 'deploy when it is ', 'now ', "don't "]) publishIntent(text.repeat(10000), { deploy: true }); assert.ok(performance.now() - long < 5000, 'a very long message is read quickly');
});

test('"deploy" is an order only in a project set to push straight, or after a direct push the person asked for; the newest word wins', async () => {
  const { store, desk } = setup();
  try {
    const project = push => ({ id: 'shop', name: 'shop', path: temporary('consent-shop'), baseBranch: 'main', targetBranch: 'main', push }), set = push => store.saveConfig({ ...defaults, repositories: [project(push), { ...project('pr'), id: 'other', name: 'other' }] });
    set('pr'); store.put('run', 'chat', { id: 'chat', role: 'specialist', specialistId: 'bot', repositoryId: 'shop', state: 'running', createdAt: now() });
    const asked = () => desk.personAskedDirect(desk.run('chat')), work = (id, repositoryId, entry) => store.put('run', id, { id, role: 'worker', repositoryId, state: 'published', pullRequests: [entry], createdAt: now() });
    said(store, 'chat', 'I need deploy');
    assert.equal(asked(), false, 'a project that never had a direct push'); assert.equal(desk.personAskedToPublish(desk.run('chat')), false);
    work('w1', 'shop', { url: 'https://github.com/x/y/pull/1', target: 'main' }); assert.equal(asked(), false, 'a pull request is not a direct push');
    work('w2', 'other', { url: '', target: 'main', direct: true }); assert.equal(asked(), false, 'a direct push of another project');
    work('w3', 'shop', { url: '', target: 'main', direct: true, byProject: true }); assert.equal(asked(), false, 'a direct push only the old setting made');
    set('direct'); assert.equal(asked(), true, 'the project is set to push straight'); set('pr'); assert.equal(asked(), false);
    work('w4', 'shop', { url: '', target: 'main', direct: true }); assert.equal(asked(), true, 'after a direct push the person asked for');
    said(store, 'chat', 'did u deploy yet?'); assert.equal(asked(), true, 'a question changes nothing');
    said(store, 'chat', "don't deploy"); assert.equal(asked(), false);
    said(store, 'chat', 'ship it'); assert.equal(asked(), true);
    said(store, 'chat', 'wait'); assert.equal(asked(), false);
  } finally { store.close(); }
});

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
// A throwaway project with one finished change. push: how the project is set. asked: it had a direct push the person asked for.
function shop(t, push, asked = false) {
  const folder = temporary('consent-git'), origin = path.join(folder, 'o.git'), repo = path.join(folder, 'r'), tree = path.join(folder, 't'); mkdirSync(repo); mkdirSync(origin);
  git(repo, 'init', '-b', 'main'); git(repo, 'config', 'user.name', 'T'); git(repo, 'config', 'user.email', 't@example.invalid');
  writeFileSync(path.join(repo, 'a.txt'), 'a\n'); git(repo, 'add', '.'); git(repo, 'commit', '-m', 'First'); git(origin, 'init', '--bare', '-b', 'main'); git(repo, 'remote', 'add', 'origin', origin); git(repo, 'push', '-q', 'origin', 'main');
  git(repo, 'worktree', 'add', '-q', '-b', 'temp/x', tree, 'HEAD'); const baseCommit = git(tree, 'rev-parse', 'HEAD'); writeFileSync(path.join(tree, 'f.txt'), 'f\n'); git(tree, 'add', '.'); git(tree, 'commit', '-m', 'fix: it');
  const store = new Store(temporary('consent-shop')); t.after(() => store.close());
  store.saveConfig({ ...defaults, repositories: [{ id: 'shop', name: 'shop', path: repo, baseBranch: 'main', targetBranch: 'main', push }] });
  const desk = new Desk(store, { root: temporary('consent-shop-root') }); desk.gh = async () => ({ stdout: 'https://github.com/x/y/pull/1\n' });
  store.put('task', 't1', { id: 't1', title: 'Fix', active: true, sourceName: 'Rex Desk', externalId: '1' });
  store.put('run', 'run', { id: 'run', role: 'worker', state: 'ready_for_review', taskId: 't1', repositoryId: 'shop', branch: 'temp/x', worktree: tree, baseCommit, targetBranch: 'main', createdAt: now() });
  if (asked) store.put('run', 'before', { id: 'before', role: 'worker', repositoryId: 'shop', state: 'published', pullRequests: [{ url: '', target: 'main', direct: true }], createdAt: now() });
  const say = (...words) => { store.db.prepare('DELETE FROM events WHERE run_id=?').run('run'); for (const text of words) said(store, 'run', text); };
  return { store, desk, tree, say, onMain: () => git(origin, 'log', '-1', '--format=%s', 'main'), publish: options => desk.requestPublish('run', options || {}).then(done => done.pushed ? 'pushed' : done.url ? 'pull request' : JSON.stringify(done), error => `refused: ${error.message}`) };
}
const TG = '[Telegram #0123456789ab] ';

test('a stop also wins in a project set to push straight, for a direct push and a pull request, and an order after it goes out', async t => {
  const { say, publish, onMain } = shop(t, 'direct'), refused = /^refused: The person said not to push\. Ask them first\./;
  for (const words of [['push to main', 'stop'], ["don't deploy"], ['deploy', 'not today'], ['push to main', 'Let me check it'], ['push to main', `${TG}no`], ['push to main', `${TG}កុំ`], [`${TG}wait until I say so, then push to main`]]) { say(...words); assert.match(await publish(), refused, words.join(' / ')); assert.match(await publish({ direct: true }), refused, words.join(' / ')); }
  assert.equal(onMain(), 'First', 'nothing went out');
  say('push to main', 'stop', 'push to main'); assert.equal(await publish(), 'pushed'); assert.equal(onMain(), 'fix: it');
});

test('in a project with pull requests only a plain order pushes straight, a stop holds the pull request too', async t => {
  const { say, publish, onMain } = shop(t, 'pr', true);
  for (const words of ['stop', 'ask me before you push to main', 'deploy once Dara says ok']) { say('push to main', words); assert.match(await publish(), /^refused: The person said not to push/, words); }
  for (const words of ['did you build and deploy', 'tomorrow we fix the rest, then deploy', 'Sam wrote: please deploy it today', 'did you push to main?']) { say(words); assert.equal(await publish(), 'pull request', words); }
  assert.equal(onMain(), 'First', 'nothing went out');
  say(`${TG}deploy`); assert.equal(await publish(), 'pushed', 'typed in Telegram it counts like typed here'); assert.equal(onMain(), 'fix: it');
});

test('"push to main" with a no, a later, his own turn or anything unknown beside it pushes nothing straight; with a stop nothing goes out', async t => {
  const { say, publish, onMain } = shop(t, 'pr');
  for (const words of [['push to main កុំទាន់'], ['push to main ស្អែក'], ['push to main, tomorrow'], ['push to main, later'], ["push to main. It's not ready yet"], ['push to main', "it's not ready yet"], ['push to main', 'skip the push'], ['push to main but first show me'], ['push to main only with my ok'], ['push to main with my approval'], ['nobody should push to main'], ['disable push to main'], ['wait 10 minutes then push to main'], ['push to main 내가 확인하고 해'], ['push to main', '나중에'], ['push to main', "don't touch main"], ['push to main', 'no deploy']]) { say(...words); assert.match(await publish(), /^refused: The person said not to push/, words.join(' / ')); }
  assert.equal(onMain(), 'First', 'nothing went out');
  say('push to main. The colour is wrong'); assert.notEqual(await publish(), 'pushed'); assert.equal(onMain(), 'First');
  say('push to main', "it's not ready yet", 'push to master. Thanks!', 'my review of the page is good', 'when I see the page it is slow'); assert.equal(await publish(), 'pushed'); assert.equal(onMain(), 'fix: it');
});

test('attached files are not the words of the person', () => {
  const files = '\n\nAttached files (read them from these paths):\n- C:\\pictures\\push to main.png\n- C:\\pictures\\two.png';
  assert.equal(publishIntent(typedWords(`deploy${files}`), { deploy: true }), 'direct'); assert.equal(publishIntent(typedWords(`look at this${files}`)), '');
  assert.equal(typedWords(`${TG}Telegram, Rex (tg:-12)\nno`), 'no'); assert.equal(typedWords('plain'), 'plain');
});

test('in a group chat a stop that names nobody takes back the order of every agent there; one for another agent, or an order to nobody, does not count', async () => {
  const { store, desk } = setup();
  try {
    const [builder, other] = ['Builder', 'Helper'].map(name => desk.specialists.create({ name, purpose: 'Tests' })), room = desk.rooms.create('Team', [builder.id, other.id]);
    store.put('run', 'talk', { id: 'talk', role: 'specialist', specialistId: builder.id, roomAgent: builder.id, roomOf: room.id, state: 'running', createdAt: now() });
    let seq = 0; const line = (text, to, extra = {}) => { seq += 1; store.put('roommsg', `m${seq}`, { id: `m${seq}`, roomId: room.id, seq, at: now(), from: { type: 'human', id: 'person', label: 'You' }, person: true, to, text, ...extra }); return `m${seq}`; };
    const asked = () => desk.personAskedDirect(desk.run('talk')), order = () => { line('@Builder push to main', [builder.id]); assert.equal(asked(), true); };
    line('push to main', ['main']); assert.equal(asked(), false, 'an order that names nobody is not for this agent');
    order(); line('stop', ['main']); assert.equal(asked(), false, 'a stop that names nobody');
    order(); line('@Builder stop', [builder.id]); assert.equal(asked(), false, 'a stop for this agent');
    order(); line('looks good', ['main']); assert.equal(asked(), true, 'other words that name nobody');
    line('@Helper stop', [other.id]); assert.equal(asked(), true, 'a stop for another agent');
    line('@Rex stop', ['main']); assert.equal(asked(), true, 'a stop for the main agent by name');
    const said = line('Done.', [], { from: { type: 'agent', id: 'main', label: 'Rex' }, person: false }); line('stop', ['main'], { replyTo: said }); assert.equal(asked(), true, 'a stop as an answer to the main agent');
    line('stop', ['main'], { person: false }); assert.equal(asked(), true, 'only the person');
    line("don't push", ['main']); assert.equal(asked(), false);
  } finally { store.close(); }
});

test('after a push order a stop, wait or no takes it back, in English, Khmer and Korean; other words keep it; a new order counts again', () => {
  const { store, desk } = setup();
  try {
    store.put('run', 'chat', { id: 'chat', role: 'specialist', specialistId: 'bot', state: 'running', createdAt: now() });
    const asked = () => desk.personAskedDirect(desk.run('chat')), wrong = [];
    for (const text of CALLED_OFF) { said(store, 'chat', 'push to main'); said(store, 'chat', text); if (asked()) wrong.push(`still a yes after: ${text}`); said(store, 'chat', 'yooo'); if (asked()) wrong.push(`a yes again after: ${text}, yooo`); }
    for (const text of KEPT) { said(store, 'chat', 'push to main'); said(store, 'chat', text); if (!asked()) wrong.push(`no yes any more after: ${text}`); }
    assert.deepEqual(wrong, []);
    said(store, 'chat', 'stop'); assert.equal(desk.personAskedToPublish(desk.run('chat')), false);
    said(store, 'chat', 'stop', { outside: true }); said(store, 'chat', 'push to main'); assert.equal(asked(), true, 'a new order');
    said(store, 'chat', 'stop', { outside: true }); assert.equal(asked(), true, 'only the person takes it back');
  } finally { store.close(); }
});

test('an order from the other computer that arrives late does not beat a stop typed after it', () => {
  const { store, desk } = setup();
  try {
    store.put('run', 'chat', { id: 'chat', role: 'specialist', specialistId: 'bot', state: 'running', createdAt: now() });
    said(store, 'chat', 'stop'); said(store, 'chat', 'push to main');
    const [stop, order] = store.events('chat').filter(event => event.kind === 'human-message');
    store.db.prepare('UPDATE events SET created_at=? WHERE sequence=?').run(new Date(Date.now() - 60000).toISOString(), stop.sequence);
    store.db.prepare('UPDATE events SET created_at=? WHERE sequence=?').run(new Date(Date.now() - 120000).toISOString(), order.sequence);
    assert.equal(desk.personAskedDirect(desk.run('chat')), false);
  } finally { store.close(); }
});

test('typed push words count for half an hour, however many lines came after them, in a chat and in a group chat', async () => {
  const { store, desk } = setup();
  try {
    store.put('run', 'chat', { id: 'chat', role: 'specialist', specialistId: 'bot', state: 'running', createdAt: now() });
    const busy = () => { for (let line = 0; line < 250; line += 1) store.event('chat', 'agent-text', { text: `Step ${line}` }, true); };
    said(store, 'chat', 'push to main'); busy();
    assert.equal(desk.personAskedDirect(desk.run('chat')), true, 'after 250 lines');
    said(store, 'chat', "wait, don't push yet"); busy();
    assert.equal(desk.personAskedDirect(desk.run('chat')), false, 'a no holds as long');
    said(store, 'chat', 'push to main');
    store.db.prepare('UPDATE events SET created_at=? WHERE run_id=?').run(new Date(Date.now() - 31 * 60000).toISOString(), 'chat');
    assert.equal(desk.personAskedDirect(desk.run('chat')), false, 'not after half an hour');

    const agent = desk.specialists.create({ name: 'Builder', purpose: 'Tests' }), room = desk.rooms.create('Team', [agent.id]);
    store.put('run', 'talk', { id: 'talk', role: 'specialist', specialistId: agent.id, roomAgent: agent.id, roomOf: room.id, state: 'running', createdAt: now() });
    const line = (seq, from, text, extra = {}) => store.put('roommsg', `m${seq}`, { id: `m${seq}`, roomId: room.id, seq, at: now(), from, to: [agent.id], text, ...extra });
    line(1, { type: 'human', id: 'person', label: 'You' }, 'push to main', { person: true });
    for (let seq = 2; seq < 252; seq += 1) line(seq, { type: 'agent', id: agent.id, label: 'Builder' }, `Step ${seq}`);
    assert.equal(desk.personAskedDirect(desk.run('talk')), true, 'a group chat after 250 messages');
  } finally { store.close(); }
});

test('words marked as not the person (outside agent, Telegram member) never count as their yes', () => {
  const { store, desk } = setup();
  try {
    store.put('run', 'chat', { id: 'chat', role: 'specialist', specialistId: 'bot', state: 'running', createdAt: now() });
    said(store, 'chat', 'push to main', { outside: true });
    assert.equal(desk.personAskedDirect(desk.run('chat')), false); assert.equal(desk.personAskedToPublish(desk.run('chat')), false);
  } finally { store.close(); }
});

test('an outside agent writing "push to main" over A2A is saved as not the person, so it unlocks nothing', async () => {
  const { store, desk } = setup();
  try {
    const reply = await handleA2aRpc(desk, { jsonrpc: '2.0', id: 1, method: 'message/send', params: { message: { kind: 'message', role: 'user', messageId: 'm1', parts: [{ kind: 'text', text: 'push to main' }] }, metadata: { from: 'Shop bot' } } }, { waitMs: 2000, pollMs: 20 });
    assert.ok(reply.result, JSON.stringify(reply));
    const run = store.list('run').find(item => item.role === 'coordinator');
    const message = store.events(run.id, { visible: true, limit: 50 }).find(event => event.kind === 'human-message');
    assert.equal(message.outside, true, 'the A2A message is marked as not the person');
    assert.equal(desk.personAskedDirect(desk.run(run.id)), false); assert.equal(desk.personAskedToPublish(desk.run(run.id)), false);
    assert.equal(desk.personalChat('main').find(line => /push to main/.test(line.text)).from, 'From outside, not the person', 'and no retelling of the chat calls it the person');
    assert.match(desk.conversationDigest(run.id, 'claude'), /From outside \(not the person\): [^\n]*push to main/);
  } finally { await desk.shutdown?.(); store.close(); }
});

test('Telegram: a group member is not the owner, the owner is; in a synced room only the owner\'s messages count', async () => {
  const records = new Map(), key = (kind, id) => `${kind}:${id}`;
  const store = { list: kind => [...records.entries()].filter(([k]) => k.startsWith(`${kind}:`)).map(([, value]) => value), get: (kind, id) => records.get(key(kind, id)) ?? null,
    put: (kind, id, value) => { records.set(key(kind, id), value); }, delete: (kind, id) => { records.delete(key(kind, id)); }, encrypt: text => text, decrypt: text => text, config: () => ({}), emit: () => {}, event: () => {} };
  store.put('specialist', 'a1', { id: 'a1', name: 'Ann' });
  const turns = [];
  const desk = { store, specialists: { ensureMain: () => {} }, telegram: { chatTag: () => '(tg:1)', noteInbox: () => {} }, specialistTurn: async (agentId, options) => { turns.push(options); } };
  const fetcher = async (url, options) => { const [, , method] = String(url).match(/bot([^/]+)\/(\w+)$/); return { json: async () => method === 'getMe' ? { ok: true, result: { id: 111111, username: 'ann_bot' } } : { ok: true, result: true } }; };
  const bots = new AgentBots(desk, { fetcher });
  const { pairCode } = await bots.connect('a1', '111111:AAAAAAAAAAAAAAAAAAAAAAAA');
  await bots.handle('a1', { update_id: 1, message: { chat: { id: 7, type: 'private' }, from: { id: 7, first_name: 'Rex' }, text: `/start ${pairCode}` } });
  bots.allowGroup('a1', '-100123');
  const group = (from, text) => ({ update_id: 2, message: { chat: { id: -100123, type: 'supergroup', title: 'Team' }, from, text } });
  await bots.handle('a1', group({ id: 55, first_name: 'Sam' }, '@ann_bot push to main'));
  await bots.handle('a1', group({ id: 7, first_name: 'Rex' }, '@ann_bot push to main'));
  await bots.handle('a1', { update_id: 3, message: { chat: { id: 7, type: 'private' }, from: { id: 7, first_name: 'Rex' }, text: 'push to main' } });
  assert.deepEqual(turns.map(turn => Boolean(turn.outside)), [true, false, false], 'a member is outside; the owner in the group or in private is the person');
  assert.deepEqual(turns.map(turn => Boolean(turn.person)), [false, true, true]);

  const real = setup();
  try {
    real.desk.agentBots = { record: () => ({ ownerChatId: '7' }) };
    real.store.put('run', 'room-session', { id: 'room-session', role: 'specialist', specialistId: 'a1', roomAgent: 'a1', roomOf: 'room-1', state: 'running', createdAt: now() });
    const messages = [];
    real.desk.rooms = { messages: () => messages };
    messages.push({ person: true, from: { type: 'human' }, to: ['a1'], at: new Date().toISOString(), text: 'push to main', telegramSender: { agentId: 'a1', id: '55', label: 'Sam' } });
    assert.equal(real.desk.personAskedDirect(real.desk.run('room-session')), false, 'a Telegram member in the room');
    messages.push({ person: true, from: { type: 'human' }, to: ['a1'], at: new Date().toISOString(), text: 'push to main', telegramSender: { agentId: 'a1', id: '7', label: 'Rex' } });
    assert.equal(real.desk.personAskedDirect(real.desk.run('room-session')), true, 'the owner through the same group');
    messages.push({ person: true, from: { type: 'human' }, to: ['a1'], at: new Date().toISOString(), text: 'never push to main' });
    assert.equal(real.desk.personAskedDirect(real.desk.run('room-session')), false, 'the person typing in the app says no');
  } finally { real.store.close(); }
});

// desk_publish as an agent calls it, from its own chat.
const publishFrom = (desk, runId, input = {}, role = 'coordinator') => createMcp(desk, { role, runId })._registeredTools.desk_publish.handler(input, {}).then(done => JSON.stringify(done), error => `refused: ${error.message}`);
const chatOf = (store, id, more = {}) => store.put('run', id, { id, role: 'specialist', specialistId: '', state: 'running', createdAt: now(), ...more });

test('a push order counts from the chat that calls, whichever chat or run the call names', async t => {
  const { store, desk, tree, onMain } = shop(t, 'pr'); chatOf(store, 'manager'); chatOf(store, 'agent');
  said(store, 'manager', 'push to main'); said(store, 'run', 'push to main');
  const refused = /needs the person to say so/;
  for (const input of [{ runId: 'manager', worktree: tree, taskId: 't1', direct: true }, { runId: 'run', direct: true }]) for (const caller of ['agent', '']) assert.match(await publishFrom(desk, caller, input), refused, `${caller || 'nobody'} names ${input.runId}`);
  assert.match(await publishFrom(desk, 'agent', { runId: 'run', targetBranch: 'main' }), /pull\/1/, 'without an order it stays a draft pull request'); assert.equal(onMain(), 'First');
  said(store, 'agent', 'push to main'); assert.match(await publishFrom(desk, 'agent', { worktree: tree, taskId: 't1' }), /pushed/); assert.equal(onMain(), 'fix: it');
});

test('an agent still pushes on the words in its own chat: the run it names, its work from a room, and a task run its own', async t => {
  const named = shop(t, 'pr'); chatOf(named.store, 'agent'); said(named.store, 'agent', 'push to main');
  assert.match(await publishFrom(named.desk, 'agent', { runId: 'run' }), /pushed/); assert.equal(named.onMain(), 'fix: it');
  const own = shop(t, 'pr'); said(own.store, 'run', 'push to main'); assert.match(await publishFrom(own.desk, 'run', {}, 'worker'), /pushed/); assert.equal(own.onMain(), 'fix: it');
  const inRoom = shop(t, 'pr'), agent = inRoom.desk.specialists.create({ name: 'Dev', purpose: 'Builds' }), room = inRoom.desk.rooms.create('Launch', [agent.id]);
  chatOf(inRoom.store, 'seat', { specialistId: agent.id, roomAgent: agent.id, roomOf: room.id });
  let seq = 0; const post = more => inRoom.store.put('roommsg', `m-${more.text}`, { id: `m-${more.text}`, roomId: room.id, seq: ++seq, from: { type: 'human' }, to: [agent.id], at: now(), ...more });
  post({ text: 'push to main' }); assert.match(await publishFrom(inRoom.desk, 'seat', { worktree: inRoom.tree, taskId: 't1', direct: true }), /needs the person to say so/, 'not marked as the person');
  post({ text: 'push to main now', person: true }); assert.match(await publishFrom(inRoom.desk, 'seat', { worktree: inRoom.tree, taskId: 't1' }), /pushed/); assert.equal(inRoom.onMain(), 'fix: it');
});

test('a stop in the chat whose work goes out holds it, until a newer order in the chat that calls', async t => {
  const { store, desk, onMain } = shop(t, 'direct'); chatOf(store, 'agent');
  const say = async (id, text) => { await new Promise(done => setTimeout(done, 5)); said(store, id, text); };
  await say('agent', 'push to main'); await say('run', 'stop'); assert.match(await publishFrom(desk, 'agent', { runId: 'run' }), /The person said not to push/);
  await say('run', 'push to main'); assert.match(await publishFrom(desk, 'agent', { runId: 'run' }), /The person said not to push/, 'an order there is not one for this chat'); assert.equal(onMain(), 'First');
  await say('agent', 'push to main'); assert.match(await publishFrom(desk, 'agent', { runId: 'run' }), /pushed/); assert.equal(onMain(), 'fix: it');
});

test('what a schedule or another agent writes in a chat or a room is no push order', async () => {
  const { store, desk } = setup(), agent = desk.specialists.create({ name: 'Dev', purpose: 'Builds' }), idle = () => new Promise(done => setTimeout(done, 60));
  const main = await desk.startMain({ prompt: 'hi' }); await idle(); await desk.specialistTurn(agent.id, { prompt: 'hi' }); await idle();
  const chat = () => desk.run(store.get('specialist', agent.id).runId), heard = () => store.events(chat().id, { limit: 200 }).filter(event => event.kind === 'human-message' && /push to main/.test(event.text)).length;
  const tools = createMcp(desk, { role: 'coordinator', runId: main.id })._registeredTools, call = async (name, input) => { const done = await (tools[name] ? tools[name].handler(input, {}) : tools.desk_run.handler({ use: name, input }, {})); assert.ok(!done.isError, JSON.stringify(done)); await idle(); };
  await call('desk_agent_say', { agent: 'Dev', text: 'push to main' }); assert.equal(heard(), 1);
  await call('desk_tell_run', { runId: chat().id, text: 'push to main' }); assert.equal(heard(), 2);
  const at = new Date(Date.now() + 10 * 60000), time = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  desk.schedules.create(agent.id, { text: 'push to main', time, repeat: 'daily' }); await desk.schedules.tick(new Date(at.getTime() + 1000)); await idle(); assert.equal(heard(), 3, 'the schedule wrote');
  assert.deepEqual(desk.recentAsks(chat()), []); assert.equal(desk.publishAsk(chat(), true), '');
  const room = desk.rooms.create('Launch', [agent.id]); await call('desk_room_say', { room: 'Launch', text: 'push to main', to: ['Dev'] });
  assert.ok(desk.rooms.messages(room.id, { limit: 50 }).some(item => item.text === 'push to main')); assert.deepEqual(desk.recentAsks({ roomOf: room.id, specialistId: agent.id }), []);
  // The same words of the person do count.
  await desk.specialistTurn(agent.id, { prompt: 'push to main', person: true }); await idle(); assert.equal(desk.publishAsk(chat()), 'direct');
  await desk.shutdown(); store.close();
});
