(() => {
  const section = document.querySelector('#host-control')
  if (!section) return
  section.hidden = false
  section.className = 'actions'
  section.style.display = 'block'
  section.style.marginTop = '16px'
  section.innerHTML = `
    <h2>宿主机配置</h2>
    <p>预检读取本机 KVM 配置。应用会改写两台已关机虚拟机的持久配置。</p>
    <label>本次管理口令 <input type="password" autocomplete="off" aria-label="本次管理口令"></label>
    <button type="button" class="btn" data-op="check">预检当前方案</button>
    <button type="button" class="btn primary" data-op="apply" disabled>应用到宿主机</button>
    <pre role="status" aria-live="polite" style="white-space:pre-wrap;overflow-wrap:anywhere"></pre>`
  const token = section.querySelector('input')
  const status = section.querySelector('pre')
  const check = section.querySelector('[data-op="check"]')
  const apply = section.querySelector('[data-op="apply"]')
  let ticket = ''
  let checkedPlan = ''
  function invalidate() {
    ticket = ''
    checkedPlan = ''
    apply.disabled = true
  }
  window.addEventListener('allocation:change', () => {
    if (ticket && JSON.stringify(window.readAllocationDraft()) !== checkedPlan) {
      invalidate()
      status.textContent = '草稿已修改，请重新预检。'
    }
  })
  token.addEventListener('input', invalidate)
  async function run(op) {
    const plan = window.readAllocationDraft()
    if (!token.value.trim()) {status.textContent = '请输入宿主终端显示的本次管理口令。'; token.focus(); return}
    if (op === 'apply') {
      if (!ticket || JSON.stringify(plan) !== checkedPlan) {invalidate(); status.textContent = '配置已修改，请重新预检。'; return}
      if (!window.confirm('确认两台业务虚拟机已关机，并将已预检的配置写入宿主机？写入后需由运维人员启动分配到 GPU 的虚拟机。')) return
    }
    const credential = token.value.trim()
    const body = JSON.stringify({plan, ticket})
    invalidate()
    check.disabled = true
    status.textContent = op === 'check' ? '正在读取并比对宿主配置…' : '正在写入配置，请等待回执…'
    try {
      const response = await fetch('/host/' + op, {method:'POST', headers:{'Content-Type':'application/json','Authorization':'Bearer ' + credential}, body})
      const result = await response.json()
      if (op === 'check' && (token.value.trim() !== credential || JSON.stringify(plan) !== JSON.stringify(window.readAllocationDraft()))) {
        status.textContent = '口令或草稿已修改，请重新预检。'
        return
      }
      status.textContent = result.message
      if (response.ok && op === 'check') {
        ticket = result.ticket
        checkedPlan = JSON.stringify(plan)
        apply.disabled = !ticket
      }
    } catch {
      status.textContent = '未收到宿主回执。请到宿主核对虚拟机配置和备份，再次操作前重新预检。'
    } finally {check.disabled = false}
  }
  check.addEventListener('click', () => run('check'))
  apply.addEventListener('click', () => run('apply'))
})()
