// Runs before the page is drawn, so a chosen light or dark mode shows from the first moment.
try {
  const t = localStorage.getItem('rsr-theme'); if (t === 'dark' || t === 'light') document.documentElement.dataset.theme = t;
  if (t === 'dark' || !t && matchMedia('(prefers-color-scheme:dark)').matches) document.querySelector('meta[name=theme-color]').content = '#13242e';
} catch {}
