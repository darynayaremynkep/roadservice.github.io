// =========================================================================
// 1. НАЛАШТУВАННЯ ПІДКЛЮЧЕННЯ ДО SUPABASE
// =========================================================================
const SUPABASE_URL = 'https://snexteribedhmngkrero.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_ao7_-r-hSjKNGM-R-yu8zg_xhfnjX2q';

const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const CURRENT_PAGE = document.body.dataset.page || 'dashboard';

let state = {
  user: null,
  warehouses: [],
  materials: [],
  suppliers: [],
  roads: [],
  contracts: [],
  balances: [],
  transactions: [],
  charts: {}
};

// =========================================================================
// 2. ІНІЦІАЛІЗАЦІЯ ДОДАТКУ
// =========================================================================
document.addEventListener('DOMContentLoaded', async () => {
  setupMobileSidebar();
  setupModals();
  setupSharedForms();
  setupPageSpecificListeners();

  const { data: { session } } = await supabaseClient.auth.getSession();
  updateAuthUI(session?.user || null);

  supabaseClient.auth.onAuthStateChange((_event, session) => {
    updateAuthUI(session?.user || null);
  });

  await loadAllData();
});

// =========================================================================
// 3. МОБІЛЬНЕ МЕНЮ ТА СТАН АВТОРИЗАЦІЇ
// =========================================================================
function setupMobileSidebar() {
  const sidebarEl = document.getElementById('sidebar');
  document.getElementById('btn-toggle-sidebar')?.addEventListener('click', () => {
    sidebarEl?.classList.toggle('open');
  });
}

function updateAuthUI(user) {
  state.user = user;
  const userCard = document.getElementById('user-card');
  const userEmail = document.getElementById('user-email');
  const btnLogin = document.getElementById('btn-open-login');
  const managerActions = document.getElementById('manager-actions');
  const managerOnlyBtns = document.querySelectorAll('.manager-only');

  if (user) {
    if (userEmail) userEmail.textContent = user.email;
    userCard?.classList.remove('hidden');
    btnLogin?.classList.add('hidden');
    managerActions?.classList.remove('hidden');
    managerOnlyBtns.forEach(el => el.classList.remove('hidden'));
  } else {
    userCard?.classList.add('hidden');
    btnLogin?.classList.remove('hidden');
    managerActions?.classList.add('hidden');
    managerOnlyBtns.forEach(el => el.classList.add('hidden'));
  }
}

// =========================================================================
// 4. ЗАВАНТАЖЕННЯ ДАНИХ ІЗ SUPABASE
// =========================================================================
async function loadAllData() {
  try {
    const [whRes, matRes, supRes, roadRes, conRes, balRes, txRes] = await Promise.all([
      supabaseClient.from('warehouses').select('*').order('id'),
      supabaseClient.from('materials').select('*').order('name'),
      supabaseClient.from('suppliers').select('*').order('id'),
      supabaseClient.from('roads').select('*').order('road_index'),
      supabaseClient.from('contracts').select('*, suppliers(company_name)').order('id'),
      supabaseClient
        .from('stock_balances')
        .select('*, warehouses(name), materials(name, category, unit, min_stock_threshold)')
        .order('id'),
      supabaseClient
        .from('stock_transactions')
        .select('*, warehouses!stock_transactions_warehouse_id_fkey(name), target_wh:warehouses!stock_transactions_target_warehouse_id_fkey(name), materials(name, category, unit), suppliers(company_name), roads(road_index, name), contracts(contract_number)')
        .order('created_at', { ascending: false })
    ]);

    for (const res of [whRes, matRes, supRes, roadRes, conRes, balRes, txRes]) {
      if (res.error) throw res.error;
    }

    state.warehouses = whRes.data || [];
    state.materials = matRes.data || [];
    state.suppliers = supRes.data || [];
    state.roads = roadRes.data || [];
    state.contracts = conRes.data || [];
    state.balances = balRes.data || [];
    state.transactions = txRes.data || [];

    populateModalSelects();

    if (CURRENT_PAGE === 'dashboard') renderDashboardPage();
    if (CURRENT_PAGE === 'balances') renderBalancesPage();
    if (CURRENT_PAGE === 'transactions') renderTransactionsPage();
    if (CURRENT_PAGE === 'contracts') renderContractsPage();
    if (CURRENT_PAGE === 'directories') renderDirectoriesPage();
  } catch (err) {
    console.error('Помилка завантаження даних із Supabase:', err);
    const firstEmpty = document.querySelector('.empty-cell');
    if (firstEmpty) {
      firstEmpty.innerHTML = `<span style="color:#b91c1c;">Помилка підключення до БД: <strong>${escapeHtml(err.message)}</strong></span>`;
    }
  }
}

function getLatestPricesMap() {
  const prices = {};
  state.transactions.forEach(tx => {
    if (tx.transaction_type === 'IN' && Number(tx.price_per_unit) > 0 && !prices[tx.material_id]) {
      prices[tx.material_id] = Number(tx.price_per_unit);
    }
  });
  return prices;
}

// =========================================================================
// 5. СТОРІНКА 1: АНАЛІТИКА ТА ЗВЕДЕНА (index.html)
// =========================================================================
function renderDashboardPage() {
  const latestPrices = getLatestPricesMap();

  let totalStockValue = 0;
  let lowStockCount = 0;

  state.balances.forEach(b => {
    const qty = Number(b.quantity);
    const price = latestPrices[b.material_id] || 0;
    const threshold = Number(b.materials?.min_stock_threshold || 0);
    totalStockValue += qty * price;
    if (qty < threshold) lowStockCount++;
  });

  let repairSpent = 0;
  let totalRepairArea = 0;

  state.transactions.forEach(tx => {
    if (tx.transaction_type === 'OUT') {
      const price = Number(tx.price_per_unit) || latestPrices[tx.material_id] || 0;
      repairSpent += Number(tx.quantity) * price;
      totalRepairArea += Number(tx.repair_area_m2 || 0);
    }
  });

  document.getElementById('kpi-total-value').textContent = `${Math.round(totalStockValue).toLocaleString('uk-UA')} ₴`;
  document.getElementById('kpi-repair-spent').textContent = `${Math.round(repairSpent).toLocaleString('uk-UA')} ₴`;
  document.getElementById('kpi-repair-area').textContent = `Загальна площа: ${totalRepairArea.toLocaleString('uk-UA')} м²`;
  document.getElementById('kpi-low-stock').textContent = lowStockCount;
  document.getElementById('kpi-tx-count').textContent = state.transactions.length;

  renderCharts(latestPrices);
  renderRoadsSummary(latestPrices);
}

function renderCharts(latestPrices) {
  if (typeof Chart === 'undefined') return;

  const whLabels = state.warehouses.map(w => w.name);
  const whTotals = state.warehouses.map(w =>
    state.balances
      .filter(b => b.warehouse_id === w.id)
      .reduce((sum, b) => sum + Number(b.quantity), 0)
  );

  const ctxWh = document.getElementById('chart-warehouses');
  if (ctxWh) {
    state.charts.warehouses?.destroy();
    state.charts.warehouses = new Chart(ctxWh, {
      type: 'bar',
      data: {
        labels: whLabels,
        datasets: [{
          label: 'Сумарний обсяг запасів (т / м³)',
          data: whTotals,
          backgroundColor: '#1d4ed8',
          borderRadius: 6
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } }
      }
    });
  }

  const categoryValues = {};
  state.balances.forEach(b => {
    const cat = b.materials?.category || 'Інше';
    const val = Number(b.quantity) * (latestPrices[b.material_id] || 0);
    categoryValues[cat] = (categoryValues[cat] || 0) + val;
  });

  const ctxCat = document.getElementById('chart-categories');
  if (ctxCat) {
    state.charts.categories?.destroy();
    state.charts.categories = new Chart(ctxCat, {
      type: 'doughnut',
      data: {
        labels: Object.keys(categoryValues),
        datasets: [{
          data: Object.values(categoryValues),
          backgroundColor: ['#1d4ed8', '#eab308', '#15803d', '#0369a1', '#64748b']
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false
      }
    });
  }
}

function renderRoadsSummary(latestPrices) {
  const tbody = document.getElementById('roads-summary-tbody');
  if (!tbody) return;

  const rows = state.roads.map(road => {
    const outTxs = state.transactions.filter(tx => tx.transaction_type === 'OUT' && tx.road_id === road.id);
    const totalQty = outTxs.reduce((s, tx) => s + Number(tx.quantity), 0);
    const totalArea = outTxs.reduce((s, tx) => s + Number(tx.repair_area_m2 || 0), 0);
    const totalCost = outTxs.reduce((s, tx) => {
      const price = Number(tx.price_per_unit) || latestPrices[tx.material_id] || 0;
      return s + Number(tx.quantity) * price;
    }, 0);

    return `
      <tr>
        <td><strong>${escapeHtml(road.road_index)}</strong></td>
        <td>${escapeHtml(road.name)}</td>
        <td>${escapeHtml(road.category)}</td>
        <td>${totalQty > 0 ? `${totalQty.toLocaleString('uk-UA')} т / м³` : '—'}</td>
        <td>${totalArea > 0 ? `${totalArea.toLocaleString('uk-UA')} м²` : '—'}</td>
        <td><strong>${totalCost > 0 ? `${Math.round(totalCost).toLocaleString('uk-UA')} ₴` : '0 ₴'}</strong></td>
      </tr>
    `;
  });

  tbody.innerHTML = rows.length ? rows.join('') : '<tr><td colspan="6" class="empty-cell">Дані по дорогах відсутні.</td></tr>';
}

// =========================================================================
// 6. СТОРІНКА 2: СКЛАДСЬКІ ЗАЛИШКИ (balances.html)
// =========================================================================
function renderBalancesPage() {
  const filterWh = document.getElementById('filter-warehouse');
  if (filterWh && filterWh.options.length <= 1) {
    filterWh.innerHTML = `<option value="all">Усі склади та філії</option>` +
      state.warehouses.map(w => `<option value="${w.id}">${escapeHtml(w.name)}</option>`).join('');
  }

  const tbody = document.getElementById('balances-tbody');
  const query = (document.getElementById('search-material')?.value || '').trim().toLowerCase();
  const whId = filterWh?.value || 'all';
  const status = document.getElementById('filter-stock-status')?.value || 'all';

  const filtered = state.balances.filter(b => {
    const name = (b.materials?.name || '').toLowerCase();
    const isLow = Number(b.quantity) < Number(b.materials?.min_stock_threshold || 0);
    const okSearch = name.includes(query);
    const okWh = whId === 'all' || String(b.warehouse_id) === whId;
    const okStatus = status === 'all' || (status === 'low' && isLow) || (status === 'ok' && !isLow);
    return okSearch && okWh && okStatus;
  });

  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">Записів за вказаними фільтрами не знайдено.</td></tr>';
    return;
  }

  tbody.innerHTML = filtered.map(b => {
    const qty = Number(b.quantity);
    const threshold = Number(b.materials?.min_stock_threshold || 0);
    const unit = b.materials?.unit || '';
    const isLow = qty < threshold;
    const updated = new Date(b.updated_at).toLocaleString('uk-UA', {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
    });

    return `
      <tr>
        <td><strong>${escapeHtml(b.materials?.name || '—')}</strong></td>
        <td>${escapeHtml(b.materials?.category || '—')}</td>
        <td>${escapeHtml(b.warehouses?.name || '—')}</td>
        <td><strong>${qty.toLocaleString('uk-UA')} ${escapeHtml(unit)}</strong></td>
        <td>${threshold.toLocaleString('uk-UA')} ${escapeHtml(unit)}</td>
        <td>${isLow ? '<span class="badge badge--low">Дефіцит</span>' : '<span class="badge badge--ok">В нормі</span>'}</td>
        <td>${updated}</td>
      </tr>
    `;
  }).join('');
}

// =========================================================================
// 7. СТОРІНКА 3: ЖУРНАЛ ОПЕРАЦІЙ ТА ДРУК БЛАНКІВ (transactions.html)
// =========================================================================
function renderTransactionsPage() {
  const tbody = document.getElementById('transactions-tbody');
  const query = (document.getElementById('search-transaction')?.value || '').trim().toLowerCase();
  const type = document.getElementById('filter-tx-type')?.value || 'all';

  const filtered = state.transactions.filter(tx => {
    const haystack = [
      tx.document_number,
      tx.materials?.name,
      tx.warehouses?.name,
      tx.target_wh?.name,
      tx.suppliers?.company_name,
      tx.roads?.road_index,
      tx.roads?.name,
      tx.km_mark,
      tx.notes
    ].filter(Boolean).join(' ').toLowerCase();

    const okSearch = haystack.includes(query);
    const okType = type === 'all' || tx.transaction_type === type;
    return okSearch && okType;
  });

  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="8" class="empty-cell">Операцій не знайдено.</td></tr>';
    return;
  }

  tbody.innerHTML = filtered.map(tx => {
    const dateStr = new Date(tx.created_at).toLocaleDateString('uk-UA');
    const unit = tx.materials?.unit || '';
    let badge = '';
    let sign = '';
    let details = '';

    if (tx.transaction_type === 'IN') {
      badge = '<span class="badge badge--in">+ Прихід</span>';
      sign = '+';
      details = `Постачальник: <strong>${escapeHtml(tx.suppliers?.company_name || '—')}</strong>` +
        (tx.contracts?.contract_number ? ` (${escapeHtml(tx.contracts.contract_number)})` : '');
    } else if (tx.transaction_type === 'OUT') {
      badge = '<span class="badge badge--out">− Списання</span>';
      sign = '−';
      const roadStr = tx.roads ? `${tx.roads.road_index} (${tx.km_mark || ''})` : (tx.km_mark || 'Дорога області');
      details = `Об'єкт: <strong>${escapeHtml(roadStr)}</strong>` +
        (tx.repair_area_m2 > 0 ? ` • Площа: ${tx.repair_area_m2} м²` : '');
    } else {
      badge = '<span class="badge badge--transfer">⇄ Переміщення</span>';
      sign = '⇄ ';
      details = `На склад: <strong>${escapeHtml(tx.target_wh?.name || '—')}</strong>`;
    }

    return `
      <tr>
        <td>${dateStr}</td>
        <td>${badge}</td>
        <td><strong>${escapeHtml(tx.document_number || '—')}</strong></td>
        <td>${escapeHtml(tx.materials?.name || '—')}</td>
        <td>${escapeHtml(tx.warehouses?.name || '—')}</td>
        <td><strong>${sign}${Number(tx.quantity).toLocaleString('uk-UA')} ${escapeHtml(unit)}</strong></td>
        <td>${details}</td>
        <td>
          <button class="btn btn--outline-dark btn--sm" onclick="openPrintDocument(${tx.id})">🖨️ Бланк</button>
        </td>
      </tr>
    `;
  }).join('');
}

window.openPrintDocument = function(txId) {
  const tx = state.transactions.find(t => t.id === txId);
  if (!tx) return;

  const dateStr = new Date(tx.created_at).toLocaleDateString('uk-UA');
  const unit = tx.materials?.unit || '';
  const totalSum = Number(tx.quantity) * Number(tx.price_per_unit || 0);

  let docTitle = 'ТОВАРНО-ТРАНСПОРТНА НАКЛАДНА (ПРИХІД)';
  let partyInfo = `<p><strong>Постачальник:</strong> ${escapeHtml(tx.suppliers?.company_name || '—')}</p>
                   <p><strong>Склад-отримувач:</strong> ${escapeHtml(tx.warehouses?.name || '—')}</p>`;

  if (tx.transaction_type === 'OUT') {
    docTitle = 'АКТ СПИСАННЯ ДОРОЖНЬО-БУДІВЕЛЬНИХ МАТЕРІАЛІВ';
    partyInfo = `<p><strong>Склад відвантаження:</strong> ${escapeHtml(tx.warehouses?.name || '—')}</p>
                 <p><strong>Об'єкт ремонту:</strong> ${escapeHtml(tx.roads?.road_index || '')} ${escapeHtml(tx.roads?.name || '')}, ${escapeHtml(tx.km_mark || '')}</p>`;
  } else if (tx.transaction_type === 'TRANSFER') {
    docTitle = 'НАКЛАДНА НА ВНУТРІШНЄ ПЕРЕМІЩЕННЯ';
    partyInfo = `<p><strong>Відправник:</strong> ${escapeHtml(tx.warehouses?.name || '—')}</p>
                 <p><strong>Отримувач:</strong> ${escapeHtml(tx.target_wh?.name || '—')}</p>`;
  }

  document.getElementById('print-area').innerHTML = `
    <div class="print-sheet__header">
      <p style="font-size:0.8rem; color:#475569;">СЛУЖБА АВТОМОБІЛЬНИХ ДОРІГ В ОБЛАСТІ</p>
      <h3 style="margin:6px 0;">${docTitle} № ${escapeHtml(tx.document_number || tx.id)}</h3>
      <p>Дата складання: <strong>${dateStr}</strong></p>
    </div>
    ${partyInfo}
    ${tx.notes ? `<p><strong>Примітка:</strong> ${escapeHtml(tx.notes)}</p>` : ''}
    <table class="print-sheet__table">
      <thead>
        <tr>
          <th>№</th>
          <th>Найменування матеріалу</th>
          <th>Од. вим.</th>
          <th>Кількість</th>
          <th>Ціна (грн)</th>
          <th>Сума (грн)</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>1</td>
          <td>${escapeHtml(tx.materials?.name || '—')}</td>
          <td>${escapeHtml(unit)}</td>
          <td>${Number(tx.quantity).toLocaleString('uk-UA')}</td>
          <td>${tx.price_per_unit > 0 ? Number(tx.price_per_unit).toLocaleString('uk-UA') : '—'}</td>
          <td>${totalSum > 0 ? totalSum.toLocaleString('uk-UA') : '—'}</td>
        </tr>
      </tbody>
    </table>
    <div class="print-sheet__signs">
      <div>Відпустив (комірник): _______________</div>
      <div>Прийняв (майстер / водій): _______________</div>
    </div>
  `;

  document.getElementById('modal-print')?.classList.remove('hidden');
};

// =========================================================================
// 8. СТОРІНКА 4: ДОГОВОРИ ТА ЛІМІТИ (contracts.html)
// =========================================================================
function renderContractsPage() {
  const grid = document.getElementById('contracts-grid');
  if (!grid) return;

  if (!state.contracts.length) {
    grid.innerHTML = '<div class="empty-cell">Договорів ще не додано.</div>';
    return;
  }

  grid.innerHTML = state.contracts.map(con => {
    const usedAmount = state.transactions
      .filter(tx => tx.transaction_type === 'IN' && tx.contract_id === con.id)
      .reduce((sum, tx) => sum + Number(tx.quantity) * Number(tx.price_per_unit || 0), 0);

    const limit = Number(con.total_limit_uah || 1);
    const percent = Math.min(100, Math.round((usedAmount / limit) * 100));
    const remaining = Math.max(0, limit - usedAmount);

    return `
      <article class="contract-card">
        <div class="contract-card__top">
          <div>
            <span class="badge badge--in">Діючий до ${escapeHtml(con.valid_until || '—')}</span>
            <h3 style="margin-top:8px;">${escapeHtml(con.contract_number)}</h3>
            <p style="font-size:0.88rem; color:#64748b;">${escapeHtml(con.suppliers?.company_name || '—')}</p>
          </div>
          <strong>${percent}%</strong>
        </div>

        <div class="progress-track">
          <div class="progress-fill ${percent > 85 ? 'progress-fill--warn' : ''}" style="width: ${percent}%"></div>
        </div>

        <div style="display:flex; justify-content:space-between; font-size:0.85rem;">
          <span>Освоєно: <strong>${Math.round(usedAmount).toLocaleString('uk-UA')} ₴</strong></span>
          <span>Ліміт: <strong>${Math.round(limit).toLocaleString('uk-UA')} ₴</strong></span>
        </div>
        <div style="font-size:0.82rem; color:#15803d;">
          Доступний залишок за договором: <strong>${Math.round(remaining).toLocaleString('uk-UA')} ₴</strong>
        </div>
      </article>
    `;
  }).join('');
}

// =========================================================================
// 9. СТОРІНКА 5: ДОВІДНИКИ СИСТЕМИ (directories.html)
// =========================================================================
function renderDirectoriesPage() {
  const matBody = document.getElementById('dir-materials-tbody');
  if (matBody) {
    matBody.innerHTML = state.materials.map(m => `
      <tr>
        <td>#${m.id}</td>
        <td><strong>${escapeHtml(m.name)}</strong></td>
        <td>${escapeHtml(m.category)}</td>
        <td>${escapeHtml(m.unit)}</td>
        <td>${Number(m.min_stock_threshold).toLocaleString('uk-UA')} ${escapeHtml(m.unit)}</td>
      </tr>
    `).join('');
  }

  const whBody = document.getElementById('dir-warehouses-tbody');
  if (whBody) {
    whBody.innerHTML = state.warehouses.map(w => `
      <tr>
        <td>#${w.id}</td>
        <td><strong>${escapeHtml(w.name)}</strong></td>
        <td>${escapeHtml(w.location || '—')}</td>
        <td>${escapeHtml(w.manager_name || '—')}</td>
      </tr>
    `).join('');
  }

  const supBody = document.getElementById('dir-suppliers-tbody');
  if (supBody) {
    supBody.innerHTML = state.suppliers.map(s => `
      <tr>
        <td>#${s.id}</td>
        <td><strong>${escapeHtml(s.company_name)}</strong></td>
        <td>${escapeHtml(s.edrpou || '—')}</td>
        <td>${escapeHtml(s.contact_phone || '—')}</td>
      </tr>
    `).join('');
  }

  const roadBody = document.getElementById('dir-roads-tbody');
  if (roadBody) {
    roadBody.innerHTML = state.roads.map(r => `
      <tr>
        <td><strong>${escapeHtml(r.road_index)}</strong></td>
        <td>${escapeHtml(r.name)}</td>
        <td>${escapeHtml(r.category)}</td>
        <td>${Number(r.length_km).toLocaleString('uk-UA')} км</td>
      </tr>
    `).join('');
  }
}

// =========================================================================
// 10. ЗАПОВНЕННЯ SELECT-СПИСКІВ ТА ОБРОБКА ПОДІЙ
// =========================================================================
function populateModalSelects() {
  const whOpts = state.warehouses.map(w => `<option value="${w.id}">${escapeHtml(w.name)}</option>`).join('');
  const matOpts = state.materials.map(m => `<option value="${m.id}">${escapeHtml(m.name)} (${escapeHtml(m.unit)})</option>`).join('');
  const supOpts = state.suppliers.map(s => `<option value="${s.id}">${escapeHtml(s.company_name)}</option>`).join('');
  const roadOpts = state.roads.map(r => `<option value="${r.id}">${escapeHtml(r.road_index)} — ${escapeHtml(r.name)}</option>`).join('');
  const conOpts = `<option value="">Без прив'язки до договору</option>` +
    state.contracts.map(c => `<option value="${c.id}">${escapeHtml(c.contract_number)} (${escapeHtml(c.suppliers?.company_name || '')})</option>`).join('');

  ['in-warehouse', 'out-warehouse', 'tr-from-warehouse', 'tr-to-warehouse'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = whOpts;
  });

  ['in-material', 'out-material', 'tr-material'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = matOpts;
  });

  ['in-supplier', 'con-supplier'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = supOpts;
  });

  const outRoadEl = document.getElementById('out-road');
  if (outRoadEl) outRoadEl.innerHTML = roadOpts;

  const inConEl = document.getElementById('in-contract');
  if (inConEl) inConEl.innerHTML = conOpts;
}

function setupPageSpecificListeners() {
  document.getElementById('search-material')?.addEventListener('input', renderBalancesPage);
  document.getElementById('filter-warehouse')?.addEventListener('change', renderBalancesPage);
  document.getElementById('filter-stock-status')?.addEventListener('change', renderBalancesPage);
  document.getElementById('btn-export-balances')?.addEventListener('click', exportBalancesCSV);

  document.getElementById('search-transaction')?.addEventListener('input', renderTransactionsPage);
  document.getElementById('filter-tx-type')?.addEventListener('change', renderTransactionsPage);
  document.getElementById('btn-export-transactions')?.addEventListener('click', exportTransactionsCSV);

  document.querySelectorAll('.subtab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.subtab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.subtab-panel').forEach(p => p.classList.add('hidden'));
      btn.classList.add('active');
      document.getElementById(btn.dataset.subtab)?.classList.remove('hidden');
    });
  });

  document.getElementById('btn-do-print')?.addEventListener('click', () => window.print());
}

function setupModals() {
  const bindOpen = (btnId, modalId) => {
    document.getElementById(btnId)?.addEventListener('click', () => {
      document.getElementById(modalId)?.classList.remove('hidden');
    });
  };

  bindOpen('btn-open-login', 'modal-login');
  bindOpen('btn-open-in', 'modal-in');
  bindOpen('btn-open-out', 'modal-out');
  bindOpen('btn-open-transfer', 'modal-transfer');
  bindOpen('btn-open-material', 'modal-material');
  bindOpen('btn-open-warehouse', 'modal-warehouse');
  bindOpen('btn-open-supplier', 'modal-supplier');
  bindOpen('btn-open-road', 'modal-road');
  bindOpen('btn-open-contract', 'modal-contract');

  document.querySelectorAll('.modal__close').forEach(btn => {
    btn.addEventListener('click', () => {
      document.getElementById(btn.dataset.close)?.classList.add('hidden');
    });
  });

  document.querySelectorAll('.modal').forEach(modal => {
    modal.addEventListener('click', e => {
      if (e.target === modal) modal.classList.add('hidden');
    });
  });
}

// =========================================================================
// 11. ОБРОБКА ВСІХ ФОРМ ЗАПИСУ В SUPABASE
// =========================================================================
function setupSharedForms() {
  document.getElementById('form-login')?.addEventListener('submit', async e => {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    const errorEl = document.getElementById('login-error');
    errorEl.classList.add('hidden');

    const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
    if (error) {
      errorEl.textContent = `Помилка входу: ${error.message}`;
      errorEl.classList.remove('hidden');
      return;
    }

    e.target.reset();
    document.getElementById('modal-login').classList.add('hidden');
  });

  document.getElementById('btn-logout')?.addEventListener('click', async () => {
    await supabaseClient.auth.signOut();
  });

  document.getElementById('form-in')?.addEventListener('submit', async e => {
    e.preventDefault();
    const contractVal = document.getElementById('in-contract').value;
    const payload = {
      transaction_type: 'IN',
      warehouse_id: Number(document.getElementById('in-warehouse').value),
      material_id: Number(document.getElementById('in-material').value),
      supplier_id: Number(document.getElementById('in-supplier').value),
      contract_id: contractVal ? Number(contractVal) : null,
      quantity: Number(document.getElementById('in-quantity').value),
      price_per_unit: Number(document.getElementById('in-price').value),
      document_number: document.getElementById('in-doc').value.trim(),
      notes: document.getElementById('in-notes').value.trim()
    };

    const { error } = await supabaseClient.from('stock_transactions').insert([payload]);
    if (error) return alert(`Помилка приходу: ${error.message}`);

    e.target.reset();
    document.getElementById('modal-in').classList.add('hidden');
    await loadAllData();
  });

  document.getElementById('form-out')?.addEventListener('submit', async e => {
    e.preventDefault();
    const warehouseId = Number(document.getElementById('out-warehouse').value);
    const materialId = Number(document.getElementById('out-material').value);
    const quantity = Number(document.getElementById('out-quantity').value);

    const stock = state.balances.find(b => b.warehouse_id === warehouseId && b.material_id === materialId);
    if (!stock || Number(stock.quantity) < quantity) {
      return alert(`Недостатньо матеріалу на складі! Доступно: ${stock ? stock.quantity : 0}.`);
    }

    const latestPrices = getLatestPricesMap();
    const payload = {
      transaction_type: 'OUT',
      warehouse_id: warehouseId,
      material_id: materialId,
      road_id: Number(document.getElementById('out-road').value),
      km_mark: document.getElementById('out-km').value.trim(),
      repair_area_m2: Number(document.getElementById('out-area').value || 0),
      quantity: quantity,
      price_per_unit: latestPrices[materialId] || 0,
      document_number: document.getElementById('out-doc').value.trim(),
      notes: document.getElementById('out-notes').value.trim()
    };

    const { error } = await supabaseClient.from('stock_transactions').insert([payload]);
    if (error) return alert(`Помилка списання: ${error.message}`);

    e.target.reset();
    document.getElementById('modal-out').classList.add('hidden');
    await loadAllData();
  });

  document.getElementById('form-transfer')?.addEventListener('submit', async e => {
    e.preventDefault();
    const fromWh = Number(document.getElementById('tr-from-warehouse').value);
    const toWh = Number(document.getElementById('tr-to-warehouse').value);
    const materialId = Number(document.getElementById('tr-material').value);
    const quantity = Number(document.getElementById('tr-quantity').value);

    if (fromWh === toWh) {
      return alert('Склад-відправник та склад-отримувач не можуть збігатися!');
    }

    const stock = state.balances.find(b => b.warehouse_id === fromWh && b.material_id === materialId);
    if (!stock || Number(stock.quantity) < quantity) {
      return alert(`Недостатньо матеріалу для переміщення! Доступно: ${stock ? stock.quantity : 0}.`);
    }

    const payload = {
      transaction_type: 'TRANSFER',
      warehouse_id: fromWh,
      target_warehouse_id: toWh,
      material_id: materialId,
      quantity: quantity,
      document_number: document.getElementById('tr-doc').value.trim(),
      notes: document.getElementById('tr-notes').value.trim()
    };

    const { error } = await supabaseClient.from('stock_transactions').insert([payload]);
    if (error) return alert(`Помилка переміщення: ${error.message}`);

    e.target.reset();
    document.getElementById('modal-transfer').classList.add('hidden');
    await loadAllData();
  });

  bindInsertForm('form-material', 'modal-material', 'materials', () => ({
    name: document.getElementById('mat-name').value.trim(),
    category: document.getElementById('mat-category').value,
    unit: document.getElementById('mat-unit').value.trim(),
    min_stock_threshold: Number(document.getElementById('mat-threshold').value)
  }));

  bindInsertForm('form-warehouse', 'modal-warehouse', 'warehouses', () => ({
    name: document.getElementById('wh-name').value.trim(),
    location: document.getElementById('wh-location').value.trim(),
    manager_name: document.getElementById('wh-manager').value.trim()
  }));

  bindInsertForm('form-supplier', 'modal-supplier', 'suppliers', () => ({
    company_name: document.getElementById('sup-name').value.trim(),
    edrpou: document.getElementById('sup-edrpou').value.trim(),
    contact_phone: document.getElementById('sup-phone').value.trim()
  }));

  bindInsertForm('form-road', 'modal-road', 'roads', () => ({
    road_index: document.getElementById('road-index').value.trim(),
    name: document.getElementById('road-name').value.trim(),
    category: document.getElementById('road-category').value,
    length_km: Number(document.getElementById('road-length').value)
  }));

  bindInsertForm('form-contract', 'modal-contract', 'contracts', () => ({
    contract_number: document.getElementById('con-number').value.trim(),
    supplier_id: Number(document.getElementById('con-supplier').value),
    total_limit_uah: Number(document.getElementById('con-limit').value),
    valid_until: document.getElementById('con-date').value
  }));
}

function bindInsertForm(formId, modalId, tableName, getPayloadFn) {
  document.getElementById(formId)?.addEventListener('submit', async e => {
    e.preventDefault();
    const { error } = await supabaseClient.from(tableName).insert([getPayloadFn()]);
    if (error) return alert(`Помилка збереження: ${error.message}`);

    e.target.reset();
    document.getElementById(modalId)?.classList.add('hidden');
    await loadAllData();
  });
}

// =========================================================================
// 12. ЕКСПОРТ ЗВІТІВ У CSV (ДЛЯ EXCEL)
// =========================================================================
function exportBalancesCSV() {
  const headers = ['Матеріал', 'Категорія', 'Склад', 'Залишок', 'Од. вим.', 'Мін. норма'];
  const rows = state.balances.map(b => [
    b.materials?.name || '',
    b.materials?.category || '',
    b.warehouses?.name || '',
    b.quantity,
    b.materials?.unit || '',
    b.materials?.min_stock_threshold || ''
  ]);
  downloadCSV('skladski_zalyshky.csv', headers, rows);
}

function exportTransactionsCSV() {
  const headers = ['Дата', 'Тип', 'Документ', 'Матеріал', 'Склад', 'Кількість', 'Ціна', 'Примітка'];
  const rows = state.transactions.map(tx => [
    new Date(tx.created_at).toLocaleDateString('uk-UA'),
    tx.transaction_type,
    tx.document_number || '',
    tx.materials?.name || '',
    tx.warehouses?.name || '',
    tx.quantity,
    tx.price_per_unit || 0,
    tx.notes || ''
  ]);
  downloadCSV('zhurnal_operatsiy.csv', headers, rows);
}

function downloadCSV(filename, headers, rows) {
  const csvContent = '\uFEFF' + [headers, ...rows]
    .map(r => r.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(';'))
    .join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
}

function escapeHtml(text) {
  if (text === null || text === undefined) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}