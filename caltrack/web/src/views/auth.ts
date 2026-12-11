import { api } from '../api.js';
import { $, errorMessage, input } from '../ui.js';

export function renderAuth(root: HTMLElement, onDone: () => void, notice?: string): void {
  let mode: 'login' | 'register' = 'login';

  root.innerHTML = `
    <section class="auth">
      <div class="auth-brand">
        <div class="logo-mark" aria-hidden="true">C</div>
        <h1>CalTrack</h1>
        <p class="tagline">Scan it. Track it. Reach your goals.</p>
        <ul class="auth-points">
          <li><strong>Scan</strong> a food barcode with your camera</li>
          <li><strong>Confirm</strong> the portion you ate</li>
          <li><strong>See</strong> calories and macros added to your day</li>
        </ul>
      </div>
      <form class="card auth-card" novalidate>
        <div class="tabs" role="tablist">
          <button type="button" role="tab" data-mode="login" class="tab active">Log in</button>
          <button type="button" role="tab" data-mode="register" class="tab">Create account</button>
        </div>
        ${notice ? `<p class="notice">${notice}</p>` : ''}
        <label>Email<input name="email" type="email" autocomplete="email" required></label>
        <label>Password<input name="password" type="password" autocomplete="current-password" minlength="8" required></label>
        <p class="hint" id="pw-hint" hidden>At least 8 characters.</p>
        <p class="form-error" role="alert"></p>
        <button class="btn primary block" type="submit">Log in</button>
        <p class="fine">We only store your account, food diary and goals. Nutrition values are estimates, not medical advice.</p>
      </form>
    </section>`;

  const form = $('form', root) as HTMLFormElement;
  const submit = $('button[type=submit]', form) as HTMLButtonElement;
  const errorEl = $('.form-error', form);

  form.querySelectorAll<HTMLButtonElement>('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      mode = tab.dataset.mode as typeof mode;
      form.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
      submit.textContent = mode === 'login' ? 'Log in' : 'Create account';
      input('[name=password]', form).autocomplete = mode === 'login' ? 'current-password' : 'new-password';
      $('#pw-hint', form).hidden = mode === 'login';
      errorEl.textContent = '';
    });
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = input('[name=email]', form).value.trim();
    const password = input('[name=password]', form).value;
    if (!email || !password) {
      errorEl.textContent = 'Enter your email and password.';
      return;
    }
    if (mode === 'register' && password.length < 8) {
      errorEl.textContent = 'Password must be at least 8 characters.';
      return;
    }
    submit.disabled = true;
    errorEl.textContent = '';
    try {
      if (mode === 'login') await api.login(email, password);
      else await api.register(email, password);
      onDone();
    } catch (err) {
      errorEl.textContent = errorMessage(err);
    } finally {
      submit.disabled = false;
    }
  });
}
