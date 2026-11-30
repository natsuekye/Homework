const App = (() => {
  let view = 'home';
  let day = Store.today();
  const RENDER = { home: () => Home.render(), check: () => Check.render(), cal: () => Cal.render() };

  document.querySelectorAll('[data-ico]').forEach(el => { el.innerHTML = icon(el.dataset.ico, 24); });
  document.getElementById('waveBtn').querySelector('.tab-ico').innerHTML = icon('hand', 28);

  document.querySelectorAll('.tab[data-view]').forEach(b =>
    b.addEventListener('click', () => go(b.dataset.view)));
  document.getElementById('waveBtn').addEventListener('click', () => Cam.open());
  document.getElementById('meTab').addEventListener('click', meSheet);
  document.getElementById('meBtn').addEventListener('click', meSheet);

  function go(v, slot) {
    view = v;
    document.querySelectorAll('.view').forEach(s => { s.hidden = s.id !== 'view-' + v; });
    document.querySelectorAll('.tab[data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === v));
    window.scrollTo(0, 0);
    if (v === 'check') Check.enter(slot);
    else RENDER[v]();
  }

  function render() {
    RENDER[view]();
    Home.renderMeBtn();
  }

  function meSheet() {
    const me = memberById(Store.me());
    const reset = me ? h('div', { class: 'reset-box' }) : null;
    const drawReset = ask => reset && reset.replaceChildren(ask
      ? h('div', { class: 'row2' },
          h('button', { class: 'btn ghost', onclick: () => drawReset(false) }, '취소'),
          h('button', { class: 'btn danger', onclick: () => {
            Store.resetMember(me.id);
            Sheet.close();
            toast(`${me.name}의 기록을 삭제했어요`);
          } }, '삭제'))
      : h('button', { class: 'btn danger-ghost', onclick: () => drawReset(true) }, '내 기록 모두 삭제'));
    drawReset(false);

    Sheet.open('', h('div', { class: 'stack' },
      h('div', { class: 'me-card' },
        me ? avatar(me, 64) : h('span', { class: 'me-empty big', 'aria-hidden': 'true' }, '?'),
        h('div', { class: 'profile-main' },
          h('p', { class: 'profile-name' }, me ? me.name : '아직 몰라요'),
          h('p', { class: 'sheet-note' }, me ? '손 인사로 출근하면 해당하는 사람으로 바뀌어요' : '손 인사로 출근하면 해당하는 사람으로 정해져요')),
        me ? editProfileBtn(me.id) : null,
      ),
      reset,
    ));
  }

  setInterval(() => {
    if (Store.today() !== day) {
      day = Store.today();
      Clips.prune(day);
      render();
    }
  }, 30000);

  Store.on(render);
  Clips.prune(day);
  go('home');

  setTimeout(() => Cam.ensureModel(), 500);

  return { go };
})();
