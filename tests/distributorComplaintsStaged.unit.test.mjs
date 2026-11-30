/**
 * #317 first production staged Case Study: Distributor Complaints.
 *
 * Drives the REAL authored definition (server-only protected manifest)
 * through every stage with the real exercise handlers over in-memory
 * repositories, and checks that Students only ever receive the cumulative
 * participant-visible release while the Program-Leader-only sample resolution
 * stays with the Instructor (PSDM Instructor Reference 2022, p. 297).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  classExerciseHandler,
  classStudentExerciseHandler
} from '../api/_classroomExercise.js';
import {
  instructorCaseStudyAssignHandler,
  studentCaseStudiesHandler
} from '../api/_protectedCaseStudies.js';
import { PROTECTED_CASE_STUDY_MANIFEST } from '../api/protected-case-studies.manifest.js';
import { TEMPLATE_MANIFEST } from '../src/templates.manifest.js';
import { STANDALONE_PUBLIC_CASE_STUDY_IDS } from '../scripts/standalone-public-case-studies.mjs';
import {
  createClassroomRepository,
  createWorkspaceRepository,
  response,
  testTokenHash
} from './helpers/classroom-test-repositories.mjs';

const CASE_ID = 'distributor-complaints';
const CLASS_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WORKSPACE_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const EXERCISE_ID = '11111111-1111-4111-8111-111111111111';
const STUDENT_ID = '22222222-2222-4222-8222-222222222222';
const INSTRUCTOR = { authorization: 'Bearer ' + 'A'.repeat(43) };
const STUDENT = { authorization: 'Bearer ' + 'S'.repeat(43) };

const caseStudy = PROTECTED_CASE_STUDY_MANIFEST.find(entry => entry.id === CASE_ID);
const simulation = caseStudy?.simulation;

/** Text that belongs only to the Instructor reference resolution. */
const INSTRUCTOR_ONLY_MARKERS = [
  'do not hand out',
  'not to be purged',
  'Most Probable Cause: the 7 May',
  'Reference specification',
  'production chemist',
  'Program Leader'
];

async function call(handler, req) {
  const res = response();
  await handler({ headers: {}, query: {}, ...req }, res);
  return res;
}

async function setup() {
  const classrooms = createClassroomRepository();
  const workspaceRepo = createWorkspaceRepository();
  await classrooms.createClass({ publicId: CLASS_ID, title: 'PSDM', instructorHash: testTokenHash('A'), studentJoinCode: 'K7FMP4Q2' });
  const collab = await workspaceRepo.create(testTokenHash('P'), {}, 30, 'Team A');
  await classrooms.addWorkspace(testTokenHash('A'), { publicId: WORKSPACE_ID, workspaceId: collab.id, kind: 'group', label: 'Team A' });
  await classrooms.admitParticipant({ joinCode: 'K7FMP4Q2', participantId: STUDENT_ID, displayName: 'Ana', sessionHash: testTokenHash('S') });
  await classrooms.assignParticipant(testTokenHash('A'), { participantId: STUDENT_ID, workspacePublicId: WORKSPACE_ID, workspaceRepository: workspaceRepo });
  const exercise = classExerciseHandler({
    getRepository: async () => classrooms,
    getWorkspaceRepo: async () => workspaceRepo,
    idFactory: () => EXERCISE_ID
  });
  const studentExercise = classStudentExerciseHandler({ getRepository: async () => classrooms });
  let revision = 1;
  const lifecycle = async action => {
    const res = await call(exercise, { method: 'PATCH', headers: INSTRUCTOR, body: { action, expectedRevision: revision } });
    assert.equal(res.statusCode, 200, `${action}: ${JSON.stringify(res.body)}`);
    revision = res.body.exercise.exerciseRevision;
    return res;
  };
  return { classrooms, workspaceRepo, exercise, studentExercise, lifecycle };
}

test('Distributor Complaints is authored as a five-stage staged exercise in the official order', () => {
  assert.ok(simulation, 'the protected manifest carries the staged definition');
  assert.equal(simulation.version, 1);
  assert.deepEqual(simulation.stages.map(stage => stage.id), ['dc-discovery', 'dc-describe', 'dc-distinctions', 'dc-test', 'dc-confirm']);
  assert.equal(simulation.stages[0].suggestedMinutes, 45, 'official discovery timing: 20 + 15 + 10 minutes');
  assert.equal(simulation.stages[0].defaultDebriefEditPolicy, 'open');
  assert.deepEqual(simulation.stages.flatMap(stage => stage.optionalReleaseIds), [], 'no sample resolution is releasable to Students');
  assert.ok(simulation.stages.every(stage => stage.instructorContentIds.length > 0));

  const studentText = JSON.stringify(simulation.studentContent);
  for (const marker of INSTRUCTOR_ONLY_MARKERS) {
    assert.equal(studentText.includes(marker), false, `Student content must not contain "${marker}"`);
  }
  assert.ok(simulation.studentContent.every(block => !['image', 'document-page'].includes(block.kind)), 'no copied source pages');
});

test('Students receive only the cumulative participant release, stage by stage', async () => {
  const { exercise, studentExercise, lifecycle } = await setup();
  const created = await call(exercise, { method: 'POST', headers: INSTRUCTOR, body: { caseStudyId: CASE_ID } });
  assert.equal(created.statusCode, 201, JSON.stringify(created.body));
  assert.equal(created.body.caseStudy.simulation.instructorContent.length, 8, 'the Instructor receives the full definition');

  const studentView = async () => {
    const res = await call(studentExercise, { method: 'GET', headers: STUDENT });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const text = JSON.stringify(res.body);
    for (const marker of INSTRUCTOR_ONLY_MARKERS) assert.equal(text.includes(marker), false, `leaked "${marker}"`);
    assert.equal(text.includes('instructorContent'), false);
    return res.body.exercise;
  };

  const draft = await studentView();
  assert.ok(!draft || draft.releasedContent.length === 0, 'a draft releases nothing');

  await lifecycle('start');
  const discovery = await studentView();
  assert.equal(discovery.currentStage.id, 'dc-discovery');
  assert.deepEqual(discovery.releasedContent.map(item => item.content.id), [
    'dc-assignment', 'dc-production-speed', 'dc-company', 'dc-products', 'dc-process', 'dc-shipping', 'dc-messages', 'dc-president-call'
  ]);
  assert.equal(JSON.stringify(discovery).includes('Distinction'), false, 'later-stage prompts are withheld');

  const expected = ['dc-specify-prompt', 'dc-dc-prompt', 'dc-test-prompt', 'dc-confirm-prompt'];
  for (const [index, stageId] of ['dc-describe', 'dc-distinctions', 'dc-test', 'dc-confirm'].entries()) {
    await lifecycle('begin-debrief');
    await lifecycle('advance');
    const view = await studentView();
    assert.equal(view.currentStage.id, stageId);
    const ids = view.releasedContent.map(item => item.content.id);
    assert.deepEqual(ids.slice(8), expected.slice(0, index + 1), `stage ${stageId} adds only its own prompt`);
  }

  await lifecycle('begin-debrief');
  await lifecycle('complete');
  const completed = await studentView();
  assert.ok(!completed || completed.status === 'completed');
  assert.equal(JSON.stringify(completed).includes('Fractionator contamination'), false, 'completion releases no resolution');
});

test('the staged case is exercise-only: not in the Student catalog, not loadable as Full, not loadable into workspaces, not public', async () => {
  const { classrooms, workspaceRepo } = await setup();
  await classrooms.issueParticipantWorkspaceAccess({ sessionHash: testTokenHash('S'), accessHash: testTokenHash('W'), workspaceRepository: workspaceRepo });
  const studentCases = studentCaseStudiesHandler({ getRepository: async () => classrooms });
  const workspaceBearer = { authorization: 'Bearer ' + 'W'.repeat(43) };

  const listed = await call(studentCases, { method: 'GET', headers: workspaceBearer });
  assert.equal(listed.statusCode, 200);
  assert.equal(listed.body.caseStudies.some(item => item.id === CASE_ID), false);
  assert.ok(listed.body.caseStudies.some(item => item.id === 'precision-problems'), 'unstaged protected cases are still listed');

  const full = await call(studentCases, { method: 'POST', headers: workspaceBearer, body: { caseStudyId: CASE_ID } });
  assert.equal(full.statusCode, 409);
  assert.equal(JSON.stringify(full.body).includes('Fractionator'), false);

  const loaded = await call(instructorCaseStudyAssignHandler({ getRepository: async () => classrooms }), {
    method: 'POST', headers: INSTRUCTOR, body: { caseStudyId: CASE_ID, mode: 'intake', targets: 'all' }
  });
  assert.equal(loaded.statusCode, 409);
  assert.equal(loaded.body.code, 'staged-exercise-only');

  assert.equal(STANDALONE_PUBLIC_CASE_STUDY_IDS.includes(CASE_ID), false);
  assert.equal(TEMPLATE_MANIFEST.some(entry => entry.id === CASE_ID), false);
});
