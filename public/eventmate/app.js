(() => {
  'use strict'
  const STORAGE_KEY = 'eventmate360.events.v1'
  const ACTIVE_KEY = 'eventmate360.active.v1'
  const $ = (selector, root = document) => root.querySelector(selector)
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)]
  const state = { events: [], activeId: null, reportAgent: 'planner', simulation: null, toastTimer: null, aiReports: {} }
  const currency = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Math.max(0, Math.round(Number(value) || 0)))
  const num = value => Math.round(Number(value) || 0)
  const safeId = () => globalThis.crypto?.randomUUID?.() || `evt-${Date.now()}-${Math.random().toString(36).slice(2)}`
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
  const current = () => state.events.find(event => event.id === state.activeId) || null
  const formatDate = value => value ? new Date(`${value}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Date not set'
  const addDays = (date, days) => { const result = new Date(`${date}T12:00:00`); result.setDate(result.getDate() - days); return result.toISOString().slice(0, 10) }
  const save = () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.events))
      if (state.activeId) localStorage.setItem(ACTIVE_KEY, state.activeId)
      $('#saved-label').textContent = 'All changes saved'
    } catch (error) { $('#saved-label').textContent = 'Could not save'; toast('Saving failed. Check device storage space.', true) }
  }
  const toast = (message, error = false) => { const node = $('#toast'); node.textContent = message; node.classList.toggle('error', error); node.classList.add('show'); clearTimeout(state.toastTimer); state.toastTimer = setTimeout(() => node.classList.remove('show'), 3200) }
  const spendRatios = [
    ['Venue & setup', .22], ['Food & water', .28], ['AV & production', .16], ['Decor & signage', .10], ['People & logistics', .12], ['Contingency', .12],
  ]
  const buildBudget = (budget, guests, previous = []) => {
    const base = budget * .28 + guests * 420
    const target = Math.max(1000, Math.min(budget, base))
    const weights = spendRatios.map(([, ratio], index) => index === 1 ? ratio * (guests / 180) : ratio)
    const sum = weights.reduce((a, b) => a + b, 0)
    let allocated = 0
    return spendRatios.map(([name], index) => {
      const amount = index === spendRatios.length - 1 ? target - allocated : Math.round(target * weights[index] / sum)
      allocated += amount
      const prior = previous.find(item => item.name === name)
      return { name, amount: Math.max(0, amount), actual: prior?.actual || 0 }
    })
  }
  const makeTasks = event => {
    const base = [
      ['Confirm venue booking & capacity', 'Venue lead', 45, 'Venue'],
      ['Lock vendors, quotes & deposits', 'Finance lead', 30, 'Vendor'],
      ['Publish registration & guest info', 'Communications lead', 21, 'Guest'],
      ['Confirm menu and dietary count', 'Hospitality lead', 14, 'Food'],
      ['Run-of-show and speaker confirmation', 'Program lead', 10, 'Program'],
      ['AV walkthrough and backup playback', 'AV lead', 7, 'AV'],
      ['Volunteer briefing and role roster', 'Volunteer lead', 5, 'People'],
      ['Accessibility and safety walkthrough', 'Safety lead', 3, 'Safety'],
      ['Final guest count & vendor reconfirmation', 'Event lead', 2, 'Guest'],
      ['Pack supplies and print check-in list', 'Logistics lead', 1, 'Logistics'],
      ['Venue handover and equipment check', 'Operations lead', 0, 'Venue'],
    ]
    const req = (event.requirements || '').toLowerCase()
    if (/accessib|wheelchair|ramp|sign language/.test(req)) base.splice(7, 0, ['Confirm requested accessibility arrangements', 'Accessibility lead', 12, 'Accessibility'])
    if (/diet|vegan|allerg|food/.test(req)) base.splice(4, 0, ['Collect dietary requirements and confirm safe service', 'Hospitality lead', 18, 'Food'])
    return base.map(([title, owner, days, category], index) => ({ id: `task-${index}-${category.toLowerCase()}`, title, owner, dueDate: addDays(event.date, days), done: false, category }))
  }
  const makeSchedule = event => {
    const minutesTotal = Math.round(Number(event.duration) * 60)
    const segments = [
      ['Doors open & check-in', .09, 'Hospitality team'],
      ['Welcome and housekeeping', .07, 'Event host'],
      ['Opening session / headline activity', .25, 'Program lead'],
      ['Break, refreshments & networking', .12, 'Hospitality team'],
      ['Main session / performances', .29, 'Program lead'],
      ['Audience interaction & closing', .10, 'Event host'],
      ['Pack-down and venue handover', .08, 'Operations team'],
    ]
    const start = 10 * 60
    let elapsed = 0
    return segments.map(([title, ratio, owner], index) => {
      const duration = index === segments.length - 1 ? minutesTotal - elapsed : Math.max(10, Math.round(minutesTotal * ratio / 5) * 5)
      const segment = { id: `slot-${index}`, title, owner, start: start + elapsed, duration, end: start + elapsed + duration }
      elapsed += duration
      return segment
    })
  }
  const timeLabel = minutes => `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
  const calculateRisks = event => {
    const risks = []
    const schedule = event.schedule || []
    for (let i = 0; i < schedule.length; i++) for (let j = i + 1; j < schedule.length; j++) {
      if (schedule[i].start < schedule[j].end && schedule[j].start < schedule[i].end) risks.push({ id: `overlap-${schedule[i].id}-${schedule[j].id}`, kind: 'overlap', title: 'Schedule activities overlap', detail: `${schedule[i].title} and ${schedule[j].title} are scheduled at the same time.`, severity: 'HIGH', fixed: false })
    }
    const allocated = (event.budgetLines || []).reduce((sum, row) => sum + row.amount, 0)
    if (allocated > event.budget) risks.push({ id: 'budget-overrun', kind: 'budget', title: 'Planned spend exceeds your budget', detail: `${currency(allocated)} planned against ${currency(event.budget)} available (${currency(allocated - event.budget)} over).`, severity: 'HIGH', fixed: false })
    const perGuest = event.guests ? allocated / event.guests : 0
    if (perGuest < 500) risks.push({ id: 'tight-budget', kind: 'budget-tight', title: 'Tight per-guest budget', detail: `About ${currency(perGuest)} per guest leaves little buffer for price changes or last-minute needs.`, severity: 'MEDIUM', fixed: false })
    if (event.guests > Math.max(0, Number(event.venueCapacity || event.guests * 1.15))) risks.push({ id: 'capacity', kind: 'capacity', title: 'Guest count may exceed venue capacity', detail: `${event.guests} guests need a confirmed safe capacity at least as high as the expected attendance.`, severity: 'HIGH', fixed: false })
    if (event.guests > 500) risks.push({ id: 'crowd', kind: 'crowd', title: 'Large crowd needs an arrival-flow plan', detail: `At ${event.guests} guests, check-in lanes, accessible routes and crowd marshals need named owners.`, severity: 'MEDIUM', fixed: false })
    if (Number(event.duration) < 3) risks.push({ id: 'duration', kind: 'duration', title: 'Short event leaves little recovery time', detail: `A ${event.duration}-hour event has limited room for late arrivals or a technical reset.`, severity: 'MEDIUM', fixed: false })
    if (Number(event.duration) > 10) risks.push({ id: 'long-day', kind: 'duration', title: 'Long event-day team coverage', detail: 'Plan volunteer rotations, meals and relief breaks to avoid single-person coverage fatigue.', severity: 'MEDIUM', fixed: false })
    if (event.date && new Date(`${event.date}T23:00:00`) < new Date()) risks.push({ id: 'past-date', kind: 'date', title: 'Event date is in the past', detail: 'Update the event date before relying on preparation deadlines and the run-of-show.', severity: 'HIGH', fixed: false })
    const requirements = (event.requirements || '').toLowerCase()
    if (/diet|vegan|allerg|food/.test(requirements) && !event.tasks.some(task => /dietary requirements/.test(task.title))) risks.push({ id: 'dietary', kind: 'missing', title: 'Dietary requirements need an explicit owner', detail: 'Special requirements mention food needs, but the checklist has no dedicated dietary confirmation task.', severity: 'MEDIUM', fixed: false })
    if (/accessib|wheelchair|ramp|sign language/.test(requirements) && !event.tasks.some(task => /accessibility arrangements/.test(task.title))) risks.push({ id: 'accessibility', kind: 'missing', title: 'Accessibility arrangement needs a named owner', detail: 'Special requirements mention accessibility; confirm the exact accommodation with a responsible lead.', severity: 'MEDIUM', fixed: false })
    return risks.filter(risk => !event.dismissedRisks?.includes(risk.id))
  }
  const ensurePlan = event => {
    if (!event.tasks) event.tasks = makeTasks(event)
    if (!event.schedule) event.schedule = makeSchedule(event)
    if (!event.budgetLines) event.budgetLines = buildBudget(event.budget, event.guests)
    if (!event.dismissedRisks) event.dismissedRisks = []
    event.risks = calculateRisks(event)
  }
  const readiness = event => {
    const tasks = event.tasks || []
    const done = tasks.filter(task => task.done).length
    const risks = calculateRisks(event)
    const allocated = (event.budgetLines || []).reduce((sum, line) => sum + line.amount, 0)
    const completed = tasks.length ? done / tasks.length : 0
    const penalties = risks.reduce((total, risk) => total + (risk.severity === 'HIGH' ? 13 : 6), 0)
    const overrun = allocated > event.budget ? Math.min(20, Math.ceil((allocated - event.budget) / Math.max(1, event.budget) * 100)) : 0
    return Math.max(0, Math.min(100, Math.round(28 + completed * 42 + (allocated <= event.budget ? 18 : 0) + (event.schedule?.length ? 12 : 0) - penalties - overrun)))
  }
  const resourceSummary = event => {
    const guests = Number(event.guests)
    return { chairs: Math.ceil(guests * 1.05), meals: Math.ceil(guests * 1.05), waterLitres: Math.ceil(guests * .75), checkInStaff: Math.max(2, Math.ceil(guests / 100)), marshals: Math.max(2, Math.ceil(guests / 75)) }
  }
  const showEmpty = () => { $('#empty-state').classList.remove('hidden'); $('#dashboard').classList.add('hidden') }
  const renderEventList = () => {
    $('#event-list').innerHTML = state.events.map(event => `<button type="button" data-event-id="${esc(event.id)}" class="${event.id === state.activeId ? 'selected' : ''}" title="${esc(event.name)}">${esc(event.name)}</button>`).join('') || '<div class="empty-note">No saved events yet</div>'
  }
  const renderMetrics = event => {
    const allocated = event.budgetLines.reduce((sum, line) => sum + line.amount, 0)
    const done = event.tasks.filter(task => task.done).length
    const risks = calculateRisks(event)
    const metrics = [
      ['Readiness score', `${readiness(event)}<small>/100</small>`, 'Based on checklist, schedule & risk checks', 'purple'],
      ['Remaining budget', currency(event.budget - allocated), `${currency(event.budget)} total · ${currency(allocated)} allocated`, 'green'],
      ['Guest count', new Intl.NumberFormat('en-IN').format(event.guests), `~${Math.ceil(event.guests * 1.05)} seats & meals to plan`, 'orange'],
      ['Tasks complete', `${done}<small> / ${event.tasks.length}</small>`, `${event.tasks.length - done} still to do · ${risks.length} open risks`, 'pink'],
    ]
    $('#metrics').innerHTML = metrics.map(([label, value, note, color]) => `<div class="metric-card ${color}"><div class="metric-label">${label}</div><div class="metric-value">${value}</div><div class="metric-note">${note}</div></div>`).join('')
  }
  const renderSchedule = event => {
    const schedule = event.schedule || []
    $('#schedule-count').textContent = `${schedule.length} activities`
    $('#schedule-list').innerHTML = schedule.length ? schedule.map(item => `<div class="schedule-row"><div class="schedule-time">${timeLabel(item.start)}<br>– ${timeLabel(item.end)}</div><div class="timeline-mark"></div><div class="schedule-content"><strong>${esc(item.title)}</strong><small>${item.duration} min · ${esc(item.owner)}${schedule.some(other => other.id !== item.id && item.start < other.end && other.start < item.end) ? ' · <span class="schedule-warning">Timing conflict</span>' : ''}</small></div><div class="schedule-owner"></div></div>`).join('') : '<div class="empty-note">Run the agents to create a practical schedule.</div>'
  }
  const renderChecklist = event => {
    const tasks = event.tasks || []
    const done = tasks.filter(task => task.done).length
    $('#check-progress-text').textContent = `${done} / ${tasks.length} complete`
    $('#check-progress-bar').style.width = `${tasks.length ? done / tasks.length * 100 : 0}%`
    $('#checklist').innerHTML = tasks.map(task => `<div class="check-item ${task.done ? 'task-item-done' : ''}"><input class="task-check" type="checkbox" data-task-id="${esc(task.id)}" aria-label="Mark ${esc(task.title)} complete" ${task.done ? 'checked' : ''}><div><div class="task-name">${esc(task.title)}</div><div class="task-owner">${esc(task.owner)} · Due ${formatDate(task.dueDate)}</div></div><div class="task-actions" style="display:flex;align-items:center;gap:6px"><button class="secondary-button" type="button" data-edit-task="${esc(task.id)}" aria-label="Edit ${esc(task.title)}">Edit</button><button class="task-delete" type="button" data-remove-task="${esc(task.id)}" aria-label="Remove ${esc(task.title)}">×</button></div></div>`).join('') || '<div class="empty-note">Your checklist appears after plan generation.</div>'
  }
  const renderBudget = event => {
    const lines = event.budgetLines || []
    const total = lines.reduce((sum, line) => sum + line.amount, 0)
    $('#allocated-total').textContent = currency(total)
    $('#remaining-total').textContent = currency(event.budget - total)
    $('#remaining-total').style.color = total > event.budget ? 'var(--red)' : 'var(--green)'
    $('#budget-progress-bar').style.width = `${Math.min(100, event.budget ? total / event.budget * 100 : 0)}%`
    $('#budget-progress-bar').style.background = total > event.budget ? 'var(--red)' : 'var(--purple)'
    $('#budget-list').innerHTML = lines.map(line => `<div class="budget-row"><div class="budget-row-head"><span>${esc(line.name)}</span><strong>${currency(line.amount)}</strong></div><div class="budget-row-track"><span style="width:${total ? Math.min(100, line.amount / Math.max(total, event.budget) * 100) : 0}%"></span></div></div>`).join('')
    const resource = resourceSummary(event)
    $('#resource-note').textContent = `Starting resource estimate: ${resource.chairs.toLocaleString('en-IN')} seats, ${resource.meals.toLocaleString('en-IN')} meals, ~${resource.waterLitres.toLocaleString('en-IN')} L water, ${resource.checkInStaff} check-in staff and ${resource.marshals} crowd marshals. Confirm venue capacity and local safety requirements.`
  }
  const fixButton = risk => `<button class="fix-button" type="button" data-fix="${esc(risk.id)}">${risk.fixed ? 'Fixed' : 'Auto-fix'}</button>`
  const renderRisks = event => {
    const risks = calculateRisks(event)
    event.risks = risks
    $('#risk-count').textContent = `${risks.length} ${risks.length === 1 ? 'risk' : 'risks'}`
    $('#risk-count').style.color = risks.length ? 'var(--orange)' : 'var(--green)'
    $('#risk-list').innerHTML = risks.length ? risks.map(risk => `<article class="risk-item ${risk.fixed ? 'fixed' : ''}"><div class="risk-icon">${risk.fixed ? '✓' : '!'}</div><div><h4>${esc(risk.title)}</h4><p>${esc(risk.detail)}</p><span class="risk-severity">${risk.severity}${risk.fixed ? ' · RESOLVED' : ''}</span></div>${fixButton(risk)}</article>`).join('') : '<div class="empty-note">No issues found in the current checks. Re-run the audit after changing your plan.</div>'
  }
  const plannerReport = event => `<h4>Run-of-show & ownership</h4><p>Built from <strong>${esc(event.name)}</strong> · ${formatDate(event.date)} · ${event.duration} hours · ${event.guests.toLocaleString('en-IN')} expected guests.</p><ul>${event.schedule.map(slot => `<li><strong>${timeLabel(slot.start)}–${timeLabel(slot.end)}:</strong> ${esc(slot.title)} (${slot.duration} min) — ${esc(slot.owner)}</li>`).join('')}</ul><div class="report-highlight">Dependencies: venue confirmation precedes vendor lock-in; guest registration informs catering; AV walkthrough and volunteer briefing precede final reconfirmation.</div><p>Schedule blocks are contiguous and sized to the duration entered. Verify actual load-in and venue access windows with the venue team.</p>`
  const executorReport = event => { const allocated = event.budgetLines.reduce((sum, line) => sum + line.amount, 0); const res = resourceSummary(event); return `<h4>Spend guardrails & preparation</h4><p>Budget envelope: <strong>${currency(event.budget)}</strong>. Allocated: <strong>${currency(allocated)}</strong>. Remaining: <strong>${currency(event.budget - allocated)}</strong>.</p><ul>${event.budgetLines.map(line => `<li>${esc(line.name)} — ${currency(line.amount)}${line.name === 'Food & water' ? ` (~${currency(line.amount / Math.max(1, event.guests))} per guest)` : ''}</li>`).join('')}</ul><div class="report-highlight">Resource baseline for ${event.guests.toLocaleString('en-IN')}: ${res.chairs.toLocaleString('en-IN')} seats, ${res.meals.toLocaleString('en-IN')} meal portions, ${res.waterLitres.toLocaleString('en-IN')} litres of water, ${res.checkInStaff} check-in staff, ${res.marshals} crowd marshals.</div><p>${event.tasks.filter(task => !task.done).length} checklist items remain. Prioritize any item whose deadline is already past.</p>` }
  const auditorReport = event => { const risks = calculateRisks(event); return `<h4>Independent pre-mortem</h4><p>Readiness is <strong>${readiness(event)}/100</strong>, derived from checklist completion, schedule existence, budget fit and open risk severity.</p>${risks.length ? `<ul>${risks.map(risk => `<li><strong>${esc(risk.severity)} · ${esc(risk.title)}:</strong> ${esc(risk.detail)}</li>`).join('')}</ul>` : '<p>Current rule checks did not find a conflict. This is not a guarantee of safety: confirm local venue rules, emergency contacts and supplier arrangements.</p>'}<div class="report-highlight">Special requirements provided: ${event.requirements ? esc(event.requirements) : 'None provided. Add accessibility, dietary, weather and power requirements if relevant.'}</div>` }
  const renderReport = () => { const event = current(); if (!event) return; const body = { planner: plannerReport, executor: executorReport, auditor: auditorReport }[state.reportAgent](event); const aiText = state.aiReports[event.id]?.[{ planner: 'mastermind', executor: 'workhorse', auditor: 'devilsAdvocate' }[state.reportAgent]]; $('#agent-report').innerHTML = body + (aiText ? `<div class="report-highlight"><strong>Gemini specialist review</strong><br>${esc(aiText).replace(/\n/g, '<br>')}</div>` : ''); $$('.agent-tab').forEach(tab => { const selected = tab.dataset.agent === state.reportAgent; tab.classList.toggle('active', selected); tab.setAttribute('aria-selected', String(selected)) }); $('#mode-badge').textContent = state.aiReports[event.id] ? 'GEMINI + RULE CHECKS' : 'RULE-BASED MODE' }
  const render = () => {
    renderEventList()
    const event = current()
    if (!event) { showEmpty(); return }
    ensurePlan(event)
    $('#empty-state').classList.add('hidden'); $('#dashboard').classList.remove('hidden')
    $('#event-title').textContent = event.name; $('#event-type-label').textContent = event.type.toUpperCase(); $('#event-date-label').textContent = formatDate(event.date); $('#event-venue').textContent = event.venue; $('#event-guests').textContent = `${Number(event.guests).toLocaleString('en-IN')} guests`; $('#event-duration').textContent = `${event.duration} hours`
    renderMetrics(event); renderSchedule(event); renderChecklist(event); renderBudget(event); renderRisks(event); renderReport()
    $('#sim-guests').value = event.guests; $('#sim-budget').value = event.budget; $('#sim-duration').value = event.duration
    $('#simulation-result').classList.add('hidden'); $('#apply-simulation').classList.add('hidden'); state.simulation = null
    save()
  }
  const audit = (event, { quiet = false } = {}) => { ensurePlan(event); if (!quiet) toast(`Three specialists reviewed ${event.name}. ${event.risks.length} open risks found.`); render() }
  const openEventForm = (event = null) => {
    const form = $('#event-form'); form.reset(); $('#form-error').textContent = ''
    $('#form-title').textContent = event ? 'Edit event details' : 'Create an event'
    if (event) for (const [key, value] of Object.entries({ name: event.name, type: event.type, date: event.date, budget: event.budget, guests: event.guests, duration: event.duration, venue: event.venue, requirements: event.requirements || '' })) if (form.elements.namedItem(key)) form.elements.namedItem(key).value = value
    const dateInput = form.elements.namedItem('date'); dateInput.min = new Date().toISOString().slice(0, 10)
    $('#event-dialog').dataset.editId = event?.id || ''
    $('#event-dialog').showModal()
  }
  const formData = form => Object.fromEntries(new FormData(form).entries())
  const validateEvent = values => {
    const errors = []
    if (!values.name?.trim()) errors.push(['name', 'Enter an event name.'])
    if (!values.type) errors.push(['type', 'Choose an event type.'])
    if (!values.date || Number.isNaN(Date.parse(values.date))) errors.push(['date', 'Choose a valid event date.'])
    if (values.date && values.date < new Date().toISOString().slice(0, 10)) errors.push(['date', 'Choose today or a future date.'])
    if (!Number.isFinite(Number(values.budget)) || Number(values.budget) < 1000 || Number(values.budget) > 100000000) errors.push(['budget', 'Budget must be between ₹1,000 and ₹10 crore.'])
    if (!Number.isInteger(Number(values.guests)) || Number(values.guests) < 1 || Number(values.guests) > 100000) errors.push(['guests', 'Guests must be a whole number between 1 and 100,000.'])
    if (!Number.isFinite(Number(values.duration)) || Number(values.duration) < 1 || Number(values.duration) > 72) errors.push(['duration', 'Duration must be between 1 and 72 hours.'])
    if (!values.venue?.trim()) errors.push(['venue', 'Enter a venue or location.'])
    return errors
  }
  $('#event-form').addEventListener('submit', event => {
    event.preventDefault(); const form = event.currentTarget; $$('.field-error', form).forEach(node => node.textContent = ''); $('#form-error').textContent = ''
    const values = formData(form); const errors = validateEvent(values)
    errors.forEach(([field, message]) => { const input = form.elements.namedItem(field); const error = input?.parentElement.querySelector('.field-error'); if (error) error.textContent = message })
    if (errors.length) { $('#form-error').textContent = 'Review the highlighted fields to continue.'; form.elements.namedItem(errors[0][0])?.focus(); return }
    const editId = $('#event-dialog').dataset.editId; let target
    if (editId) {
      target = state.events.find(item => item.id === editId)
      if (target) { const oldGuests = target.guests; const oldBudget = target.budget; Object.assign(target, { name: values.name.trim(), type: values.type, date: values.date, budget: num(values.budget), guests: num(values.guests), duration: Number(values.duration), venue: values.venue.trim(), requirements: values.requirements.trim() }); target.schedule = makeSchedule(target); target.budgetLines = buildBudget(target.budget, target.guests, target.budgetLines); if (oldGuests !== target.guests || oldBudget !== target.budget) target.dismissedRisks = []; }
    } else {
      target = { id: safeId(), name: values.name.trim(), type: values.type, date: values.date, budget: num(values.budget), guests: num(values.guests), duration: Number(values.duration), venue: values.venue.trim(), requirements: values.requirements.trim(), createdAt: new Date().toISOString(), tasks: [], schedule: [], budgetLines: [], dismissedRisks: [] }
      target.tasks = makeTasks(target); target.schedule = makeSchedule(target); target.budgetLines = buildBudget(target.budget, target.guests); state.events.unshift(target)
    }
    state.activeId = target.id; $('#event-dialog').close(); audit(target, { quiet: true }); toast(editId ? 'Event details updated and plan recalculated.' : 'Event created. Three specialists have prepared the shared plan.')
  })
  $$('#event-dialog [data-close]').forEach(button => button.addEventListener('click', () => $('#event-dialog').close()))
  $('#new-event-top').addEventListener('click', () => openEventForm()); $('#create-first').addEventListener('click', () => openEventForm()); $('#edit-event').addEventListener('click', () => current() && openEventForm(current()))
  $('#delete-event').addEventListener('click', () => { const event = current(); if (!event || !confirm(`Delete “${event.name}” and its saved plan from this device? This cannot be undone.`)) return; state.events = state.events.filter(item => item.id !== event.id); state.activeId = state.events[0]?.id || null; save(); render(); toast('Event and saved plan deleted.') })
  $('#reset-demo').addEventListener('click', () => { if (!confirm('Reset demo data? This permanently deletes every EVENTMATE plan saved in this browser.')) return; state.events = []; state.activeId = null; state.simulation = null; localStorage.removeItem(STORAGE_KEY); localStorage.removeItem(ACTIVE_KEY); render(); toast('Demo data cleared from this device.') })
  $('#run-agents').addEventListener('click', async event => { const button = event.currentTarget; const plan = current(); if (!plan) return; button.disabled = true; button.textContent = 'Reviewing shared plan…'; ensurePlan(plan); const payload = { name: plan.name, type: plan.type, date: plan.date, venue: plan.venue, guests: num(plan.guests), budget: num(plan.budget), duration: Number(plan.duration), requirements: plan.requirements || '', schedule: plan.schedule, tasks: plan.tasks, budgetLines: plan.budgetLines, risks: calculateRisks(plan) }; try { const response = await fetch('/.netlify/functions/agents', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }); const result = await response.json(); if (!response.ok) throw new Error(result.error || 'AI review unavailable.'); if (result.mode === 'gemini' && result.reports) { state.aiReports[plan.id] = result.reports; toast('Gemini reviewed the same event data as the rule-based checks.') } else throw new Error('Unexpected AI response.'); } catch { state.aiReports[plan.id] = null; toast('Rule-based mode: three specialists reviewed the shared plan. No Gemini response was used.'); } audit(plan, { quiet: true }); button.disabled = false; button.textContent = 'Run all agents' })
  $('#event-list').addEventListener('click', event => { const button = event.target.closest('[data-event-id]'); if (!button) return; state.activeId = button.dataset.eventId; state.simulation = null; render() })
  $$('.nav-link').forEach(link => link.addEventListener('click', () => { $$('.nav-link').forEach(item => item.classList.toggle('active', item === link)) }))
  $$('.agent-card').forEach(card => card.addEventListener('click', () => { state.reportAgent = card.dataset.agent; renderReport(); $('#agents').scrollIntoView({ behavior: 'smooth', block: 'start' }) }))
  $$('.agent-tab').forEach(tab => tab.addEventListener('click', () => { state.reportAgent = tab.dataset.agent; renderReport() }))
  $('#checklist').addEventListener('change', event => { const input = event.target.closest('[data-task-id]'); const item = current()?.tasks.find(task => task.id === input?.dataset.taskId); if (!item) return; item.done = input.checked; render(); toast(item.done ? 'Task marked complete.' : 'Task reopened.') })
  $('#checklist').addEventListener('click', event => {
    const editButton = event.target.closest('[data-edit-task]')
    const eventPlan = current()
    if (editButton && eventPlan) {
      const task = eventPlan.tasks.find(item => item.id === editButton.dataset.editTask)
      if (!task) return
      const form = $('#task-form')
      form.reset()
      form.elements.namedItem('title').value = task.title
      form.elements.namedItem('owner').value = task.owner
      form.elements.namedItem('days').value = Math.max(0, Math.round((new Date(`${eventPlan.date}T12:00:00`) - new Date(`${task.dueDate}T12:00:00`)) / 86400000))
      $('#task-dialog').dataset.editTaskId = task.id
      $('#task-form-title').textContent = 'Edit checklist task'
      $('#task-form button[type="submit"]').textContent = 'Save changes'
      $('#task-dialog').showModal()
      return
    }
    const button = event.target.closest('[data-remove-task]')
    if (!button || !eventPlan) return
    eventPlan.tasks = eventPlan.tasks.filter(task => task.id !== button.dataset.removeTask)
    eventPlan.dismissedRisks = []
    render()
    toast('Checklist task removed.')
  })
  $('#add-task').addEventListener('click', () => { if (current()) { $('#task-form').reset(); $('#task-dialog').dataset.editTaskId = ''; $('#task-form-title').textContent = 'Add a task'; $('#task-form button[type="submit"]').textContent = 'Add to checklist'; $('#task-dialog').showModal() } })
  $$('[data-task-close]').forEach(button => button.addEventListener('click', () => $('#task-dialog').close()))
  $('#task-form').addEventListener('submit', event => { event.preventDefault(); const form = event.currentTarget; const values = formData(form); const title = values.title.trim(); if (!title) { form.elements.namedItem('title').focus(); return } const plan = current(); if (!plan) return; const dueDate = addDays(plan.date, Math.max(0, Math.min(365, num(values.days)))); const editTaskId = $('#task-dialog').dataset.editTaskId; if (editTaskId) { const task = plan.tasks.find(item => item.id === editTaskId); if (task) Object.assign(task, { title, owner: values.owner.trim() || 'Event lead', dueDate }); $('#task-dialog').dataset.editTaskId = ''; $('#task-dialog').close(); render(); toast('Checklist task updated.') } else { plan.tasks.push({ id: safeId(), title, owner: values.owner.trim() || 'Event lead', dueDate, done: false, category: 'Custom' }); $('#task-dialog').close(); render(); toast('Task added to the shared checklist.') } })
  $('#edit-budget').addEventListener('click', () => { const event = current(); if (!event) return; const entered = prompt('Enter total event budget in INR:', String(event.budget)); if (entered === null) return; const amount = Number(entered); if (!Number.isInteger(amount) || amount < 1000 || amount > 100000000) { toast('Enter a whole-number budget between ₹1,000 and ₹10 crore.', true); return } event.budget = amount; event.budgetLines = buildBudget(amount, event.guests, event.budgetLines); event.dismissedRisks = []; render(); toast('Budget categories recalculated.') })
  const runAutoFix = riskId => {
    const event = current(); if (!event) return
    const risk = calculateRisks(event).find(item => item.id === riskId); if (!risk) return
    if (risk.kind === 'overlap') {
      event.schedule = makeSchedule(event); event.dismissedRisks.push(risk.id); toast('Auto-fix: schedule rebuilt as sequential, non-overlapping blocks.')
    } else if (risk.kind === 'budget' || risk.kind === 'budget-tight') {
      if (risk.kind === 'budget-tight') {
        const minimum = Math.ceil(event.guests * 500 / 500) * 500
        const entered = prompt(`This plan has under ₹500 per guest. Raise the event budget to at least ₹${minimum.toLocaleString('en-IN')} to clear the warning?`, String(Math.max(minimum, event.budget)))
        if (entered === null) return
        const amount = Number(entered)
        if (!Number.isInteger(amount) || amount < minimum || amount > 100000000) { toast(`Enter a whole-number budget between ₹${minimum.toLocaleString('en-IN')} and ₹10 crore.`, true); return }
        event.budget = amount
        event.budgetLines = buildBudget(amount, event.guests, event.budgetLines)
      } else {
        const ratios = event.budgetLines.map(line => Math.max(0, line.amount))
        const total = ratios.reduce((sum, amount) => sum + amount, 0) || 1
        let assigned = 0
        event.budgetLines = event.budgetLines.map((line, i) => { const amount = i === event.budgetLines.length - 1 ? event.budget - assigned : Math.floor(event.budget * ratios[i] / total); assigned += amount; return { ...line, amount } })
      }
      event.dismissedRisks.push(risk.id); toast(risk.kind === 'budget-tight' ? `Auto-fix: budget raised to ${currency(event.budget)} and allocations recalculated.` : 'Auto-fix: spend allocations rebalanced to fit your stated cap. Confirm vendor quotes before committing.')
    } else if (risk.kind === 'capacity') {
      const task = { id: safeId(), title: 'Confirm venue safe capacity or secure a larger space', owner: 'Venue lead', dueDate: addDays(event.date, 14), done: false, category: 'Venue' }; event.tasks.push(task); event.dismissedRisks.push(risk.id); toast('Auto-fix: added a capacity confirmation action. Change the guest count or venue details when verified.')
    } else if (risk.kind === 'dietary' || risk.kind === 'accessibility') {
      const isFood = risk.kind === 'dietary'; event.tasks.push({ id: safeId(), title: isFood ? 'Collect dietary requirements and confirm safe service' : 'Confirm requested accessibility arrangements', owner: isFood ? 'Hospitality lead' : 'Accessibility lead', dueDate: addDays(event.date, 14), done: false, category: isFood ? 'Food' : 'Accessibility' }); event.dismissedRisks.push(risk.id); toast('Auto-fix: assigned a checklist action with a responsible role.')
    } else if (risk.kind === 'duration') {
      event.duration = Math.max(3, Number(event.duration)); event.schedule = makeSchedule(event); event.dismissedRisks.push(risk.id); toast('Auto-fix: expanded the run-of-show to include recovery time. Confirm venue access hours.')
    } else if (risk.kind === 'crowd') {
      event.tasks.push({ id: safeId(), title: 'Set check-in lanes, accessible route and marshal positions', owner: 'Safety lead', dueDate: addDays(event.date, 7), done: false, category: 'Safety' }); event.dismissedRisks.push(risk.id); toast('Auto-fix: added a crowd-flow plan with a named owner.')
    } else if (risk.kind === 'long-day') {
      event.tasks.push({ id: safeId(), title: 'Create volunteer rotation, meal and relief-break roster', owner: 'Volunteer lead', dueDate: addDays(event.date, 5), done: false, category: 'People' }); event.dismissedRisks.push(risk.id); toast('Auto-fix: added a team rotation and relief-break plan.')
    } else if (risk.kind === 'past-date') {
      event.dismissedRisks.push(risk.id); toast('This date cannot be repaired automatically. Edit event details and choose a future date.', true)
    }
    render()
  }
  $('#risk-list').addEventListener('click', event => { const button = event.target.closest('[data-fix]'); if (button) runAutoFix(button.dataset.fix) })
  const numberField = (element, min, max, integer = true) => { const value = Number(element.value); return Number.isFinite(value) && value >= min && value <= max && (!integer || Number.isInteger(value)) }
  $('#simulate').addEventListener('click', () => {
    const event = current(); if (!event) return
    if (!numberField($('#sim-guests'), 1, 100000) || !numberField($('#sim-budget'), 1000, 100000000) || !numberField($('#sim-duration'), 1, 72, false)) { toast('Check simulation inputs: guests 1–100,000, budget ₹1,000–₹10 crore, duration 1–72 hours.', true); return }
    const revised = { ...event, guests: num($('#sim-guests').value), budget: num($('#sim-budget').value), duration: Number($('#sim-duration').value), budgetLines: buildBudget(num($('#sim-budget').value), num($('#sim-guests').value), event.budgetLines), schedule: makeSchedule({ ...event, duration: Number($('#sim-duration').value) }), dismissedRisks: [], tasks: [...event.tasks] }
    revised.risks = calculateRisks(revised)
    const oldRes = resourceSummary(event), newRes = resourceSummary(revised)
    const oldAlloc = event.budgetLines.reduce((sum, line) => sum + line.amount, 0), newAlloc = revised.budgetLines.reduce((sum, line) => sum + line.amount, 0)
    const delta = revised.budget - event.budget
    const result = $('#simulation-result'); result.innerHTML = `<h4>Original plan → Revised scenario</h4><div class="sim-diff"><div class="sim-column"><strong>Current · ${esc(event.name)}</strong><p>${event.guests.toLocaleString('en-IN')} guests · ${event.duration}h duration</p><p>Budget ${currency(event.budget)} · ${currency(oldAlloc)} allocated · ${currency(event.budget - oldAlloc)} remaining</p><p>${oldRes.chairs.toLocaleString('en-IN')} seats · ${oldRes.checkInStaff} check-in staff · ${event.risks.length} open risks</p></div><div class="sim-column"><strong>What-if · Revised plan</strong><p>${revised.guests.toLocaleString('en-IN')} guests · ${revised.duration}h duration</p><p>Budget ${currency(revised.budget)} (${delta >= 0 ? '+' : '−'}${currency(Math.abs(delta))}) · ${currency(newAlloc)} allocated · ${currency(revised.budget - newAlloc)} remaining</p><p>${newRes.chairs.toLocaleString('en-IN')} seats (${newRes.chairs - oldRes.chairs >= 0 ? '+' : ''}${newRes.chairs - oldRes.chairs}) · ${newRes.checkInStaff} check-in staff · ${revised.risks.length} projected risks</p>${revised.risks.map(risk => `<p class="warn">New risk: ${esc(risk.title)}</p>`).join('') || '<p class="good">No new rule-based risks detected.</p>'}</div></div><div class="sim-recommendation">${revised.guests > event.guests ? `Update catering by about ${newRes.meals - oldRes.meals} meals, add ${newRes.chairs - oldRes.chairs} seats, and review entry staffing.` : ''} ${revised.budget < event.budget ? `Budget reduction of ${currency(Math.abs(delta))}: review vendor quotes before confirming new allocations.` : ''} ${revised.duration < event.duration ? 'Shorter duration: combine or remove a run-of-show block; never compress safety checks.' : ''} ${revised.duration > event.duration ? 'Longer duration: add team relief breaks and confirm venue access.' : ''} Revised allocation changes by ${currency(newAlloc - oldAlloc)} versus the current plan.</div>`
    result.classList.remove('hidden'); state.simulation = revised; $('#apply-simulation').classList.remove('hidden'); toast('Simulation calculated. Current event data has not changed.')
  })
  $('#apply-simulation').addEventListener('click', () => { const event = current(); const revised = state.simulation; if (!event || !revised) return; Object.assign(event, { guests: revised.guests, budget: revised.budget, duration: revised.duration, budgetLines: revised.budgetLines, schedule: revised.schedule, dismissedRisks: [] }); state.simulation = null; render(); toast('Revised assumptions applied to the event plan.') })
  $$('.agent-card').forEach(card => card.setAttribute('aria-label', `View ${card.querySelector('h3')?.textContent || 'agent'} report`))
  const printableReport = () => { const event = current(); if (!event) { toast('Create or select an event before exporting.', true); return } const report = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(event.name)} — EVENTMATE 360 Plan</title><style>body{font:14px Arial,sans-serif;color:#18202c;max-width:900px;margin:40px auto;padding:0 25px;line-height:1.55}h1,h2,h3{font-family:Arial,sans-serif}h1{margin-bottom:4px}h2{border-bottom:1px solid #bbb;padding-bottom:5px;margin-top:28px}.muted{color:#58606b}.metric{display:inline-block;width:23%;padding:10px 0}.box{border:1px solid #bbb;padding:12px;margin:8px 0}table{border-collapse:collapse;width:100%}td,th{text-align:left;border-bottom:1px solid #ddd;padding:7px;font-size:12px}@media print{body{margin:0 auto}}</style></head><body><h1>EVENTMATE 360</h1><p class="muted">Plan it. Challenge it. Fix it.</p><h2>${esc(event.name)}</h2><p>${esc(event.type)} · ${formatDate(event.date)} · ${esc(event.venue)} · ${event.guests} guests · ${event.duration} hours</p><div class="metric"><b>Readiness</b><br>${readiness(event)}/100</div><div class="metric"><b>Total budget</b><br>${currency(event.budget)}</div><div class="metric"><b>Allocated</b><br>${currency(event.budgetLines.reduce((s,l)=>s+l.amount,0))}</div><div class="metric"><b>Remaining</b><br>${currency(event.budget-event.budgetLines.reduce((s,l)=>s+l.amount,0))}</div><h2>Run of show</h2><table><tr><th>Time</th><th>Activity</th><th>Owner</th><th>Duration</th></tr>${event.schedule.map(slot=>`<tr><td>${timeLabel(slot.start)}–${timeLabel(slot.end)}</td><td>${esc(slot.title)}</td><td>${esc(slot.owner)}</td><td>${slot.duration} min</td></tr>`).join('')}</table><h2>Budget plan</h2><table><tr><th>Category</th><th>Allocated</th></tr>${event.budgetLines.map(line=>`<tr><td>${esc(line.name)}</td><td>${currency(line.amount)}</td></tr>`).join('')}</table><h2>Preparation checklist</h2><table><tr><th>Status</th><th>Task</th><th>Owner</th><th>Due</th></tr>${event.tasks.map(task=>`<tr><td>${task.done?'Done':'Open'}</td><td>${esc(task.title)}</td><td>${esc(task.owner)}</td><td>${formatDate(task.dueDate)}</td></tr>`).join('')}</table><h2>Risk register</h2>${calculateRisks(event).length?calculateRisks(event).map(risk=>`<div class="box"><b>${esc(risk.severity)} · ${esc(risk.title)}</b><br>${esc(risk.detail)}</div>`).join(''):'<p>No open risks found by the current rule checks. Confirm local requirements independently.</p>'}<p class="muted">Resource estimates are planning baselines, not venue or safety approvals. Generated ${new Date().toLocaleString('en-IN')} · Planning mode: rule-based.</p><script>window.addEventListener('load',()=>window.print())<\/script></body></html>`; const popup = window.open('', '_blank'); if (!popup) { toast('Allow pop-ups to open the printable report.', true); return } popup.document.open(); popup.document.write(report); popup.document.close() }
  $('#export-button').addEventListener('click', printableReport)
  $('#reset-demo').title = 'Permanently clear all saved plans in this browser'
  const load = () => {
    try { const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]'); state.events = Array.isArray(stored) ? stored.filter(item => item && typeof item.id === 'string' && typeof item.name === 'string' && Number.isFinite(Number(item.budget)) && Number.isFinite(Number(item.guests))) : [] }
    catch { state.events = []; toast('Saved data could not be read. A new local plan can still be created.', true) }
    state.activeId = localStorage.getItem(ACTIVE_KEY); if (!state.events.some(event => event.id === state.activeId)) state.activeId = state.events[0]?.id || null
    state.events.forEach(ensurePlan); render()
  }
  load()
})()
