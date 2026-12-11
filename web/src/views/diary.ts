import { api, type FoodLogEntry, type Goal, type MealType } from '../api.js';
import {
  $, MEALS, bar, errorMessage, esc, grams, input, kcal, localDate, mealOptions, num1, prettyDate, shiftDate,
  timeOf, toLocalInput, toast,
} from '../ui.js';

export async function renderDiary(root: HTMLElement, params: URLSearchParams): Promise<void> {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') ?? '') ? (params.get('date') as string) : localDate();
  const today = localDate();
  root.innerHTML = '<p class="loading">Loading diary…</p>';

  const [entries, goal] = await Promise.all([api.listFoodLogs(date), api.getGoal()]);
  draw(root, date, today, entries, goal);
}

function draw(root: HTMLElement, date: string, today: string, entries: FoodLogEntry[], goal: Goal | null): void {
  const sum = (list: FoodLogEntry[], k: 'calories_kcal' | 'protein_g' | 'carbs_g' | 'fat_g') =>
    list.reduce((acc, e) => acc + e[k], 0);
  const total = sum(entries, 'calories_kcal');

  root.innerHTML = `
    <header class="page-head">
      <div>
        <h1>Daily food diary</h1>
        <p class="muted">Track everything consumed, grouped by meal.</p>
      </div>
      <a class="btn primary" href="#/scan">Add food</a>
    </header>

    <nav class="date-nav" aria-label="Choose day">
      <a class="btn ghost small" href="#/diary?date=${shiftDate(date, -1)}" aria-label="Previous day">←</a>
      <input type="date" id="date-pick" value="${date}" max="${today}" aria-label="Day">
      <strong>${prettyDate(date)}</strong>
      ${date < today ? `<a class="btn ghost small" href="#/diary?date=${shiftDate(date, 1)}" aria-label="Next day">→</a>
                        <a class="btn ghost small" href="#/diary">Today</a>` : ''}
    </nav>

    <section class="card total-card">
      <div class="total-line">
        <span>Daily total</span>
        <strong>${kcal(total)}${goal ? ` / ${kcal(goal.target_calories)}` : ''} kcal</strong>
      </div>
      ${goal ? bar(total, goal.target_calories, 'kcal') : '<p class="muted small"><a href="#/goals">Set a daily target</a> to track progress.</p>'}
      <div class="macro-mini">
        <span><i class="dot protein"></i>Protein ${grams(sum(entries, 'protein_g'))}${goal?.target_protein_g ? ` / ${grams(goal.target_protein_g)}` : ''}</span>
        <span><i class="dot carbs"></i>Carbs ${grams(sum(entries, 'carbs_g'))}${goal?.target_carbs_g ? ` / ${grams(goal.target_carbs_g)}` : ''}</span>
        <span><i class="dot fat"></i>Fat ${grams(sum(entries, 'fat_g'))}${goal?.target_fat_g ? ` / ${grams(goal.target_fat_g)}` : ''}</span>
      </div>
    </section>

    ${MEALS.map((m) => {
      const list = entries.filter((e) => e.meal_type === m.id);
      return `
      <section class="card meal">
        <div class="card-head"><h2>${m.label}</h2><span class="muted">${kcal(sum(list, 'calories_kcal'))} kcal</span></div>
        ${list.length ? `<ul class="entry-list">${list.map(entryRow).join('')}</ul>` : '<p class="empty">No entries.</p>'}
      </section>`;
    }).join('')}`;

  input('#date-pick', root).addEventListener('change', (e) => {
    const v = (e.target as HTMLInputElement).value;
    if (v) location.hash = `#/diary?date=${v}`;
  });

  root.querySelectorAll<HTMLButtonElement>('[data-edit]').forEach((btn) => btn.addEventListener('click', () => {
    const entry = entries.find((x) => x.id === Number(btn.dataset.edit));
    if (entry) openEditor(btn.closest('li') as HTMLElement, entry, () => reload(root, date));
  }));

  root.querySelectorAll<HTMLButtonElement>('[data-delete]').forEach((btn) => btn.addEventListener('click', async () => {
    const entry = entries.find((x) => x.id === Number(btn.dataset.delete));
    if (!entry || !window.confirm(`Delete “${entry.food_name}” from your diary?`)) return;
    try {
      await api.deleteFoodLog(entry.id);
      toast('Entry deleted');
      reload(root, date);
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }));
}

function entryRow(e: FoodLogEntry): string {
  return `
    <li data-id="${e.id}">
      <div class="entry-main">
        <strong>${esc(e.food_name)}</strong>
        <span class="muted">${grams(e.portion_grams)} · ${timeOf(e.logged_at)} · P ${num1(e.protein_g)} · C ${num1(e.carbs_g)} · F ${num1(e.fat_g)}</span>
      </div>
      <span class="kcal">${kcal(e.calories_kcal)} kcal</span>
      <div class="row-actions">
        <button class="btn ghost small" type="button" data-edit="${e.id}">Edit</button>
        <button class="btn ghost small danger" type="button" data-delete="${e.id}">Delete</button>
      </div>
    </li>`;
}

function openEditor(li: HTMLElement, entry: FoodLogEntry, done: () => void): void {
  li.classList.add('editing');
  li.innerHTML = `
    <form class="edit-form" novalidate>
      <strong>${esc(entry.food_name)}</strong>
      <div class="portion-row">
        <label>Portion<span class="with-unit"><input name="portion_grams" type="number" min="1" max="5000" step="1" value="${entry.portion_grams}" required><em>g</em></span></label>
        <label>Meal<select name="meal_type">${mealOptions(entry.meal_type)}</select></label>
        <label>Time<input name="logged_at" type="datetime-local" value="${toLocalInput(entry.logged_at)}" required></label>
      </div>
      <p class="muted small" id="edit-preview"></p>
      <p class="form-error" role="alert"></p>
      <div class="actions">
        <button class="btn primary small" type="submit">Save</button>
        <button class="btn ghost small" type="button" data-cancel>Cancel</button>
      </div>
    </form>`;
  const form = $('form', li) as HTMLFormElement;
  const portion = input('[name=portion_grams]', form);
  const preview = $('#edit-preview', form);
  const showPreview = () => {
    const g = Number(portion.value);
    preview.textContent = g > 0 ? `≈ ${kcal((entry.calories_kcal * g) / entry.portion_grams)} kcal` : '';
  };
  portion.addEventListener('input', showPreview);
  showPreview();
  $('[data-cancel]', form).addEventListener('click', done);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const g = Number(portion.value);
    const errorEl = $('.form-error', form);
    if (!(g > 0 && g <= 5000)) { errorEl.textContent = 'Portion must be between 1 and 5000 g.'; return; }
    const when = input('[name=logged_at]', form).value;
    const loggedAt = new Date(when);
    if (!when || Number.isNaN(loggedAt.getTime())) { errorEl.textContent = 'Enter a valid time.'; return; }
    try {
      await api.updateFoodLog(entry.id, {
        portion_grams: g,
        meal_type: (form.elements.namedItem('meal_type') as HTMLSelectElement).value as MealType,
        logged_at: loggedAt.toISOString(),
      });
      toast('Entry updated');
      done();
    } catch (err) {
      errorEl.textContent = errorMessage(err);
    }
  });
}

async function reload(root: HTMLElement, date: string): Promise<void> {
  try {
    const [entries, goal] = await Promise.all([api.listFoodLogs(date), api.getGoal()]);
    draw(root, date, localDate(), entries, goal);
  } catch (err) {
    toast(errorMessage(err), 'error');
  }
}
