(function (globalScope) {
  'use strict';

  const STORAGE_KEY = 'be6_chargelog_v1';
  const DEFAULT_SETTINGS = {
    dcThreshold: 4,
    dcAckCount: 0,
    socAckPoints: 0,
    resetHistory: [],
    packCapacityKwh: 59,
    warrantyNotes: 'Personal DC reminder is independent of Mahindra official warranty terms. Refer to the official Mahindra BE 6 owner manual for battery warranty guidance.'
  };

  let state = {
    sessions: [],
    settings: { ...DEFAULT_SETTINGS }
  };

  let currentChargeType = 'DC';
  let modalConfirmHandler = null;
  let modalSecondaryHandler = null;

  function migrateSession(raw) {
    if (!raw || typeof raw !== 'object') return raw;
    const migrated = { ...raw };
    if (migrated.reportedSocAdded === undefined && migrated.socAdded !== undefined && migrated.socAdded !== null && migrated.socAdded !== '') {
      migrated.reportedSocAdded = Number(migrated.socAdded);
    }
    if (migrated.type === 'AC') {
      if (!migrated.chargerType) migrated.chargerType = migrated.stationName || 'Home portable charger';
      if (migrated.chargerCapacityKw === undefined || migrated.chargerCapacityKw === null || migrated.chargerCapacityKw === '') {
        migrated.chargerCapacityKw = 3.2;
      }
    }
    return migrated;
  }

  function getSessionSocDetails(sess) {
    const start = Number(sess.startSoc) || 0;
    const end = Number(sess.endSoc) || 0;
    const calcSoc = end - start;
    const hasReported =
      sess.reportedSocAdded !== undefined &&
      sess.reportedSocAdded !== null &&
      sess.reportedSocAdded !== '' &&
      !isNaN(Number(sess.reportedSocAdded));
    const effectiveSoc = hasReported ? Number(sess.reportedSocAdded) : calcSoc;
    const discrepancy = hasReported && Number(sess.reportedSocAdded) !== calcSoc;
    return { calcSoc, effectiveSoc, hasReported, discrepancy };
  }

  function calculateStats(sessionsList) {
    const sessions = Array.isArray(sessionsList) ? sessionsList : state.sessions;
    let dcCount = 0;
    let acCount = 0;
    let dcKwh = 0;
    let acKwh = 0;
    let totalKwh = 0;
    let dcSpent = 0;
    let acSpent = 0;
    let totalSpent = 0;
    let pricedSpent = 0;
    let pricedKwh = 0;
    let dcPositiveSoc = 0;
    let acPositiveSoc = 0;
    let discrepancyCount = 0;
    let missingReceiptCount = 0;
    const tripsMap = {};

    sessions.forEach((rawSess) => {
      const sess = migrateSession(rawSess);
      const kwh = Number(sess.kwh) || 0;
      const hasAmount = sess.amountInr !== null && sess.amountInr !== '' && sess.amountInr !== undefined && !isNaN(Number(sess.amountInr));
      const amt = hasAmount ? Number(sess.amountInr) : 0;
      if (!hasAmount) missingReceiptCount++;

      const socInfo = getSessionSocDetails(sess);
      if (socInfo.discrepancy) discrepancyCount++;
      const posSoc = Math.max(0, socInfo.effectiveSoc);

      if (sess.type === 'DC') {
        dcCount++;
        dcKwh += kwh;
        dcSpent += amt;
        dcPositiveSoc += posSoc;
      } else {
        acCount++;
        acKwh += kwh;
        acSpent += amt;
        acPositiveSoc += posSoc;
      }

      totalKwh += kwh;
      totalSpent += amt;
      if (hasAmount && kwh > 0) {
        pricedSpent += amt;
        pricedKwh += kwh;
      }

      const tripKey = (sess.tripName || '').trim();
      if (tripKey) {
        if (!tripsMap[tripKey]) {
          tripsMap[tripKey] = { name: tripKey, spent: 0, kwh: 0, count: 0, socAdded: 0 };
        }
        tripsMap[tripKey].spent += amt;
        tripsMap[tripKey].kwh += kwh;
        tripsMap[tripKey].count += 1;
        tripsMap[tripKey].socAdded += posSoc;
      }
    });

    const combinedPositiveSoc = dcPositiveSoc + acPositiveSoc;
    const dcEqFullPack = dcPositiveSoc / 100;
    const combinedEqFullPack = combinedPositiveSoc / 100;
    const avgCostPerKwh = pricedKwh > 0 ? pricedSpent / pricedKwh : 0;
    const avgKwhPerSession = sessions.length > 0 ? totalKwh / sessions.length : 0;
    const trips = Object.values(tripsMap).sort((a, b) => b.spent - a.spent);

    return {
      dcCount,
      acCount,
      dcKwh,
      acKwh,
      totalKwh,
      dcSpent,
      acSpent,
      totalSpent,
      avgCostPerKwh,
      avgKwhPerSession,
      dcPositiveSoc,
      acPositiveSoc,
      combinedPositiveSoc,
      dcEqFullPack,
      combinedEqFullPack,
      discrepancyCount,
      missingReceiptCount,
      trips
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.sessions)) {
          state.sessions = parsed.sessions.map(migrateSession);
        }
        if (parsed.settings && typeof parsed.settings === 'object') {
          state.settings = {
            ...DEFAULT_SETTINGS,
            ...parsed.settings,
            resetHistory: Array.isArray(parsed.settings.resetHistory) ? parsed.settings.resetHistory : []
          };
        }
      }
    } catch (err) {
      console.warn('Local storage unavailable:', err);
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      console.warn('Failed to save to local storage:', err);
    }
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function openModal({ title, message, confirmLabel = 'Confirm', confirmClass = 'btn-danger', secondaryLabel = null, onConfirm, onSecondary }) {
    document.getElementById('modalTitle').textContent = title;
    document.getElementById('modalMessage').textContent = message;
    const confirmBtn = document.getElementById('modalConfirmBtn');
    confirmBtn.textContent = confirmLabel;
    confirmBtn.className = 'btn btn-sm ' + confirmClass;

    const secBtn = document.getElementById('modalSecondaryBtn');
    if (secondaryLabel && onSecondary) {
      secBtn.style.display = 'inline-flex';
      secBtn.textContent = secondaryLabel;
      modalSecondaryHandler = onSecondary;
    } else {
      secBtn.style.display = 'none';
      modalSecondaryHandler = null;
    }

    modalConfirmHandler = onConfirm;
    document.getElementById('confirmModal').classList.add('open');
  }

  function closeModal() {
    document.getElementById('confirmModal').classList.remove('open');
    modalConfirmHandler = null;
    modalSecondaryHandler = null;
  }

  function formatINR(val) {
    if (val === null || val === undefined || isNaN(val)) return '₹0';
    return '₹' + Number(val).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  }

  function formatDateTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function setDefaultDateTime() {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const localIso = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const dt = document.getElementById('dateTime');
    if (dt) dt.value = localIso;
  }

  function switchView(viewName) {
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    const target = document.getElementById('view-' + viewName);
    if (target) target.classList.add('active');

    document.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.nav === viewName);
    });

    if (viewName === 'entry' && !document.getElementById('editSessionId').value && !document.getElementById('dateTime').value) {
      setDefaultDateTime();
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function setChargeType(type, preserveFields) {
    currentChargeType = type === 'AC' ? 'AC' : 'DC';
    const dcBtn = document.getElementById('typeDcBtn');
    const acBtn = document.getElementById('typeAcBtn');
    dcBtn.className = 'segmented-btn' + (currentChargeType === 'DC' ? ' active-dc' : '');
    acBtn.className = 'segmented-btn' + (currentChargeType === 'AC' ? ' active-ac' : '');

    const isAc = currentChargeType === 'AC';
    document.getElementById('entryFormCard').classList.toggle('form-ac-mode', isAc);
    document.getElementById('acAutoBanner').style.display = isAc ? 'block' : 'none';

    document.querySelectorAll('.dc-only-field').forEach((el) => {
      el.style.display = isAc ? 'none' : 'flex';
    });
    document.querySelectorAll('.ac-only-field').forEach((el) => {
      el.style.display = isAc ? 'flex' : 'none';
    });

    document.getElementById('unitsKwhLabel').textContent = isAc ? 'Energy Consumed (kWh) — optional' : 'Energy Consumed (kWh)';
    document.getElementById('amountInrLabel').textContent = isAc ? 'Charging Cost (₹ INR)' : 'Actual Amount Spent (₹ INR)';

    const saveBtn = document.getElementById('saveSessionBtn');
    const isEdit = Boolean(document.getElementById('editSessionId').value);
    saveBtn.className = 'btn btn-primary' + (isAc ? ' ac-submit' : '');
    saveBtn.textContent = isEdit ? `Update ${currentChargeType} Session` : `Save ${currentChargeType} Session`;

    if (isAc && !preserveFields) {
      const ct = document.getElementById('chargerType');
      const cap = document.getElementById('chargerCapacityKw');
      if (!ct.value.trim()) ct.value = 'Home portable charger';
      if (!cap.value.trim()) cap.value = '3.2';
    }
  }

  function updateLivePreview() {
    const s = parseFloat(document.getElementById('startSoc').value);
    const e = parseFloat(document.getElementById('endSoc').value);
    const kwh = parseFloat(document.getElementById('unitsKwh').value);
    const amtRaw = document.getElementById('amountInr').value;
    const amt = amtRaw === '' ? null : parseFloat(amtRaw);

    const socAdded = !isNaN(s) && !isNaN(e) ? e - s : 0;
    const positiveSoc = Math.max(0, socAdded);
    document.getElementById('previewSocAdded').textContent = (socAdded >= 0 ? '+' : '') + socAdded + '%';
    document.getElementById('previewEqPack').textContent = (positiveSoc / 100).toFixed(2);

    if (amt !== null && !isNaN(amt) && !isNaN(kwh) && kwh > 0) {
      document.getElementById('previewCostPerKwh').textContent = '₹' + (amt / kwh).toFixed(2);
    } else {
      document.getElementById('previewCostPerKwh').textContent = '—';
    }
  }

  function resetForm() {
    document.getElementById('chargeForm').reset();
    document.getElementById('editSessionId').value = '';
    document.getElementById('formHeading').textContent = 'Log Charging Session';
    document.getElementById('cancelEditBtn').style.display = 'none';
    document.getElementById('formError').style.display = 'none';
    document.getElementById('chargerType').value = 'Home portable charger';
    document.getElementById('chargerCapacityKw').value = '3.2';
    setChargeType('DC');
    setDefaultDateTime();
    updateLivePreview();
  }

  function renderChart(stats) {
    const box = document.getElementById('energyChartBox');
    const dc = stats.dcKwh;
    const ac = stats.acKwh;
    const maxVal = Math.max(dc, ac, 10);

    const dcPct = Math.round((dc / maxVal) * 100);
    const acPct = Math.round((ac / maxVal) * 100);
    const total = dc + ac;
    const dcShare = total > 0 ? Math.round((dc / total) * 100) : 0;
    const acShare = total > 0 ? 100 - dcShare : 0;

    box.innerHTML = `
      <svg viewBox="0 0 400 190" role="img" aria-label="DC vs AC Energy Chart">
        <rect x="0" y="0" width="400" height="190" fill="transparent"/>
        <text x="16" y="34" fill="#AAB9CC" font-size="12" font-weight="600">DC Fast Charge (${formatINR(stats.dcSpent)})</text>
        <text x="384" y="34" fill="#45B7F5" font-size="12" font-weight="700" text-anchor="end">${dc.toFixed(1)} kWh (${dcShare}%)</text>
        <rect x="16" y="44" width="368" height="24" rx="8" fill="rgba(170,185,204,0.12)"/>
        <rect x="16" y="44" width="${Math.max(dc > 0 ? 8 : 0, (368 * dcPct) / 100)}" height="24" rx="8" fill="#45B7F5"/>

        <text x="16" y="100" fill="#AAB9CC" font-size="12" font-weight="600">AC Slow / Home (${formatINR(stats.acSpent)})</text>
        <text x="384" y="100" fill="#54D88A" font-size="12" font-weight="700" text-anchor="end">${ac.toFixed(1)} kWh (${acShare}%)</text>
        <rect x="16" y="110" width="368" height="24" rx="8" fill="rgba(170,185,204,0.12)"/>
        <rect x="16" y="110" width="${Math.max(ac > 0 ? 8 : 0, (368 * acPct) / 100)}" height="24" rx="8" fill="#54D88A"/>

        <line x1="16" y1="156" x2="384" y2="156" stroke="#29384C" stroke-width="1"/>
        <text x="16" y="177" fill="#AAB9CC" font-size="11">Total Energy: ${total.toFixed(1)} kWh</text>
        <text x="384" y="177" fill="#A78BFA" font-size="11" font-weight="700" text-anchor="end">Avg: ${formatINR(stats.avgCostPerKwh)}/kWh</text>
      </svg>
    `;
  }

  function renderDashboard() {
    const stats = calculateStats();
    const threshold = Math.max(1, Number(state.settings.dcThreshold) || 4);
    const ackOffset = Number(state.settings.dcAckCount) || 0;
    const dcSinceAck = Math.max(0, stats.dcCount - ackOffset);
    const dcRemaining = Math.max(0, threshold - dcSinceAck);
    const isDue = dcSinceAck >= threshold;
    const pct = Math.min(100, Math.round((dcSinceAck / threshold) * 100));

    const remCard = document.getElementById('dcReminderCard');
    remCard.classList.toggle('due', isDue);
    const badge = document.getElementById('dcReminderBadge');
    badge.textContent = `${dcSinceAck} / ${threshold} DC`;
    badge.className = 'badge ' + (isDue ? 'badge-warn' : 'badge-dc');

    document.getElementById('dcReminderHeadline').textContent = isDue
      ? `${dcSinceAck} / ${threshold} DC sessions • Reminder reached`
      : `${dcSinceAck} / ${threshold} DC sessions • ${dcRemaining} DC session${dcRemaining === 1 ? '' : 's'} remaining`;

    const lastResetEl = document.getElementById('lastResetLabel');
    const resets = state.settings.resetHistory || [];
    lastResetEl.textContent = resets.length > 0
      ? `Last cycle reset: ${formatDateTime(resets[resets.length - 1].timestamp)}`
      : '';

    const circumference = 301.59;
    const dcOffset = circumference - (circumference * pct) / 100;
    document.getElementById('dcRingCircle').style.strokeDashoffset = dcOffset.toFixed(2);
    document.getElementById('dcRingValue').textContent = dcSinceAck;
    document.getElementById('dcRingValue').style.color = isDue ? 'var(--warn)' : 'var(--dc-color)';
    document.getElementById('dcRingTarget').textContent = `of ${threshold} DC`;
    document.getElementById('dcRingCaption').textContent = `${dcSinceAck} / ${threshold} DC • ${dcRemaining} remaining`;
    document.getElementById('dcProgressTrack').setAttribute('aria-valuenow', dcSinceAck);
    document.getElementById('dcProgressTrack').setAttribute('aria-valuemax', threshold);

    const socTarget = threshold * 100;
    const socAck = Number(state.settings.socAckPoints) || 0;
    const socInCycle = Math.max(0, stats.combinedPositiveSoc - socAck);
    const socPct = Math.min(100, Math.round((socInCycle / socTarget) * 100));
    const socOffset = circumference - (circumference * socPct) / 100;
    document.getElementById('socRingCircle').style.strokeDashoffset = socOffset.toFixed(2);
    document.getElementById('socRingValue').textContent = `${socInCycle}%`;
    document.getElementById('socRingTarget').textContent = `of ${socTarget}%`;
    document.getElementById('socRingCaption').textContent = `${socInCycle}% of ${socTarget}% • ${(socInCycle / 100).toFixed(2)} eq. full-pack estimates`;
    document.getElementById('socProgressTrack').setAttribute('aria-valuenow', socInCycle);
    document.getElementById('socProgressTrack').setAttribute('aria-valuemax', socTarget);

    // DC Card
    document.getElementById('kpiDcCount').textContent = stats.dcCount;
    document.getElementById('kpiDcSoc').textContent = `+${stats.dcPositiveSoc}%`;
    document.getElementById('kpiDcSpent').textContent = formatINR(stats.dcSpent);
    document.getElementById('kpiDcKwh').textContent = `${stats.dcKwh.toFixed(1)} kWh • ${stats.dcEqFullPack.toFixed(2)} eq. full-pack`;

    // AC Card
    document.getElementById('kpiAcCount').textContent = stats.acCount;
    document.getElementById('kpiAcSoc').textContent = `+${stats.acPositiveSoc}%`;
    document.getElementById('kpiAcSpent').textContent = formatINR(stats.acSpent);
    document.getElementById('kpiAcKwh').textContent = `${stats.acKwh.toFixed(1)} kWh • Never affects DC reminder`;

    // Battery Analytics Card
    document.getElementById('kpiEqCycles').textContent = stats.combinedEqFullPack.toFixed(2);
    document.getElementById('kpiDcEq').textContent = stats.dcEqFullPack.toFixed(2);
    document.getElementById('kpiCombinedSoc').textContent = `+${stats.combinedPositiveSoc}%`;
    document.getElementById('kpiDiscrepancyNote').textContent = stats.discrepancyCount > 0
      ? `${stats.discrepancyCount} record${stats.discrepancyCount === 1 ? '' : 's'} flagged for SOC review in History`
      : 'Combined DC + AC equivalent estimate';

    // Total Energy & Spend Card
    document.getElementById('kpiTotalSpent').textContent = formatINR(stats.totalSpent);
    document.getElementById('kpiTotalKwh').textContent = `${stats.totalKwh.toFixed(1)} kWh`;
    document.getElementById('kpiTotalSessions').textContent = state.sessions.length;
    document.getElementById('kpiReceiptNote').textContent = stats.missingReceiptCount > 0
      ? `${stats.missingReceiptCount} log${stats.missingReceiptCount === 1 ? '' : 's'} without receipt`
      : 'Actual amount consumed (INR)';

    document.getElementById('chartSessionBadge').textContent = `${state.sessions.length} logs`;
    renderChart(stats);

    const tripList = document.getElementById('tripSummaryList');
    if (stats.trips.length === 0) {
      tripList.innerHTML = `<div class="empty-state" style="padding:18px 8px;">Add a <strong>Trip Name</strong> to any DC session to see trip-wise expense totals here.</div>`;
    } else {
      tripList.innerHTML = stats.trips.map((t) => `
        <div class="trip-item">
          <div>
            <div class="trip-name">${escapeHtml(t.name)}</div>
            <div class="trip-meta">${t.count} session${t.count === 1 ? '' : 's'} • ${t.kwh.toFixed(1)} kWh • +${t.socAdded}% SOC</div>
          </div>
          <div class="trip-amount">${formatINR(t.spent)}</div>
        </div>
      `).join('');
    }

    document.getElementById('emptyDashboardCta').style.display = state.sessions.length === 0 ? 'block' : 'none';
  }

  function populateTripDropdowns() {
    const trips = [...new Set(state.sessions.map((s) => (s.tripName || '').trim()).filter(Boolean))].sort();
    const datalist = document.getElementById('tripSuggestions');
    datalist.innerHTML = trips.map((t) => `<option value="${escapeHtml(t)}"></option>`).join('');

    const filterTrip = document.getElementById('filterTrip');
    const current = filterTrip.value;
    filterTrip.innerHTML = '<option value="ALL">All Trips</option>' +
      trips.map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('');
    if (trips.includes(current)) {
      filterTrip.value = current;
    }
  }

  function renderHistory() {
    const stats = calculateStats();
    document.getElementById('histDcSpend').textContent = formatINR(stats.dcSpent);
    document.getElementById('histAcSpend').textContent = formatINR(stats.acSpent);
    document.getElementById('histAvgCost').textContent = `₹${stats.avgCostPerKwh.toFixed(2)}`;
    document.getElementById('histAvgKwh').textContent = `${stats.avgKwhPerSession.toFixed(1)} kWh`;

    const typeF = document.getElementById('filterType').value;
    const tripF = document.getElementById('filterTrip').value;
    const stationF = document.getElementById('filterStation').value.trim().toLowerCase();
    const dateF = document.getElementById('filterDate').value;

    const sorted = [...state.sessions].sort((a, b) => new Date(b.dateTime) - new Date(a.dateTime));
    const filtered = sorted.filter((s) => {
      if (typeF !== 'ALL' && s.type !== typeF) return false;
      if (tripF !== 'ALL' && (s.tripName || '').trim() !== tripF) return false;
      if (stationF) {
        const hay = `${s.stationName || ''} ${s.chargerType || ''} ${s.startLocation || ''} ${s.destination || ''} ${s.notes || ''}`.toLowerCase();
        if (!hay.includes(stationF)) return false;
      }
      if (dateF && !(s.dateTime || '').startsWith(dateF)) return false;
      return true;
    });

    document.getElementById('historyCountLabel').textContent = `Showing ${filtered.length} of ${state.sessions.length} records`;

    const list = document.getElementById('historyList');
    if (filtered.length === 0) {
      list.innerHTML = `<div class="card empty-state">No matching charging records found.</div>`;
      return;
    }

    list.innerHTML = filtered.map((s) => {
      const socInfo = getSessionSocDetails(s);
      const kwh = Number(s.kwh) || 0;
      const hasAmount = s.amountInr !== null && s.amountInr !== '' && s.amountInr !== undefined && !isNaN(Number(s.amountInr));
      const amt = hasAmount ? Number(s.amountInr) : null;
      const costPerKwh = amt !== null && kwh > 0 ? `₹${(amt / kwh).toFixed(2)}/kWh` : '—';
      const titleLabel = s.type === 'AC'
        ? `${s.chargerType || s.stationName || 'Home portable charger'}${s.chargerCapacityKw ? ` (${s.chargerCapacityKw} kW)` : ''}`
        : (s.stationName || 'DC Charging Stop');

      return `
        <article class="session-card" data-id="${escapeHtml(s.id)}">
          <div class="session-top">
            <div>
              <h3 class="session-station">${escapeHtml(titleLabel)}</h3>
              <div class="session-date">${formatDateTime(s.dateTime)}${s.tripName ? ` • <strong style="color:var(--ac-color)">${escapeHtml(s.tripName)}</strong>` : ''}</div>
            </div>
            <span class="badge ${s.type === 'DC' ? 'badge-dc' : 'badge-ac'}">${escapeHtml(s.type)}</span>
          </div>

          ${socInfo.discrepancy ? `
            <div class="discrepancy-banner">
              SOC Discrepancy Flagged: Reported +${socInfo.effectiveSoc}% vs Calculated +${socInfo.calcSoc}% (${s.endSoc}% − ${s.startSoc}%). Original record preserved.
            </div>
          ` : ''}

          <div class="session-metrics">
            <div>
              <div class="session-metric-label">SOC Added</div>
              <div class="session-metric-val">${s.startSoc}% → ${s.endSoc}% (${socInfo.effectiveSoc >= 0 ? '+' : ''}${socInfo.effectiveSoc}%)</div>
            </div>
            <div>
              <div class="session-metric-label">Energy</div>
              <div class="session-metric-val">${kwh > 0 ? kwh.toFixed(2) + ' kWh' : 'Optional / —'}</div>
            </div>
            <div>
              <div class="session-metric-label">Spent (${costPerKwh})</div>
              <div class="session-metric-val">${amt !== null ? formatINR(amt) : 'No receipt'}</div>
            </div>
          </div>

          <div class="session-route">
            ${(s.startLocation || s.destination) ? `<span>Route: ${escapeHtml(s.startLocation || '—')} → ${escapeHtml(s.destination || '—')}</span>` : ''}
            ${s.odometer ? `<span>• Odo: ${Number(s.odometer).toLocaleString('en-IN')} km</span>` : ''}
            ${s.notes ? `<span>• Notes: ${escapeHtml(s.notes)}</span>` : ''}
          </div>

          <div class="session-actions">
            <button type="button" class="btn btn-secondary btn-sm edit-btn" data-id="${escapeHtml(s.id)}">Edit</button>
            <button type="button" class="btn btn-danger btn-sm delete-btn" data-id="${escapeHtml(s.id)}">Delete</button>
          </div>
        </article>
      `;
    }).join('');
  }

  function renderSettings() {
    document.getElementById('dcThresholdInput').value = state.settings.dcThreshold;
    document.getElementById('packCapacityInput').value = state.settings.packCapacityKwh;
    document.getElementById('warrantyNotesInput').value = state.settings.warrantyNotes || '';

    const resetList = document.getElementById('resetHistoryList');
    const resets = state.settings.resetHistory || [];
    if (resets.length === 0) {
      resetList.textContent = 'No cycle resets recorded yet.';
    } else {
      resetList.innerHTML = [...resets].reverse().slice(0, 8).map((r) => `
        <div style="padding:6px 0;border-bottom:1px solid var(--border-subtle);">
          <strong>${formatDateTime(r.timestamp)}</strong> — Reset at ${r.dcCountAtReset} DC sessions (${r.socPointsAtReset}% lifetime SOC)
        </div>
      `).join('');
    }
  }

  function renderAll() {
    populateTripDropdowns();
    renderDashboard();
    renderHistory();
    renderSettings();
  }

  function startEdit(id) {
    const s = state.sessions.find((item) => item.id === id);
    if (!s) return;

    document.getElementById('editSessionId').value = s.id;
    document.getElementById('formHeading').textContent = 'Edit Charging Session';
    document.getElementById('cancelEditBtn').style.display = 'inline-flex';
    document.getElementById('formError').style.display = 'none';

    setChargeType(s.type, true);
    document.getElementById('dateTime').value = s.dateTime || '';
    document.getElementById('stationName').value = s.stationName || '';
    document.getElementById('chargerType').value = s.chargerType || 'Home portable charger';
    document.getElementById('chargerCapacityKw').value = s.chargerCapacityKw !== undefined && s.chargerCapacityKw !== null ? s.chargerCapacityKw : '3.2';
    document.getElementById('startSoc').value = s.startSoc;
    document.getElementById('endSoc').value = s.endSoc;
    document.getElementById('unitsKwh').value = s.kwh !== null && s.kwh !== undefined && s.kwh !== 0 ? s.kwh : '';
    document.getElementById('amountInr').value = s.amountInr !== null && s.amountInr !== undefined ? s.amountInr : '';
    document.getElementById('startLocation').value = s.startLocation || '';
    document.getElementById('destination').value = s.destination || '';
    document.getElementById('odometer').value = s.odometer || '';
    document.getElementById('tripName').value = s.tripName || '';
    document.getElementById('notes').value = s.notes || '';

    updateLivePreview();
    switchView('entry');
  }

  function deleteSession(id) {
    const s = state.sessions.find((item) => item.id === id);
    if (!s) return;
    openModal({
      title: 'Delete Charging Record?',
      message: `Remove "${s.stationName || s.chargerType || 'Charging Stop'}" on ${formatDateTime(s.dateTime)}? This cannot be undone.`,
      confirmLabel: 'Delete',
      onConfirm: () => {
        state.sessions = state.sessions.filter((item) => item.id !== id);
        saveState();
        renderAll();
        closeModal();
        showToast('Record deleted');
      }
    });
  }

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function bindEvents() {
    document.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.nav));
    });

    document.getElementById('quickLogBtn').addEventListener('click', () => {
      resetForm();
      switchView('entry');
    });

    document.getElementById('emptyLogBtn').addEventListener('click', () => {
      resetForm();
      switchView('entry');
    });

    document.getElementById('typeDcBtn').addEventListener('click', () => setChargeType('DC'));
    document.getElementById('typeAcBtn').addEventListener('click', () => setChargeType('AC'));

    ['startSoc', 'endSoc', 'unitsKwh', 'amountInr'].forEach((id) => {
      document.getElementById(id).addEventListener('input', updateLivePreview);
    });

    document.getElementById('cancelEditBtn').addEventListener('click', () => {
      resetForm();
      switchView('history');
    });

    document.getElementById('chargeForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const errEl = document.getElementById('formError');
      errEl.style.display = 'none';

      const dateTime = document.getElementById('dateTime').value;
      const startSoc = parseFloat(document.getElementById('startSoc').value);
      const endSoc = parseFloat(document.getElementById('endSoc').value);
      const kwhRaw = document.getElementById('unitsKwh').value;
      const amtRaw = document.getElementById('amountInr').value;
      const odoRaw = document.getElementById('odometer').value;

      const isAc = currentChargeType === 'AC';
      const chargerType = document.getElementById('chargerType').value.trim() || 'Home portable charger';
      const chargerCapacityKw = parseFloat(document.getElementById('chargerCapacityKw').value) || 3.2;
      const stationName = isAc ? chargerType : document.getElementById('stationName').value.trim();

      if (!dateTime || (!isAc && !stationName) || isNaN(startSoc) || isNaN(endSoc)) {
        errEl.textContent = isAc
          ? 'Please fill in Date/Time, Starting SOC, and Ending SOC.'
          : 'Please fill in Date/Time, Charging Station Name, Starting SOC, and Ending SOC.';
        errEl.style.display = 'block';
        return;
      }
      if (startSoc < 0 || startSoc > 100 || endSoc < 0 || endSoc > 100) {
        errEl.textContent = 'Battery SOC must be between 0% and 100%.';
        errEl.style.display = 'block';
        return;
      }

      const editId = document.getElementById('editSessionId').value;
      const existing = editId ? state.sessions.find((item) => item.id === editId) : null;

      const record = {
        id: editId || ('chg_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7)),
        dateTime,
        type: currentChargeType,
        startSoc,
        endSoc,
        startLocation: isAc ? '' : document.getElementById('startLocation').value.trim(),
        destination: isAc ? '' : document.getElementById('destination').value.trim(),
        stationName,
        chargerType: isAc ? chargerType : undefined,
        chargerCapacityKw: isAc ? chargerCapacityKw : undefined,
        amountInr: amtRaw === '' ? null : parseFloat(amtRaw),
        kwh: kwhRaw === '' ? 0 : parseFloat(kwhRaw),
        odometer: odoRaw === '' ? null : parseInt(odoRaw, 10),
        tripName: isAc ? '' : document.getElementById('tripName').value.trim(),
        notes: isAc ? document.getElementById('notes').value.trim() : ''
      };

      if (existing && existing.reportedSocAdded !== undefined && existing.startSoc === startSoc && existing.endSoc === endSoc) {
        record.reportedSocAdded = existing.reportedSocAdded;
      }

      if (editId) {
        const idx = state.sessions.findIndex((item) => item.id === editId);
        if (idx !== -1) state.sessions[idx] = record;
        showToast(`${currentChargeType} session updated`);
      } else {
        state.sessions.push(record);
        showToast(`${currentChargeType} session saved`);
      }

      saveState();
      resetForm();
      renderAll();
      switchView('dashboard');
    });

    document.getElementById('historyList').addEventListener('click', (e) => {
      const editBtn = e.target.closest('.edit-btn');
      if (editBtn) {
        startEdit(editBtn.dataset.id);
        return;
      }
      const delBtn = e.target.closest('.delete-btn');
      if (delBtn) {
        deleteSession(delBtn.dataset.id);
      }
    });

    ['filterType', 'filterTrip', 'filterStation', 'filterDate'].forEach((id) => {
      document.getElementById(id).addEventListener('input', renderHistory);
      document.getElementById(id).addEventListener('change', renderHistory);
    });

    document.getElementById('clearFiltersBtn').addEventListener('click', () => {
      document.getElementById('filterType').value = 'ALL';
      document.getElementById('filterTrip').value = 'ALL';
      document.getElementById('filterStation').value = '';
      document.getElementById('filterDate').value = '';
      renderHistory();
    });

    document.getElementById('ackReminderBtn').addEventListener('click', () => {
      const stats = calculateStats();
      openModal({
        title: 'Reset Current DC Reminder Cycle?',
        message: 'This resets only the current DC reminder and cycle monitor to zero. All saved records, lifetime DC/AC counts, SOC totals, equivalent estimates, expenses, and trips will be preserved.',
        confirmLabel: 'Reset Cycle',
        confirmClass: 'btn-primary',
        onConfirm: () => {
          state.settings.dcAckCount = stats.dcCount;
          state.settings.socAckPoints = stats.combinedPositiveSoc;
          if (!Array.isArray(state.settings.resetHistory)) state.settings.resetHistory = [];
          state.settings.resetHistory.push({
            timestamp: new Date().toISOString(),
            dcCountAtReset: stats.dcCount,
            socPointsAtReset: stats.combinedPositiveSoc
          });
          saveState();
          renderAll();
          closeModal();
          showToast('DC reminder cycle reset (all records preserved)');
        }
      });
    });

    document.getElementById('saveSettingsBtn').addEventListener('click', () => {
      const threshold = parseInt(document.getElementById('dcThresholdInput').value, 10);
      const cap = parseFloat(document.getElementById('packCapacityInput').value);
      state.settings.dcThreshold = !isNaN(threshold) && threshold >= 1 ? threshold : 4;
      state.settings.packCapacityKwh = !isNaN(cap) && cap > 0 ? cap : 59;
      state.settings.warrantyNotes = document.getElementById('warrantyNotesInput').value.trim();
      saveState();
      renderAll();
      showToast('Settings saved');
    });

    document.getElementById('exportJsonBtn').addEventListener('click', () => {
      const payload = {
        app: 'BE 6 ChargeLog',
        schemaVersion: 2,
        exportedAt: new Date().toISOString(),
        settings: state.settings,
        sessions: state.sessions
      };
      downloadFile(`be6-chargelog-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(payload, null, 2), 'application/json');
      showToast('JSON backup downloaded');
    });

    document.getElementById('importJsonBtn').addEventListener('click', () => {
      document.getElementById('jsonFileInput').click();
    });

    document.getElementById('jsonFileInput').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const parsed = JSON.parse(ev.target.result);
          const incomingRaw = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.sessions) ? parsed.sessions : null);
          if (!incomingRaw) {
            showToast('Invalid backup format');
            return;
          }
          const incoming = incomingRaw.map(migrateSession);
          const applyRestore = (replaceAll) => {
            if (replaceAll) {
              state.sessions = incoming;
            } else {
              const existingIds = new Set(state.sessions.map((s) => s.id));
              incoming.forEach((item) => {
                if (item && item.id && !existingIds.has(item.id)) {
                  state.sessions.push(item);
                } else if (item && !item.id) {
                  state.sessions.push({ ...item, id: 'imp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6) });
                }
              });
            }
            if (parsed.settings && typeof parsed.settings === 'object') {
              state.settings = { ...state.settings, ...parsed.settings };
            }
            saveState();
            renderAll();
            closeModal();
            showToast(`Restored ${incoming.length} records`);
          };

          if (state.sessions.length > 0) {
            openModal({
              title: 'Restore Backup',
              message: `You have ${state.sessions.length} existing records. Merge ${incoming.length} backup records or replace all?`,
              confirmLabel: 'Replace All',
              confirmClass: 'btn-danger',
              secondaryLabel: 'Merge Safely',
              onConfirm: () => applyRestore(true),
              onSecondary: () => applyRestore(false)
            });
          } else {
            applyRestore(true);
          }
        } catch (err) {
          showToast('Could not parse JSON file');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });

    document.getElementById('exportCsvBtn').addEventListener('click', () => {
      const headers = ['DateTime', 'Type', 'StartSOC', 'EndSOC', 'SOCAdded', 'kWh', 'AmountINR', 'CostPerkWh', 'StationOrCharger', 'ChargerCapacitykW', 'StartLocation', 'Destination', 'Odometer', 'TripName', 'Notes'];
      const esc = (v) => `"${String(v === null || v === undefined ? '' : v).replace(/"/g, '""')}"`;
      const rows = state.sessions.map((s) => {
        const socInfo = getSessionSocDetails(s);
        const kwh = Number(s.kwh) || 0;
        const hasAmt = s.amountInr !== null && s.amountInr !== '' && s.amountInr !== undefined && !isNaN(Number(s.amountInr));
        const cost = hasAmt && kwh > 0 ? (Number(s.amountInr) / kwh).toFixed(2) : '';
        return [
          s.dateTime, s.type, s.startSoc, s.endSoc, socInfo.effectiveSoc,
          kwh || '', hasAmt ? s.amountInr : '', cost,
          s.type === 'AC' ? (s.chargerType || s.stationName) : s.stationName,
          s.type === 'AC' ? (s.chargerCapacityKw || 3.2) : '',
          s.startLocation || '', s.destination || '', s.odometer || '', s.tripName || '', s.notes || ''
        ].map(esc).join(',');
      });
      const csv = [headers.join(','), ...rows].join('\n');
      downloadFile(`be6-chargelog-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv;charset=utf-8;');
      showToast('CSV exported');
    });

    document.getElementById('clearAllBtn').addEventListener('click', () => {
      openModal({
        title: 'Delete All Local Data?',
        message: 'This will permanently erase all saved charging logs from this browser. Export a JSON backup first if you want to keep them.',
        confirmLabel: 'Delete Everything',
        onConfirm: () => {
          state.sessions = [];
          state.settings.dcAckCount = 0;
          state.settings.socAckPoints = 0;
          state.settings.resetHistory = [];
          saveState();
          renderAll();
          closeModal();
          showToast('All local records deleted');
        }
      });
    });

    document.getElementById('modalCancelBtn').addEventListener('click', closeModal);
    document.getElementById('modalConfirmBtn').addEventListener('click', () => {
      if (modalConfirmHandler) modalConfirmHandler();
    });
    document.getElementById('modalSecondaryBtn').addEventListener('click', () => {
      if (modalSecondaryHandler) modalSecondaryHandler();
    });
  }

  if (typeof document !== 'undefined') {
    loadState();
    bindEvents();
    setDefaultDateTime();
    setChargeType('DC');
    renderAll();

    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
      });
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      migrateSession,
      getSessionSocDetails,
      calculateStats
    };
  }
})(typeof window !== 'undefined' ? window : globalThis);
