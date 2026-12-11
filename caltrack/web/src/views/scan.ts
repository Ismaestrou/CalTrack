import { api, ApiError, type CustomFood, type MealType, type Product } from '../api.js';
import { BarcodeScanner, cameraAvailable } from '../scanner.js';
import { $, defaultMeal, errorMessage, esc, input, kcal, mealOptions, num1, toast } from '../ui.js';

type Per100 = { kcal_100g: number | null; protein_100g: number | null; carbs_100g: number | null; fat_100g: number | null };

interface FormSpec {
  kind: 'product' | 'manual' | 'custom';
  product?: Product;
  name?: string;
  values: Per100;
  note?: string;
}

const NUTRIENTS: { key: keyof Per100; label: string; unit: string; max: number }[] = [
  { key: 'kcal_100g', label: 'Energy', unit: 'kcal', max: 900 },
  { key: 'protein_100g', label: 'Protein', unit: 'g', max: 100 },
  { key: 'carbs_100g', label: 'Carbs', unit: 'g', max: 100 },
  { key: 'fat_100g', label: 'Fat', unit: 'g', max: 100 },
];

export function renderScan(root: HTMLElement): () => void {
  root.innerHTML = `
    <header class="page-head">
      <div>
        <h1>Scan food</h1>
        <p class="muted">Identify a packaged food and review its nutrition.</p>
      </div>
    </header>

    <section class="card">
      <form class="search" id="search-form" autocomplete="off">
        <input id="query" type="text" inputmode="search" placeholder="Enter barcode or product name…" aria-label="Barcode or product name">
        <button class="btn" type="submit">Look up</button>
        <button class="btn primary" type="button" id="scan-btn">Scan barcode</button>
      </form>
      <div class="camera" id="camera" hidden>
        <div class="video-wrap">
          <video id="video" playsinline muted></video>
          <div class="frame" aria-hidden="true"><span></span></div>
        </div>
        <div class="camera-bar">
          <span id="cam-status" class="muted">Starting camera…</span>
          <button class="btn ghost" type="button" id="stop-btn">Stop</button>
        </div>
      </div>
    </section>

    <section id="result" aria-live="polite"></section>

    <section class="card">
      <div class="card-head">
        <h2>My foods</h2>
        <button class="btn ghost small" type="button" id="manual-btn">+ Enter food manually</button>
      </div>
      <ul class="entry-list" id="custom-list"><li class="muted">Loading…</li></ul>
    </section>`;

  const video = $('#video', root) as HTMLVideoElement;
  const scanner = new BarcodeScanner(video);
  const camera = $('#camera', root);
  const camStatus = $('#cam-status', root);
  const result = $('#result', root);
  const query = input('#query', root);
  let customFoods: CustomFood[] = [];

  // The search box filters My foods only when it holds a name, not a barcode.
  const nameFilter = () => {
    const v = query.value.trim();
    return /^[\d\s-]*$/.test(v) ? '' : v;
  };

  const stopCamera = () => {
    scanner.stop();
    camera.hidden = true;
  };

  if (!cameraAvailable()) {
    const btn = $('#scan-btn', root) as HTMLButtonElement;
    btn.disabled = true;
    btn.title = 'Camera scanning needs HTTPS or localhost';
  }

  // ---------- product lookup ----------
  async function lookup(code: string): Promise<void> {
    result.innerHTML = `<div class="card"><p class="loading">Looking up barcode ${esc(code)}…</p></div>`;
    try {
      const product = await api.lookupBarcode(code);
      showForm({ kind: 'product', product, values: product });
    } catch (err) {
      if (err instanceof ApiError && ['PRODUCT_NOT_FOUND', 'PROVIDER_UNAVAILABLE'].includes(err.code)) {
        showForm({
          kind: 'manual',
          values: { kcal_100g: null, protein_100g: null, carbs_100g: null, fat_100g: null },
          note: `${err.message} (barcode ${code})`,
        });
      } else {
        result.innerHTML = `<div class="card error-card"><p>${esc(errorMessage(err))}</p>
          <button class="btn ghost" type="button" data-manual>Enter food manually</button></div>`;
        $('[data-manual]', result).addEventListener('click', () => showManual());
      }
    }
  }

  function showManual(name = ''): void {
    showForm({ kind: 'manual', name, values: { kcal_100g: null, protein_100g: null, carbs_100g: null, fat_100g: null } });
  }

  // ---------- entry form: confirm or edit the portion and nutrition ----------
  function showForm(spec: FormSpec): void {
    const p = spec.product;
    const serving = p?.serving_quantity_g ?? null;
    const portion = serving ?? 100;
    const meal = defaultMeal();
    const missing = NUTRIENTS.filter((n) => spec.values[n.key] === null);

    result.innerHTML = `
      <form class="card product" id="entry-form" novalidate>
        ${spec.note ? `<p class="notice">${esc(spec.note)}</p>` : ''}
        <div class="product-head">
          ${p ? `
            <div>
              <p class="eyebrow">${p.lookup_status === 'cached' ? 'From cache' : 'Found'} · EAN/UPC ${esc(p.barcode)}</p>
              <h2>${esc(p.product_name)}</h2>
              <p class="muted">${esc(p.brand ?? 'Unknown brand')}${p.serving_size ? ` · serving ${esc(p.serving_size)}` : ''}</p>
            </div>` : `
            <label class="grow">Food name
              <input name="food_name" required maxlength="200" value="${esc(spec.name ?? '')}" placeholder="e.g. Homemade lentil stew">
            </label>`}
        </div>

        <fieldset class="nutrients">
          <legend>Nutrition per 100 g ${p ? '<span class="muted">(you can correct these)</span>' : ''}</legend>
          ${NUTRIENTS.map((n) => `
            <label class="${spec.values[n.key] === null && p ? 'missing' : ''}">${n.label}
              <span class="with-unit"><input name="${n.key}" type="number" inputmode="decimal" min="0" max="${n.max}" step="0.1"
                value="${spec.values[n.key] ?? ''}" ${n.key === 'kcal_100g' ? 'required' : ''}><em>${n.unit}</em></span>
            </label>`).join('')}
        </fieldset>
        ${p && missing.length ? `<p class="warn-text">Missing from the product database: ${missing.map((m) => m.label).join(', ')}. Fill them in if you know them${missing.some((m) => m.key === 'kcal_100g') ? ' (energy is required)' : ''}.</p>` : ''}

        <div class="portion-row">
          <label>Portion
            <span class="with-unit"><input name="portion_grams" type="number" inputmode="decimal" min="1" max="5000" step="1" value="${portion}" required><em>g</em></span>
          </label>
          <label>Meal<select name="meal_type">${mealOptions(meal)}</select></label>
        </div>
        <div class="chips">
          ${serving ? `<button type="button" class="chip" data-g="${serving}">1 serving (${num1(serving)} g)</button>
                       <button type="button" class="chip" data-g="${serving * 2}">2 servings</button>` : ''}
          <button type="button" class="chip" data-g="50">50 g</button>
          <button type="button" class="chip" data-g="100">100 g</button>
          <button type="button" class="chip" data-g="200">200 g</button>
        </div>

        <div class="summary" id="summary"></div>

        ${spec.kind === 'manual' ? `<label class="check"><input type="checkbox" name="save_custom" checked> Save to My foods for next time</label>` : ''}
        <p class="form-error" role="alert"></p>
        <div class="actions">
          <button class="btn primary" type="submit">Add to diary →</button>
          <button class="btn ghost" type="button" id="cancel-btn">Cancel</button>
        </div>
        <p class="fine">${p ? `Source: <a href="https://world.openfoodfacts.org/product/${esc(p.barcode)}" target="_blank" rel="noopener">Open Food Facts</a> (ODbL), values per 100 g. ` : ''}Nutrition values are estimates, not medical advice.</p>
      </form>`;

    const form = $('#entry-form', result) as HTMLFormElement;
    const summary = $('#summary', form);
    const errorEl = $('.form-error', form);
    const portionInput = input('[name=portion_grams]', form);

    const readNumber = (name: string): number | null => {
      const raw = input(`[name=${name}]`, form).value.trim();
      if (raw === '') return null;
      const n = Number(raw.replace(',', '.'));
      return Number.isFinite(n) ? n : NaN;
    };

    // Live preview; the diary service computes the stored values.
    const update = () => {
      const g = readNumber('portion_grams') ?? 0;
      const v = (k: string) => ((readNumber(k) ?? 0) * g) / 100;
      const ok = Number.isFinite(g) && g > 0 && Number.isFinite(v('kcal_100g'));
      summary.innerHTML = ok ? `
        <div class="summary-kcal"><strong>${kcal(v('kcal_100g'))}</strong> kcal</div>
        <div class="summary-macros">
          <span><i class="dot protein"></i>${num1(v('protein_100g'))} g protein</span>
          <span><i class="dot carbs"></i>${num1(v('carbs_100g'))} g carbs</span>
          <span><i class="dot fat"></i>${num1(v('fat_100g'))} g fat</span>
        </div>
        <div class="muted small">for ${num1(g)} g</div>` : '<span class="muted">Enter a portion to see calories.</span>';
    };
    form.addEventListener('input', update);
    form.querySelectorAll<HTMLButtonElement>('.chip').forEach((chip) => chip.addEventListener('click', () => {
      portionInput.value = chip.dataset.g ?? '100';
      update();
    }));
    $('#cancel-btn', form).addEventListener('click', () => { result.innerHTML = ''; });
    update();

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errorEl.textContent = '';
      const portion_grams = readNumber('portion_grams');
      const values: Record<string, number> = {};
      for (const n of NUTRIENTS) {
        const v = readNumber(n.key);
        if (v === null && n.key === 'kcal_100g') { errorEl.textContent = 'Energy (kcal per 100 g) is required.'; return; }
        if (v !== null && (!Number.isFinite(v) || v < 0 || v > n.max)) {
          errorEl.textContent = `${n.label} must be between 0 and ${n.max} ${n.unit} per 100 g.`;
          return;
        }
        values[n.key] = v ?? 0;
      }
      if (values.protein_100g + values.carbs_100g + values.fat_100g > 105) {
        errorEl.textContent = 'Protein + carbs + fat cannot exceed 100 g per 100 g.';
        return;
      }
      if (portion_grams === null || !Number.isFinite(portion_grams) || portion_grams <= 0 || portion_grams > 5000) {
        errorEl.textContent = 'Portion must be between 1 and 5000 g.';
        return;
      }
      const food_name = p ? undefined : input('[name=food_name]', form).value.trim();
      if (!p && !food_name) { errorEl.textContent = 'Enter a food name.'; return; }

      const submit = $('button[type=submit]', form) as HTMLButtonElement;
      submit.disabled = true;
      try {
        const meal_type = (form.elements.namedItem('meal_type') as HTMLSelectElement).value as MealType;
        const entry = await api.createFoodLog({
          product_id: p?.id ?? null,
          food_name: food_name ?? (p!.brand ? `${p!.product_name} (${p!.brand})` : p!.product_name),
          portion_grams,
          meal_type,
          kcal_100g: values.kcal_100g,
          protein_100g: values.protein_100g,
          carbs_100g: values.carbs_100g,
          fat_100g: values.fat_100g,
        });
        const saveCustom = (form.elements.namedItem('save_custom') as HTMLInputElement | null)?.checked;
        if (spec.kind === 'manual' && saveCustom && food_name) {
          await api.createCustomFood({ food_name, kcal_100g: values.kcal_100g, protein_100g: values.protein_100g,
            carbs_100g: values.carbs_100g, fat_100g: values.fat_100g }).catch(() => undefined);
          loadCustomFoods(nameFilter());
        }
        toast(`Added ${entry.food_name}: ${kcal(entry.calories_kcal)} kcal`);
        result.innerHTML = `
          <div class="card success-card">
            <p><strong>${esc(entry.food_name)}</strong> added to ${esc(entry.meal_type)} · ${kcal(entry.calories_kcal)} kcal</p>
            <div class="actions">
              <button class="btn primary" type="button" id="again-btn">Scan another</button>
              <a class="btn ghost" href="#/dashboard">See today</a>
            </div>
          </div>`;
        $('#again-btn', result).addEventListener('click', () => {
          result.innerHTML = '';
          query.value = '';
          if (cameraAvailable()) startCamera(); else query.focus();
        });
      } catch (err) {
        errorEl.textContent = errorMessage(err);
      } finally {
        submit.disabled = false;
      }
    });

    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ---------- custom foods ----------
  async function loadCustomFoods(q = ''): Promise<void> {
    const list = $('#custom-list', root);
    try {
      customFoods = await api.listCustomFoods(q);
    } catch (err) {
      list.innerHTML = `<li class="muted">${esc(errorMessage(err))}</li>`;
      return;
    }
    if (!customFoods.length) {
      list.innerHTML = q
        ? `<li class="empty">No saved food matches “${esc(q)}”. <button class="link" type="button" data-new>Enter it manually</button></li>`
        : '<li class="empty">Foods you enter manually are saved here for quick logging.</li>';
      list.querySelector('[data-new]')?.addEventListener('click', () => showManual(q));
      return;
    }
    list.innerHTML = customFoods.map((f) => `
      <li>
        <button class="link-row" type="button" data-use="${f.id}">
          <strong>${esc(f.food_name)}</strong>
          <span class="muted">${kcal(f.kcal_100g)} kcal · P ${num1(f.protein_100g)} · C ${num1(f.carbs_100g)} · F ${num1(f.fat_100g)} per 100 g</span>
        </button>
        <button class="icon-btn" type="button" data-del="${f.id}" aria-label="Delete ${esc(f.food_name)}">×</button>
      </li>`).join('');
    list.querySelectorAll<HTMLButtonElement>('[data-use]').forEach((b) => b.addEventListener('click', () => {
      const f = customFoods.find((x) => x.id === Number(b.dataset.use));
      if (f) showForm({ kind: 'custom', name: f.food_name, values: f });
    }));
    list.querySelectorAll<HTMLButtonElement>('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      try {
        await api.deleteCustomFood(Number(b.dataset.del));
        toast('Removed from My foods');
        loadCustomFoods(nameFilter());
      } catch (err) {
        toast(errorMessage(err), 'error');
      }
    }));
  }

  // ---------- camera ----------
  async function startCamera(): Promise<void> {
    result.innerHTML = '';
    camera.hidden = false;
    camStatus.textContent = 'Starting camera…';
    try {
      const engine = await scanner.start((code) => {
        camera.hidden = true;
        query.value = code;
        if (navigator.vibrate) navigator.vibrate(80);
        lookup(code);
      });
      camStatus.textContent = `Point the camera at the barcode (${engine}).`;
    } catch (err) {
      camera.hidden = true;
      result.innerHTML = `<div class="card error-card"><p>${esc(errorMessage(err))}</p></div>`;
      query.focus();
    }
  }

  $('#scan-btn', root).addEventListener('click', startCamera);
  $('#stop-btn', root).addEventListener('click', stopCamera);
  $('#manual-btn', root).addEventListener('click', () => showManual());

  $('#search-form', root).addEventListener('submit', (e) => {
    e.preventDefault();
    const value = query.value.trim().replace(/[\s-]/g, '');
    if (!value) return;
    stopCamera();
    if (/^\d+$/.test(value)) lookup(value);
    else {
      result.innerHTML = '';
      loadCustomFoods(query.value.trim());
    }
  });

  loadCustomFoods();
  return stopCamera;
}
