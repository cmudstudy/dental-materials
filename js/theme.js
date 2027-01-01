// 先套用主題再畫畫面，避免閃一下；同時更新手機狀態列顏色（theme-color）
window.applyTheme = t => {
  if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
  const ms = document.querySelectorAll('meta[name="theme-color"]');
  if (t === 'light' || t === 'dark') {
    const c = t === 'dark' ? '#0f1c1b' : '#e7eeec';
    ms.forEach(m => { m.content = c; m.removeAttribute('media'); });
  } else if (ms.length >= 2) {
    ms[0].content = '#e7eeec'; ms[0].setAttribute('media', '(prefers-color-scheme: light)');
    ms[1].content = '#0f1c1b'; ms[1].setAttribute('media', '(prefers-color-scheme: dark)');
  }
};
try { const t = localStorage.getItem('dm-theme'); if (t) window.applyTheme(t); } catch {}
