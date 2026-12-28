// 先套用主題再畫畫面，避免閃一下
try { const t = localStorage.getItem('dm-theme'); if (t) document.documentElement.dataset.theme = t; } catch {}
