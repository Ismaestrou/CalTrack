import { api, currentUser, logout } from '../api.js';
import { $, errorMessage, esc, input, toast } from '../ui.js';

export async function renderGoals(root: HTMLElement): Promise<void> {
  root.innerHTML = '<p class="loading">Loading goals…</p>';
  const goal = await api.getGoal();

  root.innerHTML = `
    <header class="page-head">
      <div>
        <h1>Goals &amp; account</h1>
        <p class="muted">Set your daily calorie and macro targets.</p>
      </div>
    </header>

    <form class="card" id="goal-form" novalidate>
      <h2>Daily targets</h2>
      <div class="goal-grid">
        <label>Calories<span class="with-unit"><input name="target_calories" type="number" min="500" max="10000" step="10" required value="${goal?.target_calories ?? ''}" placeholder="2000"><em>kcal</em></span></label>
        <label>Protein<span class="with-unit"><input name="target_protein_g" type="number" min="0" max="1000" step="1" value="${goal?.target_protein_g ?? ''}"><em>g</em></span></label>
        <label>Carbs<span class="with-unit"><input name="target_carbs_g" type="number" min="0" max="2000" step="1" value="${goal?.target_carbs_g ?? ''}"><em>g</em></span></label>
        <label>Fat<span class="with-unit"><input name="target_fat_g" type="number" min="0" max="1000" step="1" value="${goal?.target_fat_g ?? ''}"><em>g</em></span></label>
      </div>
      <p class="muted small" id="macro-kcal"></p>
      <p class="fine">2,000 kcal is an illustrative target only. Calorie needs vary by person and should be personalized; this app does not give medical advice.</p>
      <p class="form-error" role="alert"></p>
      <button class="btn primary" type="submit">Save targets</button>
    </form>

    <section class="card">
      <h2>Your data</h2>
      <p class="muted">Signed in as <strong>${esc(currentUser()?.email ?? '')}</strong>. We store only your account, food diary and goals.</p>
      <div class="actions">
        <button class="btn ghost" type="button" id="export-btn">Export my data (JSON)</button>
        <button class="btn ghost" type="button" id="logout-btn">Log out</button>
      </div>
      <details class="danger-zone">
        <summary>Delete account</summary>
        <form id="delete-form" novalidate>
          <p>This permanently deletes your account, goals, food diary and scan history.</p>
          <label>Confirm with your password<input name="password" type="password" autocomplete="current-password" required></label>
          <p class="form-error" role="alert"></p>
          <button class="btn danger" type="submit">Delete my account</button>
        </form>
      </details>
    </section>`;

  const form = $('#goal-form', root) as HTMLFormElement;
  const val = (name: string): number | null => {
    const v = input(`[name=${name}]`, form).value.trim();
    return v === '' ? null : Number(v);
  };
  const macroInfo = () => {
    const p = val('target_protein_g') ?? 0;
    const c = val('target_carbs_g') ?? 0;
    const f = val('target_fat_g') ?? 0;
    const fromMacros = p * 4 + c * 4 + f * 9;
    $('#macro-kcal', form).textContent = fromMacros > 0
      ? `Your macro targets add up to about ${Math.round(fromMacros)} kcal (4 kcal/g protein and carbs, 9 kcal/g fat).`
      : '';
  };
  form.addEventListener('input', macroInfo);
  macroInfo();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorEl = $('.form-error', form);
    errorEl.textContent = '';
    const target_calories = val('target_calories');
    if (target_calories === null || !Number.isInteger(target_calories) || target_calories < 500 || target_calories > 10000) {
      errorEl.textContent = 'Calories must be a whole number between 500 and 10,000.';
      return;
    }
    try {
      await api.saveGoal({
        target_calories,
        target_protein_g: val('target_protein_g'),
        target_carbs_g: val('target_carbs_g'),
        target_fat_g: val('target_fat_g'),
      });
      toast('Targets saved');
    } catch (err) {
      errorEl.textContent = errorMessage(err);
    }
  });

  $('#export-btn', root).addEventListener('click', async () => {
    try {
      const data = await api.exportData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'caltrack-export.json';
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  });

  $('#logout-btn', root).addEventListener('click', () => {
    logout();
    location.hash = '#/login';
  });

  const del = $('#delete-form', root) as HTMLFormElement;
  del.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorEl = $('.form-error', del);
    try {
      await api.deleteAccount(input('[name=password]', del).value);
      logout();
      location.hash = '#/login';
      toast('Your account and data were deleted');
    } catch (err) {
      errorEl.textContent = errorMessage(err);
    }
  });
}
