export interface ProfileEntry {
  id: string;
  name: string;
  avatar_url?: string | null;
  avatar_color?: string;
}

export interface ProfilesPayload {
  plan?: string;
  title?: string;
  members: ProfileEntry[];
  guest_available?: boolean;
  guest_label?: string | null;
}

interface ProfileGateOptions {
  fetchProfiles: () => Promise<ProfilesPayload>;
  loginMember: (memberId: string) => Promise<any>;
  loginGuestPin: (pin: string) => Promise<any>;
  notice?: string;
  startGuest?: boolean;
}

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

const GUEST_SVG = `<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="15" r="4"/><path d="M21 2l-9.6 9.6"/><path d="M15.5 7.5l3 3"/></svg>`;

let activeGate: Promise<any> | null = null;

export function showProfileGate(opts: ProfileGateOptions): Promise<any> {
  if (activeGate) return activeGate;

  activeGate = new Promise((resolve) => {
    const existing = document.getElementById('profileGate');
    if (existing) existing.remove();

    const gate = document.createElement('div');
    gate.id = 'profileGate';
    gate.className = 'pg-overlay';
    gate.setAttribute('role', 'dialog');
    gate.setAttribute('aria-modal', 'true');
    gate.setAttribute('aria-label', '选择身份');

    gate.innerHTML = `
      <div class="pg-backdrop" aria-hidden="true"></div>
      <div class="pg-stage">
        <div class="pg-head">
          <h1 class="pg-title">我的家</h1>
          <p class="pg-sub">${esc(opts.notice || '选择你的身份')}</p>
        </div>
        <div class="pg-view" id="pgViewProfiles">
          <div class="pg-row" id="pgRow" role="group" aria-label="家庭成员与访客"></div>
        </div>
        <div class="pg-view pg-pin-view" id="pgViewPin" hidden>
          <div class="pg-pin-card">
            <div class="pg-pin-icon">${GUEST_SVG}</div>
            <div class="pg-pin-label">输入 4 位访客口令</div>
            <div class="pg-pin-boxes" id="pgPinBoxes">
              <input class="pg-pin-digit" type="text" inputmode="numeric" maxlength="1" autocomplete="off" aria-label="第 1 位">
              <input class="pg-pin-digit" type="text" inputmode="numeric" maxlength="1" autocomplete="off" aria-label="第 2 位">
              <input class="pg-pin-digit" type="text" inputmode="numeric" maxlength="1" autocomplete="off" aria-label="第 3 位">
              <input class="pg-pin-digit" type="text" inputmode="numeric" maxlength="1" autocomplete="off" aria-label="第 4 位">
            </div>
            <p class="pg-pin-err" id="pgPinErr" role="status"></p>
            <button type="button" class="pg-back-btn" id="pgBackBtn">← 返回选择身份</button>
          </div>
        </div>
      </div>`;

    if (!document.documentElement.dataset.theme) {
      const h = new Date().getHours();
      document.documentElement.dataset.theme = h >= 6 && h < 18 ? 'day' : 'night';
    }
    document.body.appendChild(gate);
    document.documentElement.classList.add('has-profile-gate');

    const rowEl = gate.querySelector<HTMLElement>('#pgRow')!;
    const profilesView = gate.querySelector<HTMLElement>('#pgViewProfiles')!;
    const pinView = gate.querySelector<HTMLElement>('#pgViewPin')!;
    const pinErr = gate.querySelector<HTMLElement>('#pgPinErr')!;
    const backBtn = gate.querySelector<HTMLButtonElement>('#pgBackBtn')!;
    const digits = [...gate.querySelectorAll<HTMLInputElement>('.pg-pin-digit')];

    let busy = false;
    let finishing = false;

    const finishWithTransition = (result: any, chosenCard: HTMLElement | null) => {
      if (finishing) return;
      finishing = true;
      const cards = [...gate.querySelectorAll<HTMLElement>('.pg-card')];
      if (chosenCard) {
        cards.forEach((c) => {
          if (c === chosenCard) c.classList.add('is-chosen');
          else c.classList.add('is-fading');
        });
      }
      setTimeout(() => {
        gate.classList.add('is-entering');
        document.documentElement.classList.remove('has-profile-gate');
        setTimeout(() => {
          gate.remove();
          activeGate = null;
          resolve(result);
        }, 430);
      }, chosenCard ? 210 : 40);
    };

    const showPinView = (clearErr = true) => {
      profilesView.hidden = true;
      pinView.hidden = false;
      pinView.classList.remove('is-morph-in');
      void pinView.offsetWidth;
      pinView.classList.add('is-morph-in');
      if (clearErr) pinErr.textContent = '';
      digits.forEach((d) => {
        d.value = '';
        d.disabled = false;
      });
      setTimeout(() => digits[0]?.focus(), 40);
    };

    const showProfilesView = () => {
      pinView.hidden = true;
      profilesView.hidden = false;
      profilesView.classList.remove('is-morph-in');
      void profilesView.offsetWidth;
      profilesView.classList.add('is-morph-in');
      pinErr.textContent = '';
      const first = rowEl.querySelector<HTMLButtonElement>('.pg-card');
      first?.focus();
    };

    const submitPin = async () => {
      const pin = digits.map((d) => d.value.trim()).join('');
      if (pin.length !== 4 || busy) return;
      busy = true;
      pinErr.textContent = '';
      digits.forEach((d) => (d.disabled = true));
      try {
        const res = await opts.loginGuestPin(pin);
        finishWithTransition(res, null);
      } catch (err: any) {
        busy = false;
        pinErr.textContent = err?.message || '口令不正确或已过期';
        const boxes = gate.querySelector('#pgPinBoxes');
        boxes?.classList.remove('is-shake');
        void (boxes as HTMLElement)?.offsetWidth;
        boxes?.classList.add('is-shake');
        digits.forEach((d) => {
          d.value = '';
          d.disabled = false;
        });
        digits[0]?.focus();
      }
    };

    digits.forEach((inp, idx) => {
      inp.addEventListener('input', () => {
        const clean = inp.value.replace(/\D/g, '');
        inp.value = clean.slice(-1);
        if (inp.value && idx < digits.length - 1) {
          digits[idx + 1].focus();
        }
        if (digits.every((d) => d.value.length === 1)) {
          submitPin();
        }
      });
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Backspace' && !inp.value && idx > 0) {
          digits[idx - 1].value = '';
          digits[idx - 1].focus();
        } else if (e.key === 'Enter') {
          submitPin();
        } else if (e.key === 'Escape') {
          showProfilesView();
        }
      });
      inp.addEventListener('paste', (e) => {
        const text = (e.clipboardData?.getData('text') || '').replace(/\D/g, '').slice(0, 4);
        if (!text) return;
        e.preventDefault();
        text.split('').forEach((ch, i) => {
          if (digits[i]) digits[i].value = ch;
        });
        if (text.length === 4) submitPin();
        else digits[Math.min(3, text.length)]?.focus();
      });
    });

    backBtn.onclick = () => showProfilesView();

    const renderProfiles = (data: ProfilesPayload) => {
      const titleEl = gate.querySelector<HTMLElement>('.pg-title');
      if (titleEl && data.title) titleEl.textContent = data.title;
      const members = Array.isArray(data.members) ? data.members : [];
      const memberHtml = members
        .map((mb) => {
          const avColor = ['blue', 'rose', 'amber', 'mint', 'indigo', 'violet'].includes(
            String(mb.avatar_color),
          )
            ? mb.avatar_color
            : 'blue';
          const init = String(mb.name || '?').trim().slice(0, 1);
          const avatar = mb.avatar_url
            ? `<img class="pg-avatar-img" src="${esc(mb.avatar_url)}" alt="${esc(mb.name)}">`
            : `<span class="pg-avatar-init tv-av-${avColor}">${esc(init)}</span>`;
          return `
            <button type="button" class="pg-card" data-pg-member="${esc(mb.id)}">
              <span class="pg-avatar-ring">${avatar}</span>
              <span class="pg-name">${esc(mb.name)}</span>
            </button>`;
        })
        .join('');

      const guestSub = data.guest_available && data.guest_label ? `<span class="pg-meta">${esc(data.guest_label)}</span>` : '';
      const guestHtml = `
        <button type="button" class="pg-card is-guest" id="pgGuestTile" data-pg-guest>
          <span class="pg-avatar-ring pg-guest-ring">${GUEST_SVG}</span>
          <span class="pg-name">访客</span>
          ${guestSub}
        </button>`;

      rowEl.innerHTML = memberHtml + guestHtml;

      const cards = [...rowEl.querySelectorAll<HTMLButtonElement>('.pg-card')];
      cards.forEach((btn, i) => {
        btn.style.setProperty('--pg-i', String(i));
        btn.addEventListener('keydown', (e) => {
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            cards[(i + 1) % cards.length]?.focus();
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            cards[(i - 1 + cards.length) % cards.length]?.focus();
          }
        });
        btn.addEventListener('click', async () => {
          if (busy || finishing) return;
          if (btn.hasAttribute('data-pg-guest')) {
            showPinView();
            return;
          }
          const mid = btn.dataset.pgMember || '';
          busy = true;
          cards.forEach((c) => (c.disabled = true));
          try {
            const res = await opts.loginMember(mid);
            finishWithTransition(res, btn);
          } catch (err: any) {
            busy = false;
            cards.forEach((c) => (c.disabled = false));
            const sub = gate.querySelector('.pg-sub');
            if (sub) sub.textContent = err?.message || '进入失败，请重试';
          }
        });
      });

      if (opts.startGuest) showPinView();
      else cards[0]?.focus();
    };

    opts
      .fetchProfiles()
      .then(renderProfiles)
      .catch(() => renderProfiles({ title: '我的家', members: [] }));
  });

  return activeGate;
}
