if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('./sw.js').catch(console.error);
}

const installButton = document.getElementById('installApp');
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installButton.hidden = false;
  installButton.onclick = () => {
    installButton.hidden = true;
    installButton.onclick = null;
    event.prompt();
  };
});
window.addEventListener('appinstalled', () => {
  installButton.hidden = true;
  installButton.onclick = null;
});
