import { api, currentUser, type Dashboard } from '../api.js';
import { MEALS, bar, esc, grams, kcal, mealLabel, prettyDate, timeOf } from '../ui.js';

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 20) return 'Good afternoon';
  return 'Good evening';
}

function ring(consumed: number, target: number | null): string {
  const r = 54;
  const c = 2 * Math.PI * r;
  const pct = target ? Math.min(1, consumed / target) : 0;
  const over = target !== null && consumed > target;
  return `
    <svg class="ring${over ? ' over' : ''}" viewBox="0 0 128 128" role="img"
         aria-label="${kcal(consumed)} of ${target ? kcal(target) : 'no'} kcal target">
      <circle class="ring-track" cx="64" cy="64" r="${r}"></circle>
      <circle class="ring-fill" cx="64" cy="64" r="${r}"
        stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${(c * (1 - pct)).toFixed(2)}"></circle>
      <text x="64" y="62" class="ring-value">${kcal(consumed)}</text>
      <text x="64" y="82" class="ring-label">${target ? `of ${kcal(target)} kcal` : 'kcal eaten'}</text>
    </svg>`;
}

function macroRow(label: string, value: number, target: number | null, cls: string): string {
  return `
    <div class="macro">
      <div class="macro-head"><span><i class="dot ${cls}"></i>${label}</span>
        <span class="muted">${grams(value)}${target ? ` / ${grams(target)}` : ''}</span></div>
      ${bar(value, target ?? null, cls)}
    </div>`;
}

export async function renderDashboard(root: HTMLElement): Promise<void> {
  root.innerHTML = '<p class="loading">Loading your day…</p>';
  const d: Dashboard = await api.dashboard();
  const g = d.goal;
  const name = currentUser()?.email.split('@')[0] ?? '';
  const maxHistory = Math.max(g?.target_calories ?? 0, ...d.history.map((h) => h.calories_kcal), 1);

  root.innerHTML = `
    <header class="page-head">
      <div>
        <h1>${greeting()}${name ? `, ${esc(name)}` : ''}</h1>
        <p class="muted">Here is your nutrition today.</p>
      </div>
      <a class="btn primary" href="#/scan">Scan food</a>
    </header>

    <section class="stats">
      <div class="stat"><span class="stat-value">${d.entries_count}</span><span class="stat-label">food entries</span></div>
      <div class="stat ${d.remaining_kcal !== null && d.remaining_kcal < 0 ? 'warn' : ''}">
        <span class="stat-value">${d.remaining_kcal === null ? '—' : kcal(d.remaining_kcal)}</span>
        <span class="stat-label">${d.remaining_kcal === null ? 'set a goal to see remaining kcal' : d.remaining_kcal < 0 ? 'kcal over target' : 'remaining kcal'}</span>
      </div>
      <div class="stat"><span class="stat-value">${d.scans_today ?? '—'}</span><span class="stat-label">scans today</span></div>
    </section>

    <section class="grid-2">
      <article class="card">
        <h2>Daily calorie progress</h2>
        <div class="ring-wrap">${ring(d.totals.calories_kcal, g?.target_calories ?? null)}</div>
        ${g ? `<p class="center muted">${d.progress_pct}% of your daily target</p>`
            : `<p class="center"><a href="#/goals">Set your daily target →</a></p>`}
      </article>
      <article class="card">
        <h2>Macros</h2>
        ${macroRow('Protein', d.totals.protein_g, g?.target_protein_g ?? null, 'protein')}
        ${macroRow('Carbs', d.totals.carbs_g, g?.target_carbs_g ?? null, 'carbs')}
        ${macroRow('Fat', d.totals.fat_g, g?.target_fat_g ?? null, 'fat')}
        <div class="meal-split">
          ${MEALS.map((m) => `<div><span class="muted">${m.label}</span><strong>${kcal(d.by_meal[m.id].calories_kcal)}</strong></div>`).join('')}
        </div>
      </article>
    </section>

    <section class="grid-2">
      <article class="card">
        <div class="card-head"><h2>Recent food log</h2><a href="#/diary">Open diary →</a></div>
        ${d.recent_entries.length === 0
          ? '<p class="empty">Nothing logged yet today. <a href="#/scan">Scan your first product</a>.</p>'
          : `<ul class="entry-list">${d.recent_entries.map((e) => `
              <li><div><strong>${esc(e.food_name)}</strong>
                <span class="muted">${mealLabel(e.meal_type)} · ${grams(e.portion_grams)} · ${timeOf(e.logged_at)}</span></div>
                <span class="kcal">${kcal(e.calories_kcal)} kcal</span></li>`).join('')}</ul>`}
      </article>
      <article class="card">
        <h2>Last 7 days</h2>
        <ul class="history">
          ${d.history.map((h) => `
            <li><a href="#/diary?date=${h.date}">
              <span class="h-date">${prettyDate(h.date)}</span>
              <span class="h-bar"><span style="width:${((h.calories_kcal / maxHistory) * 100).toFixed(1)}%"
                class="${g && h.calories_kcal > g.target_calories ? 'over' : ''}"></span></span>
              <span class="h-val">${h.entries ? `${kcal(h.calories_kcal)} kcal` : '<span class="muted">—</span>'}</span>
            </a></li>`).join('')}
        </ul>
      </article>
    </section>`;
}
