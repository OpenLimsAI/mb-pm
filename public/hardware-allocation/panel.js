(() => {
  'use strict';

  const planner = window.Allocation;
  const byId = (id) => document.getElementById(id);
  const workloads = ['inference', 'training'];
  const labels = { inference: '内网推理', training: '研发训练' };
  const networks = {
    inference: [['internal', '企业内网'], ['inference-isolated', '独立推理网段']],
    training: [['training-proxy', '训练隔离区 · 白名单下载代理'], ['training-offline', '离线训练区']]
  };
  const capacities = { vcpus: 96, memoryGiB: 512 };
  const reserve = { vcpus: 8, memoryGiB: 32 };
  if (!planner) {
    byId('boot-error').textContent = '分配引擎加载失败。请确认 planner.js 和本页面放在同一目录后重新打开。';
    byId('boot-error').hidden = false;
    document.querySelectorAll('button').forEach((button) => { button.disabled = true; });
    return;
  }

  const hostMode = document.documentElement.dataset.hostMode === 'true';
  if (hostMode) {
    byId('mode-label').textContent = '宿主管理模式 · 待预检';
    byId('execution-note').textContent = '使用下方宿主管理操作进行实机预检。';
  }
  function getSavedPlan() {
    try { return planner.load(); } catch { return null; }
  }
  let savedPlan = getSavedPlan();
  let plan = savedPlan ? JSON.parse(JSON.stringify(savedPlan)) : planner.defaultPlan();
  window.readAllocationDraft = () => JSON.parse(JSON.stringify(plan));

  function makeCard(key) {
    const section = document.createElement('section');
    section.className = 'vm surface ' + key;
    section.id = 'vm-' + key;
    section.setAttribute('aria-labelledby', key + '-title');
    const options = [0, 1, 2].map((n) =>
      '<label class="seg-option"><input type="radio" name="' + key + '-gpus" data-count="' + n + '" value="' + n + '"><span>' + n + ' 张</span></label>'
    ).join('');
    const host = key === 'inference' ? 'INFERENCE VM' : 'TRAINING VM';
    section.innerHTML =
      '<div class="vm-head"><div><h3 id="' + key + '-title">' + labels[key] + '</h3>' +
      '<div class="vm-ident">' + host + '</div></div><span class="vm-state"></span></div>' +
      '<fieldset><legend>' + labels[key] + ' GPU 数量</legend><div class="segment">' + options + '</div></fieldset>' +
      '<div class="num-fields"></div><div class="field"><label for="' + key + '-network">网络区域</label>' +
      '<select id="' + key + '-network"></select></div>';
    for (const [field, label, unit] of [['vcpus', 'CPU', '核'], ['memoryGiB', '内存', 'GiB']]) {
      const element = document.createElement('div');
      element.className = 'field';
      element.innerHTML = '<label for="' + key + '-' + field + '">' + label + '</label><div class="input-with-unit"><input id="' +
        key + '-' + field + '" type="number" inputmode="numeric" required step="1" min="1" max="' + capacities[field] +
        '" aria-label="' + labels[key] + label + '，单位' + unit + '"><span class="unit">' + unit + '</span></div>';
      const input = element.querySelector('input');
      input.addEventListener('input', () => {
        const value = input.valueAsNumber;
        plan.workloads[key][field] = Number.isFinite(value) ? value : null;
        changed(input);
      });
      section.querySelector('.num-fields').appendChild(element);
    }
    const networkSelect = section.querySelector('select');
    networks[key].forEach(([value, label]) => networkSelect.add(new Option(label, value)));
    networkSelect.addEventListener('change', () => {
      plan.workloads[key].network = networkSelect.value;
      changed();
    });
    section.querySelector('.segment').addEventListener('change', (event) => {
      if (!event.target.matches('input[data-count]')) return;
      plan = planner.assign(plan, key, Number(event.target.value));
      changed();
    });
    return section;
  }
  for (const key of workloads) byId('workloads').appendChild(makeCard(key));

  function samePlan(left, right) {
    if (!left || !right) return false;
    return workloads.every((key) => {
      const a = left.workloads[key];
      const b = right.workloads[key];
      return a.gpus.length === b.gpus.length && a.gpus.every((gpu) => b.gpus.includes(gpu)) &&
        a.vcpus === b.vcpus && a.memoryGiB === b.memoryGiB && a.network === b.network;
    });
  }
  function renderHardware() {
    const map = byId('gpu-map');
    map.replaceChildren();
    for (const gpu of ['A', 'B']) {
      const owner = workloads.find((key) => plan.workloads[key].gpus.includes(gpu));
      const chip = document.createElement('div');
      chip.className = 'chip' + (owner ? (owner === 'inference' ? ' chip-inf' : ' chip-train') : '');
      chip.innerHTML = '<span class="chip-icon" aria-hidden="true">' + gpu + '</span><div><strong>GPU ' + gpu +
        '</strong><small>84 GB · ' + (owner ? (owner === 'inference' ? '推理' : '训练') : '空闲') + '</small></div>';
      map.appendChild(chip);
    }
    let underReserve = false;
    document.querySelectorAll('[data-resource]').forEach((group) => {
      const resource = group.dataset.resource;
      const maximum = capacities[resource];
      const a = plan.workloads.inference[resource];
      const b = plan.workloads.training[resource];
      const usable = Number.isInteger(a) && a >= 0 && Number.isInteger(b) && b >= 0;
      const remaining = maximum - a - b;
      const denominator = usable ? Math.max(a + b, maximum) : maximum;
      group.querySelector('.meter .inf').style.width = (usable ? 100 * a / denominator : 0) + '%';
      group.querySelector('.meter .train').style.width = (usable ? 100 * b / denominator : 0) + '%';
      const unit = resource === 'vcpus' ? ' 核' : ' GiB';
      const detail = group.querySelector('.meter-values');
      detail.replaceChildren();
      for (const [label, value] of [['推理', a], ['训练', b]]) {
        const metric = document.createElement('span');
        metric.textContent = label + ' ' + (Number.isInteger(value) && value >= 0 ? value + unit : '—');
        detail.appendChild(metric);
      }
      byId(resource === 'vcpus' ? 'host-cpu' : 'host-mem').textContent = usable ? String(remaining) : '—';
      if (!usable || remaining < reserve[resource]) underReserve = true;
    });
    document.querySelector('.host-reserve').classList.toggle('under', underReserve);
  }
  function render(activeInput) {
    renderHardware();
    const paused = [];
    for (const key of workloads) {
      const card = byId('vm-' + key);
      const vm = plan.workloads[key];
      const active = vm.gpus.length > 0;
      if (!active) paused.push(labels[key]);
      const status = card.querySelector('.vm-state');
      status.textContent = active ? vm.gpus.map((id) => 'GPU ' + id).join(' + ') : '计划暂停';
      status.classList.toggle('paused', !active);
      card.querySelectorAll('.segment input').forEach((radio) => {
        radio.checked = Number(radio.value) === vm.gpus.length;
      });
      for (const field of ['vcpus', 'memoryGiB']) {
        const input = byId(key + '-' + field);
        input.disabled = !active;
        if (input !== activeInput) input.value = vm[field] ?? '';
        input.setAttribute('aria-invalid', String(active && !input.validity.valid));
      }
      byId(key + '-network').value = vm.network;
    }
    const problems = planner.validate(plan);
    const status = byId('plan-status');
    status.className = 'plan-status';
    status.replaceChildren();
    if (problems.length) {
      status.classList.add('alert');
      const list = document.createElement('ul');
      for (const message of problems) {
        const item = document.createElement('li');
        item.textContent = message;
        list.appendChild(item);
      }
      status.appendChild(list);
    } else if (paused.length) {
      status.classList.add('warn');
      status.textContent = '应用此配置后，' + paused.join('与') + '将暂停。';
    } else {
      status.textContent = '资源校验通过，两项业务均已分配 GPU。';
    }
    byId('save').disabled = byId('export').disabled = problems.length > 0;
    byId('restore').disabled = !savedPlan;
    byId('draft-state').textContent = samePlan(plan, savedPlan) ? '已保存到本机浏览器' : '尚未保存';
    for (const button of document.querySelectorAll('[data-preset]')) {
      button.setAttribute('aria-pressed', String(samePlan(plan, planner.preset(button.dataset.preset))));
    }
  }
  function feedback(message, error = false) {
    const note = byId('feedback');
    note.classList.toggle('error', error);
    note.textContent = message;
  }
  function changed(activeInput) {
    feedback('');
    render(activeInput);
    window.dispatchEvent(new CustomEvent('allocation:change', { detail: window.readAllocationDraft() }));
  }
  for (const button of document.querySelectorAll('[data-preset]')) {
    button.addEventListener('click', () => {
      plan = planner.preset(button.dataset.preset);
      changed();
    });
  }
  byId('save').addEventListener('click', () => {
    if (planner.validate(plan).length) return;
    try {
      if (planner.save(plan) === false) throw new Error('Storage unavailable');
      savedPlan = window.readAllocationDraft();
      render();
      feedback('草稿已保存到当前浏览器。');
    } catch {
      feedback('浏览器未能保存草稿，可通过导出 JSON 保留此配置。', true);
    }
  });
  byId('restore').addEventListener('click', () => {
    savedPlan = getSavedPlan();
    if (!savedPlan) {
      render();
      feedback('未找到可恢复的有效草稿。', true);
      return;
    }
    plan = JSON.parse(JSON.stringify(savedPlan));
    changed();
    feedback('已恢复上次保存的草稿。');
  });
  const fileInput = byId('import-file');
  byId('import').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    fileInput.value = '';
    if (file.size > 16 * 1024) {
      feedback('导入失败。配置文件大小上限为 16 KiB。', true);
      return;
    }
    try {
      const imported = JSON.parse(await file.text());
      const problems = planner.validate(imported);
      if (problems.length) {
        feedback('导入失败。' + problems.join(' '), true);
        return;
      }
      plan = imported;
      changed();
      feedback('已导入配置到当前草稿。可核对后保存或执行宿主预检。');
    } catch {
      feedback('导入失败。请选择可读取的 JSON 配置文件。', true);
    }
  });
  byId('export').addEventListener('click', () => {
    if (planner.validate(plan).length) return;
    const payload = JSON.stringify(plan, null, 2) + '\n';
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'g6550-v8-allocation.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    feedback('配置已导出。应用前请在宿主机完成预检。');
  });
  render();
})();
