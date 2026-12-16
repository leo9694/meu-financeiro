self.addEventListener('push', event => {
  let payload={};
  try { payload=event.data?.json()||{}; } catch {}
  const {reminder,notice,test}=payload;
  event.waitUntil(self.registration.showNotification(notice?.title||'Zod', {
    body: notice?.body||(test?'Notificações ativadas neste navegador.':reminder?'Está na hora de um lembrete seu.':'Você tem alertas financeiros para consultar.'),
    icon: '/icon-192.png',
    tag: notice?'zod-bank-'+notice.id:reminder?'zod-reminder-'+reminder:test?'zod-test':'finance-alert'
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow('/#alerts'));
});
