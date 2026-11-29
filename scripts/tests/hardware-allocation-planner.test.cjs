const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

// Exercise the classic browser script through its public API with isolated storage.
const source = readFileSync(path.join(__dirname, '../../public/hardware-allocation/planner.js'), 'utf8');
function openPlanner(localStorage) {
  const window = { localStorage };
  vm.runInNewContext(source, window);
  return window.Allocation;
}
const planner = openPlanner();

test('presets are independent, valid plans with exclusive ownership', () => {
  for (const [id, inferenceCards, trainingCards] of [
    ['balanced', 'A', 'B'], ['inference', 'A,B', ''], ['training', '', 'A,B'],
  ]) {
    const plan = planner.preset(id);
    assert.equal(plan.workloads.inference.gpus.join(), inferenceCards);
    assert.equal(plan.workloads.training.gpus.join(), trainingCards);
    assert.equal(planner.validate(plan).length, 0);
    plan.workloads.training.gpus.push('X');
    assert.equal(planner.preset(id).workloads.training.gpus.join(), trainingCards);
  }
  assert.throws(() => planner.preset('unknown'));
});

test('transfers use an idle card before taking a card from the other VM and leave the input intact', () => {
  const original = planner.defaultPlan();
  const paused = planner.assign(original, 'inference', 0);
  assert.equal(original.workloads.inference.gpus.join(), 'A');
  assert.deepEqual(structuredClone(paused.workloads.inference), {
    gpus: [], vcpus: 0, memoryGiB: 0, network: 'internal',
  });
  const resumed = planner.assign(paused, 'inference', 1);
  assert.deepEqual(structuredClone(resumed), structuredClone(original));
  const exclusive = planner.assign(paused, 'training', 2);
  assert.equal(exclusive.workloads.training.gpus.join(), 'A,B');
  const balanced = planner.assign(exclusive, 'inference', 1);
  assert.equal(balanced.workloads.inference.gpus.join(), 'A');
  assert.equal(balanced.workloads.training.gpus.join(), 'B');
});

test('keeps existing ownership when a user has swapped A and B, and preserves network choices', () => {
  const plan = planner.defaultPlan();
  plan.workloads.inference.gpus = ['B'];
  plan.workloads.training.gpus = ['A'];
  plan.workloads.inference.network = 'inference-isolated';
  plan.workloads.training.network = 'training-offline';
  assert.deepEqual(structuredClone(planner.assign(plan, 'training', 1)), structuredClone(plan));
  const paused = planner.assign(plan, 'training', 2);
  assert.equal(paused.workloads.inference.network, 'inference-isolated');
  assert.equal(paused.workloads.training.network, 'training-offline');
  assert.equal(planner.validate(paused).length, 0);
});

test('all GPU-count transitions from each preset respect host reservations', () => {
  for (const id of ['balanced', 'inference', 'training']) {
    for (const type of ['inference', 'training']) {
      for (const count of [0, 1, 2]) {
        const next = planner.assign(planner.preset(id), type, count);
        assert.equal(next.workloads[type].gpus.length, count);
        assert.equal(planner.validate(next).length, 0);
      }
    }
  }
  const allPaused = planner.assign(planner.preset('inference'), 'inference', 0);
  assert.equal(planner.validate(allPaused).length, 0);
  const partial = planner.assign(allPaused, 'training', 1);
  assert.equal(partial.workloads.training.gpus.join(), 'B');
  for (const count of [-1, 3, 1.5, '1', NaN]) assert.throws(() => planner.assign(partial, 'training', count));
  assert.throws(() => planner.assign(partial, 'other', 1));
});

test('resuming a VM when resources are exhausted conserves reserved host CPU and RAM', () => {
  const full = planner.preset('training');
  full.workloads.training.vcpus = 88;
  full.workloads.training.memoryGiB = 480;
  const { workloads } = planner.assign(full, 'inference', 1);
  assert.equal(workloads.inference.vcpus, 8);
  assert.equal(workloads.inference.memoryGiB, 32);
  assert.equal(workloads.training.vcpus, 80);
  assert.equal(workloads.training.memoryGiB, 448);

  full.workloads.training.vcpus = 71;
  full.workloads.training.memoryGiB = 414;
  const spare = planner.assign(full, 'inference', 1);
  assert.equal(spare.workloads.inference.vcpus, 17);
  assert.equal(spare.workloads.inference.memoryGiB, 66);
  assert.equal(spare.workloads.training.vcpus, 71);
  assert.equal(spare.workloads.training.memoryGiB, 414);
  assert.equal(planner.validate(spare).length, 0);
});

test('validates both caps, VM state, GPU ownership, network allowlists and resource types', () => {
  const plan = planner.defaultPlan();
  plan.workloads.inference.vcpus = 48;
  plan.workloads.inference.memoryGiB = 256;
  assert.equal(planner.validate(plan).length, 0);
  plan.workloads.inference.vcpus++;
  plan.workloads.inference.memoryGiB++;
  assert.equal(planner.validate(plan).length, 2);

  for (const changes of [
    { gpus: ['B'] }, { gpus: ['A', 'A'] }, { gpus: ['X'] }, { gpus: 'A' },
    { gpus: [] }, { vcpus: 0 }, { memoryGiB: 0 }, { vcpus: -1 },
    { memoryGiB: Infinity }, { memoryGiB: NaN }, { vcpus: '1' }, { vcpus: 1.5 },
    { network: 'training-offline' }, { rogueField: 1 },
  ]) {
    const invalid = planner.defaultPlan();
    Object.assign(invalid.workloads.inference, changes);
    assert.ok(planner.validate(invalid).length > 0);
  }
  for (const value of [null, {}, [], { schemaVersion: 2 }, { schemaVersion: 1, workloads: {} }]) {
    assert.ok(planner.validate(value).length > 0);
  }
});

test('storage round-trips valid schema only and failed writes preserve the previously saved plan', () => {
  const entries = new Map();
  const storage = { getItem(key) { return entries.get(key); }, setItem(key, value) { entries.set(key, value); } };
  const first = openPlanner(storage);
  assert.equal(first.load(), null);
  const saved = first.preset('training');
  assert.equal(first.save(saved), true);
  const reopened = openPlanner(storage);
  assert.deepEqual(structuredClone(reopened.load()), structuredClone(saved));

  const invalid = first.defaultPlan();
  invalid.workloads.training.network = 'internal';
  assert.equal(first.save(invalid), false);
  assert.deepEqual(structuredClone(reopened.load()), structuredClone(saved));

  const key = [...entries.keys()][0];
  for (const raw of ['{bad', 'null', JSON.stringify(invalid), JSON.stringify({ ...saved, schemaVersion: 2 })]) {
    entries.set(key, raw);
    assert.equal(first.load(), null);
  }
  const blocked = openPlanner({ getItem() { throw Error('blocked'); }, setItem() { throw Error('full'); } });
  assert.equal(blocked.load(), null);
  assert.equal(blocked.save(saved), false);
});
