// A classic script so the planner opens both from the workbench and from disk.
(() => {
  'use strict';

  const types = ['inference', 'training'];
  const gpuOrder = { inference: ['A', 'B'], training: ['B', 'A'] };
  const networks = {
    inference: ['internal', 'inference-isolated'],
    training: ['training-proxy', 'training-offline'],
  };
  const names = { inference: '内网推理', training: '训练' };
  const storageKey = 'mberp.hardware-allocation.plan.v1';
  const capacity = { vcpus: 88, memoryGiB: 480 };

  function defaultPlan() {
    return {
      schemaVersion: 1,
      workloads: {
        inference: { gpus: ['A'], vcpus: 32, memoryGiB: 192, network: 'internal' },
        training: { gpus: ['B'], vcpus: 40, memoryGiB: 224, network: 'training-proxy' },
      },
    };
  }

  function preset(id) {
    const plan = defaultPlan();
    if (id === 'balanced') return plan;
    const exclusive = assign(plan, id, 2);
    exclusive.workloads[id].vcpus = 80;
    exclusive.workloads[id].memoryGiB = 448;
    return exclusive;
  }

  function copyWorkload(workload) {
    return { ...workload, gpus: [...workload.gpus] };
  }

  function assign(plan, type, count) {
    if (!types.includes(type) || !Number.isInteger(count) || count < 0 || count > 2) {
      throw new RangeError('请选择推理或训练工作负载，并分配 0 至 2 张 GPU。');
    }
    const workloads = {
      inference: copyWorkload(plan.workloads.inference),
      training: copyWorkload(plan.workloads.training),
    };
    const target = workloads[type];
    const other = workloads[type === 'inference' ? 'training' : 'inference'];
    const wasPaused = target.gpus.length === 0;
    const preferred = gpuOrder[type];
    // Keep existing cards first, then use idle cards before transferring any.
    const retained = preferred.filter(card => target.gpus.includes(card));
    const idle = preferred.filter(card => !target.gpus.includes(card) && !other.gpus.includes(card));
    const borrowed = preferred.filter(card => other.gpus.includes(card));
    target.gpus = [...retained, ...idle, ...borrowed].slice(0, count).sort();
    other.gpus = other.gpus.filter(card => !target.gpus.includes(card));

    for (const workload of Object.values(workloads)) {
      if (workload.gpus.length === 0) {
        workload.vcpus = 0;
        workload.memoryGiB = 0;
      }
    }
    if (wasPaused && count > 0) {
      const defaults = defaultPlan().workloads[type];
      // Use unassigned resources first. If necessary, take only the shortfall
      // from the running VM to provide a useful 8-core / 32-GiB starting size.
      for (const [key, minimum] of [['vcpus', 8], ['memoryGiB', 32]]) {
        const used = other[key];
        if (Number.isInteger(used) && used >= 0 && used <= capacity[key]) {
          other[key] = Math.min(used, capacity[key] - minimum);
          target[key] = Math.min(defaults[key], capacity[key] - other[key]);
        } else {
          target[key] = defaults[key];
        }
      }
    }
    return { ...plan, workloads };
  }

  function hasFields(value, fields) {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      && Object.keys(value).length === fields.length
      && fields.every(key => Object.hasOwn(value, key));
  }

  function validate(plan) {
    if (!hasFields(plan, ['schemaVersion', 'workloads']) || plan.schemaVersion !== 1) {
      return ['配置文件的格式或版本不受支持。'];
    }
    if (!hasFields(plan.workloads, types)) return ['配置必须同时包含推理和训练工作负载。'];

    const errors = [];
    const assignedCards = new Set();
    let cores = 0;
    let memory = 0;
    for (const type of types) {
      const workload = plan.workloads[type];
      const label = names[type];
      if (!hasFields(workload, ['gpus', 'vcpus', 'memoryGiB', 'network'])) {
        errors.push(label + '的配置字段不完整或包含未知字段。');
        continue;
      }
      if (!networks[type].includes(workload.network)) errors.push(label + '的网络区域无效。');
      if (!Array.isArray(workload.gpus)) {
        errors.push(label + '的 GPU 分配必须是列表。');
        continue;
      }
      for (const card of workload.gpus) {
        if (!gpuOrder[type].includes(card)) errors.push(label + '包含未知 GPU。');
        else if (assignedCards.has(card)) errors.push('GPU ' + card + ' 被重复分配。');
        else assignedCards.add(card);
      }
      const { vcpus, memoryGiB } = workload;
      if (!Number.isSafeInteger(vcpus) || !Number.isSafeInteger(memoryGiB) || vcpus < 0 || memoryGiB < 0) {
        errors.push(label + '的 CPU 核数和内存容量必须是非负整数。');
        continue;
      }
      if (workload.gpus.length === 0 && (vcpus !== 0 || memoryGiB !== 0)) {
        errors.push(label + '已暂停，CPU 和内存应为 0。');
      } else if (workload.gpus.length > 0 && (vcpus === 0 || memoryGiB === 0)) {
        errors.push(label + '已分配 GPU，至少需要 1 个 CPU 核和 1 GiB 内存。');
      }
      cores += vcpus;
      memory += memoryGiB;
    }
    if (cores > capacity.vcpus) errors.push('工作负载合计最多可用 88 个 CPU 核，需为宿主保留 8 核。');
    if (memory > capacity.memoryGiB) errors.push('工作负载合计最多可用 480 GiB 内存，需为宿主保留 32 GiB。');
    return errors;
  }

  function load() {
    try {
      const serialized = globalThis.localStorage.getItem(storageKey);
      if (!serialized) return null;
      const plan = JSON.parse(serialized);
      return validate(plan).length === 0 ? plan : null;
    } catch {
      return null;
    }
  }

  function save(plan) {
    if (validate(plan).length > 0) return false;
    try {
      globalThis.localStorage.setItem(storageKey, JSON.stringify(plan));
      return true;
    } catch {
      return false;
    }
  }

  globalThis.Allocation = Object.freeze({ defaultPlan, preset, assign, validate, load, save });
})();
